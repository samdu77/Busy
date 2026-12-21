// Où sont les véhicules ? Île-de-France Mobilités ne publie pas leur position GPS :
// on la déduit des heures de passage en temps réel.
//
// 1. Les passages sont rangés par direction, arrêt après arrêt le long du tracé.
// 2. Chaque véhicule est suivi d'arrêt en arrêt. À la RATP, l'identifiant de course change
//    à chaque arrêt : on ne s'y fie que s'il est cohérent, sinon on relie les heures entre elles.
// 3. Entre deux arrêts : accélération, vitesse de croisière, freinage ; pause à quai.
// 4. À chaque mise à jour, le véhicule affiché est recalé en douceur, sans faire marche arrière.
import {
  buildGraph, snapPoint, shortestTree, graphPath, measured, projectOn, pointAt, pointBeyond, dist, norm, spread,
} from './geo.js';

/**
 * Allure par mode : vitesse de croisière entre deux arrêts proches (m/s), vitesse maximale (m/s),
 * distance au-delà de laquelle on roule plus vite (m), temps perdu à chaque arrêt (s, pause comprise),
 * pause à quai (s), accélération (m/s²), présence visible au terminus avant le départ (s),
 * écart minimal possible entre deux véhicules (s), côté de circulation (1 = droite ; les RER
 * et les trains roulent à gauche).
 */
const MODES = {
  bus: { v: 7, top: 24, far: 600, lost: 24, dwell: 14, acc: 0.9, wait: 180, gap: 10, side: 1 },
  tram: { v: 9, top: 17, far: 700, lost: 34, dwell: 22, acc: 1, wait: 150, gap: 40, side: 1 },
  metro: { v: 13.5, top: 21, far: 1000, lost: 46, dwell: 24, acc: 1.1, wait: 90, gap: 50, side: 1 },
  rer: { v: 22, top: 36, far: 3000, lost: 75, dwell: 40, acc: 0.7, wait: 240, gap: 60, side: -1 },
  train: { v: 25, top: 42, far: 4000, lost: 90, dwell: 50, acc: 0.5, wait: 240, gap: 60, side: -1 },
};
const traits = (mode) => MODES[mode] || MODES.bus;
export const sideOf = (mode) => traits(mode).side;

const AFTER_END = 40_000; // ms : temps passé au terminus avant de disparaître
const GRACE = 75_000; // ms : un véhicule absent d'une mise à jour est gardé un moment
const STALE = 8 * 60_000; // ms : au-delà, sans nouvelles, on n'invente plus de position
const HORIZON = 45 * 60_000; // ms : passages plus lointains inutiles pour se situer maintenant

/** Vitesse de croisière habituelle sur `m` mètres sans arrêt : plus c'est long, plus on roule vite. */
const cruise = (t, m) => t.v + Math.max(0, t.top * 0.72 - t.v) * (1 - Math.exp(-Math.max(0, m - t.far) / 3000));

/** Temps normal entre deux passages (s), pause comprise, pour `m` mètres sans arrêt. */
export const legTime = (mode, m) => m / cruise(traits(mode), m) + traits(mode).lost;

/** Temps minimal pour parcourir `m` mètres, départ et arrivée arrêtés (s). */
const fastest = (t, m) => {
  const a = t.acc * 1.3;
  return m < (t.top * t.top) / a ? 2 * Math.sqrt(m / a) : m / t.top + t.top / a;
};

const digits = (ref) => {
  const m = /(\d+):?$/.exec(ref || '');
  return m ? m[1] : null;
};

const median = (a) => {
  if (!a.length) return NaN;
  const s = [...a].sort((x, y) => x - y);
  const h = s.length >> 1;
  return s.length % 2 ? s[h] : (s[h - 1] + s[h]) / 2;
};

/* ---------- Ligne ---------- */

/**
 * @param lines  polylignes du tracé ([[lon,lat],...][])
 * @param stops  [{id, name, lon, lat, pointIds: [], points?: [{id, lon, lat}]}] (points : quais de la ligne)
 */
