// Mode démo : lignes et horaires FICTIFS, pour découvrir l'appli sans clé PRIM.
import { dist, lerp, norm } from '../lib/geo.js';
import { legTime } from '../lib/vehicles.js';

const DEFS = [
  {
    id: 'line:DEMO:bus', code: 'D1', name: 'Bus démo', color: '#00A88F', mode: 'bus', headway: 420, n: 14,
    path: [[2.2945, 48.8584], [2.3018, 48.8631], [2.3125, 48.8637], [2.3212, 48.8655], [2.3324, 48.8612], [2.3412, 48.8581], [2.3470, 48.8566], [2.3522, 48.8530], [2.3601, 48.8512], [2.3692, 48.8531]],
  },
  {
    id: 'line:DEMO:tram', code: 'D2', name: 'Tram démo', color: '#E2231A', mode: 'tram', headway: 480, n: 12,
    path: [[2.2780, 48.8370], [2.2890, 48.8312], [2.3050, 48.8262], [2.3260, 48.8205], [2.3450, 48.8190], [2.3600, 48.8200], [2.3780, 48.8245], [2.3930, 48.8300]],
  },
  {
    id: 'line:DEMO:rer', code: 'D', name: 'RER démo', color: '#5291CE', mode: 'rer', headway: 420, n: 9,
    path: [[2.2390, 48.8920], [2.2850, 48.8780], [2.3270, 48.8730], [2.3470, 48.8620], [2.3740, 48.8440], [2.4100, 48.8380], [2.4650, 48.8410], [2.5200, 48.8480]],
  },
  {
    id: 'line:DEMO:train', code: 'T', name: 'Train démo', color: '#8D5E2A', mode: 'train', headway: 600, n: 7,
    path: [[2.3550, 48.8800], [2.3600, 48.9100], [2.3450, 48.9360], [2.3200, 48.9700], [2.2900, 49.0050], [2.2450, 49.0350]],
  },
];

function build(def) {
  const cum = [0];
  for (let i = 1; i < def.path.length; i++) cum.push(cum[i - 1] + dist(def.path[i - 1], def.path[i]));
  const total = cum[cum.length - 1];
  const at = (s) => {
    let i = 1;
    while (i < cum.length - 1 && cum[i] < s) i++;
    return lerp(def.path[i - 1], def.path[i], (s - cum[i - 1]) / (cum[i] - cum[i - 1] || 1));
  };
  const stops = [];
  for (let k = 0; k < def.n; k++) {
    const s = (total * k) / (def.n - 1);
    const p = at(s);
    stops.push({ id: `stop_area:DEMO:${def.code}${k + 1}`, name: `Démo ${def.code} – arrêt ${k + 1}`, lon: p[0], lat: p[1], pointIds: [], s });
  }
  const line = { id: def.id, code: def.code, name: def.name, color: def.color, textColor: '#FFFFFF', mode: def.mode, network: 'Démo' };
  // Heure de passage à chaque arrêt, en secondes depuis le terminus de départ.
  const leg = legTime(def.mode, total / (def.n - 1));
  return { def, line, stops, total, leg };
}

const LINES = DEFS.map(build);
const byLine = new Map(LINES.map((l) => [l.line.id, l]));
const stopIndex = new Map();
for (const l of LINES) for (const s of l.stops) stopIndex.set(s.id, { l, s });

/**
 * Passages fictifs mais cohérents : un départ de chaque terminus toutes les `headway` secondes.
 * Comme à la RATP, l'identifiant de course est propre à chaque arrêt : il ne suit pas le véhicule.
 */
function passages(l, s, now, count = 4) {
  const out = [];
  const H = l.def.headway * 1000;
  const i = l.stops.indexOf(s), last = l.stops.length - 1;
  for (const dir of [0, 1]) {
    const dest = dir === 0 ? l.stops[last] : l.stops[0];
    if (dest === s) continue;
    const offset = (dir === 0 ? i : last - i) * l.leg * 1000 + (dir ? H / 2 : 0);
    let k = Math.ceil((now - offset) / H);
    for (let n = 0; n < count; n++, k++) {
      const time = k * H + offset;
      out.push({
        journeyId: `${l.line.id}-${dir ? 'R' : 'A'}-${k + ((i * 7) % 5)}`, lineId: l.line.id, line: l.line, destName: dest.name, destRef: dest.id,
        stopRef: s.id, stopId: s.id, stopName: s.name, platform: '', note: '', time, arrival: time,
        atStop: time - now < 8000, cancelled: false, realtime: true,
      });
    }
  }
  return out.sort((a, b) => a.time - b.time);
}

