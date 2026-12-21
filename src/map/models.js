// Modèles 3D générés par code : bus, tram, métro, RER, train.
// Repère : X = droite, Y = avant, Z = haut. Unité : mètre.
// Chaque véhicule est une suite de voitures indépendantes, pour épouser les courbes de la ligne.
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

/** Ordre des matériaux dans chaque géométrie : carrosserie, vitres, pare-brise, lumières. */
export const PARTS = ['body', 'glass', 'shield', 'glow'];

const DARK = 0x24272c;
const PILLAR = 0x2b3037;
const STEEL = 0xb9bec5;
const WHITE = 0xf3f4f5;
const LAMP = 0xfff6dc;
const RED = 0xff3b30;
const AMBER = 0xffb020;

class Builder {
  constructor() { this.lists = { body: [], glass: [], shield: [], glow: [] }; }

  add(part, geom, color) {
    const g = geom.index ? geom.toNonIndexed() : geom;
    g.deleteAttribute('uv');
    g.computeVertexNormals();
    const c = new THREE.Color(color);
    const n = g.attributes.position.count;
    const a = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) { a[i * 3] = c.r; a[i * 3 + 1] = c.g; a[i * 3 + 2] = c.b; }
    g.setAttribute('color', new THREE.BufferAttribute(a, 3));
    this.lists[part].push(g);
  }

  /** Quadrilatère a-b-c-d dans le sens antihoraire vu de l'extérieur. */
  quad(part, color, a, b, c, d) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array([...a, ...b, ...c, ...a, ...c, ...d]), 3));
    this.add(part, g, color);
  }

  box(part, color, w, l, h, x, y, z) {
    const g = new THREE.BoxGeometry(w, l, h);
    g.translate(x, y, z + h / 2);
    this.add(part, g, color);
  }

  wheel(x, y, r, w = 0.3) {
    const tyre = new THREE.CylinderGeometry(r, r, w, 14);
    tyre.rotateZ(Math.PI / 2);
    tyre.translate(x, y, r);
    this.add('body', tyre, 0x17191c);
    const hub = new THREE.CylinderGeometry(r * 0.52, r * 0.52, w + 0.04, 10);
    hub.rotateZ(Math.PI / 2);
    hub.translate(x, y, r);
    this.add('body', hub, STEEL);
  }

  /** Géométrie unique avec un groupe par matériau. */
  build() {
    const geoms = PARTS.map((p) => {
      if (this.lists[p].length) return mergeGeometries(this.lists[p]);
      const g = new THREE.BufferGeometry(); // groupe vide : un triangle dégénéré
      for (const k of ['position', 'normal', 'color']) g.setAttribute(k, new THREE.BufferAttribute(new Float32Array(9), 3));
      return g;
    });
    return mergeGeometries(geoms, true);
  }
}

const SEG = { w: 1.5, d: 1.35, s: 1.0, p: 0.16 }; // largeurs relatives : vitre, porte, panneau plein, montant

/**
 * Caisse d'une voiture : profil en travers (levels) tiré sur la longueur, avec nez profilé.
 * levels : [z, demi-largeur relative, recul du nez en m], du bas vers le haut.
 * bands  : nature de chaque bande entre deux niveaux.
 * layout : suite de w (vitre), d (porte), s (plein), de l'avant vers l'arrière.
 */
