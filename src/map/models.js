// Modèles 3D low-poly générés par code : bus, tram, métro, RER, train.
// Repère : X = droite, Y = avant, Z = haut. Unité : mètre.
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

const GLASS = 0x1b2530;
const DARK = 0x23262b;
const STEEL = 0xd9dce0;
const WHITE = 0xf4f5f6;
const LAMP = 0xfff3c4;
const RED = 0xd8342c;

function paint(geom, color) {
  const c = new THREE.Color(color);
  const n = geom.attributes.position.count;
  const a = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { a[i * 3] = c.r; a[i * 3 + 1] = c.g; a[i * 3 + 2] = c.b; }
  geom.setAttribute('color', new THREE.BufferAttribute(a, 3));
  return geom;
}

/** Boîte posée : centre (x, y), base à z. `slope` incline la face avant (>0) ou arrière (<0) vers le haut. */
function box(parts, color, w, l, h, x = 0, y = 0, z = 0, slope = 0, pinch = 0) {
  const g = new THREE.BoxGeometry(w, l, h);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const top = p.getZ(i) > 0;
    const front = p.getY(i) > 0;
    if (slope && top && (slope > 0 ? front : !front)) p.setY(i, p.getY(i) - slope);
    if (pinch && (pinch > 0 ? front : !front)) p.setX(i, p.getX(i) * (1 - Math.abs(pinch)));
  }
  g.translate(x, y, z + h / 2);
  g.computeVertexNormals();
  parts.push(paint(g, color));
}

function wheel(parts, x, y, r = 0.48, w = 0.34) {
  const g = new THREE.CylinderGeometry(r, r, w, 8);
  g.rotateZ(Math.PI / 2);
  g.translate(x, y, r);
  parts.push(paint(g, DARK));
}

function pantograph(parts, y, z) {
  box(parts, DARK, 1.1, 1.6, 0.12, 0, y, z);
  box(parts, DARK, 0.08, 1.5, 0.08, 0, y + 0.3, z + 0.45, 0, 0);
  box(parts, DARK, 1.5, 0.1, 0.08, 0, y + 0.9, z + 0.8);
}

function bus(color) {
  const P = [];
  const L = 12, W = 2.55;
  box(P, DARK, W - 0.1, L - 0.3, 0.45, 0, 0, 0.3);
  box(P, color, W, L, 1.25, 0, 0, 0.55);
  box(P, GLASS, W + 0.02, L - 0.5, 0.95, 0, -0.05, 1.8);
  box(P, color, W, L, 0.4, 0, 0, 2.75);
  box(P, GLASS, W - 0.3, 0.1, 1.5, 0, L / 2 + 0.01, 1.2);
  box(P, 0xffb000, W - 0.7, 0.1, 0.28, 0, L / 2 + 0.02, 2.8);
  box(P, GLASS, W - 0.5, 0.1, 0.8, 0, -L / 2 - 0.01, 1.85);
  box(P, STEEL, 1.5, 3.2, 0.25, 0, -1.5, 3.15);
  for (const x of [-0.85, 0.85]) {
    box(P, LAMP, 0.4, 0.08, 0.18, x, L / 2 + 0.02, 0.75);
    box(P, RED, 0.35, 0.08, 0.18, x, -L / 2 - 0.02, 0.9);
  }
  for (const y of [3.6, -3.4]) for (const x of [-1.15, 1.15]) wheel(P, x, y);
  return { parts: P, length: L, px: 34 };
}

function tram(color) {
  const P = [];
  const W = 2.4, seg = [9.5, 7, 9.5];
  const L = seg[0] + seg[1] + seg[2] + 1.2;
  let y = L / 2;
  seg.forEach((l, i) => {
    const cy = y - l / 2;
    const front = i === 0, back = i === 2;
    const slope = front ? 1.6 : back ? -1.6 : 0;
    box(P, DARK, W - 0.2, l - 0.4, 0.35, 0, cy, 0.12);
    box(P, WHITE, W, l, 0.95, 0, cy, 0.35, slope * 0.3, front ? 0.12 : back ? -0.12 : 0);
    box(P, GLASS, W + 0.02, l - 0.25, 1.25, 0, cy, 1.3, slope * 0.8, front ? 0.12 : back ? -0.12 : 0);
    box(P, color, W, l, 0.5, 0, cy, 2.55, slope, front ? 0.12 : back ? -0.12 : 0);
    box(P, color, W + 0.04, l - 0.2, 0.22, 0, cy, 0.95);
    y -= l;
    if (i < 2) { box(P, DARK, W - 0.5, 0.6, 2.5, 0, y - 0.3, 0.3); y -= 0.6; }
  });
  box(P, STEEL, 1.4, 4.5, 0.22, 0, 0, 3.05);
  pantograph(P, 0, 3.27);
  for (const x of [-0.5, 0.5]) box(P, LAMP, 0.3, 0.08, 0.14, x, L / 2 - 0.2, 0.6);
  return { parts: P, length: L, px: 50 };
}

