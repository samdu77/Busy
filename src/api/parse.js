// Normalisation des réponses PRIM (SIRI Lite et Navitia) vers des objets simples.
import { toLines } from '../lib/geo.js';

const arr = (x) => (Array.isArray(x) ? x : x == null ? [] : [x]);

/** Valeur d'un champ SIRI : "x" | {value:"x"} | [{value:"x"}]. */
export function val(x) {
  if (x == null) return '';
  if (typeof x === 'string' || typeof x === 'number') return String(x);
  if (Array.isArray(x)) return x.length ? val(x[0]) : '';
  if (typeof x === 'object') return x.value != null ? String(x.value) : '';
  return '';
}

export const lineRefOf = (lineId) => `STIF:Line::${String(lineId).split(':').pop()}:`;

export function lineIdOfRef(ref) {
  const m = /STIF:Line::([^:]+):/.exec(ref || '');
  return m ? `line:IDFM:${m[1]}` : '';
}

/** Identifiant Navitia d'arrêt → MonitoringRef SIRI. */
export function monitoringRefOf(id) {
  const num = String(id).split(':').pop();
  if (/^stop_point:/.test(id) && !/StopPlace|StopArea/i.test(id)) return `STIF:StopPoint:Q:${num}:`;
  return `STIF:StopArea:SP:${num}:`;
}

const MODES = [
  [/rapidtransit|rer/i, 'rer'],
  [/metro|métro/i, 'metro'],
  [/tram|funicular|funiculaire|cable/i, 'tram'],
  [/train|rail|transilien|ter\b/i, 'train'],
  [/bus|coach|car|shuttle|navette/i, 'bus'],
];

export function modeOf(...hints) {
  for (const h of hints) {
    if (!h) continue;
    for (const [re, m] of MODES) if (re.test(h)) return m;
  }
  return 'bus';
}

export function hex(c, fallback) {
  const s = String(c || '').replace('#', '').trim();
  return /^[0-9a-f]{6}$/i.test(s) ? '#' + s.toUpperCase() : fallback;
}

export function contrast(bg) {
  const n = parseInt(bg.slice(1), 16);
  const l = (0.299 * (n >> 16) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255)) / 255;
  return l > 0.62 ? '#111111' : '#FFFFFF';
}

export function normLine(l) {
  if (!l) return null;
  const pm = arr(l.physical_modes)[0] || {};
  const color = hex(l.color, '#6B7280');
  return {
    id: l.id,
    code: l.code || l.name || '?',
    name: l.name || '',
    color,
    textColor: hex(l.text_color, null) || contrast(color),
    mode: modeOf(pm.id, pm.name, l.commercial_mode && l.commercial_mode.name),
    network: (l.network && l.network.name) || '',
  };
}

const coordOf = (o) => (o && o.coord ? [parseFloat(o.coord.lon), parseFloat(o.coord.lat)] : null);

export function parsePtObjects(json) {
  const stops = [];
  const lines = [];
  for (const o of arr(json && json.pt_objects)) {
    if (o.embedded_type === 'line' && o.line) lines.push(normLine(o.line));
    else if (o.embedded_type === 'stop_area' && o.stop_area) {
      const c = coordOf(o.stop_area);
      if (c) stops.push({ kind: 'stop', id: o.stop_area.id, name: o.stop_area.name || o.name, label: o.stop_area.label || o.name, lon: c[0], lat: c[1] });
    }
  }
  return { stops, lines };
}

export function parsePlaces(json) {
  const out = [];
  for (const p of arr(json && json.places)) {
    const t = p.embedded_type;
    const obj = p[t];
    const c = coordOf(obj);
    if (!c) continue;
    out.push({
      kind: t === 'stop_area' ? 'stop' : t === 'address' ? 'address' : 'place',
      id: p.id,
      name: (obj && obj.name) || p.name,
      label: p.name || (obj && obj.label) || '',
      lon: c[0],
      lat: c[1],
    });
  }
  return out;
}

