// Estimation de la position des véhicules d'une ligne à partir des
// prochains passages temps réel (IDFM ne publie pas la position GPS).
import { buildGraph, nearestNode, shortestTree, pathThrough, pointAt, pointBeyond, dist, norm, spread } from './geo.js';

/** Vitesse commerciale moyenne (m/s), arrêts compris. */
export const SPEED = { bus: 5.5, tram: 6, metro: 9, rer: 14, train: 16 };

const MAX_AHEAD = 20 * 60 * 1000; // on n'affiche pas un véhicule attendu dans plus de 20 min
const DWELL = 15; // s : temps d'arrêt à chaque station
const HOLD = 90; // s : sans nouvelle donnée après son dernier arrêt connu, le véhicule disparaît
const RUN = 1.35; // vitesse en roulant = vitesse commerciale × 1,35 (les arrêts sont comptés à part)

const digits = (ref) => {
  const m = /(\d+):?$/.exec(ref || '');
  return m ? m[1] : null;
};

/**
 * @param lines  polylignes du tracé ([[lon,lat],...][])
 * @param stops  [{id, name, lon, lat, pointIds: []}]
 */
export function buildLineModel(lines, stops) {
  const graph = lines.length ? buildGraph(lines) : null;
  const byId = new Map();
  const byNum = new Map();
  const byName = new Map();
  for (const s of stops) {
    byId.set(s.id, s);
    const n = digits(s.id);
    if (n) byNum.set(n, s);
    for (const p of s.pointIds || []) {
      const pn = digits(p);
      if (pn) byNum.set(pn, s);
    }
    byName.set(norm(s.name), s);
    s.node = graph ? nearestNode(graph, [s.lon, s.lat]) : -1;
  }
  return { graph, stops, byId, byNum, byName, trees: new Map() };
}

export function matchStop(model, ref, name) {
  const n = digits(ref);
  if (n && model.byNum.has(n)) return model.byNum.get(n);
  const key = norm(name);
  if (!key) return null;
  if (model.byName.has(key)) return model.byName.get(key);
  // Recouvrement de mots (ex. « Gare de Lyon » ↔ « Paris Gare de Lyon »).
  const words = new Set(key.split(' ').filter((w) => w.length > 1));
  let best = null, bs = 0;
  for (const [k, s] of model.byName) {
    const kw = k.split(' ').filter((w) => w.length > 1);
    if (!kw.length) continue;
    let common = 0;
    for (const w of kw) if (words.has(w)) common++;
    const score = common / Math.max(kw.length, words.size);
    if (score > bs) { bs = score; best = s; }
  }
  return bs >= 0.5 ? best : null;
}

function treeFor(model, node) {
  let t = model.trees.get(node);
  if (!t) {
    t = shortestTree(model.graph, node);
    model.trees.set(node, t);
  }
  return t;
}

/** Arrêts à interroger pour couvrir toute la ligne avec peu de requêtes. */
export function sampleStops(model, n, mustId) {
  const picked = spread(model.stops, n, (s) => [s.lon, s.lat]);
  const must = mustId && model.byId.get(mustId);
  if (must && !picked.includes(must)) picked[picked.length - 1] = must;
  return picked;
}

/**
 * Positions des véhicules, recalées sur le temps restant avant chaque arrêt.
 *
 * Pour chaque course, on place sur le tracé les passages connus (heure → arrêt).
 * - Entre deux passages connus : le véhicule reste ~15 s à l'arrêt, puis avance
 *   pour arriver pile à l'heure annoncée au suivant.
 * - Avant le premier passage connu : on remonte la ligne depuis le prochain arrêt
 *   en fonction du temps restant, en marquant une pause à chaque arrêt intermédiaire.
 * - Après le dernier passage connu : pause à l'arrêt, puis avance jusqu'à l'arrêt
 *   suivant et y attend la prochaine mise à jour.
 *
 * @param calls [{journeyId, stopId?, stopRef?, destRef?, destName?, time, atStop?}]
 * @returns véhicules avec une méthode pose(t) → {pos:[lon,lat], bearing} | null
 */
