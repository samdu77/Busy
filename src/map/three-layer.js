// Couche 3D (three.js) intégrée à la carte, dessinée en deux passes :
// - « sol » (sous les bâtiments) : ruban de la ligne, ombres portées, faisceaux des phares ;
// - « objets » (au-dessus) : rappel du ruban, stations, véhicules, totems d'arrêt, balise de l'arrêt choisi.
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import maplibregl from 'maplibre-gl';
import { vehicleModel, stationGeometry, totemGeometry } from './models.js';
import { ribbonGeometry, ribbonMaterial, RIBBON_TOP } from './ribbon.js';

const EARTH = 40075016.686;
const PARIS = [2.3488, 48.8534];
const FAT = 1.28; // largeur et hauteur un peu exagérées, pour rester lisible vu de haut

const ramp = (x, x0, y0, x1, y1) => y0 + (y1 - y0) * Math.max(0, Math.min(1, (x - x0) / (x1 - x0)));

function canvasTexture(w, h, draw) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  draw(c.getContext('2d'), w, h);
  return new THREE.CanvasTexture(c);
}

/** Ombre douce rectangulaire (alpha seul). */
const shadowTexture = () => canvasTexture(64, 128, (x, w, h) => {
  x.filter = 'blur(7px)';
  x.fillStyle = '#fff';
  x.fillRect(15, 15, w - 30, h - 30);
});

/** Faisceau de phares : s'évase et s'éteint vers l'avant. */
const beamTexture = () => canvasTexture(64, 128, (x, w, h) => {
  const im = x.createImageData(w, h);
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
    const t = 1 - j / h; // 0 au véhicule, 1 au loin
    const u = Math.abs((i + 0.5) / w - 0.5) / (0.16 + 0.32 * t);
    const a = Math.max(0, 1 - u * u) * (1 - t) ** 1.6 * Math.min(1, t * 12);
    im.data.set([255, 255, 255, a * 255], (j * w + i) * 4);
  }
  x.putImageData(im, 0, 0);
});

export class TransitLayer {
  constructor() {
    this.ground = this.pass('busy-3d-sol', true);
    this.objects = this.pass('busy-3d', false);
    this.states = new Map(); // id du véhicule → position lissée de chaque voiture
    this.list = [];
    this.stops = [];
    this.selected = null;
    this.journey = null;
    this.line = null;
    this.live = false; // guidage : véhicules visibles pendant un itinéraire
    this.dark = true;
    this.fleet = null;
    this.lastFrame = 0;
    this.setOrigin(PARIS);
  }

  pass(id, first) {
    return {
      id, type: 'custom', renderingMode: '3d',
      onAdd: (map, gl) => this.init(map, gl),
      render: (gl, args) => this.draw(args, first),
    };
  }