/** stop_points d'une ligne → zones d'arrêt uniques avec leurs points. */
export function parseLineStops(pages) {
  const areas = new Map();
  for (const json of pages) {
    for (const sp of arr(json && json.stop_points)) {
      const sa = sp.stop_area || sp;
      const c = coordOf(sp) || coordOf(sa);
      if (!c || !sa.id) continue;
      let a = areas.get(sa.id);
      if (!a) {
        a = { id: sa.id, name: sa.name || sp.name || '', lon: 0, lat: 0, pointIds: [], points: [] };
        areas.set(sa.id, a);
      }
      a.points.push({ id: sp.id || sa.id, lon: c[0], lat: c[1] });
      if (sp.id && sp.id !== sa.id) a.pointIds.push(sp.id);
    }
  }
  // Un pôle d'échange peut être très étendu : l'arrêt se place au milieu des quais de cette ligne.
  for (const a of areas.values()) {
    a.lon = a.points.reduce((t, p) => t + p.lon, 0) / a.points.length;
    a.lat = a.points.reduce((t, p) => t + p.lat, 0) / a.points.length;
  }
  return [...areas.values()];
}

export const lineGeometry = (line) => toLines(line && line.geojson);

/** Date Navitia "20261205T031500" (heure locale) → ms. */
export function navitiaTime(s) {
  const m = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})/.exec(s || '');
  if (!m) return NaN;
  return new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]).getTime();
}

