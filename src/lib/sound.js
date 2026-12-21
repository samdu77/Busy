// Sons de l'interface, fabriqués par le code : aucun fichier à charger.
// Une seule gamme (mi majeur pentatonique) et un seul timbre de base, une lame de bois
// adoucie, pour que tous les sons aillent ensemble. Chaque mode de transport a sa couleur.

const N = { 'G#4': 415.3, B4: 493.88, 'C#5': 554.37, E5: 659.26, 'F#5': 739.99, 'G#5': 830.61, B5: 987.77, 'C#6': 1108.73, E6: 1318.51, 'F#6': 1479.98, B6: 1975.53 };

/* ---------- Synthèse (échantillons, sans navigateur) ---------- */

class Track {
  constructor(seconds, rate) {
    this.rate = rate;
    this.x = new Float32Array(Math.ceil(seconds * rate));
  }

  /**
   * Son pur : attaque courte, extinction exponentielle.
   * @param f fréquence (Hz) ; `from` : fréquence de départ, rejointe en `glide` s
   */
  tone(at, f, { a = 0.3, decay = 0.06, attack = 0.002, from = f, glide = 0.012 } = {}) {
    const { x, rate } = this;
    let phase = 0;
    for (let i = Math.floor(at * rate); i < x.length; i++) {
      const t = i / rate - at;
      if (t < 0) continue;
      const env = Math.min(1, t / attack) * Math.exp(-Math.max(0, t - attack) / decay);
      if (t > attack && env < 1e-4) break;
      phase += (2 * Math.PI * (f + (from - f) * Math.exp(-t / glide))) / rate;
      x[i] += a * env * Math.sin(phase);
    }
    return this;
  }

  /** Lame de bois : fondamentale, octave discrète, et un éclat aigu très bref à l'attaque. */
  wood(at, f, { a = 0.3, decay = 0.11, bright = 1 } = {}) {
    this.tone(at, f, { a, decay });
    this.tone(at, f * 2, { a: a * 0.16, decay: decay * 0.6 });
    this.tone(at, f * 3.93, { a: a * 0.13 * bright, decay: 0.016 });
    return this.click(at, { a: a * 0.12 * bright, decay: 0.0016 });
  }

  /** Cloche : partiels inharmoniques, qui s'éteignent d'autant plus vite qu'ils sont aigus. */
  bell(at, f, { a = 0.3, decay = 0.22 } = {}) {
    for (const [m, g, d] of [[1, 1, 1], [2, 0.32, 0.7], [2.76, 0.3, 0.5], [5.4, 0.16, 0.22]]) this.tone(at, f * m, { a: a * g, decay: decay * d, attack: 0.0015 });
    return this.click(at, { a: a * 0.1, decay: 0.002 });
  }

  /** Contact : une pincée de bruit filtré. */
  click(at, { a = 0.1, decay = 0.002, low = 6500, high = 1200 } = {}) { return this.noise(at, { a, attack: 0.0003, decay, low, high }); }

  /** Bruit filtré ; `low` peut glisser jusqu'à `to` pour donner un souffle qui monte ou descend. */
  noise(at, { a = 0.1, attack = 0.03, decay = 0.06, low = 2000, to = low, high = 300, over = 0.12 } = {}) {
    const { x, rate } = this;
    let seed = 22222, l1 = 0, l2 = 0, h = 0, prev = 0;
    const kh = Math.exp((-2 * Math.PI * high) / rate);
    for (let i = Math.floor(at * rate); i < x.length; i++) {
      const t = i / rate - at;
      if (t < 0) continue;
      const env = Math.min(1, t / attack) * Math.exp(-Math.max(0, t - attack) / decay);
      if (t > attack && env < 1e-4) break;
      seed = (seed * 48271) % 2147483647;
      const n = (seed / 2147483647) * 2 - 1;
      const cut = low + (to - low) * Math.min(1, t / over);
      const k = 1 - Math.exp((-2 * Math.PI * cut) / rate);
      l1 += k * (n - l1);
      l2 += k * (l1 - l2);
      h = kh * (h + l2 - prev); // enlève les graves
      prev = l2;
      x[i] += a * env * h * 3;
    }
    return this;
  }

