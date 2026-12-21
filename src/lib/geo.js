// Géométrie : distances, graphe du tracé d'une ligne, chemins.
const R = 6371008.8;
const rad = (d) => (d * Math.PI) / 180;

export function dist(a, b) {
  const dLat = rad(b[1] - a[1]);
  const dLon = rad(b[0] - a[0]);
  const la = rad(a[1]);
  const lb = rad(b[1]);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(la) * Math.cos(lb) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

export function bearing(a, b) {
  const la = rad(a[1]);
  const lb = rad(b[1]);
  const dLon = rad(b[0] - a[0]);
  const y = Math.sin(dLon) * Math.cos(lb);
  const x = Math.cos(la) * Math.sin(lb) - Math.sin(la) * Math.cos(lb) * Math.cos(dLon);
  return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
}

export function lerp(a, b, t) {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
}

export function bbox(coordsList) {
  let w = Infinity, s = Infinity, e = -Infinity, n = -Infinity;
  for (const c of coordsList) {
    if (c[0] < w) w = c[0];
    if (c[0] > e) e = c[0];
    if (c[1] < s) s = c[1];
    if (c[1] > n) n = c[1];
  }
  return [w, s, e, n];
}

/** Transforme n'importe quelle géométrie GeoJSON en liste de polylignes. */
export function toLines(geom) {
  if (!geom) return [];
  if (geom.type === 'Feature') return toLines(geom.geometry);
  if (geom.type === 'FeatureCollection') return geom.features.flatMap(toLines);
  if (geom.type === 'GeometryCollection') return geom.geometries.flatMap(toLines);
  const clean = (l) => l.filter((c) => Array.isArray(c) && isFinite(c[0]) && isFinite(c[1])).map((c) => [+c[0], +c[1]]);
  if (geom.type === 'LineString') return [clean(geom.coordinates)].filter((l) => l.length > 1);
  if (geom.type === 'MultiLineString') return geom.coordinates.map(clean).filter((l) => l.length > 1);
  return [];
}

class Heap {
  constructor() { this.k = []; this.v = []; }
  get size() { return this.k.length; }
  push(key, val) {
    const k = this.k, v = this.v;
    let i = k.length;
    k.push(key); v.push(val);
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (k[p] <= key) break;
      k[i] = k[p]; v[i] = v[p]; i = p;
    }
    k[i] = key; v[i] = val;
  }
  pop() {
    const k = this.k, v = this.v;
    const top = [k[0], v[0]];
    const lk = k.pop(), lv = v.pop();
    const n = k.length;
    if (n) {
      let i = 0;
      for (;;) {
        let c = 2 * i + 1;
        if (c >= n) break;
        if (c + 1 < n && k[c + 1] < k[c]) c++;
        if (k[c] >= lk) break;
        k[i] = k[c]; v[i] = v[c]; i = c;
      }
      k[i] = lk; v[i] = lv;
    }
    return top;
  }
}

const DENSIFY = 60; // m : pas maximal entre deux nœuds
const STITCH = 60; // m : raccord des bouts de tracés disjoints
const AGAINST = 1.12; // surcoût pour parcourir un tracé à contresens (rues à sens unique)
const SNAP = 60; // m : écart maximal entre un arrêt et les tracés qui le desservent

/** Relie deux nœuds. `ca` et `cb` : coût du trajet a → b et b → a (la longueur, à peu de chose près). */
function link(graph, a, b, w, ca, cb) {
  if (a === b) return;
  const { adj } = graph;
  const known = adj[a].find((e) => e.to === b);
  if (known) {
    // Tracé dessiné dans les deux sens : aucun des deux n'est pénalisé.
    const back = adj[b].find((e) => e.to === a);
    known.c = back.rc = Math.min(known.c, ca);
    known.rc = back.c = Math.min(known.rc, cb);
    return;
  }
  adj[a].push({ to: b, w, c: ca, rc: cb });
  adj[b].push({ to: a, w, c: cb, rc: ca });
}

/**
 * Construit un graphe à partir des polylignes du tracé. Chaque tronçon se parcourt dans
 * les deux sens, avec une préférence pour le sens dans lequel il est dessiné.
 */
