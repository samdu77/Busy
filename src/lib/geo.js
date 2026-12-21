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

/** Construit un graphe non orienté à partir des polylignes du tracé. */
export function buildGraph(lines) {
  const coords = [];
  const adj = [];
  const index = new Map();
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
  const link = (a, b) => {
    if (a === b) return;
    for (const e of adj[a]) if (e.to === b) return;
    const w = dist(coords[a], coords[b]);
    adj[a].push({ to: b, w });
    adj[b].push({ to: a, w });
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
        link(prev, n);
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
    if (best >= 0) link(e, best);
  }
  return { coords, adj };
}

export function nearestNode(graph, pt) {
  let best = -1, bd = Infinity;
  const k = Math.cos(rad(pt[1]));
  const c = graph.coords;
  for (let i = 0; i < c.length; i++) {
    const dx = (c[i][0] - pt[0]) * k;
    const dy = c[i][1] - pt[1];
    const d = dx * dx + dy * dy;
    if (d < bd) { bd = d; best = i; }
  }
  return best;
}

/** Plus courts chemins depuis `src` : next[i] = prochain nœud vers src. */
export function shortestTree(graph, src) {
  const n = graph.coords.length;
  const d = new Float64Array(n).fill(Infinity);
  const next = new Int32Array(n).fill(-1);
  const heap = new Heap();
  d[src] = 0;
  heap.push(0, src);
  while (heap.size) {
    const [du, u] = heap.pop();
    if (du > d[u]) continue;
    for (const e of graph.adj[u]) {
      const nd = du + e.w;
      if (nd < d[e.to]) {
        d[e.to] = nd;
        next[e.to] = u;
        heap.push(nd, e.to);
      }
    }
  }
  return { d, next, src };
}

/**
 * Chemin d'un véhicule qui passe par le nœud `s` en allant vers la racine de `tree`.
 * Renvoie la polyligne (amont + aval) et l'abscisse de `s` dessus.
 */
export function pathThrough(graph, tree, s, upMax, downMax) {
  const c = graph.coords;
  const up = [];
  let cur = s, prev = -1, acc = 0;
  while (acc < upMax) {
    let best = -1, bestScore = -Infinity, bw = 0;
    for (const e of graph.adj[cur]) {
      if (tree.next[e.to] !== cur || e.to === prev) continue;
      let score = 0;
      if (prev >= 0) {
        const b1 = bearing(c[prev], c[cur]);
        const b2 = bearing(c[cur], c[e.to]);
        const diff = Math.abs(((b2 - b1 + 540) % 360) - 180);
        score = -diff;
      }
      if (score > bestScore) { bestScore = score; best = e.to; bw = e.w; }
    }
    if (best < 0) break;
    up.push(best);
    acc += bw;
    prev = cur;
    cur = best;
  }
  const down = [];
  cur = s; acc = 0;
  while (tree.next[cur] >= 0 && acc < downMax) {
    const nx = tree.next[cur];
    acc += tree.d[cur] - tree.d[nx];
    down.push(nx);
    cur = nx;
  }
  const nodes = [...up.reverse(), s, ...down];
  const pts = nodes.map((i) => c[i]);
  const cum = [0];
  for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + dist(pts[i - 1], pts[i]));
  return { pts, cum, s0: cum[up.length] };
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