  /** Petite pièce : quatre échos croisés, à peine perceptibles, qui donnent de l'air. */
  room(wet = 0.12, size = 1) {
    const { x, rate } = this;
    const lens = [0.0113, 0.0171, 0.0237, 0.0293].map((s) => Math.round(s * size * rate));
    const lines = lens.map((n) => new Float32Array(n));
    const at = [0, 0, 0, 0], soft = [0, 0, 0, 0];
    for (let i = 0; i < x.length; i++) {
      const out = lines.map((l, k) => l[at[k]]);
      const sum = (out[0] + out[1] + out[2] + out[3]) / 2;
      const dry = x[i];
      for (let k = 0; k < 4; k++) {
        soft[k] += 0.45 * ((out[k] - sum) * 0.72 - soft[k]);
        lines[k][at[k]] = dry * (k % 2 ? -0.5 : 0.5) + soft[k];
        at[k] = (at[k] + 1) % lens[k];
      }
      x[i] = dry + wet * (out[0] - out[1] + out[2] - out[3]);
    }
    return this;
  }

  /** Fondu final, puis niveau de crête voulu : aucun claquement, aucun écrêtage. */
  finish(peak) {
    const { x, rate } = this;
    const fade = Math.min(x.length, Math.round(0.012 * rate));
    for (let i = 0; i < fade; i++) x[x.length - 1 - i] *= i / fade;
    let max = 0;
    for (const v of x) max = Math.max(max, Math.abs(v));
    if (max > 0) for (let i = 0; i < x.length; i++) x[i] *= peak / max;
    return x;
  }
}

/* ---------- Les sons ---------- */

const steps = (t, notes, gap, o) => { notes.forEach((n, i) => t.wood(i * gap, N[n], typeof o === 'function' ? o(i) : o)); return t; };