export const demo = {
  demo: true,
  setKey() {},
  hasKey() { return true; },

  async search(q) {
    const k = norm(q);
    return {
      lines: LINES.map((l) => l.line).filter((l) => !k || norm(l.name + ' ' + l.code).includes(k) || 'demo'.includes(k)),
      stops: [...stopIndex.values()].filter(({ s }) => k && norm(s.name).includes(k)).slice(0, 8).map(({ s }) => ({ kind: 'stop', id: s.id, name: s.name, label: s.name, lon: s.lon, lat: s.lat })),
    };
  },

  async places(q) {
    const k = norm(q);
    return [...stopIndex.values()].filter(({ s }) => norm(s.name).includes(k)).slice(0, 8).map(({ s }) => ({ kind: 'stop', id: s.id, name: s.name, label: s.name, lon: s.lon, lat: s.lat }));
  },

  async line(id) { return byLine.get(id) ? byLine.get(id).line : null; },

  async lineDetails(id) {
    const l = byLine.get(id);
    return { line: l.line, lines: [l.def.path], stops: l.stops.map((s) => ({ ...s })) };
  },

  async stopLines(stopId) {
    const e = stopIndex.get(stopId);
    return e ? [e.l.line] : [];
  },

  async departures(stopId) {
    const e = stopIndex.get(stopId);
    return e ? passages(e.l, e.s, Date.now(), 4) : [];
  },

  async lineCalls(lineId) {
    const l = byLine.get(lineId);
    const now = Date.now();
    return { calls: l.stops.flatMap((s) => passages(l, s, now, 3)), asked: null, every: 10_000 };
  },

  async journeys(from, to, when = { mode: 'now' }) {
    const l = LINES[0];
    const near = (p) => l.stops.reduce((a, s) => (dist([s.lon, s.lat], [p.lon, p.lat]) < dist([a.lon, a.lat], [p.lon, p.lat]) ? s : a));
    const a = near(from), b = near(to);
    if (a === b) return [];
    const w1 = Math.round(dist([from.lon, from.lat], [a.lon, a.lat]) / 1.2);
    const w2 = Math.round(dist([to.lon, to.lat], [b.lon, b.lat]) / 1.2);
    const hops = (s) => Math.abs(l.stops.indexOf(s) - l.stops.indexOf(a));
    const ride = Math.round(hops(b) * l.leg);
    const total = (w1 + ride + w2) * 1000;
    const last = l.stops[l.stops.length - 1].id;
    const arrive = when.mode === 'arr';
    const start = when.mode === 'now' ? Date.now() : arrive ? when.at - total - 3 * l.def.headway * 1000 : when.at;
    let deps = passages(l, a, start + w1 * 1000, 4).filter((p) => (b.s > a.s) === (p.destRef === last));
    if (arrive) deps = deps.filter((p) => p.time + (ride + w2) * 1000 <= when.at).reverse();
    const lo = Math.min(a.s, b.s), hi = Math.max(a.s, b.s);
    const mid = l.stops.filter((s) => s.s >= lo && s.s <= hi);
    if (b.s < a.s) mid.reverse();
    return deps.slice(0, 3).map((dep) => {
      const t0 = dep.time - w1 * 1000, t1 = dep.time + ride * 1000;
      return {
        duration: w1 + ride + w2, dep: t0, arr: t1 + w2 * 1000, transfers: 0, walk: w1 + w2,
        sections: [
          { kind: 'walk', duration: w1, dep: t0, arr: dep.time, from: from.name, to: a.name, coords: [[from.lon, from.lat], [a.lon, a.lat]] },
          {
            kind: 'pt', duration: ride, dep: dep.time, arr: t1, from: a.name, to: b.name, coords: mid.map((s) => [s.lon, s.lat]), direction: dep.destName, stops: mid.length - 1, line: l.line, fromId: a.id,
            stopList: mid.map((s) => ({ name: s.name, lon: s.lon, lat: s.lat, arr: dep.time + hops(s) * l.leg * 1000 })),
          },
          { kind: 'walk', duration: w2, dep: t1, arr: t1 + w2 * 1000, from: b.name, to: to.name, coords: [[b.lon, b.lat], [to.lon, to.lat]] },
        ],
      };
    });
  },

  async nearby() { return []; },
};
