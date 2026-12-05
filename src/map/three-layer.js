// Couche 3D (three.js) intégrée à la carte : véhicules low-poly et poteaux d'arrêt.
import * as THREE from 'three';
import maplibregl from 'maplibre-gl';
import { vehicleModel, stopPostGeometry } from './models.js';

const EARTH = 40075016.686;

export class TransitLayer {
  constructor() {
    this.id = 'busy-3d';
    this.type = 'custom';
    this.renderingMode = '3d';
    this.objects = new Map();
    this.list = [];
    this.origin = null;
    this.line = null;
    this.posts = null;
    this.lastFrame = 0;
    this.lastPostScale = 0;
    this.postColor = 0xf2f3f5;
  }

  onAdd(map, gl) {
    this.map = map;
    this.camera = new THREE.Camera();
    this.scene = new THREE.Scene();
    this.scene.add(new THREE.AmbientLight(0xffffff, 1.9));
    const sun = new THREE.DirectionalLight(0xffffff, 2.4);
    sun.position.set(-0.45, -0.7, 1);
    this.scene.add(sun);
    this.root = new THREE.Group();
    this.scene.add(this.root);
    this.material = new THREE.MeshLambertMaterial({ vertexColors: true });
    this.postMaterial = new THREE.MeshLambertMaterial({ color: this.postColor });
    this.renderer = new THREE.WebGLRenderer({ canvas: map.getCanvas(), context: gl, antialias: true });
    this.renderer.autoClear = false;
  }

  /** Coordonnées locales en mètres autour de l'origine (x = est, y = nord). */
  local(lon, lat) {
    const m = maplibregl.MercatorCoordinate.fromLngLat([lon, lat], 0);
    return [(m.x - this.origin.x) / this.origin.s, -(m.y - this.origin.y) / this.origin.s];
  }

  setLine(line, stops, center) {
    this.clear();
    const m = maplibregl.MercatorCoordinate.fromLngLat(center, 0);
    this.origin = { x: m.x, y: m.y, z: m.z, s: m.meterInMercatorCoordinateUnits(), lat: center[1] };
    this.line = line;
    if (stops.length) {
      this.posts = new THREE.InstancedMesh(stopPostGeometry(), this.postMaterial, stops.length);
      this.posts.frustumCulled = false;
      this.postPos = stops.map((s) => this.local(s.lon, s.lat));
      this.root.add(this.posts);
      this.lastPostScale = 0;
    }
    this.map.triggerRepaint();
  }

  setPostColor(hex) {
    this.postColor = hex;
    if (this.postMaterial) this.postMaterial.color.setHex(hex);
    if (this.map) this.map.triggerRepaint();
  }

  /** @param list [{id, pose(t) → {pos:[lon,lat], bearing} | null}] */
  setVehicles(list) {
    this.list = list;
    const ids = new Set(list.map((v) => v.id));
    for (const [id, o] of this.objects) {
      if (!ids.has(id)) { this.root.remove(o.mesh); this.objects.delete(id); }
    }
    if (this.map) this.map.triggerRepaint();
  }

  clear() {
    this.list = [];
    for (const o of this.objects.values()) this.root.remove(o.mesh);
    this.objects.clear();
    if (this.posts) { this.root.remove(this.posts); this.posts.dispose(); this.posts = null; }
    this.origin = null;
    this.line = null;
    if (this.map) this.map.triggerRepaint();
  }

  update(now) {
    const dt = Math.min(0.25, (now - this.lastFrame) / 1000 || 0.016);
    this.lastFrame = now;
    const zoom = this.map.getZoom();
    const mpp = (EARTH * Math.cos((this.origin.lat * Math.PI) / 180)) / (512 * 2 ** zoom);
    const model = vehicleModel(this.line.mode, this.line.color);
    const grow = Math.max(0.85, Math.min(2.4, 0.85 + (zoom - 11) * 0.26)); // plus gros quand on zoome
    const scale = Math.max(1, Math.min(900, (model.px * grow * mpp) / model.length));
    const k = 1 - Math.exp(-dt * 5);
    for (const v of this.list) {
      const pose = v.pose(now);
      let o = this.objects.get(v.id);
      if (!pose) {
        if (o) o.mesh.visible = false;
        continue;
      }
      const [x, y] = this.local(pose.pos[0], pose.pos[1]);
      const rot = (-pose.bearing * Math.PI) / 180;
      if (!o) {
        const mesh = new THREE.Mesh(model.geometry, this.material);
        mesh.frustumCulled = false;
        o = { mesh, x, y, rot, grow: 0 };
        this.objects.set(v.id, o);
        this.root.add(mesh);
      } else {
        const jump = Math.hypot(x - o.x, y - o.y);
        const kk = jump > 40 * scale ? 1 : k;
        o.x += (x - o.x) * kk;
        o.y += (y - o.y) * kk;
        let d = rot - o.rot;
        d = Math.atan2(Math.sin(d), Math.cos(d));
        o.rot += d * Math.min(1, k * 1.5);
      }
      o.grow = Math.min(1, o.grow + dt * 3);
      o.mesh.visible = true;
      o.mesh.position.set(o.x, o.y, 0);
      o.mesh.rotation.z = o.rot;
      o.mesh.scale.setScalar(scale * (0.3 + 0.7 * o.grow));
    }
    if (this.posts) {
      const ps = Math.max(1, (15 * mpp) / 6.8);
      if (Math.abs(ps - this.lastPostScale) / ps > 0.01) {
        const mat = new THREE.Matrix4();
        const q = new THREE.Quaternion();
        const sc = new THREE.Vector3(ps, ps, ps);
        this.postPos.forEach((p, i) => {
          mat.compose(new THREE.Vector3(p[0], p[1], 0), q, sc);
          this.posts.setMatrixAt(i, mat);
        });
        this.posts.instanceMatrix.needsUpdate = true;
        this.lastPostScale = ps;
      }
    }
  }

  render(gl, args) {
    if (!this.origin || !this.line) return;
    this.update(Date.now());
    const m = (args && args.defaultProjectionData && args.defaultProjectionData.mainMatrix) || (args && args.modelViewProjectionMatrix) || args;
    const o = this.origin;
    const l = new THREE.Matrix4().makeTranslation(o.x, o.y, o.z).scale(new THREE.Vector3(o.s, -o.s, o.s));
    this.camera.projectionMatrix = new THREE.Matrix4().fromArray(m).multiply(l);
    this.renderer.resetState();
    this.renderer.render(this.scene, this.camera);
    if (this.list.length) this.map.triggerRepaint();
  }
}