export function buildLineModel(lines, stops) {
  const graph = lines.length ? buildGraph(lines) : null;
  const byId = new Map();
  const byNum = new Map();
  const byName = new Map();
  const quays = new Map(); // numéro → quai exact
  const place = (area, id, lon, lat) => {
    const nodes = graph ? snapPoint(graph, [lon, lat]) : [];
    return { id, area, name: area.name, lon, lat, nodes, node: nodes.length ? nodes[0] : -1 };
  };
  for (const s of stops) {
    byId.set(s.id, s);
    s.self = place(s, s.id, s.lon, s.lat); // l'arrêt dans son ensemble, tous quais confondus
    s.node = s.self.node;
    const n = digits(s.id);
    if (n) byNum.set(n, s);
    for (const p of s.pointIds || []) {
      const pn = digits(p);
      if (pn) byNum.set(pn, s);
    }
    for (const p of s.points || []) {
      const pn = digits(p.id);
      if (pn && (s.points.length > 1 || pn !== n)) quays.set(pn, place(s, p.id, p.lon, p.lat));
    }
    byName.set(norm(s.name), s);
  }
  return { graph, stops, byId, byNum, byName, quays, directions: new Map() };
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

/** Quai exact d'un passage, sinon l'arrêt dans son ensemble. */
function matchQuay(model, c) {
  const q = model.quays.get(digits(c.stopRef));
  if (q) return q;
  const area = (c.stopId && model.byId.get(c.stopId)) || matchStop(model, c.stopRef, c.stopName);
  return area && area.self;
}

/** Arrêts à interroger pour couvrir toute la ligne avec peu de requêtes. */
export function sampleStops(model, n, mustId) {
  const picked = spread(model.stops, n, (s) => [s.lon, s.lat]);
  const must = mustId && model.byId.get(mustId);
  if (must && !picked.includes(must)) picked[picked.length - 1] = must;
  return picked;
}

/* ---------- Appariement ---------- */

/**
 * Apparie deux listes triées en gardant leur ordre, au moindre coût.
 * @returns {[number, number][]} couples (i, j)
 */
export function align(n, m, match, skipA, skipB) {
  const w = m + 1;
  const cost = new Float64Array((n + 1) * w);
  const how = new Uint8Array((n + 1) * w);
  for (let i = 0; i <= n; i++) {
    for (let j = 0; j <= m; j++) {
      if (!i && !j) continue;
      let best = Infinity, h = 0;
      if (i && j) {
        const c = cost[(i - 1) * w + j - 1] + match(i - 1, j - 1);
        if (c < best) { best = c; h = 1; }
      }
      if (i) {
        const c = cost[(i - 1) * w + j] + skipA(i - 1);
        if (c < best) { best = c; h = 2; }
      }
      if (j) {
        const c = cost[i * w + j - 1] + skipB(j - 1);
        if (c < best) { best = c; h = 3; }
      }
      cost[i * w + j] = best;
      how[i * w + j] = h;
    }
  }
  const pairs = [];
  for (let i = n, j = m; i || j;) {
    const h = how[i * w + j];
    if (h === 1) pairs.push([--i, --j]);
    else if (h === 2) i--;
    else j--;
  }
  return pairs.reverse();
}

/**
 * Lisse les heures d'un véhicule : au plus près des heures annoncées (écart type `so`)
 * tout en respectant les temps de parcours habituels `gaps` (écart type `sl(gap)`).
 */
export function smoothTimes(z, gaps, so, sl) {
  const n = z.length;
  if (n < 2) return z.slice();
  // Moindres carrés : système tridiagonal, résolu par l'algorithme de Thomas.
  const base = z[0];
  const a = new Float64Array(n), b = new Float64Array(n), c = new Float64Array(n), d = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const wo = 1 / so(i) ** 2;
    b[i] = wo;
    d[i] = wo * (z[i] - base);
  }
  for (let i = 0; i < n - 1; i++) {
    const wl = 1 / sl(gaps[i]) ** 2;
    b[i] += wl; b[i + 1] += wl;
    c[i] -= wl; a[i + 1] -= wl;
    d[i] -= wl * gaps[i]; d[i + 1] += wl * gaps[i];
  }
  for (let i = 1; i < n; i++) {
    const m = a[i] / b[i - 1];
    b[i] -= m * c[i - 1];
    d[i] -= m * d[i - 1];
  }
  const x = new Array(n);
  x[n - 1] = d[n - 1] / b[n - 1];
  for (let i = n - 2; i >= 0; i--) x[i] = (d[i] - c[i] * x[i + 1]) / b[i];
  return x.map((v) => v + base);
}

/** Distance parcourue `u` secondes après le départ, pour `D` mètres en `T` secondes. */
export function motion(u, D, T, acc) {
  if (T <= 0 || u >= T) return D;
  if (u <= 0) return 0;
  const disc = acc * acc * T * T - 4 * acc * D;
  let a = acc, v, ta;
  if (disc <= 0) { a = (4 * D) / (T * T); v = (2 * D) / T; ta = T / 2; } // trajet très court : pas de palier
  else { v = (acc * T - Math.sqrt(disc)) / 2; ta = v / acc; }
  if (u < ta) return 0.5 * a * u * u;
  if (u < T - ta) return v * (u - ta / 2);
  return D - 0.5 * a * (T - u) ** 2;
}

/* ---------- Direction : ordre des arrêts et trajets vers un terminus ---------- */

class Direction {
  constructor(model, dest, mode) {
    this.model = model;
    this.dest = dest;
    this.mode = mode;
    this.tree = shortestTree(model.graph, dest.node);
    this.stops = new Set([dest]);
    this.next = new Map();
    this.prev = new Map();
    this.legs = new Map();
    this.routes = new Map();
    this.seen = new Map(); // tronçon → temps de parcours observé (s)
    this.fresh = new Set(); // arrêts présents dans la dernière mise à jour
    this.pace = 1; // lenteur de la ligne par rapport à l'allure normale du mode
  }

  /** Mètres restants jusqu'au terminus. */
  left(stop) { return this.tree.d[stop.node]; }

  leg(a, b) {
    const key = a.id + '|' + b.id;
    let l = this.legs.get(key);
    if (!l) {
      const { graph } = this.model;
      const straight = dist([a.lon, a.lat], [b.lon, b.lat]);
      const nodes = graphPath(graph, a.node, b.node, Math.max(3000, straight * 6)) || [a.node, b.node];
      let m = 0;
      for (let i = 1; i < nodes.length; i++) m += dist(graph.coords[nodes[i - 1]], graph.coords[nodes[i]]);
      l = { nodes, m };
      this.legs.set(key, l);
    }
    return l;
  }

