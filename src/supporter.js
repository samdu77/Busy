// Page Supporter : essayer les bonus, s'abonner, entrer sa clé, gérer son abonnement.
import { LIVERIES, LOOKS, byId } from './lib/looks.js';
import { Showcase } from './map/showcase.js';

const X = '<svg class="ico" viewBox="0 0 24 24"><path d="M6 6l12 12M18 6 6 18"/></svg>';
const BACK = '<svg class="ico" viewBox="0 0 24 24"><path d="M15 5l-7 7 7 7"/></svg>';
const PLAY = '<svg class="ico" viewBox="0 0 24 24"><path d="M8 5.5v13l10.5-6.500z" fill="currentColor"/></svg>';
const NEXT = '<svg class="ico" viewBox="0 0 24 24"><path d="M4 12a8 8 0 0 1 13.7-5.600L20 8.500M20 4v4.500h-4.500M20 12a8 8 0 0 1-13.7 5.600L4 15.500M4 20v-4.500h4.5"/></svg>';

const RIDES = [
  { mode: 'bus', name: 'Bus', color: '#00A88F' },
  { mode: 'tram', name: 'Tram', color: '#E2231A' },
  { mode: 'metro', name: 'Métro', color: '#6E4C9F' },
  { mode: 'rer', name: 'RER', color: '#3F7FC0' },
  { mode: 'train', name: 'Train', color: '#8D5E2A' },
];

const MSG = {
  empty: 'Colle ta clé dans le champ avant de l’activer.',
  paste: 'Collage impossible : appuie longtemps dans le champ, puis « Coller ».',
  testing: 'Vérification…',
  unknown: 'Clé inconnue ou abonnement terminé. Vérifie que tu l’as copiée en entier.',
  full: 'Cette clé sert déjà sur le nombre maximum de téléphones. Retire-la d’un autre téléphone, puis réessaie.',
  network: 'Pas de réponse. Vérifie ta connexion, puis réessaie.',
  server: 'Le service de paiement a un problème. Réessaie dans quelques minutes.',
};

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const link = (href, cls, label) => `<a class="${cls}" href="${esc(href)}" target="_blank" rel="noopener">${label}</a>`;

/**
 * @param el   panneau de la page
 * @param offer prix et liens (offer.js)
 * @param supporter état de l'abonnement (lib/supporter.js)
 * @param unlocked () → les bonus s'appliquent-ils à l'appli ? (abonné, ou démo)
 * @param get, set  lecture et enregistrement des choix : livree, look, arcade
 * @param apply applique les choix à toute l'appli
 * @param bar   (sombre) → couleur des icônes de la barre d'état
 */
