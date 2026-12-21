// Tracé de ligne en vrai volume : ruban biseauté dont la largeur suit le zoom.
import * as THREE from 'three';

// Profil en travers (demi-largeur = 1) : tranche, biseau, dessus, biseau, tranche.
const PROFILE = [[-1, 0], [-1, 0.42], [-0.7, 0.66], [0.7, 0.66], [1, 0.42], [1, 0]];
export const RIBBON_TOP = 0.66;
const CAP = 12; // côtés des bouts et des coudes arrondis

/** Douglas-Peucker itératif : retire les détails invisibles à la largeur affichée. */
export function simplify(pts, tol) {
  if (pts.length < 3) return pts.slice();
  const keep = new Uint8Array(pts.length);
  keep[0] = keep[pts.length - 1] = 1;
  const stack = [[0, pts.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop();
    const [ax, ay] = pts[a];
    const dx = pts[b][0] - ax, dy = pts[b][1] - ay;
    const l2 = dx * dx + dy * dy;
    let best = tol * tol, bi = -1;
    for (let i = a + 1; i < b; i++) {
      const px = pts[i][0] - ax, py = pts[i][1] - ay;
      const t = l2 ? Math.max(0, Math.min(1, (px * dx + py * dy) / l2)) : 0;
      const d = (px - t * dx) ** 2 + (py - t * dy) ** 2;
      if (d > best) { best = d; bi = i; }
    }
    if (bi > 0) { keep[bi] = 1; stack.push([a, bi], [bi, b]); }
  }
  return pts.filter((_, i) => keep[i]);
}

/** @param paths [{pts: [[x, y], ...] en mètres, color}] */
export function ribbonGeometry(paths, tol) {
  const pos = [], off = [], nor = [], col = [];
  const c = new THREE.Color();
  // Sommet : point de l'axe + décalage (multiplié par la largeur dans le shader).
  const vert = (p, o, n) => { pos.push(p[0], p[1], 0); off.push(...o); nor.push(...n); col.push(c.r, c.g, c.b); };
  const quad = (p, q, a, b, a2, b2, n) => { // a,b au point p ; a2,b2 au point q
    vert(p, a, n); vert(q, a2, n); vert(q, b2, n);
    vert(p, a, n); vert(q, b2, n); vert(p, b, n);
  };
  const joint = (p) => {
    for (let k = 0; k < CAP; k++) {
      const [u, v] = [k, k + 1].map((i) => [Math.cos((i / CAP) * 2 * Math.PI), Math.sin((i / CAP) * 2 * Math.PI)]);
      const m = [(u[0] + v[0]) / 2, (u[1] + v[1]) / 2];
      const o = (d, [r, z]) => [d[0] * r, d[1] * r, z];
      const [A, B, C] = [PROFILE[5], PROFILE[4], PROFILE[3]];
      const ring = (lo, hi, n) => { vert(p, o(u, lo), n); vert(p, o(v, lo), n); vert(p, o(v, hi), n); vert(p, o(u, lo), n); vert(p, o(v, hi), n); vert(p, o(u, hi), n); };
      ring(A, B, [m[0], m[1], 0]);
      ring(B, C, [m[0] * 0.62, m[1] * 0.62, 0.78]);
      vert(p, [0, 0, C[1]], [0, 0, 1]); vert(p, o(u, C), [0, 0, 1]); vert(p, o(v, C), [0, 0, 1]);
    }
  };
  for (const path of paths) {
    c.set(path.color);
    const pts = simplify(path.pts, tol).filter((p, i, a) => !i || Math.hypot(p[0] - a[i - 1][0], p[1] - a[i - 1][1]) > 0.05);
    if (pts.length < 2) continue;
    const dir = [];
    for (let i = 1; i < pts.length; i++) {
      const dx = pts[i][0] - pts[i - 1][0], dy = pts[i][1] - pts[i - 1][1], l = Math.hypot(dx, dy);
      dir.push([dy / l, -dx / l]); // normale vers la droite
    }
    // Onglet commun aux deux segments si le virage est doux, sinon coude arrondi.
    const miter = pts.map((_, i) => {
      if (!i || i === pts.length - 1) return null;
      const [a, b] = [dir[i - 1], dir[i]];
      const cos = a[0] * b[0] + a[1] * b[1];
      if (cos < 0.8) return null;
      return [(a[0] + b[0]) / (1 + cos), (a[1] + b[1]) / (1 + cos)];
    });
    miter.forEach((m, i) => { if (!m) joint(pts[i]); });
    for (let i = 0; i < dir.length; i++) {
      const n = dir[i], n0 = miter[i] || n, n1 = miter[i + 1] || n;
      for (let k = 0; k < PROFILE.length - 1; k++) {
        const [x0, z0] = PROFILE[k], [x1, z1] = PROFILE[k + 1];
        const nx = -(z1 - z0), nz = x1 - x0, l = Math.hypot(nx, nz); // normale sortante du profil
        const N = [(n[0] * nx) / l, (n[1] * nx) / l, nz / l];
        quad(pts[i], pts[i + 1], [n0[0] * x0, n0[1] * x0, z0], [n0[0] * x1, n0[1] * x1, z1], [n1[0] * x0, n1[1] * x0, z0], [n1[0] * x1, n1[1] * x1, z1], N);
      }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('offset', new THREE.Float32BufferAttribute(off, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  return g;
}

export function ribbonMaterial(alpha = 1) {
  return new THREE.ShaderMaterial({
    transparent: alpha < 1,
    side: THREE.DoubleSide,
    uniforms: { uAlpha: { value: alpha }, uWidth: { value: 10 }, uSun: { value: new THREE.Vector3(-0.42, 0.5, 0.76).normalize() } },
    vertexShader: `
      attribute vec3 offset;
      attribute vec3 color;
      uniform float uWidth;
      uniform vec3 uSun;
      varying vec3 vColor;
      void main() {
        float d = max(dot(normal, uSun), 0.0);
        float top = smoothstep(0.9, 1.0, normal.z);
        vec3 lit = color * mix(0.34 + 0.75 * d, 1.0, top);
        // Arête biseautée plus claire : elle dessine le relief.
        float bevel = step(0.3, normal.z) * (1.0 - top);
        vColor = mix(lit, mix(color, vec3(1.0), 0.45), bevel * d * 0.75);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position + offset * uWidth, 1.0);
      }`,
    fragmentShader: `
      uniform float uAlpha;
      varying vec3 vColor;
      void main() {
        gl_FragColor = vec4(vColor, uAlpha);
        #include <colorspace_fragment>
      }`,
  });
}