  /** Temps attendu d'un passage au suivant (s) : allure du mode, corrigée par ce qu'on observe. */
  time(a, b) {
    const usual = legTime(this.mode, this.leg(a, b).m) * this.pace;
    const s = this.seen.get(a.id + '|' + b.id);
    return s ? usual + (s.t - usual) * (s.n / (s.n + 1)) : usual;
  }

  observe(a, b, t) {
    const key = a.id + '|' + b.id;
    const s = this.seen.get(key);
    if (!s) this.seen.set(key, { t, n: 1 });
    else { s.t += (t - s.t) / Math.min(6, s.n + 1); s.n = Math.min(6, s.n + 1); }
  }

  /** Ajoute les arrêts desservis. `served(x, y, z)` dit si y est bien desservi entre x et z. */
  learn(stops, served) {
    const added = stops.filter((s) => !this.stops.has(s) && isFinite(this.left(s)));
    if (!added.length) return;
    for (const s of added) this.stops.add(s);
    this.link(served);
    this.routes.clear();
  }

  link(served) {
    const { tree, dest } = this;
    const at = new Map();
    for (const s of this.stops) for (const n of s.nodes) at.set(n, [...(at.get(n) || []), s]);
    const next = new Map();
    for (const s of this.stops) {
      if (s === dest) continue;
      let u = s.node, nx = dest;
      while ((u = tree.next[u]) >= 0) {
        const c = (at.get(u) || []).filter((y) => y !== s && this.left(y) < this.left(s) - 1);
        if (c.length) { nx = c.reduce((a, b) => (this.left(b) > this.left(a) ? b : a)); break; }
      }
      next.set(s, nx);
    }
    // Arrêt à l'écart du chemin le plus court (gare routière, quai parallèle) :
    // on l'intercale s'il est desservi entre deux autres.
    const heads = () => {
      const fed = new Set(next.values());
      return [...next.keys()].filter((s) => !fed.has(s)).sort((a, b) => this.left(b) - this.left(a));
    };
    for (const y of heads()) {
      let best = null;
      for (const [x, z] of next) {
        if (x === y || z === y || this.left(x) <= this.left(y) || this.left(z) >= this.left(y)) continue;
        const direct = this.leg(x, z).m;
        const via = this.leg(x, y).m + this.leg(y, z).m;
        if (via > direct * 3.5 + 1200 || !served(x, y, z)) continue;
        if (!best || via - direct < best.extra) best = { x, z, extra: via - direct };
      }
      if (best) { next.set(best.x, y); next.set(y, best.z); }
    }
    this.next = next;
    this.prev = new Map();
    for (const [a, b] of next) this.prev.set(b, [...(this.prev.get(b) || []), a]);
  }

  /** Remonte jusqu'au premier arrêt de la branche qui mène à `stop`. */
  headOf(stop, hint) {
    const depth = (s) => (this.prev.get(s) || []).reduce((m, p) => Math.max(m, 1 + depth(p)), 0);
    let s = stop;
    for (;;) {
      const ups = this.prev.get(s) || [];
      if (!ups.length) return s;
      const known = hint && ups.find((p) => hint.at.has(p));
      s = known || (ups.length === 1 ? ups[0] : ups.reduce((a, b) => (depth(b) > depth(a) ? b : a)));
    }
  }

  /** Trajet complet depuis `head`, arrêt par arrêt jusqu'au terminus. */
  route(head) {
    let r = this.routes.get(head);
    if (r) return r;
    const { coords } = this.model.graph;
    const nodes = [head.node];
    const marks = [[head, 0]];
    for (let s = head; s !== this.dest;) {
      const n = this.next.get(s);
      nodes.push(...this.leg(s, n).nodes.slice(1));
      marks.push([n, nodes.length - 1]);
      s = n;
    }
    const path = measured(nodes.map((i) => coords[i]));
    r = { ...path, stops: marks.map(([stop, i]) => ({ stop, s: path.cum[i] })), at: new Map(marks.map(([stop, i]) => [stop, path.cum[i]])), end: path.cum[path.cum.length - 1] };
    this.routes.set(head, r);
    return r;
  }
}

function directionOf(model, dest, mode) {
  let d = model.directions.get(dest);
  if (!d) {
    d = new Direction(model, dest, mode);
    model.directions.set(dest, d);
  }
  return d;
}

/* ---------- Des passages aux véhicules ---------- */

/** Passages exploitables : arrêt et terminus connus, triés, sans course supprimée. */
function readPasses(model, calls, now, mode) {
  const { dwell } = traits(mode);
  const out = [];
  for (const c of calls) {
    if (!c || c.cancelled || !isFinite(c.time) || c.time - now > HORIZON || c.time < now - 5 * 60_000) continue;
    const end = matchStop(model, c.destRef, c.destName);
    let stop = matchQuay(model, c);
    if (!stop || !end || stop.node < 0 || end.node < 0) continue;
    const dest = end.self;
    if (stop.area === end) stop = dest; // au terminus, le quai importe peu
    const known = isFinite(c.arrival) && c.time - c.arrival >= 5000;
    // Une seule heure donnée (RATP) : elle tombe pendant l'arrêt, peu après l'arrivée.
    const arr = known ? c.arrival : c.time - dwell * 400;
    const dep = known ? c.time : c.time + dwell * 600;
    const origin = c.originRef || c.originName ? matchStop(model, c.originRef, c.originName) : null;
    out.push({ stop, dest, origin, id: c.journeyId || '', t: known ? c.arrival : c.time, arr, dep, sure: !!(c.atStop || c.approach), atStop: !!c.atStop });
  }
  return out.sort((a, b) => a.t - b.t);
}