function shell(b, { L, W, levels, bands, layout, nose, noseLen = 1.2, endW = 0.8, color, base = WHITE }) {
  const hasF = nose === 'front' || nose === 'both';
  const hasB = nose === 'back' || nose === 'both';
  // Stations de l'avant vers l'arrière.
  const st = [];
  const types = [];
  const push = (d, type) => { st.push(d); if (type) types.push(type); };
  if (hasF) for (const f of [0, 0.22, 0.55]) push(f * noseLen, 'n');
  const a = hasF ? noseLen : 0, z = hasB ? L - noseLen : L;
  const seq = ['p', ...[...layout].flatMap((c) => [c, 'p'])];
  const sum = seq.reduce((t, c) => t + SEG[c], 0);
  let d = a;
  for (const c of seq) { push(d, c); d += (SEG[c] / sum) * (z - a); }
  if (hasB) for (const f of [1, 0.55, 0.22]) push(L - f * noseLen, 'n');
  push(L);

  const at = (j, i, side) => {
    const [zz, w, rake] = levels[i];
    let y = L / 2 - st[j], k = 1;
    const fromF = st[j], fromB = L - st[j];
    if (hasF && fromF < noseLen) { const u = 1 - fromF / noseLen; y -= rake * u; k = 1 - (1 - endW) * u ** 2.2; }
    if (hasB && fromB < noseLen) { const u = 1 - fromB / noseLen; y += rake * u; k = 1 - (1 - endW) * u ** 2.2; }
    return [side * (W / 2) * w * k, y, zz];
  };
  const sideStyle = (band, type) => {
    if (band === 'skirt') return ['body', DARK];
    if (band === 'win') return type === 'w' || type === 'd' ? ['glass', 0xffffff] : type === 'n' ? ['shield', 0xffffff] : ['body', type === 's' ? base : PILLAR];
    if (type === 'd' && band !== 'roof') return ['body', color];
    if (band === 'stripe' || band === 'roof') return ['body', color];
    if (type === 'n' && band === 'low') return ['body', color];
    return ['body', base];
  };
  const top = levels.length - 1;
  for (let j = 0; j < types.length; j++) {
    for (let i = 0; i < top; i++) {
      const [part, col] = sideStyle(bands[i], types[j]);
      b.quad(part, col, at(j + 1, i, 1), at(j, i, 1), at(j, i + 1, 1), at(j + 1, i + 1, 1));
      b.quad(part, col, at(j, i, -1), at(j + 1, i, -1), at(j + 1, i + 1, -1), at(j, i + 1, -1));
    }
    b.quad('body', color, at(j + 1, top, 1), at(j, top, 1), at(j, top, -1), at(j + 1, top, -1));
    b.quad('body', DARK, at(j, 0, 1), at(j + 1, 0, 1), at(j + 1, 0, -1), at(j, 0, -1));
  }
  const last = st.length - 1;
  for (let i = 0; i < top; i++) {
    const cap = (isNose) => {
      if (!isNose || bands[i] === 'skirt') return ['body', DARK];
      if (bands[i] === 'win' || bands[i] === 'mask') return ['shield', 0xffffff];
      return ['body', bands[i] === 'up' ? base : color];
    };
    const [pf, cf] = cap(hasF);
    b.quad(pf, cf, at(0, i, 1), at(0, i, -1), at(0, i + 1, -1), at(0, i + 1, 1));
    const [pb, cb] = cap(hasB);
    b.quad(pb, cb, at(last, i, -1), at(last, i, 1), at(last, i + 1, 1), at(last, i + 1, -1));
  }
  // Feux : blancs à l'avant du véhicule, rouges à l'arrière.
  const lamps = (dir, col, zz, x, w, h) => {
    let i = 0;
    while (i < top - 1 && levels[i + 1][0] < zz) i++;
    const u = (zz - levels[i][0]) / (levels[i + 1][0] - levels[i][0]);
    const rake = levels[i][2] + (levels[i + 1][2] - levels[i][2]) * u;
    for (const s of [-1, 1]) b.box('glow', col, w, 0.16, h, s * x, dir * (L / 2 - rake), zz - h / 2);
  };
  return { lamps };
}

function pantograph(b, y, z) {
  b.box('body', DARK, 1.2, 1.5, 0.12, 0, y, z);
  for (const s of [-1, 1]) {
    for (const [dy, dz, tilt] of [[0.1, 0.4, 0.75], [0.1, 0.95, -0.75]]) {
      const g = new THREE.BoxGeometry(0.09, 1.0, 0.09);
      g.rotateX(tilt);
      g.translate(s * 0.35, y + dy, z + dz);
      b.add('body', g, DARK);
    }
  }
  b.box('body', STEEL, 1.7, 0.22, 0.09, 0, y - 0.25, z + 1.26);
}

function bogies(b, L, W, r = 0.42) {
  for (const y of [L * 0.31, -L * 0.31]) {
    b.box('body', 0x17191c, W * 0.78, 2.3, 0.42, 0, y, 0.12);
    for (const dy of [-0.72, 0.72]) for (const s of [-1, 1]) b.wheel(s * W * 0.38, y + dy, r, 0.16);
  }
}