function metro(color) {
  const P = [];
  const W = 2.45, car = 14.6, gap = 0.5;
  const L = car * 2 + gap;
  [car / 2 + gap / 2, -(car / 2 + gap / 2)].forEach((cy, i) => {
    const s = i === 0 ? 0.5 : -0.5;
    box(P, DARK, W - 0.3, car - 1, 0.5, 0, cy, 0.25);
    box(P, WHITE, W, car, 1.0, 0, cy, 0.65);
    box(P, color, W + 0.03, car, 0.3, 0, cy, 1.0);
    box(P, GLASS, W + 0.02, car - 0.8, 0.95, 0, cy, 1.65, s);
    box(P, WHITE, W, car, 0.55, 0, cy, 2.6, s);
    for (const dy of [-4.4, 0, 4.4]) box(P, color, W + 0.05, 1.3, 1.9, 0, cy + dy, 0.68);
    for (const dy of [-5, 5]) for (const x of [-1.1, 1.1]) wheel(P, x, cy + dy, 0.42);
  });
  box(P, DARK, W - 0.6, gap + 0.4, 2.3, 0, 0, 0.6);
  box(P, GLASS, W - 0.4, 0.1, 1.1, 0, L / 2 - 0.2, 1.55);
  for (const x of [-0.8, 0.8]) box(P, LAMP, 0.3, 0.08, 0.16, x, L / 2 + 0.02, 0.85);
  return { parts: P, length: L, px: 50 };
}

function rer(color) {
  const P = [];
  const W = 2.9, car = 21, gap = 0.6;
  const L = car * 2 + gap;
  [car / 2 + gap / 2, -(car / 2 + gap / 2)].forEach((cy, i) => {
    const s = i === 0 ? 2.2 : -2.2;
    const pinch = i === 0 ? 0.1 : -0.1;
    box(P, DARK, W - 0.3, car - 1.5, 0.6, 0, cy, 0.3);
    box(P, WHITE, W, car, 0.7, 0, cy, 0.8, s * 0.2, pinch);
    box(P, GLASS, W + 0.02, car - 3.5, 0.75, 0, cy - s * 0.4, 1.5);
    box(P, color, W + 0.04, car, 0.5, 0, cy, 2.25, s * 0.5, pinch);
    box(P, GLASS, W + 0.02, car - 3.5, 0.75, 0, cy - s * 0.4, 2.75);
    box(P, WHITE, W, car, 0.8, 0, cy, 3.5, s, pinch);
    box(P, STEEL, W - 1.0, car - 5, 0.2, 0, cy - s * 0.6, 4.3);
    for (const dy of [-6.5, 0.5, 6.5]) box(P, color, W + 0.06, 1.5, 2.2, 0, cy + dy - s * 0.3, 0.85);
    for (const dy of [-7.5, 7.5]) for (const x of [-1.25, 1.25]) wheel(P, x, cy + dy);
  });
  box(P, DARK, W - 0.7, gap + 0.4, 3.4, 0, 0, 0.7);
  box(P, GLASS, W - 0.9, 0.1, 1.2, 0, L / 2 - 0.75, 2.2);
  pantograph(P, -car / 2, 4.5);
  for (const x of [-0.9, 0.9]) box(P, LAMP, 0.32, 0.08, 0.18, x, L / 2 + 0.02, 1.0);
  return { parts: P, length: L, px: 62 };
}

function train(color) {
  const P = [];
  const W = 2.85, car = 21, gap = 0.6;
  const L = car * 2 + gap;
  [car / 2 + gap / 2, -(car / 2 + gap / 2)].forEach((cy, i) => {
    const s = i === 0 ? 4.5 : -4.5;
    const pinch = i === 0 ? 0.28 : -0.28;
    box(P, DARK, W - 0.3, car - 2, 0.6, 0, cy, 0.3);
    box(P, STEEL, W, car, 1.1, 0, cy, 0.8, s * 0.15, pinch);
    box(P, GLASS, W + 0.02, car - 5.5, 0.85, 0, cy - s * 0.3, 1.95);
    box(P, STEEL, W, car, 1.15, 0, cy, 1.9, s * 0.6, pinch);
    box(P, color, W + 0.04, car - 5, 0.32, 0, cy - s * 0.35, 1.45);
    box(P, color, W - 0.2, car, 0.75, 0, cy, 3.05, s, pinch);
    for (const dy of [-5, 4]) box(P, color, W + 0.06, 1.4, 2.2, 0, cy + dy - s * 0.2, 0.85);
    for (const dy of [-7.5, 7.5]) for (const x of [-1.2, 1.2]) wheel(P, x, cy + dy);
  });
  box(P, DARK, W - 0.7, gap + 0.4, 2.9, 0, 0, 0.7);
  box(P, GLASS, W - 1.2, 0.12, 0.9, 0, L / 2 - 2.4, 2.35, 0.9);
  pantograph(P, -car / 2 - 2, 3.8);
  for (const x of [-0.7, 0.7]) box(P, LAMP, 0.3, 0.08, 0.16, x, L / 2 - 0.3, 1.0);
  return { parts: P, length: L, px: 62 };
}

const BUILDERS = { bus, tram, metro, rer, train };
const cache = new Map();

/** Géométrie fusionnée (un seul appel de dessin par véhicule), teintée à la couleur de la ligne. */
export function vehicleModel(mode, color) {
  const key = mode + color;
  if (cache.has(key)) return cache.get(key);
  const built = (BUILDERS[mode] || bus)(new THREE.Color(color).getHex());
  const geometry = mergeGeometries(built.parts.map((g) => { g.deleteAttribute('uv'); return g; }));
  const model = { geometry, length: built.length, px: built.px };
  cache.set(key, model);
  return model;
}

export function stopPostGeometry() {
  const parts = [];
  const pole = new THREE.CylinderGeometry(0.35, 0.35, 6, 6);
  pole.rotateX(Math.PI / 2);
  pole.translate(0, 0, 3);
  parts.push(pole);
  const cap = new THREE.CylinderGeometry(1.6, 1.6, 0.8, 8);
  cap.rotateX(Math.PI / 2);
  cap.translate(0, 0, 6.4);
  parts.push(cap);
  return mergeGeometries(parts.map((g) => { g.deleteAttribute('uv'); return g; }));
}