/**
 * Les identifiants de course suivent-ils vraiment un véhicule d'un arrêt à l'autre ?
 * Mesuré sur de vraies réponses : RER, 0 % d'enchaînements absurdes et 92 % des arrêts présents ;
 * bus RATP, environ 40 % et 40 %.
 */
function idEvidence(groups) {
  const sum = { ok: 0, bad: 0, have: 0, span: 0 };
  for (const [dir, passes] of groups) {
    const stops = [...new Set(passes.map((p) => p.stop))].sort((a, b) => dir.left(b) - dir.left(a));
    const rank = new Map(stops.map((s, i) => [s, i]));
    for (const list of groupById(dir, passes.filter((p) => p.id))) {
      if (list.length < 2) continue;
      sum.have += list.length;
      sum.span += rank.get(list[list.length - 1].stop) - rank.get(list[0].stop) + 1;
      for (let i = 1; i < list.length; i++) {
        const usual = legTime(dir.mode, dir.left(list[i - 1].stop) - dir.left(list[i].stop));
        const took = (list[i].t - list[i - 1].t) / 1000;
        if (took < Math.min(-45, usual * 0.25 - 60) || took > usual * 5 + 300) sum.bad++;
        else sum.ok++;
      }
    }
  }
  return sum;
}

/** Relie les passages d'arrêt en arrêt : chaque chaîne obtenue est un véhicule. */
function chainPasses(dir, passes, now) {
  const at = new Map();
  for (const p of passes) at.set(p.stop, [...(at.get(p.stop) || []), p]);
  for (const list of at.values()) list.sort((a, b) => a.t - b.t);
  /** Arrêts en amont qui ont des horaires (on saute ceux qui n'en ont pas en ce moment). */
  const feeders = (stop) => (dir.prev.get(stop) || []).flatMap((a) => (at.has(a) ? [a] : feeders(a)));
  const order = [...at.keys()].sort((a, b) => dir.left(b) - dir.left(a));
  const between = (a, b) => { // plusieurs tronçons si des arrêts sans horaires les séparent
    let t = 0;
    for (let s = a; s !== b;) { const n = dir.next.get(s); if (!n) return t; t += dir.time(s, n); s = n; }
    return t;
  };

  const match = () => {
    for (const p of passes) { p.from = null; p.to = null; p.late = false; }
    const ratios = [];
    for (const b of order) {
      const ups = feeders(b);
      if (!ups.length) continue;
      const Q = at.get(b);
      const P = ups.flatMap((a) => { const tau = between(a, b); return at.get(a).map((p) => ({ p, tau, eta: p.t + tau * 1000 })); }).sort((x, y) => x.eta - y.eta);
      const tau = Math.max(...P.map((x) => x.tau));
      const passed = now + (tau * 1.6 + 60) * 1000; // attendu avant : il a déjà quitté l'arrêt d'avant
      const lastQ = Q[Q.length - 1].t;
      const pairs = align(P.length, Q.length, (i, j) => {
        const e = Math.abs(Q[j].t - P[i].eta) / 1000;
        return e > 90 + P[i].tau * 1.3 || Q[j].t < P[i].p.t - 25_000 ? Infinity : e;
      }, (i) => (P[i].eta > lastQ ? 4 + 146 * Math.exp((lastQ - P[i].eta) / 60_000) : 150), (j) => (Q[j].t <= passed ? 8 : 150));
      const linked = new Set();
      for (const [i, j] of pairs) {
        P[i].p.to = Q[j];
        Q[j].from = P[i].p;
        linked.add(j);
        const took = (Q[j].t - P[i].p.t) / 1000;
        if (took > 5) ratios.push([took / P[i].tau, P[i].p.stop, b, took]);
      }
      // Annoncé dans longtemps mais absent en amont : pas encore en route, ou un horaire manque.
      Q.forEach((q, j) => { if (!linked.has(j) && q.t > passed) q.late = true; });
    }
    return ratios;
  };

  // L'allure réelle de la ligne se lit dans les horaires : on ajuste, puis on relie de nouveau.
  let ratios = match();
  for (let k = 0; k < 2 && ratios.length > 3; k++) {
    const r = median(ratios.map((x) => x[0]));
    if (Math.abs(r - 1) < 0.08) break;
    dir.pace = Math.max(0.5, Math.min(3, dir.pace * r));
    ratios = match();
  }
  for (const [, a, b, took] of ratios) if (dir.next.get(a) === b) dir.observe(a, b, took);

  const chains = [];
  for (const p of passes) {
    if (p.from) continue;
    const chain = [];
    for (let q = p; q; q = q.to) chain.push(q);
    chains.push(chain);
  }
  return chains;
}

/** Courses aux identifiants fiables : une course = un véhicule. */
function groupById(dir, passes) {
  const byId = new Map();
  for (const p of passes) {
    const key = p.id || p; // sans identifiant : un véhicule à part
    byId.set(key, [...(byId.get(key) || []), p]);
  }
  return [...byId.values()].map((list) => {
    list.sort((a, b) => dir.left(b.stop) - dir.left(a.stop));
    return list.filter((p, i) => !i || p.stop !== list[i - 1].stop);
  });
}

/* ---------- Véhicule ---------- */

