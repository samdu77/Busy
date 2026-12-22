// Vitrine 3D de la page Supporter : un véhicule qui roule sur sa ligne, dans la livrée choisie.
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { vehicleModel, vehicleMaterials, dressMaterials } from './models.js';

const FAT = 1.16;
const DOTS = 9, STEP = 13; // stations qui défilent sur la ligne, tous les 13 m
const NIGHT = 0x101217;

export class Showcase {
  constructor(canvas) {
    this.canvas = canvas;
    this.turn = 0; // rotation donnée au doigt
    this.spin = 0; // élan
    canvas.addEventListener('pointerdown', (e) => { this.held = { x: e.clientX, t: this.turn }; canvas.setPointerCapture(e.pointerId); });
    canvas.addEventListener('pointermove', (e) => {
      if (!this.held) return;
      const was = this.turn;
      this.turn = this.held.t + (e.clientX - this.held.x) * 0.011;
      this.spin = (this.turn - was) * 60;
    });
    for (const type of ['pointerup', 'pointercancel']) canvas.addEventListener(type, () => { this.held = null; });
  }

  init() {
    const r = new THREE.WebGLRenderer({ canvas: this.canvas, antialias: true, alpha: true });
    r.toneMapping = THREE.NeutralToneMapping; // reflets doux, couleurs justes
    this.renderer = r;
    this.scene = new THREE.Scene();
    this.scene.fog = new THREE.Fog(NIGHT, 26, 62);
    const gen = new THREE.PMREMGenerator(r);
    this.scene.environment = gen.fromScene(new RoomEnvironment(), 0.04).texture;
    this.scene.environmentRotation.set(Math.PI / 2 + 0.75, 0, 0.5); // les projecteurs se reflètent sur les flancs
    this.scene.environmentIntensity = 0.7;
    gen.dispose();
    const sun = new THREE.DirectionalLight(0xffffff, 1.9);
    sun.position.set(-0.5, 0.95, 0.42);
    const rim = new THREE.DirectionalLight(0x9fc0ff, 0.9);
    rim.position.set(0.9, -0.5, 0.35);
    this.scene.add(sun, rim);
    this.camera = new THREE.PerspectiveCamera(27, 1, 0.5, 120);
    this.camera.up.set(0, 0, 1);
    this.mat = vehicleMaterials();
    this.mat.shield.metalness = 0.12; // de près, un pare-brise trop miroir paraît blanc
    this.world = new THREE.Group(); // ligne et véhicule tournent ensemble
    this.scene.add(this.world);

    const line = new THREE.PlaneGeometry(1, 110);
    this.rail = new THREE.Mesh(line, new THREE.MeshBasicMaterial({ toneMapped: false }));
    this.edge = new THREE.Mesh(line, new THREE.MeshBasicMaterial({ color: 0xffffff, toneMapped: false }));
    this.edge.scale.x = 5.5; this.rail.scale.x = 4.6;
    this.edge.position.z = -0.06; this.rail.position.z = -0.03;
    this.dots = new THREE.InstancedMesh(new THREE.CircleGeometry(1.15, 32), new THREE.MeshBasicMaterial({ color: 0xffffff, toneMapped: false }), DOTS);
    this.dots.frustumCulled = false;
    this.world.add(this.edge, this.rail, this.dots, this.shade());
    this.car = new THREE.Group();
    this.car.scale.set(FAT, 1, FAT);
    this.world.add(this.car);
  }