export function setupSupporter(el, { offer, supporter, unlocked, demoOn, get, set, apply, play, hear, paste, demo, close, toast, bar }) {
  const ready = !!(offer.checkout && offer.org);
  let view = 'main'; // main ou key
  let ride = 0;
  let busy = false;
  let trial = {}; // choix essayés sans abonnement : ils restent dans cette page
  let stage = null; // vitrine : une seule pour toute la vie de l'appli

  const chosen = (k) => (unlocked() ? get(k) : trial[k] || '');
  const since = () => new Date(supporter.since).toLocaleDateString('fr-FR', { month: 'long', year: 'numeric' });

  const swatches = (key, list) => `<div class="swatches" role="group">${list.map((x) => `<button data-${key}="${x.id}" aria-pressed="${x.id === chosen(key)}" data-fx="tap"><i style="background:${x.dot || x.accent}"></i>${esc(x.name)}</button>`).join('')}</div>`;

  function footer() {
    if (supporter.active) {
      return `<p class="sup-thanks"><b>Merci, tu fais avancer Busy !</b>Supporter depuis ${since()}.</p>
        ${offer.portal ? link(offer.portal, 'btn wide out', 'Gérer ou résilier') : ''}<button class="link" data-s="release">Retirer ma clé de ce téléphone</button>`;
    }
    const over = supporter.ended ? '<p class="sup-thanks"><b>Ton abonnement est terminé.</b>Tes choix t’attendent si tu reviens.</p>' : '';
    if (!ready) {
      return `${over}<button class="btn primary wide" disabled>Bientôt disponible</button>
        ${demoOn() ? '' : '<button class="link" data-s="demo">Tout essayer dans la démo</button>'}`;
    }
    return `${over}<a class="btn primary wide out" href="${esc(offer.checkout)}" target="_blank" rel="noopener" data-s="buy">Devenir Supporter · ${offer.price}/mois</a>
      <p class="sup-terms">Renouvelé chaque mois, résiliable à tout moment.</p>
      <div class="sup-links"><button class="link" data-s="key">J’ai ma clé</button>${demoOn() ? '' : '<button class="link" data-s="demo">Essayer dans la démo</button>'}</div>`;
  }

  function renderMain() {
    el.innerHTML = `<div class="sup-stage">
        <div class="sup-title"><h2>Supporter</h2><p>Soutiens Busy et change son look.</p></div>
        <button class="icon-btn" data-s="close" data-fx="close" aria-label="Fermer">${X}</button>
        <b class="sup-name" id="sup-name" role="status"></b>
        <button class="sup-ride" data-s="ride" data-fx="none" aria-label="Changer de véhicule">${NEXT}<span id="sup-ride"></span></button></div>
      <div class="panel-body sup-body">
        <h3 class="label">Livrées 3D, sur tous les véhicules</h3>${swatches('livree', LIVERIES)}
        <h3 class="label">Couleurs des boutons et de la carte</h3>${swatches('look', LOOKS)}
        <h3 class="label">Son</h3>
        <div class="group"><div class="opt sup-sound"><button class="sup-play" data-s="hear" data-fx="none" aria-label="Écouter l’ambiance Arcade">${PLAY}</button><span><b>Ambiance Arcade</b><small>Les sons d’une vieille borne de jeu</small></span>${unlocked() ? `<button class="opt-sw" role="switch" data-s="arcade" data-fx="none" aria-checked="${get('arcade') === '1'}" aria-label="Utiliser l’ambiance Arcade"><i class="sw"></i></button>` : ''}</div></div>
        <p class="note small">Horaires, itinéraires et guidage restent gratuits pour tout le monde.${ready ? ' Polar gère le paiement et la facture. Ta clé t’attend ensuite dans ton espace client.' : ''}</p>
      </div>
      <footer class="sup-foot">${footer()}</footer>`;
    if (!stage) {
      const canvas = document.createElement('canvas');
      canvas.setAttribute('aria-label', 'Véhicule en 3D dans la livrée choisie');
      stage = new Showcase(canvas);
    }
    el.querySelector('.sup-stage').prepend(stage.canvas);
    dress(false);
    stage.run(true);
  }

  function renderKey() {
    stage.run(false);
    el.innerHTML = `<div class="t-top"><button class="icon-btn" data-s="back" aria-label="Retour">${BACK}</button><button class="icon-btn" data-s="close" data-fx="close" aria-label="Fermer">${X}</button></div>
      <div class="t-page enter"><h2>Active ta clé</h2>
        <p>Après le paiement, ta clé t’attend dans ton espace client Polar. Connecte-toi avec le mail de ton achat, copie la clé, puis colle-la ici.</p>
        <div class="row"><input id="s-key" class="field" type="text" autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck="false" placeholder="Ta clé Supporter" aria-label="Clé Supporter"><button class="btn" data-s="paste">Coller</button></div>
        <p class="t-msg" id="s-msg" role="status"></p>
        <footer><button class="btn wide primary" data-s="activate">Activer</button>${offer.portal ? link(offer.portal, 'btn wide out', 'Retrouver ma clé') : ''}</footer></div>`;
  }

  function render() {
    // Un thème essayé colore cette page, pas le reste de l'appli.
    el.style.setProperty('--accent', byId(LOOKS, chosen('look')).accent);
    if (view === 'key') renderKey(); else renderMain();
    bar(view === 'main'); // la vitrine est sombre, même en thème clair
  }

  /** Met la vitrine et les pastilles à jour. */
  function dress(hop = true) {
    const r = RIDES[ride], livery = byId(LIVERIES, chosen('livree'));
    stage.show({ mode: r.mode, color: r.color, livery: livery.id, hop });
    el.querySelector('#sup-name').textContent = livery.name;
    el.querySelector('#sup-ride').textContent = r.name;
    el.style.setProperty('--accent', byId(LOOKS, chosen('look')).accent);
    for (const key of ['livree', 'look']) for (const b of el.querySelectorAll(`[data-${key}]`)) b.setAttribute('aria-pressed', b.dataset[key] === chosen(key));
  }

  function choose(key, id) {
    if (unlocked()) { set(key, id); apply(); } else trial[key] = id;
    dress(key === 'livree');
  }

  const say = (k, cls = '') => {
    const m = el.querySelector('#s-msg');
    if (m) { m.textContent = k ? MSG[k] : ''; m.className = 't-msg ' + cls; }
    if (cls === 'bad') play('error');
  };

  async function activate(b) {
    busy = b.disabled = true;
    say('testing');
    const r = await supporter.activate(el.querySelector('#s-key').value);
    busy = b.disabled = false;
    if (r !== 'ok') return say(r, 'bad');
    // Ce qui était essayé devient le vrai réglage.
    for (const k of ['livree', 'look']) if (trial[k]) set(k, trial[k]);
    trial = {};
    apply();
    play('arrive');
    view = 'main';
    render();
    party();
  }

  /** Pluie de confettis à la couleur choisie, une seule fois. */
  function party() {
    const box = document.createElement('div');
    box.className = 'confetti';
    box.innerHTML = Array.from({ length: 34 }, (_, i) => `<i style="--x:${(i * 37) % 100};--d:${((i * 53) % 60) / 100}s;--r:${(i * 71) % 360}deg;--c:${LOOKS[i % LOOKS.length].accent}"></i>`).join('');
    el.append(box);
    setTimeout(() => box.remove(), 3200);
  }

  el.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-s], [data-livree], [data-look]');
    if (!b || busy) return;
    if (b.dataset.livree != null) return choose('livree', b.dataset.livree);
    if (b.dataset.look != null) return choose('look', b.dataset.look);
    switch (b.dataset.s) {
      case 'close': return close();
      case 'back': view = 'main'; return render();
      case 'key': view = 'key'; return render();
      // Le paiement s'ouvre dans le navigateur ; au retour, la page attend la clé.
      case 'buy': setTimeout(() => { view = 'key'; render(); }, 600); return;
      case 'demo':
        for (const k of ['livree', 'look']) if (trial[k]) set(k, trial[k]);
        return demo();
      case 'ride': ride = (ride + 1) % RIDES.length; play(RIDES[ride].mode); return dress();
      case 'hear': return hear('arcade') || toast('Ton téléphone est en silencieux.');
      case 'arcade': {
        const on = get('arcade') !== '1';
        set('arcade', on ? '1' : '');
        b.setAttribute('aria-checked', on);
        apply();
        return play('ok');
      }
      case 'paste':
        try {
          const t = ((await paste()) || '').trim();
          if (!t) throw new Error('vide');
          el.querySelector('#s-key').value = t;
          say('');
        } catch { say('paste', 'bad'); }
        return;
      case 'activate': return activate(b);
      case 'release': {
        busy = b.disabled = true;
        const r = await supporter.release();
        busy = b.disabled = false;
        if (r !== 'ok') return toast(MSG.network, { bad: true });
        apply();
        play('off');
        toast('Clé retirée de ce téléphone. L’abonnement continue tant que tu ne l’as pas résilié.');
        return render();
      }
    }
  });

  return {
    show() { view = 'main'; render(); },
    hide() { if (stage) stage.run(false); },
    /** Retour d'Android : depuis la clé, on revient à la page. */
    back() {
      if (view !== 'key') return false;
      view = 'main';
      render();
      return true;
    },
    /** L'appli passe en arrière-plan ou revient. */
    pause(on) { if (stage && view === 'main') stage.run(!on); },
  };
}