class Vehicle {
  constructor(id, dir) {
    this.id = id;
    this.dir = dir;
    this.mode = traits(dir.mode);
    this.destName = dir.dest.name;
    this.knots = [];
    this.route = null;
    this.seenAt = 0;
    this.updates = 0;
    this.shown = null; // abscisse affichée (m)
    this.last = null; // abscisse estimée à la dernière image
    this.tick = 0; // heure de la dernière image
    this.born = 0; // heure à laquelle il est apparu à l'écran
  }

  /**
   * Prend en compte de nouveaux horaires.
   * @param chain    passages à venir, du prochain au dernier connu
   * @param rounded  heures arrondies à la minute
   * @param gaps     arrêts dont on n'a pas demandé les horaires, à intercaler
   */
  plan(chain, now, rounded, gaps) {
    const { dir } = this;
    const { dwell } = this.mode;
    const old = { route: this.route, knots: this.knots };
    const route = dir.route(dir.headOf(chain[0].stop, old.route));
    chain = chain.filter((p) => route.at.has(p.stop));
    if (!chain.length) return false;
    const T = (a, b) => dir.time(a, b);
    const ride = (a, b) => Math.max(fastest(this.mode, dir.leg(a, b).m), T(a, b) - dwell); // départ → arrivée

    // Heures lissées : les arrondis et les petites incohérences se compensent.
    const usual = chain.slice(1).map((p, i) => this.span(route, chain[i].stop, p.stop));
    const x = smoothTimes(chain.map((p) => p.t / 1000), usual, (i) => (chain[i].sure ? 5 : rounded ? 18 : 10), (g) => (rounded ? 8 + g * 0.12 : 15 + g * 0.5));
    // Et d'une mise à jour à l'autre : on ne suit qu'en partie les petites variations.
    const before = new Map(old.knots.filter((k) => !k.guess && k.t).map((k) => [k.stop, k.t]));
    chain.forEach((p, i) => {
      const was = before.get(p.stop);
      if (was === undefined) return;
      const delta = x[i] - was / 1000;
      const trust = p.sure ? 1 : Math.min(1, (rounded ? 0.3 : 0.6) + Math.max(0, Math.abs(delta) - 20) / 60);
      x[i] = was / 1000 + delta * trust;
    });
    const K = [];
    chain.forEach((p, i) => {
      const shift = x[i] * 1000 - p.t;
      const k = { stop: p.stop, s: route.at.get(p.stop), t: x[i] * 1000, arr: p.arr + shift, dep: p.dep + shift };
      const last = K[K.length - 1];
      if (last) {
        // Trop court pour être vrai : on rogne la pause, puis on retarde un peu l'arrivée.
        const need = fastest(this.mode, k.s - last.s) * 1000;
        if (k.arr - last.dep < need) last.dep = Math.max(last.arr + 3000, k.arr - need);
        if (k.arr - last.dep < need) { k.arr = last.dep + need; k.dep = Math.max(k.dep, k.arr + 3000); }
      }
      if (p.stop === dir.dest) k.dep = k.arr;
      K.push(k);
    });

    const first = K[0];
    if (chain[0].atStop) { first.arr = Math.min(first.arr, now - 1000); first.dep = Math.max(first.dep, now + 4000); }

    // En amont : ce qu'on savait déjà, sinon le temps de parcours habituel. Un arrêt qui
    // n'annonce plus ce véhicule est derrière lui, même si on l'y attendait un peu plus tard.
    const i0 = route.stops.findIndex((e) => e.stop === first.stop);
    const past = old.knots.filter((k) => route.at.has(k.stop) && route.at.get(k.stop) < first.s - 5 && (k.dep <= now || dir.fresh.has(k.stop)));
    // Attendu dans longtemps : il part d'ici, ou c'est un train direct qui vient de loin.
    const wait = (first.arr - now) / 1000;
    const distant = i0 > 0 && !past.length && dir.fresh.has(route.stops[i0 - 1].stop) && wait > T(route.stops[i0 - 1].stop, first.stop) * 1.6 + 60;
    const from = chain[0].origin; // gare d'origine annoncée
    const direct = distant && from && from !== first.stop.area && (dir.mode === 'rer' || dir.mode === 'train');
    const starts = i0 === 0 || from === first.stop.area; // terminus de départ
    if (starts || (distant && !direct)) {
      first.origin = true;
      first.unsure = !starts; // départ en cours de ligne supposé : on ne le montre qu'une fois parti
    } else if (direct) {
      const s0 = (route.stops.find((e) => e.stop.area === from) || route.stops[0]).s;
      K.unshift({ stop: null, s: Math.max(s0, first.s - wait * this.mode.v * 0.8), arr: now, dep: now, guess: true });
    } else if (past.length) {
      for (const k of past.slice(-3).reverse()) {
        const s = route.at.get(k.stop);
        const dep = Math.min(k.dep, now, K[0].arr - fastest(this.mode, K[0].s - s) * 1000);
        K.unshift({ ...k, s, dep, arr: Math.min(k.arr, dep - 1000) });
      }
    } else {
      let i = i0, t = first.arr;
      while (i > 0) {
        const a = route.stops[i - 1], b = route.stops[i];
        t -= ride(a.stop, b.stop) * 1000;
        const told = dir.fresh.has(a.stop); // cet arrêt a des horaires, et ce véhicule n'y figure plus
        const dep = told ? Math.min(t, now - 1000) : t;
        K.unshift({ stop: a.stop, s: a.s, arr: dep - dwell * 1000, dep, guess: true });
        i--;
        if (dep <= now) break;
        t = dep - dwell * 1000;
      }
      if (i === 0 && K[0].dep > now) K[0].origin = true;
    }

    // En aval du dernier horaire connu : on prolonge jusqu'au terminus à l'allure habituelle.
    for (let i = route.stops.findIndex((e) => e.stop === K[K.length - 1].stop); i < route.stops.length - 1; i++) {
      const a = route.stops[i], b = route.stops[i + 1];
      const arr = K[K.length - 1].dep + ride(a.stop, b.stop) * 1000;
      K.push({ stop: b.stop, s: b.s, arr, dep: b.stop === dir.dest ? arr : arr + dwell * 1000, guess: true });
    }

    this.knots = gaps ? this.fill(K, route, gaps) : K;
    this.settle();
    this.follow(route, now);
    this.updates++;
    this.seenAt = now;
    return true;
  }

