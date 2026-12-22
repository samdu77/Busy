// Réponse de l'interface à chaque geste : un son et une vibration courte, toujours les mêmes.
import { SoundPlayer } from './lib/sound.js';

const FILES = {
  arcade: new URL('./sounds/arcade.ogg', import.meta.url).href,
  bois: new URL('./sounds/bois.ogg', import.meta.url).href,
  bulles: new URL('./sounds/bulles.ogg', import.meta.url).href,
  cristal: new URL('./sounds/cristal.ogg', import.meta.url).href,
  transports: new URL('./sounds/transports.ogg', import.meta.url).href,
};
const player = new SoundPlayer(async (name) => {
  const r = await fetch(FILES[name]);
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return r.arrayBuffer();
});

// Vibration qui accompagne chaque son (types définis dans BusyNativePlugin).
const FEEL = {
  tap: 'tick', main: 'click', seg0: 'tick', seg1: 'tick', seg2: 'tick', on: 'on', off: 'off',
  open: 'tick', close: 'tick', snap: 'tick', stop: 'click',
  bus: 'click', tram: 'click', metro: 'click', rer: 'click', train: 'click',
  go: 'confirm', ok: 'confirm', error: 'reject',
};
// Pendant le guidage, le téléphone est souvent en poche : vibrations franches, calées sur les notes (ms).
const BUZZ = {
  step: [60, 70, 140],
  soon: [55, 65, 55, 65, 200, 220, 55, 65, 55, 65, 260],
  arrive: [40, 68, 40, 68, 40, 68, 40, 106, 300],
};
// Sans l'appli Android (navigateur) : durées approchantes.
const WEB = { tick: 8, click: 14, on: 14, off: 8, confirm: [12, 60, 22], reject: [22, 50, 22] };

const vibrate = (p) => { try { navigator.vibrate && navigator.vibrate(p); } catch { /* pas de vibreur */ } };

export const fx = {
  player,
  touch: true,
  native: null, // greffon Android

  /**
   * @param native greffon Android, ou null dans un navigateur
   * @param mood   ambiance sonore (voir MOODS)
   */
  init({ native, sound, mood, touch }) {
    this.native = native;
    this.touch = touch;
    player.enabled = sound;
    player.setMood(mood);
    if (sound) player.prepare();
    if (native) {
      const apply = (r) => { player.silent = !!r.silent; };
      native.ringer().then(apply).catch(() => {});
      native.addListener('ringer', apply);
    }
    const doc = document;
    // La sortie audio s'ouvre dès que le doigt se pose : le son est prêt quand il se lève.
    doc.addEventListener('pointerdown', () => player.wake(), { capture: true, passive: true });
    doc.addEventListener('click', (e) => {
      const el = e.target.closest('button, a[href]');
      const name = el && !el.disabled && soundOf(el);
      if (name) this.play(name);
    }, true);
  },

  play(name, opts) {
    player.play(name, opts);
    if (!this.touch) return;
    if (BUZZ[name]) vibrate(BUZZ[name]);
    else if (FEEL[name]) this.feel(FEEL[name]);
  },

  feel(kind) {
    if (this.native) this.native.feel({ kind }).catch(() => {});
    else vibrate(WEB[kind]);
  },

  setSound(on) { if (on) player.enabled = true; this.play(on ? 'on' : 'off'); player.enabled = on; },
  /** Change d'ambiance et la fait entendre. */
  async setMood(mood) { player.wake(); await player.setMood(mood); this.play('ok'); },
  setTouch(on) { this.touch = on; this.play(on ? 'on' : 'off'); },
};

/** Son d'un bouton d'après son rôle. `data-fx` impose un autre son, ou le silence avec « none ». */
function soundOf(el) {
  const own = el.dataset.fx;
  if (own) return own === 'none' ? '' : own;
  const seg = el.closest('.seg');
  if (seg) return `seg${Math.min(2, [...seg.children].indexOf(el))}`;
  return el.matches('.primary, .hot') ? 'main' : 'tap';
}
