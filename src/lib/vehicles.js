// Estimation de la position des véhicules d'une ligne à partir des
// prochains passages temps réel (IDFM ne publie pas la position GPS).
import { buildGraph, nearestNode, shortestTree, pathThrough, pointAt, dist, norm, spread } from './geo.js';

/** Vitesse commerciale moyenne (m/s), arrêts compris. */
export const SPEED = { bus: 5.5, tram: 6, metro: 9, rer: 14, train: 16 };

const MAX_AHEAD = 20 * 60 * 1000; // on n'affiche pas un véhicule attendu dans plus de 20 min
const COAST = 45; // s : après son arrêt, un véhicule continue au plus 45 s sans nouvelle donnée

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
 * @param calls [{journeyId, stopId?, stopRef?, destRef?, destName?, time, atStop?}]
 * @returns véhicules avec une méthode pose(now) → {pos:[lon,lat], bearing} | null
 */
export function estimateVehicles(model, calls, now, mode = 'bus') {
  const speed = SPEED[mode] || SPEED.bus;
  const groups = new Map();
  for (const c of calls) {
    if (!c || !isFinite(c.time)) continue;
    const key = c.journeyId || `${c.destName}|${c.stopId || c.stopRef}|${Math.round(c.time / 30000)}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(c);
  }
  const out = [];
  for (const [id, list] of groups) {
    list.sort((a, b) => a.time - b.time);
    const call = list.find((c) => c.time >= now - 20000);
    if (!call || call.time - now > MAX_AHEAD) continue;
    const stop = (call.stopId && model.byId.get(call.stopId)) || matchStop(model, call.stopRef, call.stopName);
    if (!stop) continue;
    let dest = matchStop(model, call.destRef, call.destName);
    if (!dest) {
      const last = list[list.length - 1];
      const ls = (last.stopId && model.byId.get(last.stopId)) || matchStop(model, last.stopRef, last.stopName);
      if (ls && ls !== stop) dest = ls;
    }
    const v = { id, destName: call.destName || (dest && dest.name) || '', eta: call.time, atStop: !!call.atStop, stop, speed, path: null };
    if (model.graph && dest && stop.node >= 0 && dest.node >= 0) {
      const tree = treeFor(model, dest.node);
      if (isFinite(tree.d[stop.node])) {
        v.path = pathThrough(model.graph, tree, stop.node, Math.min(30000, (speed * MAX_AHEAD) / 1000), speed * COAST + 50);
      }
    }
    v.pose = (t) => poseOf(v, t);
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

function poseOf(v, t) {
  const dt = (v.eta - t) / 1000; // secondes avant l'arrêt
  if (!v.path) {
    // Pas de tracé exploitable : on ne montre le véhicule qu'à l'approche de l'arrêt.
    if (dt > 60 || dt < -COAST) return null;
    return { pos: [v.stop.lon, v.stop.lat], bearing: 0 };
  }
  let s;
  if (v.atStop) s = v.path.s0 + v.speed * Math.min(Math.max(0, -dt - 20), COAST); // à quai ~20 s puis repart
  else if (dt >= 0) s = v.path.s0 - v.speed * dt;
  else s = v.path.s0 + v.speed * Math.min(-dt, COAST);
  if (dt < -COAST * 2) return null;
  const p = pointAt(v.path, s);
  return { pos: p.pos, bearing: p.bearing };
}