/** nom → [durée (s), niveau, fabrication] */
export const SOUNDS = {
  // Boutons
  tap: [0.09, 0.24, (t) => t.tone(0, N['C#5'], { a: 0.5, from: 980, glide: 0.006, decay: 0.017 }).click(0, { a: 0.2 })],
  main: [0.26, 0.25, (t) => t.tone(0, N['C#5'], { a: 0.3, from: 980, glide: 0.006, decay: 0.016 }).wood(0.004, N.E5, { a: 0.4, decay: 0.07 }).room(0.1)],
  seg0: [0.2, 0.24, (t) => t.wood(0, N.E5, { decay: 0.05 }).room(0.08)],
  seg1: [0.2, 0.24, (t) => t.wood(0, N['F#5'], { decay: 0.05 }).room(0.08)],
  seg2: [0.2, 0.24, (t) => t.wood(0, N.B5, { decay: 0.05 }).room(0.08)],
  on: [0.28, 0.26, (t) => steps(t, ['E5', 'B5'], 0.055, (i) => ({ a: 0.25 + 0.08 * i, decay: 0.06 })).room(0.1)],
  off: [0.28, 0.22, (t) => steps(t, ['B5', 'E5'], 0.055, (i) => ({ a: 0.3 - 0.05 * i, decay: 0.05, bright: 0.6 })).room(0.08)],
  // Panneaux
  open: [0.36, 0.22, (t) => t.noise(0, { a: 0.09, attack: 0.05, decay: 0.05, low: 700, to: 3200, over: 0.13 }).wood(0.012, N.B4, { a: 0.2, decay: 0.06, bright: 0.5 }).wood(0.07, N['F#5'], { a: 0.28, decay: 0.08 }).room(0.14)],
  close: [0.32, 0.17, (t) => t.noise(0, { a: 0.08, attack: 0.03, decay: 0.05, low: 2800, to: 600, over: 0.12 }).wood(0.006, N['F#5'], { a: 0.24, decay: 0.05, bright: 0.5 }).wood(0.06, N.B4, { a: 0.24, decay: 0.07, bright: 0.4 }).room(0.12)],
  snap: [0.1, 0.2, (t) => t.tone(0, N.B4, { a: 0.5, from: 760, glide: 0.008, decay: 0.02 }).tone(0, N.B5, { a: 0.1, decay: 0.012 }).click(0, { a: 0.1, low: 3500 })],
  // Un arrêt choisi : une goutte
  stop: [0.3, 0.27, (t) => t.tone(0, N.B5, { a: 0.5, from: 460, glide: 0.028, decay: 0.055, attack: 0.003 }).tone(0.075, N.E6, { a: 0.14, from: 900, glide: 0.02, decay: 0.035 }).room(0.16)],
  // Une couleur par mode de transport
  bus: [0.34, 0.27, (t) => t.wood(0, N.B4, { a: 0.3, decay: 0.09, bright: 0.6 }).wood(0.085, N.E5, { a: 0.34, decay: 0.1, bright: 0.7 }).room(0.12)],
  tram: [0.62, 0.19, (t) => t.bell(0, N.E6, { a: 0.3, decay: 0.16 }).bell(0.11, N.E6, { a: 0.22, decay: 0.2 }).room(0.16)],
  metro: [0.36, 0.26, (t) => t.wood(0, N['F#5'], { a: 0.26, decay: 0.045, bright: 1.5 }).wood(0.06, N.B5, { a: 0.26, decay: 0.045, bright: 1.5 }).wood(0.12, N['C#6'], { a: 0.32, decay: 0.09, bright: 1.3 }).room(0.13)],
  rer: [0.6, 0.27, (t) => { for (const [n, d] of [['B4', 0], ['F#5', 0.018], ['B5', 0.036]]) t.tone(d, N[n], { a: 0.2, attack: 0.014, decay: 0.16 }).tone(d, N[n] * 2, { a: 0.035, attack: 0.01, decay: 0.08 }); return t.room(0.2, 1.4); }],
  train: [0.8, 0.21, (t) => { for (const [n, d] of [['E5', 0], ['G#5', 0.05], ['B5', 0.1]]) t.tone(d, N[n], { a: 0.18, attack: 0.03, decay: 0.2 }).tone(d, N[n] * 1.004, { a: 0.09, attack: 0.03, decay: 0.2 }); return t.noise(0, { a: 0.04, attack: 0.08, decay: 0.1, low: 1200, to: 2600, over: 0.3 }).room(0.22, 1.6); }],
  // Guidage
  go: [0.75, 0.36, (t) => steps(t, ['B4', 'E5', 'F#5', 'B5'], 0.085, (i) => ({ a: 0.24 + 0.04 * i, decay: 0.08 + 0.035 * i })).room(0.18, 1.3)],
  step: [0.55, 0.42, (t) => t.wood(0, N['F#5'], { a: 0.3, decay: 0.09 }).wood(0.13, N.B5, { a: 0.36, decay: 0.15 }).room(0.16)],
  soon: [1.25, 0.6, (t) => { for (const at of [0, 0.56]) t.bell(at, N.B5, { a: 0.3, decay: 0.09 }).bell(at + 0.12, N.B5, { a: 0.3, decay: 0.09 }).bell(at + 0.24, N.E6, { a: 0.34, decay: 0.2 }); return t.room(0.14); }],
  arrive: [1.4, 0.42, (t) => { steps(t, ['E5', 'G#5', 'B5', 'E6'], 0.1, (i) => ({ a: 0.26 + 0.03 * i, decay: 0.12 + 0.04 * i })); for (const n of ['E5', 'B5', 'E6']) t.tone(0.42, N[n], { a: 0.11, attack: 0.02, decay: 0.3 }); return t.room(0.24, 1.6); }],
  // Résultats
  ok: [0.7, 0.27, (t) => steps(t, ['E5', 'B5', 'E6'], 0.075, (i) => ({ a: 0.26 + 0.04 * i, decay: 0.08 + 0.04 * i })).room(0.18, 1.2)],
  error: [0.36, 0.3, (t) => { for (const [at, f] of [[0, N.B4], [0.12, N['G#4']]]) t.tone(at, f, { a: 0.36, from: f * 1.12, glide: 0.02, decay: 0.05, attack: 0.004 }).tone(at, f * 2, { a: 0.2, decay: 0.035, attack: 0.004 }).tone(at, f * 3, { a: 0.08, decay: 0.02 }); return t.room(0.08); }],
};

