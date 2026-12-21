// Accès aux API PRIM d'Île-de-France Mobilités (clé personnelle requise).
import { getJSON, qs, HttpError } from './http.js';
import {
  parseSiri, parsePtObjects, parsePlaces, parseLineStops, parseDepartures, parseJourneys,
  toNavitiaTime, normLine, lineGeometry, lineRefOf, monitoringRefOf,
} from './parse.js';
import { toLines } from '../lib/geo.js';
import { sampleStops, matchStop } from '../lib/vehicles.js';

const BASE = 'https://prim.iledefrance-mobilites.fr/marketplace';
const NAV = BASE + '/v2/navitia';
const ODS = 'https://data.iledefrance-mobilites.fr/api/explore/v2.1/catalog/datasets';

export class KeyError extends Error {}

let apiKey = '';
const lineCache = new Map();
let lineQueryWorks = null; // null = pas encore essayé
let siriBlocked = false; // l'API prochains passages refuse cette clé : on passe par le calculateur

const enc = encodeURIComponent;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function call(url) {
  if (!apiKey) throw new KeyError('Clé PRIM manquante');
  try {
    return await getJSON(url, { apikey: apiKey, Accept: 'application/json' });
  } catch (e) {
    if (e instanceof HttpError && (e.status === 401 || e.status === 403)) throw new KeyError('Clé PRIM refusée');
    throw e;
  }
}

const nav = (path, params) => call(`${NAV}/${path}${qs(params)}`);

async function siri(stopId, lineId) {
  if (siriBlocked) throw new Error('Prochains passages indisponibles');
  const ref = monitoringRefOf(stopId);
  if (lineId) {
    try {
      return parseSiri(await call(`${BASE}/stop-monitoring${qs({ MonitoringRef: ref, LineRef: lineRefOf(lineId) })}`));
    } catch {
      // Certains couples arrêt/ligne sont refusés : on réessaie sans la ligne.
    }
  }
  try {
    return parseSiri(await call(`${BASE}/stop-monitoring${qs({ MonitoringRef: ref })}`));
  } catch (e) {
    // Un refus ici veut souvent dire que cette API n'est pas ouverte pour la clé,
    // pas que la clé est fausse : on bascule sur le calculateur.
    if (e instanceof KeyError) siriBlocked = true;
    throw e;
  }
}

/** Départs du calculateur Navitia (temps réel quand il est disponible). */
async function navDepartures(stopId, lineId) {
  const kind = /^stop_point:/.test(stopId) ? 'stop_points' : 'stop_areas';
  const json = await call(`${NAV}/${kind}/${enc(stopId)}/departures${qs({ count: 40, data_freshness: 'realtime', disable_geojson: true })}`);
  let list = parseDepartures(json);
  if (lineId) list = list.filter((d) => d.lineId === lineId);
  list.forEach((d) => { if (d.line && d.line.id) lineCache.set(d.line.id, d.line); });
  return list;
}

async function odsTrace(lineId) {
  try {
    const code = String(lineId).split(':').pop();
    const where = `route_id="IDFM:${code}"`;
    const json = await getJSON(`${ODS}/traces-des-lignes-de-transport-en-commun-idfm/records${qs({ where, limit: 20 })}`);
    const lines = [];
    for (const rec of json.results || []) {
      for (const v of Object.values(rec)) {
        if (v && typeof v === 'object' && (v.type === 'Feature' || v.coordinates)) lines.push(...toLines(v));
      }
    }
    return lines;
  } catch {
    return [];
  }
}