  /** Ombre douce sous le véhicule et lumière des phares sur la ligne. */
  shade() {
    const paint = (draw) => {
      const c = document.createElement('canvas');
      c.width = 64; c.height = 128;
      draw(c.getContext('2d'));
      return new THREE.CanvasTexture(c);
    };
    this.shadow = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({
      color: 0x000000, transparent: true, opacity: 0.8, depthWrite: false,
      map: paint((x) => { x.filter = 'blur(6px)'; x.fillStyle = '#fff'; x.fillRect(13, 13, 38, 102); }),
    }));
    this.beam = new THREE.Mesh(new THREE.PlaneGeometry(7.4, 13), new THREE.MeshBasicMaterial({
      color: 0xffe9b8, transparent: true, opacity: 0.42, depthWrite: false, blending: THREE.AdditiveBlending,
      map: paint((x) => {
        const g = x.createLinearGradient(0, 128, 0, 0);
        g.addColorStop(0, 'rgba(255,255,255,0.9)'); g.addColorStop(1, 'rgba(255,255,255,0)');
        x.filter = 'blur(5px)'; x.fillStyle = g;
        x.beginPath(); x.moveTo(20, 128); x.lineTo(44, 128); x.lineTo(58, 8); x.lineTo(6, 8); x.fill();
      }),
    }));
    this.shadow.position.z = 0.02; this.beam.position.z = 0.04;
    const g = new THREE.Group();
    g.add(this.shadow, this.beam);
    return g;
  }

  /**
   * @param color couleur de la ligne
   * @param hop   petit bond quand la livrée change
   */
  show({ mode, color, livery, hop = true }) {
    if (!this.renderer) this.init();
    const model = vehicleModel(mode, color, livery);
    dressMaterials(this.mat, livery, true);
    this.rail.material.color.set(color);
    this.car.clear();
    const front = model.cars[0];
    const parts = [this.mat.body, this.mat.glass, this.mat.shield, this.mat.glow];
    for (const c of model.cars) {
      const m = new THREE.Mesh(c.geometry, parts);
      m.position.y = c.offset - front.offset;
      this.car.add(m);
    }
    const nose = front.length / 2;
    this.shadow.scale.set(5.6, model.length * 1.08, 1);
    this.shadow.position.y = nose - model.length / 2;
    this.beam.position.y = nose + 4.6;
    this.long = model.cars.length > 1;
    this.hop = hop ? 1 : 0;
    if (!this.on) this.draw(performance.now());
  }

  run(on) {
    if (on === !!this.on) return;
    this.on = on;
    if (!on) return;
    this.last = performance.now();
    const loop = (t) => { if (!this.on) return; this.draw(t); requestAnimationFrame(loop); };
    requestAnimationFrame(loop);
  }

  draw(t) {
    if (!this.renderer) return;
    const { clientWidth: w, clientHeight: h } = this.canvas;
    if (!w || !h) return;
    const dpr = Math.min(2, devicePixelRatio || 1);
    if (this.canvas.width !== Math.round(w * dpr) || this.canvas.height !== Math.round(h * dpr)) {
      this.renderer.setPixelRatio(dpr);
      this.renderer.setSize(w, h, false);
    }
    const dt = Math.max(0, Math.min(0.1, (t - (this.last || t)) / 1000));
    this.last = t;
    if (!this.held) {
      this.turn += this.spin * dt;
      this.spin *= Math.exp(-2.4 * dt);
    }
    // Balancement lent autour du trois-quarts avant.
    this.world.rotation.z = (this.long ? 0.6 : 0.84) + 0.16 * Math.sin(t / 2600) + this.turn;
    this.hop = Math.max(0, (this.hop || 0) - dt * 2.6);
    this.car.position.z = 1.1 * Math.sin(Math.PI * this.hop) * this.hop;
    const m = new THREE.Matrix4();
    const run = ((t / 1000) * 9) % STEP;
    for (let i = 0; i < DOTS; i++) this.dots.setMatrixAt(i, m.makeTranslation(0, (Math.floor(DOTS / 2) - i) * STEP - run + STEP, 0));
    this.dots.instanceMatrix.needsUpdate = true;
    const far = (this.long ? 26 : 23.5) * Math.max(1, 1.32 / (w / h));
    this.camera.aspect = w / h;
    this.camera.position.set(0, far * 0.93, far * 0.36);
    this.camera.lookAt(0, 0, h < 300 ? 1.7 : 0.7); // petit écran : le véhicule laisse la place au titre
    this.camera.updateProjectionMatrix();
    this.renderer.render(this.scene, this.camera);
  }
}