export function buildGraph(lines) {
  const graph = { coords: [], adj: [], segs: [] };
  const { coords, adj, segs } = graph;
  const index = new Map();
  const drawn = new Map(); // tronçon → polylignes qui l'empruntent
  const owner = [];
  const node = (c, lineId) => {
    const key = c[0].toFixed(5) + ',' + c[1].toFixed(5);
    let i = index.get(key);
    if (i === undefined) {
      i = coords.length;
      index.set(key, i);
      coords.push(c);
      adj.push([]);
      owner.push(lineId);
    }
    return i;
  };
  const ends = [];
  lines.forEach((line, li) => {
    let prev = node(line[0], li);
    ends.push([prev, li]);
    for (let i = 1; i < line.length; i++) {
      const a = coords[prev];
      const b = line[i];
      const d = dist(a, b);
      const steps = Math.max(1, Math.ceil(d / DENSIFY));
      for (let s = 1; s <= steps; s++) {
        const n = node(s === steps ? b : lerp(a, b, s / steps), li);
        if (n !== prev) {
          const w = dist(coords[prev], coords[n]);
          link(graph, prev, n, w, w, w * AGAINST);
          const key = prev < n ? prev + ',' + n : n + ',' + prev;
          const seg = drawn.get(key);
          if (seg) { if (!seg[2].includes(li)) seg[2].push(li); } else {
            const fresh = [prev, n, [li]];
            drawn.set(key, fresh);
            segs.push(fresh);
          }
        }
        prev = n;
      }
    }
    ends.push([prev, li]);
  });
  // Raccorde les extrémités aux tracés voisins (branches, sens aller/retour).
  for (const [e, li] of ends) {
    let best = -1, bd = STITCH;
    for (let i = 0; i < coords.length; i++) {
      if (owner[i] === li || i === e) continue;
      const dx = Math.abs(coords[i][0] - coords[e][0]);
      const dy = Math.abs(coords[i][1] - coords[e][1]);
      if (dx > 0.002 || dy > 0.002) continue;
      const d = dist(coords[i], coords[e]);
      if (d < bd) { bd = d; best = i; }
    }
    if (best >= 0) link(graph, e, best, bd, bd, bd);
  }
  return graph;
}

/**
 * Pose un arrêt sur le tracé : un nœud à l'endroit exact, sur chaque polyligne qui passe
 * devant (aller, retour, variantes). On peut changer de polyligne à cet endroit.
 * @returns nœuds, du plus proche au plus éloigné
 */
export function snapPoint(graph, pt) {
  const { coords, adj, segs } = graph;
  const kx = Math.cos(rad(pt[1])) * rad(R), ky = rad(R);
  const nearest = (reach) => {
    const best = new Map(); // polyligne → meilleur tronçon
    for (let k = 0; k < segs.length; k++) {
      const [a, b, lis] = segs[k];
      const ax = (coords[a][0] - pt[0]) * kx, ay = (coords[a][1] - pt[1]) * ky;
      if (Math.abs(ax) > reach || Math.abs(ay) > reach) continue;
      const dx = (coords[b][0] - coords[a][0]) * kx, dy = (coords[b][1] - coords[a][1]) * ky;
      const l2 = dx * dx + dy * dy;
      const t = l2 ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / l2)) : 0;
      const d = Math.hypot(ax + t * dx, ay + t * dy);
      for (const li of lis) if (!best.has(li) || d < best.get(li).d) best.set(li, { d, k, t });
    }
    return [...best.values()].sort((x, y) => x.d - y.d);
  };
  const close = nearest(SNAP + DENSIFY + 10); // les tronçons font au plus DENSIFY mètres
  const all = close.length && close[0].d < SNAP ? close : nearest(Infinity);
  const nodes = [];
  const cut = new Set();
  for (const x of all) {
    if (x !== all[0] && (x.d > SNAP || x.d > all[0].d + 30)) break;
    if (cut.has(x.k)) continue; // tronçon commun à plusieurs polylignes
    cut.add(x.k);
    const { k, t } = x;
    const [a, b, lis] = segs[k];
    const w = dist(coords[a], coords[b]);
    let n;
    if (t * w < 1) n = a;
    else if ((1 - t) * w < 1) n = b;
    else {
      n = coords.length;
      coords.push(lerp(coords[a], coords[b], t));
      adj.push([]);
      const e = adj[a].find((y) => y.to === b);
      const out = e ? e.c / e.w : 1, back = e ? e.rc / e.w : 1;
      adj[a] = adj[a].filter((y) => y.to !== b);
      adj[b] = adj[b].filter((y) => y.to !== a);
      link(graph, a, n, t * w, t * w * out, t * w * back);
      link(graph, n, b, (1 - t) * w, (1 - t) * w * out, (1 - t) * w * back);
      segs[k] = [a, n, lis];
      segs.push([n, b, lis]);
    }
    if (!nodes.includes(n)) nodes.push(n);
  }
  for (let i = 1; i < nodes.length; i++) {
    const w = dist(coords[nodes[0]], coords[nodes[i]]);
    link(graph, nodes[0], nodes[i], w, w + 15, w + 15);
  }
  return nodes;
}

/**
 * Meilleurs chemins vers `src` : next[i] = prochain nœud en allant vers src,
 * d[i] = longueur de ce chemin (m).
 */
export function shortestTree(graph, src) {
  const n = graph.coords.length;
  const cost = new Float64Array(n).fill(Infinity);
  const d = new Float64Array(n).fill(Infinity);
  const next = new Int32Array(n).fill(-1);
  const heap = new Heap();
  cost[src] = d[src] = 0;
  heap.push(0, src);
  while (heap.size) {
    const [cu, u] = heap.pop();
    if (cu > cost[u]) continue;
    for (const e of graph.adj[u]) {
      const nc = cu + e.rc; // le véhicule roule de e.to vers u
      if (nc < cost[e.to]) {
        cost[e.to] = nc;
        d[e.to] = d[u] + e.w;
        next[e.to] = u;
        heap.push(nc, e.to);
      }
    }
  }
  return { d, next, src };
}