/** Rame de trois voitures : motrice avant, voiture centrale, motrice arrière. */
function trainset({ end, mid, gap, W, spec, extra, lamp }) {
  return ['front', null, 'back'].map((nose) => {
    const b = new Builder();
    const L = nose ? end : mid;
    const s = shell(b, { ...spec, L, W, nose, layout: nose === 'back' ? [...spec.layout].reverse().join('') : nose ? spec.layout : spec.midLayout });
    if (nose === 'front') s.lamps(1, LAMP, ...lamp);
    if (nose === 'back') s.lamps(-1, RED, ...lamp);
    // Soufflet entre les voitures.
    const h = spec.levels[spec.levels.length - 2][0] - 0.75;
    if (nose !== 'front') b.box('body', 0x1a1c20, W * 0.74, gap + 0.3, h, 0, L / 2 + gap / 2, 0.55);
    extra(b, nose, L);
    return { geometry: b.build(), length: L, gap };
  });
}

function bus(color) {
  const b = new Builder();
  const L = 11.5, W = 2.6;
  const s = shell(b, {
    L, W, color, nose: 'both', noseLen: 0.7, endW: 0.86, layout: 'dwwdwwws',
    levels: [[0.32, 0.96, 0], [0.62, 1, 0], [1.2, 1, 0], [1.42, 1, 0.02], [2.62, 0.98, 0.14], [2.95, 0.95, 0.2], [3.1, 0.8, 0.34]],
    bands: ['skirt', 'low', 'stripe', 'win', 'up', 'roof'],
  });
  s.lamps(1, LAMP, 0.9, 0.82, 0.42, 0.2);
  s.lamps(-1, RED, 1.15, 0.92, 0.2, 0.42);
  b.box('glow', AMBER, 1.5, 0.08, 0.22, 0, L / 2 - 0.13, 2.68);
  b.box('body', WHITE, 1.55, 2.6, 0.26, 0, 1.6, 3.08);
  b.box('body', STEEL, 1.35, 1.5, 0.2, 0, -2.8, 3.08);
  for (const x of [-1.42, 1.42]) b.box('body', DARK, 0.14, 0.2, 0.5, x, L / 2 - 0.35, 1.95);
  for (const y of [L / 2 - 2.65, -L / 2 + 2.9]) for (const x of [-1.16, 1.16]) b.wheel(x, y, 0.5);
  return { cars: [{ geometry: b.build(), length: L, gap: 0 }], px: 36 };
}

function tram(color) {
  const cars = trainset({
    end: 8.6, mid: 6.4, gap: 0.55, W: 2.5, lamp: [0.82, 0.72, 0.36, 0.16],
    spec: {
      color, noseLen: 2.1, endW: 0.68, layout: 'dwdw', midLayout: 'wdw',
      levels: [[0.18, 0.95, 0.05], [0.5, 1, 0], [0.98, 1, 0.05], [1.18, 1, 0.12], [2.55, 0.98, 1.0], [2.9, 0.93, 1.35], [3.1, 0.74, 1.7]],
      bands: ['skirt', 'low', 'stripe', 'win', 'up', 'roof'],
    },
    extra: (b, nose, L) => {
      if (nose) b.box('body', WHITE, 1.35, 3, 0.24, 0, nose === 'front' ? -1.2 : 1.2, 3.08);
      else pantograph(b, 0, 3.1);
      b.box('body', 0x17191c, 1.9, 1.9, 0.3, 0, 0, 0.05);
    },
  });
  return { cars, px: 54 };
}

function metro(color) {
  const cars = trainset({
    end: 9.4, mid: 9, gap: 0.5, W: 2.5, lamp: [1.12, 0.78, 0.34, 0.2],
    spec: {
      color, noseLen: 0.9, endW: 0.88, layout: 'dwdwd', midLayout: 'dwdwd',
      levels: [[0.5, 0.95, 0], [0.8, 1, 0], [1.35, 1, 0.02], [1.6, 1, 0.05], [2.72, 0.97, 0.3], [3.02, 0.9, 0.42], [3.2, 0.68, 0.6]],
      bands: ['skirt', 'low', 'stripe', 'win', 'up', 'roof'],
    },
    extra: (b, nose, L) => {
      bogies(b, L, 2.5);
      for (const y of [-L / 4, L / 4]) b.box('body', STEEL, 1.05, 1.5, 0.12, 0, y, 3.18);
    },
  });
  return { cars, px: 56 };
}