/** Échantillons d'un son (mono, entre −1 et 1). */
export function render(name, rate = 48000) {
  const [seconds, level, make] = SOUNDS[name];
  return make(new Track(seconds, rate)).finish(level);
}

/* ---------- Lecture ---------- */

const IDLE = 8000; // ms : au-delà, on libère la sortie audio (batterie)

export class SoundPlayer {
  constructor() {
    this.enabled = true;
    this.silent = false; // téléphone en silencieux ou en vibreur
    this.ctx = null;
    this.buffers = new Map();
    this.last = {};
    this.log = null; // relevé des sons joués, pour les vérifications
  }

  /** À appeler pendant un geste de l'utilisateur : le navigateur l'exige pour ouvrir le son. */
  wake() {
    if (!this.enabled || this.silent) return;
    if (!this.ctx) {
      const Ctx = globalThis.AudioContext || globalThis.webkitAudioContext;
      if (!Ctx) return;
      this.ctx = new Ctx({ latencyHint: 'interactive' });
      this.out = this.ctx.createGain();
      this.out.gain.value = 0.9;
      this.out.connect(this.ctx.destination);
      this.prepare();
    }
    if (this.ctx.state === 'suspended') this.ctx.resume().catch(() => {});
    this.rest();
  }

  /** Fabrique les sons un par un, quand l'appli n'a rien d'autre à faire. */
  prepare() {
    const idle = globalThis.requestIdleCallback || ((f) => setTimeout(f, 60));
    const todo = Object.keys(SOUNDS).filter((n) => !this.buffers.has(n));
    if (!todo.length) return;
    idle(() => { this.buffer(todo[0]); this.prepare(); });
  }

  buffer(name) {
    let b = this.buffers.get(name);
    if (!b) {
      const x = render(name, this.ctx.sampleRate);
      b = this.ctx.createBuffer(1, x.length, this.ctx.sampleRate);
      b.copyToChannel(x, 0);
      this.buffers.set(name, b);
    }
    return b;
  }

  /** @param o {gain, rate} niveau et hauteur relatifs */
  play(name, { gain = 1, rate = 1 } = {}) {
    if (!SOUNDS[name] || !this.enabled || this.silent) return;
    const now = Date.now();
    if (now - (this.last[name] || 0) < 45) return; // double appui : un seul son
    this.last[name] = now;
    if (this.log) this.log.push([now, name]);
    this.wake();
    if (!this.ctx) return;
    if (this.ctx.state === 'running') this.start(name, gain, rate);
    // Sortie en train de s'ouvrir : on joue dès qu'elle est prête, ou pas du tout si c'est trop tard.
    else this.ctx.resume().then(() => { if (Date.now() - now < 400) this.start(name, gain, rate); }).catch(() => {});
  }

  start(name, gain, rate) {
    const src = this.ctx.createBufferSource();
    src.buffer = this.buffer(name);
    // Une infime variation à chaque appui : la répétition ne lasse pas.
    src.playbackRate.value = rate * (1 + (Math.random() - 0.5) * 0.012);
    const g = this.ctx.createGain();
    g.gain.value = gain * (0.94 + Math.random() * 0.12);
    src.connect(g).connect(this.out);
    src.start();
  }

  rest() {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => { if (this.ctx && this.ctx.state === 'running') this.ctx.suspend().catch(() => {}); }, IDLE);
  }
}
