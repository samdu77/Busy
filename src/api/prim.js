// Accès aux API PRIM d'Île-de-France Mobilités (clé personnelle requise).
import { getJSON, qs, HttpError } from './http.js';
import {
  parseSiri, parsePtObjects, parsePlaces, parseLineStops, parseDepartures, parseJourneys,
  normLine, lineGeometry, lineRefOf, monitoringRefOf,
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
  const ref = monitoringRefOf(stopId);
  if (lineId) {
    try {
      return parseSiri(await call(`${BASE}/stop-monitoring${qs({ MonitoringRef: ref, LineRef: lineRefOf(lineId) })}`));
    } catch (e) {
      if (e instanceof KeyError) throw e;
      // Certains couples arrêt/ligne sont refusés : on réessaie sans la ligne.
    }
  }
  return parseSiri(await call(`${BASE}/stop-monitoring${qs({ MonitoringRef: ref })}`));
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
    let failed = null;
    try {
      list = await siri(stopId, lineId);
    } catch (e) {
      if (e instanceof KeyError) throw e;
      failed = e;
    }
    if (lineId) list = list.filter((d) => !d.lineId || d.lineId === lineId);
    if (!list.length) {
      try {
        const kind = /^stop_point:/.test(stopId) ? 'stop_points' : 'stop_areas';
        const json = await nav(`${kind}/${enc(stopId)}/departures`, { count: 40, data_freshness: 'realtime', disable_geojson: true });
        list = parseDepartures(json);
        if (lineId) list = list.filter((d) => d.lineId === lineId);
        list.forEach((d) => { if (d.line && d.line.id) lineCache.set(d.line.id, d.line); });
      } catch (e) {
        if (e instanceof KeyError) throw e;
        if (failed) throw failed;
      }
    }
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
      } catch (e) {
        if (e instanceof KeyError) throw e;
        lineQueryWorks = false;
      }
    }
    const stops = sampleStops(model, 12, mustStopId);
    const calls = [];
    let ok = 0;
    for (let i = 0; i < stops.length; i += 4) {
      const res = await Promise.allSettled(stops.slice(i, i + 4).map((s) => siri(s.id, lineId)));
      res.forEach((r, k) => {
        if (r.status === 'rejected') {
          if (r.reason instanceof KeyError) throw r.reason;
          return;
        }
        ok++;
        for (const c of r.value) {
          if (c.cancelled || (c.lineId && c.lineId !== lineId)) continue;
          calls.push({ ...c, stopId: stops[i + k].id, time: c.arrival });
        }
      });
      if (i + 4 < stops.length) await sleep(200);
    }
    if (!ok && stops.length) throw new Error('Temps réel indisponible');
    return calls;
  },

  async journeys(from, to) {
    const point = (p) => (p.id && !/^-?\d/.test(p.id) ? p.id : `${p.lon};${p.lat}`);
    const json = await nav('journeys', { from: point(from), to: point(to), count: 5, data_freshness: 'realtime' });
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