  init(map, gl) {
    if (this.renderer) return;
    this.map = map;
    this.camera = new THREE.Camera();
    this.camera.matrixAutoUpdate = true;
    this.renderer = new THREE.WebGLRenderer({ canvas: map.getCanvas(), context: gl, antialias: true });
    this.renderer.autoClear = false;
    this.low = new THREE.Scene();
    this.high = new THREE.Scene();
    for (const s of [this.low, this.high]) {
      const sun = new THREE.DirectionalLight(0xffffff, 1);
      sun.position.set(-0.42, 0.5, 0.76);
      const sky = new THREE.HemisphereLight(0xffffff, 0x8a8f98, 1);
      sky.position.set(0, 0, 1);
      s.add(sun, sky);
      s.userData = { sun, sky };
    }
    this.mat = {
      body: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.42, metalness: 0.08 }),
      glass: new THREE.MeshStandardMaterial({ color: 0x1a242e, roughness: 0.12, metalness: 0.55 }),
      shield: new THREE.MeshStandardMaterial({ color: 0x10161d, roughness: 0.08, metalness: 0.6 }),
      glow: new THREE.MeshBasicMaterial({ vertexColors: true }),
      matte: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.7 }),
      ribbon: ribbonMaterial(),
      ghost: ribbonMaterial(0.5), // rappel du tracé à travers les bâtiments
      shadow: new THREE.MeshBasicMaterial({ map: shadowTexture(), color: 0x000000, transparent: true, depthWrite: false }),
      beam: new THREE.MeshBasicMaterial({ map: beamTexture(), color: 0xffe9b8, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }),
    };
    this.plane = new THREE.PlaneGeometry(1, 1);
    this.initBeacon();
    this.paint();
  }

  /** Balise de l'arrêt choisi : colonne de lumière et ondes au sol. */
  initBeacon() {
    this.beaconMat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, side: THREE.DoubleSide,
      uniforms: { uColor: { value: new THREE.Color() }, uAlpha: { value: 0.5 } },
      vertexShader: 'varying float vZ; void main() { vZ = position.z; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
      fragmentShader: 'uniform vec3 uColor; uniform float uAlpha; varying float vZ; void main() { gl_FragColor = vec4(uColor, uAlpha * pow(1.0 - vZ, 2.0));\n#include <colorspace_fragment>\n}',
    });
    const col = new THREE.CylinderGeometry(1, 1, 1, 32, 1, true);
    col.rotateX(Math.PI / 2);
    col.translate(0, 0, 0.5);
    this.column = new THREE.Mesh(col, this.beaconMat);
    this.high.add(this.column);
    this.waves = [0, 1].map(() => {
      const m = new THREE.Mesh(new THREE.RingGeometry(0.86, 1, 48), new THREE.MeshBasicMaterial({ transparent: true, depthWrite: false }));
      this.high.add(m);
      return m;
    });
    this.pin = null;
  }

  setOrigin(center) {
    const m = maplibregl.MercatorCoordinate.fromLngLat(center, 0);
    this.origin = { x: m.x, y: m.y, s: m.meterInMercatorCoordinateUnits(), lat: center[1] };
  }

  /** Coordonnées locales en mètres autour de l'origine (x = est, y = nord). */
  local(lon, lat) {
    const m = maplibregl.MercatorCoordinate.fromLngLat([lon, lat], 0);
    return [(m.x - this.origin.x) / this.origin.s, -(m.y - this.origin.y) / this.origin.s];
  }

  setTheme(theme) {
    this.dark = theme === 'dark';
    if (this.renderer) this.paint();
  }

  paint() {
    const d = this.dark;
    for (const s of [this.low, this.high]) {
      s.userData.sun.intensity = d ? 1.5 : 1.7;
      s.userData.sky.intensity = d ? 0.75 : 0.7;
      s.environmentIntensity = d ? 0.45 : 0.42;
    }
    // La nuit, l'intérieur des voitures est éclairé.
    this.mat.glass.emissive.set(d ? 0xffd08a : 0x000000);
    this.mat.glass.emissiveIntensity = d ? 0.72 : 0;
    this.mat.shadow.opacity = d ? 0.7 : 0.34;
    this.mat.beam.opacity = d ? 0.55 : 0;
    this.beaconMat.uniforms.uAlpha.value = d ? 0.6 : 0.42;
    this.buildStops();
    this.buildPin();
    this.repaint();
  }

  repaint() { if (this.map) this.map.triggerRepaint(); }

  setLine(line, lines, stops, center) {
    this.clear();
    this.setOrigin(center);
    this.line = line;
    this.paths = lines.map((l) => ({ pts: l.map((c) => this.local(c[0], c[1])), color: line.color }));
    this.stops = stops.map((s) => ({ id: s.id, xy: this.local(s.lon, s.lat) }));
    this.buildStops();
    this.repaint();
  }

  /** @param sections [{coords, color}] ou null */
  setJourney(sections) {
    this.journey = sections && sections.length ? sections : null;
    this.dropRibbon();
    this.repaint();
  }

  select(stop, color) {
    this.selected = stop ? { id: stop.id, lon: stop.lon, lat: stop.lat, color } : null;
    this.buildPin();
    this.repaint();
  }

  /** @param list [{id, poses(t, décalages en m) → [{pos, bearing}] | null}] */
  setVehicles(list) {
    this.list = list;
    const ids = new Set(list.map((v) => v.id));
    for (const id of this.states.keys()) if (!ids.has(id)) this.states.delete(id);
    this.repaint();
  }

  clear() {
    this.list = [];
    this.states.clear();
    this.line = null;
    this.paths = null;
    this.stops = [];
    this.dropRibbon();
    this.dropFleet();
    this.buildStops();
    this.repaint();
  }

  dropRibbon() {
    if (this.ribbon) { this.low.remove(this.ribbon); this.high.remove(this.ghost); this.ribbon.geometry.dispose(); }
    this.ribbon = null;
    this.ribbonLevel = null;
  }

  dropFleet() {
    if (!this.fleet) return;
    for (const m of [...this.fleet.cars, this.fleet.shadows, this.fleet.beams]) { m.removeFromParent(); m.dispose(); }
    this.fleet = null;
  }

  instanced(scene, geometry, material, n) {
    const m = new THREE.InstancedMesh(geometry, material, n);
    m.frustumCulled = false;
    m.count = 0;
    scene.add(m);
    return m;
  }

  buildStops() {
    if (!this.renderer) return;
    for (const k of ['stations', 'totems']) {
      if (this[k]) { this[k].removeFromParent(); this[k].geometry.dispose(); this[k].dispose(); this[k] = null; }
    }
    this.stopKey = '';
    if (!this.stops.length) return;
    const n = this.stops.length;
    this.stations = this.instanced(this.high, stationGeometry(this.line.color, this.dark ? 0x15171a : 0xffffff), this.mat.matte, n);
    this.totems = this.instanced(this.high, totemGeometry(this.line.color, this.dark ? 0xc6cad0 : 0x4a4f57), this.mat.matte, n);
  }

  buildPin() {
    if (!this.renderer) return;
    if (this.pin) { this.pin.removeFromParent(); this.pin.geometry.dispose(); this.pin = null; }
    if (!this.selected) return;
    this.pin = new THREE.Mesh(totemGeometry(this.selected.color, this.dark ? 0xe4e7eb : 0x33373d), this.mat.matte);
    this.high.add(this.pin);
    this.beaconMat.uniforms.uColor.value.set(this.selected.color);
    for (const w of this.waves) w.material.color.set(this.selected.color);
  }

  ensureFleet(n) {
    if (this.fleet && this.fleet.size >= n) return this.fleet;
    this.dropFleet();
    const size = Math.max(24, n * 2);
    const model = vehicleModel(this.line.mode, this.line.color);
    const mats = [this.mat.body, this.mat.glass, this.mat.shield, this.mat.glow];
    const cars = model.cars.map((c) => this.instanced(this.high, c.geometry, mats, size));
    const shadows = this.instanced(this.low, this.plane, this.mat.shadow, size * model.cars.length);
    const beams = this.instanced(this.low, this.plane, this.mat.beam, size);
    shadows.renderOrder = 2;
    beams.renderOrder = 3;
    this.fleet = { size, model, cars, shadows, beams };
    return this.fleet;
  }

  update(now) {
    const dt = Math.min(0.25, (now - this.lastFrame) / 1000 || 0.016);
    this.lastFrame = now;
    const zoom = this.map.getZoom();
    const mpp = (EARTH * Math.cos((this.origin.lat * Math.PI) / 180)) / (512 * 2 ** zoom);
    const half = Math.max(1.6, (ramp(zoom, 9, 4.6, 13, 7.5) + ramp(zoom, 13, 0, 17, 18)) * 0.5 * mpp);
    this.updateRibbon(half);
    this.updateStops(zoom, mpp, half);
    this.updateBeacon(now, mpp, half);
    this.updateVehicles(now, dt, zoom, mpp, half);
  }

  updateRibbon(half) {
    const paths = this.journey || this.paths;
    if (!paths || !paths.length) return;
    // Le tracé est resimplifié par palier de zoom : pas de dentelle quand il est large.
    const level = Math.round(Math.log2(half));
    if (this.ribbonLevel !== level) {
      this.dropRibbon();
      const src = this.journey ? paths.map((s) => ({ pts: s.coords.map((c) => this.local(c[0], c[1])), color: s.color })) : paths;
      this.ribbon = new THREE.Mesh(ribbonGeometry(src, 2 ** level * 0.3), this.mat.ribbon);
      this.ribbon.frustumCulled = false;
      this.low.add(this.ribbon);
      this.ghost = new THREE.Mesh(this.ribbon.geometry, this.mat.ghost);
      this.ghost.frustumCulled = false;
      this.ghost.renderOrder = -1;
      this.high.add(this.ghost);
      this.ribbonLevel = level;
    }
    this.mat.ribbon.uniforms.uWidth.value = this.mat.ghost.uniforms.uWidth.value = half;
    this.ghost.visible = this.map.getZoom() > 13.5;
  }

  updateStops(zoom, mpp, half) {
    if (!this.stations) return;
    const show = !this.journey;
    this.stations.visible = this.totems.visible = show;
    const bearing = (-this.map.getBearing() * Math.PI) / 180;
    const sel = this.selected && this.selected.id;
    const key = [zoom.toFixed(3), bearing.toFixed(3), sel].join();
    if (!show || key === this.stopKey) return;
    this.stopKey = key;
    const r = half * (ramp(zoom, 9, 1.05, 13, 1.5) - ramp(zoom, 14, 0, 16.5, 0.45));
    const h = ramp(zoom, 12.4, 0, 14.2, 44) * mpp; // les totems sortent de terre en zoomant
    const m = new THREE.Matrix4(), q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), bearing);
    const p = new THREE.Vector3(), s = new THREE.Vector3();
    const hz = half * RIBBON_TOP * 0.55;
    this.stops.forEach((st, i) => {
      this.stations.setMatrixAt(i, m.compose(p.set(st.xy[0], st.xy[1], hz), q, s.setScalar(r)));
      const k = st.id === sel ? 1e-6 : Math.max(1e-6, h);
      this.totems.setMatrixAt(i, m.compose(p.set(st.xy[0], st.xy[1], hz), q, s.setScalar(k)));
    });
    for (const x of [this.stations, this.totems]) { x.count = this.stops.length; x.instanceMatrix.needsUpdate = true; }
    if (h <= 0) this.totems.count = 0;
  }

  updateBeacon(now, mpp, half) {
    const on = !!this.selected;
    this.column.visible = on;
    for (const w of this.waves) w.visible = on;
    if (!on) return;
    const [x, y] = this.local(this.selected.lon, this.selected.lat);
    const px = mpp;
    this.column.position.set(x, y, 0);
    this.column.scale.set(11 * px, 11 * px, 92 * px);
    this.pin.position.set(x, y, half * RIBBON_TOP * 0.55);
    this.pin.rotation.z = (-this.map.getBearing() * Math.PI) / 180;
    this.pin.scale.setScalar(66 * px);
    this.waves.forEach((w, i) => {
      const t = (now / 2400 + i / 2) % 1;
      w.position.set(x, y, half * RIBBON_TOP * 1.1);
      w.scale.setScalar((12 + 26 * t) * px);
      w.material.opacity = 0.55 * (1 - t) ** 1.5;
    });
  }

  updateVehicles(now, dt, zoom, mpp, half) {
    if (!this.line) return;
    const { model, cars, shadows, beams } = this.ensureFleet(this.list.length);
    const grow = Math.max(0.62, Math.min(2.8, 0.95 + (zoom - 11.3) * 0.33)); // plus gros quand on zoome
    const scale = Math.max(1, Math.min(900, (model.px * grow * mpp) / model.length));
    const k = 1 - Math.exp(-dt * 5);
    const offs = model.cars.map((c) => c.offset * scale);
    const reach = model.cars.map((c) => c.length * 0.31 * scale);
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), p = new THREE.Vector3(), s = new THREE.Vector3();
    const Z = new THREE.Vector3(0, 0, 1);
    const wide = model.width * FAT * scale;
    const z = half * RIBBON_TOP;
    let n = 0, ns = 0, nb = 0;
    for (const v of this.journey && !this.live ? [] : this.list) {
      // Chaque voiture est posée sur ses deux bogies : elle pivote dans les courbes.
      const poses = v.poses(now, offs.flatMap((o, i) => [o + reach[i], o - reach[i]]));
      if (!poses) continue;
      let st = this.states.get(v.id);
      const fresh = !st;
      if (fresh) { st = { grow: 0, scale, cars: offs.map(() => ({})) }; this.states.set(v.id, st); }
      const rescaled = Math.abs(st.scale - scale) / scale > 0.002; // zoom en cours : pas de lissage
      st.scale = scale;
      st.grow = Math.min(1, st.grow + dt * 3);
      const g = scale * (0.3 + 0.7 * st.grow);
      st.cars.forEach((c, i) => {
        const a = this.local(...poses[i * 2].pos), b = this.local(...poses[i * 2 + 1].pos);
        const dx = a[0] - b[0], dy = a[1] - b[1];
        const rot = Math.hypot(dx, dy) > reach[i] * 0.4 ? Math.atan2(-dx, dy) : (-poses[i * 2].bearing * Math.PI) / 180;
        // Chaque sens roule de son côté : les véhicules se croisent sans se traverser.
        const x = (a[0] + b[0]) / 2 + Math.cos(rot) * wide * 0.56, y = (a[1] + b[1]) / 2 + Math.sin(rot) * wide * 0.56;
        if (fresh || rescaled || Math.hypot(x - c.x, y - c.y) > 40 * scale) Object.assign(c, { x, y, rot });
        else {
          c.x += (x - c.x) * k;
          c.y += (y - c.y) * k;
          const d = rot - c.rot;
          c.rot += Math.atan2(Math.sin(d), Math.cos(d)) * k;
        }
        q.setFromAxisAngle(Z, c.rot);
        cars[i].setMatrixAt(n, m.compose(p.set(c.x, c.y, z), q, s.set(g * FAT, g, g * FAT)));
        const len = model.cars[i].length * g;
        shadows.setMatrixAt(ns++, m.compose(p.set(c.x + g * 0.7, c.y - g * 0.85, z * 1.04 + 0.05), q, s.set(wide * 1.75, len * 1.28, 1)));
        if (!i) {
          const L = 11 * g, ahead = len / 2 + L / 2 - 0.4 * g;
          beams.setMatrixAt(nb++, m.compose(p.set(c.x - Math.sin(c.rot) * ahead, c.y + Math.cos(c.rot) * ahead, z * 1.05 + 0.1), q, s.set(wide * 2.6, L, 1)));
        }
      });
      n++;
    }
    for (const c of cars) { c.count = n; c.instanceMatrix.needsUpdate = true; }
    shadows.count = ns;
    beams.count = this.dark ? nb : 0;
    shadows.instanceMatrix.needsUpdate = beams.instanceMatrix.needsUpdate = true;
  }

  /** Reflets : petit studio lumineux calculé une seule fois. */
  initEnvironment() {
    const gen = new THREE.PMREMGenerator(this.renderer);
    const env = gen.fromScene(new RoomEnvironment(), 0.04).texture;
    for (const s of [this.low, this.high]) {
      s.environment = env;
      s.environmentRotation.set(Math.PI / 2, 0, 0); // la carte a l'axe Z vers le haut
    }
    gen.dispose();
  }

  draw(args, first) {
    if (!this.line && !this.selected && !this.journey) return;
    const M = (args && args.defaultProjectionData && args.defaultProjectionData.mainMatrix) || (args && args.modelViewProjectionMatrix) || args;
    this.renderer.resetState();
    if (!this.low.environment) { this.initEnvironment(); this.renderer.resetState(); }
    if (first) this.update(Date.now());
    const o = this.origin;
    // Caméra placée à sa vraie position (mètres) : nécessaire pour des reflets justes.
    const tr = this.map.transform;
    const cl = tr.getCameraLngLat();
    const [cx, cy] = this.local(cl.lng, cl.lat);
    this.camera.position.set(cx, cy, tr.getCameraAltitude());
    this.camera.projectionMatrix.fromArray(M)
      .multiply(new THREE.Matrix4().makeTranslation(o.x, o.y, 0).scale(new THREE.Vector3(o.s, -o.s, o.s)))
      .multiply(new THREE.Matrix4().makeTranslation(this.camera.position));
    this.camera.projectionMatrixInverse.copy(this.camera.projectionMatrix).invert();
    if (!first) this.renderer.clearDepth(); // les véhicules restent visibles devant les bâtiments
    this.renderer.render(first ? this.low : this.high, this.camera);
    if (!first && (this.list.length || this.selected)) this.map.triggerRepaint();
  }
}