  /** Passe aux nouveaux horaires en gardant la place du véhicule affiché : l'écart sera rattrapé en douceur. */
  follow(route, now) {
    const old = this.route;
    this.route = route;
    if (this.shown !== null && old && old !== route) {
      const p = projectOn(route, pointAt(old, this.shown).pos, this.abscissa(now) ?? this.shown);
      this.shown = p.off < 150 ? p.s : null;
    }
    this.last = this.tick ? this.abscissa(this.tick) : null;
  }

  /** Reprend les horaires d'un véhicule qui est en fait le même. */
  adopt(other, now) {
    this.knots = other.knots;
    this.seenAt = other.seenAt;
    this.updates++;
    this.follow(other.route, now);
  }

  /** Temps habituel entre deux arrêts du trajet, pas forcément voisins (s). */
  span(route, a, b) {
    let t = 0;
    const i = route.stops.findIndex((x) => x.stop === a);
    for (let k = i; k < route.stops.length - 1 && route.stops[k].stop !== b; k++) t += this.dir.time(route.stops[k].stop, route.stops[k + 1].stop);
    return t;
  }

  /** Arrêts intermédiaires sans horaires : une pause estimée à chacun. */
  fill(K, route, gaps) {
    const out = [K[0]];
    for (let i = 1; i < K.length; i++) {
      const a = K[i - 1], b = K[i];
      const mid = gaps(route).filter((g) => g.s > a.s + 80 && g.s < b.s - 80);
      const T = b.arr - a.dep, pause = Math.min(this.mode.dwell * 1000, (T * 0.4) / (mid.length || 1));
      let moved = 0, s = a.s;
      for (const g of mid) {
        moved += ((g.s - s) / (b.s - a.s)) * (T - pause * mid.length);
        s = g.s;
        const arr = a.dep + moved;
        out.push({ stop: g.stop, s: g.s, arr, dep: arr + pause, guess: true });
        moved += pause;
      }
      out.push(b);
    }
    return out;
  }

  /** Un trajet anormalement long est une attente à quai plutôt qu'une marche au ralenti. */
  settle() {
    const K = this.knots;
    for (let i = 0; i < K.length - 1; i++) {
      const m = K[i + 1].s - K[i].s;
      const usual = (m / cruise(this.mode, m) + 15) * 1000;
      const slow = usual * 2.2 + 20_000;
      const T = K[i + 1].arr - K[i].dep;
      if (T > slow && !K[i].guess) K[i].dep = K[i + 1].arr - slow;
    }
  }

  /** Abscisse sur le trajet à l'instant t (ms), ou null s'il n'est pas (ou plus) en ligne. */
  abscissa(t) {
    const K = this.knots;
    if (!K.length || t - this.seenAt > STALE) return null;
    if (t < K[0].arr || (K[0].origin && t < K[0].dep)) {
      return !K[0].origin || t >= K[0].dep - (K[0].unsure ? 0 : this.mode.wait * 1000) ? K[0].s : null;
    }
    let i = K.length - 1;
    while (i > 0 && K[i].arr > t) i--;
    const k = K[i];
    if (i === K.length - 1) return t <= k.dep + AFTER_END ? k.s : null;
    if (t <= k.dep) return k.s;
    return k.s + motion((t - k.dep) / 1000, K[i + 1].s - k.s, (K[i + 1].arr - k.dep) / 1000, this.mode.acc);
  }

  /** Prochain arrêt et heure d'arrivée. */
  nextStop(t) {
    const k = this.knots.find((x) => x.dep > t);
    return k ? { stop: k.stop, time: k.arr } : null;
  }

  /**
   * Abscisse à afficher : rejoint la position estimée sans à-coup.
   * En avance, le véhicule ralentit puis attend ; il ne recule que pour une grosse correction.
   */
  show(t) {
    const target = this.abscissa(t);
    const dt = (t - this.tick) / 1000;
    const moved = this.last !== null && target !== null ? Math.max(0, target - this.last) : 0;
    this.tick = t;
    this.last = target;
    if (target === null) {
      const k = this.knots[0];
      if (this.shown !== null && k && k.origin && t < k.dep && this.shown < k.s + 5) return k.s; // départ retardé : il reste à quai
      this.shown = null;
      return null;
    }
    const gap = target - moved - this.shown;
    const far = this.mode.v * 70; // au-delà, on revient en arrière plutôt que d'attendre
    if (this.shown === null || Math.abs(gap) > far * 1.5) this.born = t; // nouveau, ou trop loin pour glisser : il réapparaît
    if (this.shown === null || Math.abs(gap) > far * 1.5 || dt > 3 || dt < 0) return (this.shown = target);
    if (gap >= 0) this.shown += moved + gap * (1 - Math.exp(-dt / 2.2));
    else if (gap > -far) this.shown += moved * Math.max(0, 1 + gap / 80);
    else this.shown += moved + gap * (1 - Math.exp(-dt / 3));
    return this.shown;
  }

