// Lecture des sons de l'interface. Ils sont fabriqués par tools/sons et rangés, ambiance par
// ambiance, dans un seul fichier compressé ; la carte dit où commence chacun.
import { MAP } from '../sounds/map.js';

export const MOODS = ['bulles', 'bois', 'cristal', 'arcade']; // arcade : bonus Supporter
const RIDES = 'transports'; // sons des modes de transport, communs à toutes les ambiances

const IDLE = 8000; // ms sans son : au-delà, on libère la sortie audio (batterie)
const AGAIN = 15000; // ms : un son de transport rejoué dans ce délai se fait plus discret

export class SoundPlayer {
  /** @param load (nom) → Promise<ArrayBuffer>, fichier d'une ambiance */
  constructor(load) {
    this.load = load;
    this.enabled = true;
    this.silent = false; // téléphone en silencieux ou en vibreur
    this.mood = MOODS[0];
    this.files = new Map(); // ambiance → Promise<AudioBuffer>
    this.ready = new Map(); // ambiance → AudioBuffer
    this.ctx = null;
    this.last = {}; // son → heure et variante du dernier passage
    this.log = null; // relevé des sons joués, pour les vérifications
  }

  /** Décode une ambiance à l'avance : aucun délai au premier appui. */
  fetch(mood) {
    if (!this.files.has(mood)) {
      const Off = globalThis.OfflineAudioContext;
      this.files.set(mood, Off ? this.load(mood)
        .then((data) => new Off(1, 1, 48000).decodeAudioData(data))
        .then((buf) => { this.ready.set(mood, buf); return buf; })
        .catch((e) => { this.files.delete(mood); console.warn('Sons indisponibles', mood, e); return null; }) : Promise.resolve(null));
    }
    return this.files.get(mood);
  }

  prepare() { return Promise.all([this.fetch(this.mood), this.fetch(RIDES)]); }

  setMood(mood) {
    this.mood = MOODS.includes(mood) ? mood : MOODS[0];
    return this.fetch(this.mood);
  }

  /** À appeler pendant un geste de l'utilisateur : le navigateur l'exige pour ouvrir le son. */
  wake(anyway = false) {
    if ((!this.enabled && !anyway) || this.silent) return;
    if (!this.ctx) {
      const Ctx = globalThis.AudioContext || globalThis.webkitAudioContext;
      if (!Ctx) return;
      this.ctx = new Ctx({ latencyHint: 'interactive' });
      this.out = this.ctx.createGain();
      this.out.connect(this.ctx.destination);
    }
    if (this.ctx.state === 'suspended') this.ctx.resume().catch(() => {});
    clearTimeout(this.timer);
    this.timer = setTimeout(() => { if (this.ctx.state === 'running') this.ctx.suspend().catch(() => {}); }, IDLE);
  }

  play(name) {
    const ride = name in MAP[RIDES];
    const file = ride ? RIDES : this.mood;
    const takes = MAP[file][name];
    if (!takes || !this.enabled || this.silent) return;
    const now = Date.now();
    const was = this.last[name] || { at: 0, take: -1 };
    if (now - was.at < 45) return; // double appui : un seul son
    // Jamais deux fois de suite la même variante : la répétition ne lasse pas.
    let take = Math.floor(Math.random() * takes.length);
    if (take === was.take) take = (take + 1) % takes.length;
    this.last[name] = { at: now, take };
    const gain = ride && now - (this.lastRide || 0) < AGAIN ? 0.6 : 1;
    if (ride) this.lastRide = now;
    if (this.log) this.log.push([now, name, take, file]);
    this.wake();
    if (!this.ctx) return;
    const go = () => { if (Date.now() - now < 400) this.start(this.ready.get(file), takes[take], gain); }; // trop tard : on se tait
    if (this.ctx.state === 'running' && this.ready.has(file)) go();
    else Promise.all([this.fetch(file), this.ctx.resume()]).then(go).catch(() => {});
  }

  /** Fait entendre un son d'une autre ambiance, sans la choisir. @returns faux si le téléphone est en silencieux */
  sample(mood, name) {
    if (this.silent) return false;
    this.wake(true);
    if (this.ctx) Promise.all([this.fetch(mood), this.ctx.resume()]).then(() => this.start(this.ready.get(mood), MAP[mood][name][0], 1)).catch(() => {});
    if (this.log) this.log.push([Date.now(), name, 0, mood]);
    return true;
  }

  start(buffer, [from, length], gain) {
    if (!buffer) return;
    const src = this.ctx.createBufferSource();
    src.buffer = buffer;
    const g = this.ctx.createGain();
    g.gain.value = gain;
    src.connect(g).connect(this.out);
    src.start(0, from, length);
  }
}