/** Meilleur chemin de `a` à `b` (liste de nœuds), ou null au-delà de `limit` mètres. */
export function graphPath(graph, a, b, limit = Infinity) {
  if (a === b) return [a];
  const cost = new Map([[a, 0]]);
  const from = new Map();
  const heap = new Heap();
  heap.push(0, a);
  while (heap.size) {
    const [cu, u] = heap.pop();
    if (u === b) {
      const out = [b];
      while (out[out.length - 1] !== a) out.push(from.get(out[out.length - 1]));
      return out.reverse();
    }
    if (cu > cost.get(u) || cu > limit) continue;
    for (const e of graph.adj[u]) {
      const nc = cu + e.c;
      if (nc < (cost.get(e.to) ?? Infinity)) {
        cost.set(e.to, nc);
        from.set(e.to, u);
        heap.push(nc, e.to);
      }
    }
  }
  return null;
}

/** Polyligne à longueurs cumulées, prête pour pointAt. */
export function measured(pts) {
  const cum = [0];
  for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + dist(pts[i - 1], pts[i]));
  return { pts, cum };
}

/** Abscisse du point du tracé le plus proche de `pos`, et écart (m). `near` départage les boucles. */
export function projectOn(path, pos, near = null) {
  const { pts, cum } = path;
  const kx = Math.cos(rad(pos[1])) * rad(R), ky = rad(R);
  let best = { s: 0, off: Infinity }, score = Infinity;
  for (let i = 1; i < pts.length; i++) {
    const ax = (pts[i - 1][0] - pos[0]) * kx, ay = (pts[i - 1][1] - pos[1]) * ky;
    const dx = (pts[i][0] - pts[i - 1][0]) * kx, dy = (pts[i][1] - pts[i - 1][1]) * ky;
    const l2 = dx * dx + dy * dy;
    const t = l2 ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / l2)) : 0;
    const off = Math.hypot(ax + t * dx, ay + t * dy);
    const s = cum[i - 1] + (cum[i] - cum[i - 1]) * t;
    const sc = off + (near === null ? 0 : Math.abs(s - near) * 0.1);
    if (sc < score) { score = sc; best = { s, off }; }
  }
  return best;
}

/** Point et cap à l'abscisse `s` d'une polyligne à longueurs cumulées. */
export function pointAt(path, s) {
  const { pts, cum } = path;
  const n = pts.length;
  if (n === 1) return { pos: pts[0], bearing: 0, end: true };
  const total = cum[n - 1];
  const cl = Math.max(0, Math.min(total, s));
  let lo = 0, hi = n - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (cum[mid] <= cl) lo = mid; else hi = mid;
  }
  const seg = cum[hi] - cum[lo] || 1;
  return {
    pos: lerp(pts[lo], pts[hi], (cl - cum[lo]) / seg),
    bearing: bearing(pts[lo], pts[hi]),
    end: s >= total || s <= 0,
  };
}

/** Comme pointAt, mais prolonge le tracé en ligne droite au-delà de ses extrémités. */
export function pointBeyond(path, s) {
  const p = pointAt(path, s);
  const total = path.cum[path.cum.length - 1];
  const over = s > total ? s - total : s < 0 ? s : 0;
  if (!over) return p;
  const b = rad(p.bearing);
  const pos = [p.pos[0] + (over * Math.sin(b)) / (rad(R) * Math.cos(rad(p.pos[1]))), p.pos[1] + (over * Math.cos(b)) / rad(R)];
  return { pos, bearing: p.bearing, end: true };
}

/** Choisit `n` éléments bien répartis dans l'espace (échantillonnage du plus éloigné). */
export function spread(items, n, getPt = (x) => x) {
  if (items.length <= n) return items.slice();
  const pts = items.map(getPt);
  const cx = pts.reduce((a, p) => a + p[0], 0) / pts.length;
  const cy = pts.reduce((a, p) => a + p[1], 0) / pts.length;
  let first = 0, fd = -1;
  pts.forEach((p, i) => { const d = dist(p, [cx, cy]); if (d > fd) { fd = d; first = i; } });
  const chosen = [first];
  const md = pts.map((p) => dist(p, pts[first]));
  while (chosen.length < n) {
    let bi = 0, bd = -1;
    md.forEach((d, i) => { if (d > bd) { bd = d; bi = i; } });
    chosen.push(bi);
    pts.forEach((p, i) => { const d = dist(p, pts[bi]); if (d < md[i]) md[i] = d; });
  }
  return chosen.map((i) => items[i]);
}

export function norm(s) {
  return (s || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}