  /** Entre quels arrêts se trouve-t-il ? `part` : 0 à l'arrêt quitté, 1 au suivant. */
  between(t) {
    const s = this.shown ?? this.abscissa(t);
    const S = this.route ? this.route.stops : [];
    if (s === null || S.length < 2) return null;
    let i = 0;
    while (i < S.length - 2 && S[i + 1].s <= s) i++;
    const a = S[i], b = S[i + 1];
    return { from: a.stop, to: b.stop, part: Math.max(0, Math.min(1, (s - a.s) / (b.s - a.s || 1))) };
  }

  /** Points du trajet à `offsets` mètres devant (+) ou derrière (−) l'abscisse `s`. */
  place(s, offsets) { return offsets.map((o) => pointBeyond(this.route, s + o)); }

  pose(t) {
    const s = this.abscissa(t);
    if (s === null) return null;
    const { pos, bearing } = pointAt(this.route, s);
    return { pos, bearing };
  }
}

/* ---------- Flotte d'une ligne, suivie d'une mise à jour à l'autre ---------- */

export class Fleet {
  constructor(model, mode) {
    this.model = model;
    this.mode = mode;
    this.vehicles = [];
    this.count = 0;
    this.proof = { ok: 0, bad: 0, have: 0, span: 0 };
    this.trusted = false;
  }

  /** Peut-on se fier aux identifiants ? On accumule les indices : une seule réponse peut tromper. */
  judge(groups) {
    const { proof } = this;
    const now = idEvidence(groups);
    for (const k of Object.keys(proof)) proof[k] = proof[k] * 0.8 + now[k];
    const n = proof.ok + proof.bad;
    if (n >= 3) this.trusted = proof.bad < n * 0.1 && proof.have > proof.span * 0.65;
    return this.trusted;
  }

  /**
   * @param calls  passages : [{journeyId, stopId?, stopRef?, destRef?, destName?, time, arrival?, atStop?, approach?}]
   * @param asked  arrêts interrogés (Set d'identifiants) si on n'a pas les horaires de toute la ligne
   */
  update(calls, now, asked = null) {
    const { model, mode } = this;
    if (!model.graph) return [];
    const passes = readPasses(model, calls, now, mode);
    const groups = new Map();
    for (const p of passes) {
      const dir = directionOf(model, p.dest, mode);
      if (!isFinite(dir.left(p.stop))) continue;
      groups.set(dir, [...(groups.get(dir) || []), p]);
    }
    const trusted = this.judge(groups);
    const rounded = passes.length > 5 && passes.every((p) => p.t % 60_000 === 0);
    const gaps = asked && ((route) => this.unasked(route, asked));
    const kept = new Set();
    for (const [dir, list] of groups) {
      dir.learn([...new Set(list.map((p) => p.stop))], served(list, trusted));
      dir.fresh = new Set(list.map((p) => p.stop));
      // Un véhicule qu'on ne sait pas encore relier à l'amont attendra la prochaine mise à jour.
      const chains = trusted ? groupById(dir, list) : chainPasses(dir, list, now).filter((c) => !c[0].late);
      const owners = this.recognize(dir, chains, trusted, now);
      chains.forEach((chain, i) => {
        const v = owners[i] || new Vehicle(trusted ? chain[0].id || `v${++this.count}` : `v${++this.count}`, dir);
        if (v.plan(chain, now, rounded, gaps)) kept.add(v);
      });
      this.oneAtOrigin(dir, kept, now);
    }
    if (!trusted) this.reunite(kept, now);
    // Absent de cette mise à jour : il finit son trajet s'il arrive au terminus, sinon on patiente un peu.
    for (const v of this.vehicles) {
      if (kept.has(v)) continue;
      const end = v.knots.length ? v.knots[v.knots.length - 1].arr : 0;
      if (now - v.seenAt < GRACE || end - now < 150_000) kept.add(v);
    }
    if (!trusted) this.dropTwins(kept, now);
    this.vehicles = [...kept].filter((v) => v.knots.length && v.knots[v.knots.length - 1].dep + AFTER_END > now);
    return this.vehicles;
  }

  /** Véhicules visibles à l'instant t. */
  visible(t) { return this.vehicles.filter((v) => v.abscissa(t) !== null); }

  /** Retrouve les véhicules déjà suivis, pour qu'ils poursuivent leur route au lieu de réapparaître. */
  recognize(dir, chains, trusted, now) {
    const known = this.vehicles.filter((v) => v.dir === dir);
    if (trusted) return chains.map((c) => known.find((v) => v.id === c[0].id) || null);
    // Heures d'un même arrêt, avant et maintenant : l'écart d'un véhicule avec lui-même est faible.
    const lag = (v, c) => {
      const d = [];
      for (const p of c.slice(0, 8)) {
        const k = v.knots.find((x) => x.stop === p.stop);
        if (k) d.push((p.arr - k.arr) / 1000);
      }
      return d.length ? median(d) : Infinity;
    };
    const rank = (stop, t) => t + this.toEnd(dir, stop) * 1000; // heure d'arrivée au terminus
    const A = known.map((v) => { const n = v.nextStop(now) || { stop: dir.dest, time: v.knots[v.knots.length - 1].arr }; return { v, r: rank(n.stop, n.time) }; }).sort((x, y) => x.r - y.r);
    const B = chains.map((c, i) => ({ c, i, r: rank(c[0].stop, c[0].arr) })).sort((x, y) => x.r - y.r);
    const out = new Array(chains.length).fill(null);
    const pairs = align(A.length, B.length, (i, j) => { const e = Math.abs(lag(A[i].v, B[j].c)); return e > 420 ? Infinity : e; }, (i) => (A[i].v.shown === null ? 20 : 130), () => 130);
    for (const [i, j] of pairs) out[B[j].i] = A[i].v;
    return out;
  }