function rer(color) {
  const cars = trainset({
    end: 11.6, mid: 10.6, gap: 0.55, W: 2.95, lamp: [1.3, 0.92, 0.4, 0.2],
    spec: {
      color, noseLen: 2.4, endW: 0.76, layout: 'wdwwd', midLayout: 'dwwwd',
      levels: [[0.5, 0.95, 0.05], [0.85, 1, 0], [1.2, 1, 0.02], [1.98, 1, 0.3], [2.4, 1, 0.55], [3.25, 0.98, 1.25], [3.62, 0.93, 1.6], [3.86, 0.68, 2.0]],
      bands: ['skirt', 'low', 'win', 'stripe', 'win', 'up', 'roof'],
    },
    extra: (b, nose, L) => {
      bogies(b, L, 2.95, 0.46);
      if (nose) b.box('body', STEEL, 1.4, 3.6, 0.2, 0, nose === 'front' ? -2 : 2, 3.84);
      else pantograph(b, 1.5, 3.86);
    },
  });
  return { cars, px: 66 };
}

function train(color) {
  const cars = trainset({
    end: 12.4, mid: 10.6, gap: 0.55, W: 2.9, lamp: [1.3, 0.66, 0.42, 0.15],
    spec: {
      color, base: 0xdfe3e8, noseLen: 4.2, endW: 0.5, layout: 'dwwdw', midLayout: 'wdwdw',
      levels: [[0.45, 0.95, 0.15], [0.85, 1, 0], [1.42, 1, 0.12], [1.72, 1, 0.5], [2.8, 0.98, 2.3], [3.2, 0.92, 2.95], [3.45, 0.68, 3.6]],
      bands: ['skirt', 'low', 'stripe', 'win', 'up', 'roof'],
    },
    extra: (b, nose, L) => {
      bogies(b, L, 2.9, 0.46);
      if (nose) b.box('body', STEEL, 1.35, 3.4, 0.2, 0, nose === 'front' ? -2.6 : 2.6, 3.43);
      else pantograph(b, 1.5, 3.45);
    },
  });
  return { cars, px: 68 };
}

const BUILDERS = { bus, tram, metro, rer, train };
const cache = new Map();

/** Voitures d'un véhicule, teintées à la couleur de la ligne : [{geometry, length, offset}], de l'avant vers l'arrière. */
export function vehicleModel(mode, color) {
  const key = mode + color;
  if (cache.has(key)) return cache.get(key);
  const { cars, px } = (BUILDERS[mode] || bus)(new THREE.Color(color).getHex());
  const length = cars.reduce((t, c, i) => t + c.length + (i ? c.gap : 0), 0);
  let y = length / 2;
  cars.forEach((c, i) => {
    if (i) y -= c.gap;
    c.offset = y - c.length / 2; // m devant le centre du véhicule
    y -= c.length;
  });
  const model = { cars, length, px, width: 2.8 };
  cache.set(key, model);
  return model;
}

const tinted = (geom, color) => {
  const b = new Builder();
  b.add('body', geom, color);
  return b.lists.body[0];
};

/** Station : pastille en relief, cerclée à la couleur de la ligne (rayon 1). */
export function stationGeometry(color, core) {
  const cyl = (r1, r2, h, z) => { const g = new THREE.CylinderGeometry(r1, r2, h, 28); g.rotateX(Math.PI / 2); g.translate(0, 0, z + h / 2); return g; };
  return mergeGeometries([tinted(cyl(0.9, 1, 0.62, 0), color), tinted(cyl(0.56, 0.6, 0.16, 0.6), core)]);
}

/** Totem d'arrêt : mât fin et disque recto verso (hauteur 1). */
export function totemGeometry(color, pole) {
  const disc = (r, t) => { const g = new THREE.CylinderGeometry(r, r, t, 28); g.translate(0, 0, 0.84); return g; };
  const mast = new THREE.CylinderGeometry(0.022, 0.03, 0.72, 8);
  mast.rotateX(Math.PI / 2);
  mast.translate(0, 0, 0.36);
  return mergeGeometries([tinted(mast, pole), tinted(disc(0.17, 0.06), 0xffffff), tinted(disc(0.125, 0.075), color)]);
}