/** Date → format Navitia local AAAAMMJJTHHMMSS. */
export function toNavitiaTime(ms) {
  const d = new Date(ms), p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}T${p(d.getHours())}${p(d.getMinutes())}00`;
}

const cleanDir = (s) => String(s || '').replace(/\s*\([^)]*\)\s*$/, '');

/** Prochains passages SIRI Lite (StopMonitoring ou EstimatedTimetable). */
export function parseSiri(json) {
  const sd = (json && json.Siri && json.Siri.ServiceDelivery) || (json && json.ServiceDelivery) || {};
  const out = [];
  const mk = (j, c, stopRef, recorded) => {
    const dep = Date.parse(c.ExpectedDepartureTime || c.ExpectedArrivalTime || c.AimedDepartureTime || c.AimedArrivalTime || '');
    const arrT = Date.parse(c.ExpectedArrivalTime || c.ExpectedDepartureTime || c.AimedArrivalTime || c.AimedDepartureTime || '');
    if (!isFinite(dep)) return;
    const status = (val(c.DepartureStatus) || val(c.ArrivalStatus)).toLowerCase();
    const fr = j.FramedVehicleJourneyRef || {};
    const lineRef = val(j.LineRef);
    out.push({
      journeyId: val(fr.DatedVehicleJourneyRef) || val(j.DatedVehicleJourneyRef) || '',
      lineRef,
      lineId: lineIdOfRef(lineRef),
      destName: val(c.DestinationDisplay) || val(j.DestinationName) || val(j.DirectionName),
      destRef: val(j.DestinationRef),
      originRef: val(j.OriginRef),
      originName: val(j.OriginName),
      stopRef,
      stopName: val(c.StopPointName),
      platform: val(c.ArrivalPlatformName) || val(c.DeparturePlatformName),
      note: val(j.JourneyNote),
      time: dep,
      arrival: arrT,
      atStop: c.VehicleAtStop === true || c.VehicleAtStop === 'true' || /quai|l'arr[êe]t/i.test(val(c.ArrivalProximityText)),
      approach: /approche/i.test(val(c.ArrivalProximityText)),
      recorded: Date.parse(j.RecordedAtTime || recorded || '') || 0,
      cancelled: status === 'cancelled',
      realtime: !!(c.ExpectedDepartureTime || c.ExpectedArrivalTime),
    });
  };
  for (const del of arr(sd.StopMonitoringDelivery)) {
    for (const v of arr(del.MonitoredStopVisit)) {
      const j = v.MonitoredVehicleJourney || {};
      const c = j.MonitoredCall || {};
      mk(j, c, val(v.MonitoringRef) || val(c.StopPointRef), v.RecordedAtTime);
    }
  }
  for (const del of arr(sd.EstimatedTimetableDelivery)) {
    for (const f of arr(del.EstimatedJourneyVersionFrame)) {
      for (const j of arr(f.EstimatedVehicleJourney)) {
        const calls = j.EstimatedCalls && j.EstimatedCalls.EstimatedCall ? j.EstimatedCalls.EstimatedCall : j.EstimatedCalls;
        for (const c of arr(calls)) mk(j, c, val(c.StopPointRef));
      }
    }
  }
  return withoutCopies(out);
}

/**
 * Depuis décembre 2026, chaque course SNCF (RER, Transilien) est publiée deux fois sous le même
 * identifiant : « SNCF:… », suivie en temps réel, et « SNCF_MAGENTA_PRD:… », copie de l'horaire
 * de la veille. On garde celle mise à jour le plus récemment.
 */
function withoutCopies(calls) {
  const root = (c) => c.journeyId.slice(c.journeyId.indexOf(':') + 1);
  const best = new Map(); // course → source retenue
  for (const c of calls) {
    if (!c.journeyId.includes(':')) continue;
    const k = c.lineRef + '|' + root(c), cur = best.get(k);
    const rank = c.recorded - (/_PRD:/.test(c.journeyId) ? 1 : 0); // à égalité, pas la copie
    if (!cur || rank > cur.rank) best.set(k, { id: c.journeyId, rank });
  }
  return calls.filter((c) => !c.journeyId.includes(':') || best.get(c.lineRef + '|' + root(c)).id === c.journeyId);
}

/** Départs Navitia (horaires théoriques ou temps réel selon data_freshness). */
export function parseDepartures(json) {
  const out = [];
  for (const d of arr(json && json.departures)) {
    const di = d.display_informations || {};
    const sdt = d.stop_date_time || {};
    const time = navitiaTime(sdt.departure_date_time || sdt.arrival_date_time);
    if (!isFinite(time)) continue;
    const line = d.route && d.route.line ? normLine({ ...d.route.line, physical_modes: d.route.physical_modes || d.route.line.physical_modes }) : null;
    const vj = arr(d.links).find((l) => l.type === 'vehicle_journey');
    out.push({
      journeyId: vj ? vj.id : '',
      lineId: line ? line.id : '',
      line: line || { id: '', code: di.code || '?', name: di.name || '', color: hex(di.color, '#6B7280'), textColor: hex(di.text_color, '#FFFFFF'), mode: modeOf(di.physical_mode, di.commercial_mode) },
      destName: cleanDir(di.direction),
      destRef: '',
      stopRef: '',
      stopName: d.stop_point ? d.stop_point.name : '',
      platform: '',
      note: di.headsign && /^[A-Z]{4}$/.test(di.headsign) ? di.headsign : '',
      time,
      arrival: time,
      atStop: false,
      cancelled: false,
      realtime: sdt.data_freshness === 'realtime',
    });
  }
  return out;
}

export function parseJourneys(json) {
  const out = [];
  for (const j of arr(json && json.journeys)) {
    const sections = [];
    for (const s of arr(j.sections)) {
      const coords = toLines(s.geojson)[0] || [];
      const base = {
        duration: s.duration || 0,
        dep: navitiaTime(s.departure_date_time),
        arr: navitiaTime(s.arrival_date_time),
        from: (s.from && s.from.name) || '',
        to: (s.to && s.to.name) || '',
        coords,
      };
      if (s.type === 'public_transport' || s.type === 'on_demand_transport') {
        const di = s.display_informations || {};
        const link = arr(s.links).find((l) => l.type === 'line');
        const color = hex(di.color, '#6B7280');
        sections.push({
          ...base,
          kind: 'pt',
          direction: cleanDir(di.direction),
          stops: Math.max(0, arr(s.stop_date_times).length - 1),
          fromId: (s.from && s.from.stop_point && s.from.stop_point.stop_area && s.from.stop_point.stop_area.id) || (s.from && s.from.id) || '',
          stopList: arr(s.stop_date_times).filter((x) => x.stop_point && x.stop_point.coord).map((x) => ({
            name: x.stop_point.name || '', lon: +x.stop_point.coord.lon, lat: +x.stop_point.coord.lat, arr: navitiaTime(x.arrival_date_time || x.departure_date_time),
          })),
          line: { id: link ? link.id : '', code: di.code || di.label || '?', name: di.name || '', color, textColor: hex(di.text_color, null) || contrast(color), mode: modeOf(di.physical_mode, di.commercial_mode), network: di.network || '' },
        });
      } else if (s.type === 'street_network' || s.type === 'crow_fly') {
        if (base.duration > 0) sections.push({ ...base, kind: 'walk' });
      } else if (s.type === 'transfer') {
        sections.push({ ...base, kind: 'walk', transfer: true });
      } else if (s.type === 'waiting') {
        sections.push({ ...base, kind: 'wait' });
      }
    }
    out.push({
      duration: j.duration || 0,
      dep: navitiaTime(j.departure_date_time),
      arr: navitiaTime(j.arrival_date_time),
      transfers: j.nb_transfers || 0,
      walk: (j.durations && j.durations.walking) || 0,
      sections,
    });
  }
  return out;
}