export function estimateVehicles(model, calls, now, mode = 'bus') {
  const run = (SPEED[mode] || SPEED.bus) * RUN;
  const groups = new Map();
  for (const c of calls) {
    if (!c || !isFinite(c.time)) continue;
    const key = c.journeyId || `${c.destName}|${c.stopId || c.stopRef}|${Math.round(c.time / 30000)}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(c);
  }
  const stopOf = (c) => (c.stopId && model.byId.get(c.stopId)) || matchStop(model, c.stopRef, c.stopName);
  const out = [];
  for (const [id, list] of groups) {
    list.sort((a, b) => a.time - b.time);
    const call = list.find((c) => c.time >= now - 20000);
    if (!call || call.time - now > MAX_AHEAD) continue;
    const stop = stopOf(call);
    if (!stop) continue;
    let dest = matchStop(model, call.destRef, call.destName);
    if (!dest) {
      const ls = stopOf(list[list.length - 1]);
      if (ls && ls !== stop) dest = ls;
    }
    const v = { id, destName: call.destName || (dest && dest.name) || '', eta: call.time, atStop: !!call.atStop, stop, speed: run, path: null, knots: [], along: [] };
    if (model.graph && dest && stop.node >= 0 && dest.node >= 0) {
      const tree = treeFor(model, dest.node);
      if (isFinite(tree.d[stop.node])) {
        v.path = pathThrough(model.graph, tree, stop.node, Math.min(30000, (run * MAX_AHEAD) / 1000 + 2000), 30000);
      }
    }
    if (v.path) {
      v.along = stopsAlong(model, v.path);
      const at = new Map(v.along.map((a) => [a.stop, a.s]));
      for (const c of list) {
        const st = stopOf(c);
        const sv = st === stop ? v.path.s0 : at.get(st);
        if (sv === undefined) continue;
        const prev = v.knots[v.knots.length - 1];
        if (prev && (sv <= prev.s + 1 || c.time <= prev.t)) continue; // incohérent ou doublon
        v.knots.push({ t: c.time, s: sv, atStop: !!c.atStop });
      }
      if (!v.knots.length) v.knots.push({ t: call.time, s: v.path.s0, atStop: v.atStop });
      // Vitesse réelle de la course si on connaît plusieurs passages.
      const k0 = v.knots[0], k1 = v.knots[v.knots.length - 1];
      const moving = (k1.t - k0.t) / 1000 - DWELL * (v.knots.length - 1);
      if (v.knots.length > 1 && moving > 30) v.speed = Math.max(0.4 * run, Math.min(2.5 * run, (k1.s - k0.s) / moving));
    }
    v.pose = (t) => poseOf(v, t);
    v.poses = (t, offsets) => posesOf(v, t, offsets);
    out.push(v);
  }
  // Une même rame vue deux fois (identifiants différents selon l'arrêt) : on dédoublonne.
  out.sort((a, b) => a.eta - b.eta);
  const kept = [];
  for (const v of out) {
    const p = v.pose(now);
    if (!p) continue;
    const dup = kept.some((k) => k.destName === v.destName && dist(k._p, p.pos) < 120);
    if (dup) continue;
    v._p = p.pos;
    kept.push(v);
  }
  return kept;
}

/** Arrêts de la ligne situés sur le chemin du véhicule, avec leur abscisse (m). */
function stopsAlong(model, path) {
  const { pts, cum } = path;
  const kx = Math.cos((pts[0][1] * Math.PI) / 180) * 111320;
  const ky = 110540;
  const out = [];
  for (const st of model.stops) {
    let best = -1, bd = Infinity;
    for (let i = 0; i < pts.length; i++) {
      const dx = (pts[i][0] - st.lon) * kx;
      const dy = (pts[i][1] - st.lat) * ky;
      const d = dx * dx + dy * dy;
      if (d < bd) { bd = d; best = i; }
    }
    if (bd < 90 * 90) out.push({ stop: st, s: cum[best] });
  }
  out.sort((a, b) => a.s - b.s);
  return out.filter((a, i) => i === 0 || a.s - out[i - 1].s > 20);
}

/** Abscisse du véhicule à l'instant t (ms), ou null s'il ne doit plus être affiché. */
export function abscissaAt(v, t) {
  const K = v.knots;
  const n = K.findIndex((k) => k.t > t);
  if (n === -1) {
    // Tous les passages connus sont derrière lui.
    const last = K[K.length - 1];
    const since = (t - last.t) / 1000;
    if (since > HOLD) return null;
    if (since <= DWELL) return last.s;
    const nextStop = v.along.find((a) => a.s > last.s + 5);
    const limit = nextStop ? nextStop.s : v.path.cum[v.path.cum.length - 1];
    return Math.min(limit, last.s + v.speed * (since - DWELL));
  }
  const next = K[n];
  if (n === 0 && next.atStop) return next.s;
  if (n > 0) {
    // Entre deux passages connus : pause, puis arrivée à l'heure au suivant.
    const prev = K[n - 1];
    const leave = Math.min(prev.t + DWELL * 1000, next.t - 1000);
    if (t <= leave) return prev.s;
    return prev.s + ((next.s - prev.s) * (t - leave)) / (next.t - leave);
  }
  // Avant le premier passage connu : temps restant avant le prochain arrêt,
  // en remontant la ligne arrêt par arrêt.
  let remaining = (next.t - t) / 1000;
  let cur = next.s;
  const ups = v.along.filter((a) => a.s < next.s - 5).reverse();
  for (const a of ups) {
    const seg = (cur - a.s) / v.speed;
    if (remaining <= seg) return cur - remaining * v.speed;
    remaining -= seg;
    cur = a.s;
    if (remaining <= DWELL) return cur;
    remaining -= DWELL;
  }
  return Math.max(0, cur - remaining * v.speed);
}

function poseOf(v, t) {
  if (!v.path) {
    // Pas de tracé exploitable : on ne montre le véhicule qu'à l'approche de l'arrêt.
    const dt = (v.eta - t) / 1000;
    if (dt > 60 || dt < -HOLD) return null;
    return { pos: [v.stop.lon, v.stop.lat], bearing: 0 };
  }
  const s = abscissaAt(v, t);
  if (s === null) return null;
  const p = pointAt(v.path, s);
  return { pos: p.pos, bearing: p.bearing };
}

/** Points du tracé situés à `offsets` mètres devant (+) ou derrière (−) le centre du véhicule. */
function posesOf(v, t, offsets) {
  if (!v.path) {
    const p = poseOf(v, t);
    return p && offsets.map((o) => pointBeyond({ pts: [p.pos, [p.pos[0], p.pos[1] + 1e-5]], cum: [0, 1.11] }, o));
  }
  const s = abscissaAt(v, t);
  return s === null ? null : offsets.map((o) => pointBeyond(v.path, s + o));
}