export const prim = {
  demo: false,
  setKey(k) { apiKey = (k || '').trim(); },
  hasKey() { return !!apiKey; },

  /** Recherche d'arrêts et de lignes pour la barre du haut. */
  async search(q) {
    const json = await nav('pt_objects', { q, 'type[]': ['stop_area', 'line'], count: 14, depth: 1 });
    const r = parsePtObjects(json);
    r.lines.forEach((l) => lineCache.set(l.id, l));
    return r;
  },

  /** Recherche de lieux (arrêts, adresses) pour l'itinéraire. */
  async places(q) {
    return parsePlaces(await nav('places', { q, 'type[]': ['stop_area', 'address', 'poi'], count: 8 }));
  },

  async line(id) {
    if (lineCache.has(id)) return lineCache.get(id);
    const json = await nav(`lines/${enc(id)}`, { disable_geojson: true });
    const l = normLine((json.lines || [])[0]);
    if (l) lineCache.set(id, l);
    return l;
  },

  /** Tracé et arrêts d'une ligne. */
  async lineDetails(id) {
    const [lj, first] = await Promise.all([
      nav(`lines/${enc(id)}`, { depth: 1 }),
      nav(`lines/${enc(id)}/stop_points`, { count: 400, depth: 1 }),
    ]);
    const raw = (lj.lines || [])[0];
    const line = normLine(raw);
    if (line) lineCache.set(id, line);
    const pages = [first];
    const total = (first.pagination && first.pagination.total_result) || 0;
    const per = (first.pagination && first.pagination.items_per_page) || 400;
    for (let p = 1; p * per < total && p < 5; p++) {
      pages.push(await nav(`lines/${enc(id)}/stop_points`, { count: per, depth: 1, start_page: p }));
    }
    let lines = lineGeometry(raw);
    if (!lines.length) lines = await odsTrace(id);
    return { line, lines, stops: parseLineStops(pages) };
  },

  /** Lignes passant à un arrêt. */
  async stopLines(stopId) {
    const json = await nav(`stop_areas/${enc(stopId)}/lines`, { count: 100, disable_geojson: true });
    const out = (json.lines || []).map(normLine).filter(Boolean);
    out.forEach((l) => lineCache.set(l.id, l));
    return out;
  },

  /** Prochains passages à un arrêt (temps réel, sinon horaires théoriques). */
  async departures(stopId, lineId) {
    let list = [];
    try {
      list = await siri(stopId, lineId);
    } catch {
      // On essaie le calculateur juste après.
    }
    if (lineId) list = list.filter((d) => !d.lineId || d.lineId === lineId);
    if (!list.length) list = await navDepartures(stopId, lineId);
    return list;
  },

  /** Passages à plusieurs arrêts d'une ligne, pour estimer où sont les véhicules. */
  async lineCalls(lineId, model, mustStopId) {
    if (lineQueryWorks !== false) {
      try {
        const calls = parseSiri(await call(`${BASE}/line-query${qs({ LineRef: lineRefOf(lineId) })}`));
        const usable = calls.filter((c) => !c.cancelled).map((c) => ({ ...c, time: c.arrival }));
        if (usable.some((c) => matchStop(model, c.stopRef, c.stopName))) {
          lineQueryWorks = true;
          return usable;
        }
        if (lineQueryWorks === null) lineQueryWorks = false;
      } catch {
        lineQueryWorks = false; // API non ouverte pour cette clé : on interroge les arrêts un par un
      }
    }
    const stops = sampleStops(model, 12, mustStopId);
    const calls = [];
    let ok = 0;
    let lastError = null;
    const collect = async (fetcher, list) => {
      for (let i = 0; i < list.length; i += 4) {
        const res = await Promise.allSettled(list.slice(i, i + 4).map((s) => fetcher(s.id, lineId)));
        res.forEach((r, k) => {
          if (r.status === 'rejected') { lastError = r.reason; return; }
          ok++;
          for (const c of r.value) {
            if (c.cancelled || (c.lineId && c.lineId !== lineId)) continue;
            calls.push({ ...c, stopId: list[i + k].id, time: c.arrival });
          }
        });
        if (i + 4 < list.length) await sleep(200);
      }
    };
    if (!siriBlocked) await collect(siri, stops);
    if (!ok) await collect(navDepartures, stops.slice(0, 8));
    if (!ok && stops.length) throw lastError || new Error('Temps réel indisponible');
    return calls;
  },

  /** Teste une clé sans l'enregistrer : 'ok', 'refused' ou 'network'. */
  async check(k) {
    try {
      await getJSON(`${NAV}/places${qs({ q: 'chatelet', count: 1 })}`, { apikey: k, Accept: 'application/json' });
      return 'ok';
    } catch (e) {
      if (e instanceof HttpError && (e.status === 401 || e.status === 403)) return 'refused';
      if (e instanceof HttpError && e.status === 429) return 'ok'; // quota atteint : la clé est reconnue
      return 'network';
    }
  },

  /** @param when {mode: 'now' | 'dep' | 'arr', at: ms} */
  async journeys(from, to, when = { mode: 'now' }) {
    const point = (p) => (p.id && !/^-?\d/.test(p.id) ? p.id : `${p.lon};${p.lat}`);
    const json = await nav('journeys', { from: point(from), to: point(to), count: 5, data_freshness: 'realtime',
      ...(when.mode === 'now' ? {} : { datetime: toNavitiaTime(when.at), datetime_represents: when.mode === 'arr' ? 'arrival' : 'departure' }) });
    return parseJourneys(json);
  },

  /** Arrêts autour d'une position (best effort). */
  async nearby(lon, lat) {
    for (const root of ['coords', 'coord']) {
      try {
        const json = await nav(`${root}/${enc(lon + ';' + lat)}/places_nearby`, { 'type[]': 'stop_area', distance: 600, count: 5 });
        const list = (json.places_nearby || [])
          .filter((p) => p.embedded_type === 'stop_area' && p.stop_area && p.stop_area.coord)
          .map((p) => ({ kind: 'stop', id: p.stop_area.id, name: p.stop_area.name, label: p.name, lon: +p.stop_area.coord.lon, lat: +p.stop_area.coord.lat }));
        if (list.length) return list;
      } catch (e) {
        if (e instanceof KeyError) throw e;
      }
    }
    return [];
  },
};