  toEnd(dir, stop) {
    let t = 0;
    for (let s = stop; s && s !== dir.dest;) { const n = dir.next.get(s); if (!n) break; t += dir.time(s, n); s = n; }
    return t;
  }

  /** Au terminus de départ, seul le prochain véhicule à partir est montré. */
  oneAtOrigin(dir, kept, now) {
    const waiting = [...kept].filter((v) => v.dir === dir && v.knots[0].origin && v.knots[0].dep > now).sort((a, b) => a.knots[0].dep - b.knots[0].dep);
    const seen = new Set();
    for (const v of waiting) {
      if (seen.has(v.knots[0].stop)) kept.delete(v);
      seen.add(v.knots[0].stop);
    }
  }

  /** Un véhicule disparaît, un autre apparaît au même endroit : c'est le même. */
  reunite(kept, now) {
    const lost = this.vehicles.filter((v) => !kept.has(v) && v.abscissa(now) !== null);
    for (const v of [...kept]) {
      if (v.shown !== null || v.abscissa(now) === null || v.knots[0].origin) continue; // déjà affiché, ou part du terminus
      const left = (w) => w.route.end - w.abscissa(now);
      const near = lost.filter((w) => w.dir === v.dir).map((w) => [Math.abs(left(w) - left(v)), w]).sort((a, b) => a[0] - b[0])[0];
      if (!near || near[0] > traits(this.mode).v * 90) continue;
      near[1].adopt(v, now);
      lost.splice(lost.indexOf(near[1]), 1);
      kept.delete(v);
      kept.add(near[1]);
    }
  }

  /**
   * Deux métros à moins d'une minute l'un de l'autre, c'est impossible : c'est la même rame
   * vue deux fois.
   */
  dropTwins(kept, now) {
    const { gap } = traits(this.mode);
    const ahead = (v) => v.knots.filter((k) => k.arr > now).slice(0, 4);
    const rank = (v) => (v.seenAt === now ? 100 : 0) + v.knots.filter((k) => !k.guess).length;
    const list = [...kept].filter((v) => v.abscissa(now) !== null && !(v.knots[0].origin && v.knots[0].dep > now)).sort((a, b) => rank(b) - rank(a));
    const solid = [];
    for (const v of list) {
      const twin = solid.find((w) => {
        if (w.dir !== v.dir) return false;
        const d = [];
        for (const k of ahead(v)) { const o = w.knots.find((x) => x.stop === k.stop); if (o) d.push(Math.abs(o.arr - k.arr) / 1000); }
        return d.length > 0 && median(d) < gap;
      });
      if (!twin) { solid.push(v); continue; }
      // Le plus ancien des deux garde sa place à l'écran, avec les horaires les plus complets.
      const seen = (w) => (w.shown === null ? 0 : 1000) + w.updates;
      if (seen(v) > seen(twin)) {
        v.adopt(twin, now);
        solid[solid.indexOf(twin)] = v;
        kept.delete(twin);
      } else kept.delete(v);
    }
  }

  /** Arrêts du trajet dont on n'a pas demandé les horaires. */
  unasked(route, asked) {
    if (route.asked !== asked) {
      const served = new Set(route.stops.map((e) => e.stop.area));
      route.asked = asked;
      route.unasked = this.model.stops
        .filter((area) => !served.has(area) && !asked.has(area.id))
        .map((area) => ({ stop: area.self, ...projectOn(route, [area.lon, area.lat]) }))
        .filter((p) => p.off < 60)
        .sort((a, b) => a.s - b.s);
    }
    return route.unasked;
  }
}

/** Vérifie dans les horaires qu'un arrêt est bien desservi entre deux autres. */
function served(passes, trusted) {
  return (x, y, z) => {
    const of = (s) => passes.filter((p) => p.stop === s);
    const X = of(x), Y = of(y), Z = of(z);
    if (!Y.length) return false;
    if (trusted) return X.some((a) => Y.some((b) => a.id === b.id && b.t >= a.t - 30_000)) || Y.some((b) => Z.some((c) => b.id === c.id && c.t >= b.t - 30_000));
    if (!X.length || !Z.length) return true;
    // Chaque véhicule qui passe en x puis en z passe en y entre les deux.
    let ok = 0, all = 0;
    for (const a of X) {
      const c = Z.find((q) => q.t >= a.t - 20_000);
      if (!c) continue;
      all++;
      if (Y.some((b) => b.t >= a.t - 30_000 && b.t <= c.t + 30_000)) ok++;
    }
    return !all || ok >= all * 0.5;
  };
}

/** Estimation ponctuelle, sans suivi d'une mise à jour à l'autre. */
export function estimateVehicles(model, calls, now, mode = 'bus', asked = null) {
  return new Fleet(model, mode).update(calls, now, asked);
}
