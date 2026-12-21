// Tutoriel de démarrage : obtenir sa clé Île-de-France Mobilités, la coller, la tester.
const SITE = 'https://prim.iledefrance-mobilites.fr';
const LAST = 4;

const X = '<svg class="ico" viewBox="0 0 24 24"><path d="M6 6l12 12M18 6 6 18"/></svg>';
const BACK = '<svg class="ico" viewBox="0 0 24 24"><path d="M15 5l-7 7 7 7"/></svg>';
const OUT = '<svg class="ico" viewBox="0 0 24 24"><path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"/></svg>';

const site = (label, cls = '') => `<a class="btn wide out ${cls}" href="${SITE}" target="_blank" rel="noopener">${label}${OUT}</a>`;
const next = (label, cls = 'primary') => `<button class="btn wide ${cls}" data-t="next">${label}</button>`;

const PAGES = [
  () => `<div class="t-lines" aria-hidden="true"><span style="background:#FFCD00;color:#17140A">1</span><span style="background:#5291CE;color:#fff">B</span><span style="background:#E2231A;color:#fff">T9</span><span style="background:#00A88F;color:#fff">38</span></div>
    <h2>Bienvenue dans Busy</h2>
    <p>Bus, métro, RER, tram et train d’Île-de-France, avec le temps restant et les véhicules en 3D sur la carte.</p>
    <p>Pour voir les vrais horaires, il te faut une clé gratuite. On la crée ensemble en trois étapes.</p>
    <footer>${next('C’est parti')}<button class="btn wide" data-t="demo">Essayer sans clé (démo)</button><button class="link" data-t="have">J’ai déjà une clé</button></footer>`,
  () => `<div class="t-num">1</div><h2>Crée ton compte</h2>
    <p>Les horaires viennent d’Île-de-France Mobilités. Leur site pour développeurs s’appelle <b>PRIM</b> : l’inscription est gratuite et ouverte à tous.</p>
    <ol class="t-steps"><li>Ouvre le site avec le bouton ci-dessous.</li><li>Inscris-toi avec ton adresse mail.</li><li>Reviens ici une fois connecté.</li></ol>
    <footer>${site('Ouvrir le site PRIM', 'primary')}${next('Mon compte est créé', '')}</footer>`,
  () => `<div class="t-num">2</div><h2>Génère ta clé</h2>
    <p>Sur le site, connecté à ton compte, suis ce chemin :</p>
    <div class="t-path"><span>Menu de ton compte</span><span>Mes jetons d’authentification</span><span>Onglet <b>API</b></span><span class="end">Générer mon jeton</span></div>
    <p class="t-warn"><b>Copie-la tout de suite.</b> Elle ne s’affiche qu’une seule fois. Si tu la perds, génères-en une autre : l’ancienne ne marchera plus.</p>
    <footer>${site('Retourner sur le site')}${next('J’ai copié ma clé')}</footer>`,
  () => `<div class="t-num">3</div><h2>Colle ta clé</h2>
    <p>Busy la teste, puis la garde sur ton téléphone. Ne la partage avec personne.</p>
    <div class="row"><input id="t-key" class="field" type="text" autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck="false" placeholder="Ta clé" aria-label="Clé"><button class="btn" data-t="paste">Coller</button></div>
    <p class="t-msg" id="t-msg" role="status"></p>
    <footer><button class="btn wide primary" data-t="test">Tester ma clé</button><button class="link" data-t="force" hidden>Enregistrer sans tester</button></footer>`,
  () => `<div class="t-num ok"><svg class="ico" viewBox="0 0 24 24"><path d="m5 12.5 4.5 4.5L19 7"/></svg></div><h2>C’est prêt !</h2>
    <ul class="t-tips"><li><b>Cherche</b> une ligne ou un arrêt en haut de l’écran.</li><li><b>Touche un arrêt</b> pour voir le temps avant le prochain passage.</li><li><b>Itinéraire</b> te guide jusqu’à destination, étape par étape.</li></ul>
    <footer><button class="btn wide primary" data-t="near">Voir autour de moi</button><button class="btn wide" data-t="close">Explorer la carte</button></footer>`,
];

const MSG = {
  empty: 'Colle ta clé dans le champ avant de la tester.',
  paste: 'Collage impossible : appuie longtemps dans le champ, puis « Coller ».',
  testing: 'Test en cours…',
  refused: 'Clé refusée. Vérifie que tu l’as copiée en entier, ou génères-en une nouvelle à l’étape 2.',
  network: 'Impossible de joindre Île-de-France Mobilités. Vérifie ta connexion, puis réessaie.',
};

export function setupTutorial(el, { store, check, paste, save, play, close, demo, near }) {
  let page = 0;
  let busy = false;

  const say = (k, cls = '') => {
    const m = el.querySelector('#t-msg');
    if (m) { m.textContent = k ? MSG[k] : ''; m.className = 't-msg ' + cls; }
    if (cls === 'bad') play('error');
  };

  function render() {
    el.innerHTML = `<div class="t-top"><button class="icon-btn" data-t="back" aria-label="Retour" ${page && page < LAST ? '' : 'style="visibility:hidden"'}>${BACK}</button>
      <div class="t-dots" role="img" aria-label="Étape ${page + 1} sur ${LAST + 1}">${PAGES.map((_, i) => `<i class="${i <= page ? 'on' : ''}"></i>`).join('')}</div>
      <button class="icon-btn" data-t="close" data-fx="close" aria-label="Fermer">${X}</button></div><div class="t-page enter">${PAGES[page]()}</div>`;
  }

  function go(p) {
    page = Math.max(0, Math.min(LAST, p));
    // Si Android ferme l'appli pendant le passage sur le site, on revient à la même étape.
    store.set('tuto', page === LAST ? 'vu' : String(page));
    render();
  }

  async function keep(k) {
    await save(k);
    play('ok');
    go(LAST);
  }

  el.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-t]');
    if (!b || busy) return;
    const field = el.querySelector('#t-key');
    const key = field ? field.value.replace(/\s+/g, '') : '';
    switch (b.dataset.t) {
      case 'next': return go(page + 1);
      case 'back': return go(page - 1);
      case 'have': return go(3);
      case 'demo': store.set('tuto', 'vu'); return demo();
      case 'near': return near();
      case 'close': store.set('tuto', 'vu'); return close();
      case 'force': return key ? keep(key) : say('empty', 'bad');
      case 'paste':
        try {
          const t = ((await paste()) || '').trim();
          if (!t) throw new Error('vide');
          field.value = t;
          say('');
        } catch { say('paste', 'bad'); }
        return;
      case 'test': {
        if (!key) return say('empty', 'bad');
        busy = true;
        b.disabled = true;
        say('testing');
        const r = await check(key);
        busy = false;
        b.disabled = false;
        if (r === 'ok') return keep(key);
        say(r, 'bad');
        el.querySelector('[data-t="force"]').hidden = r !== 'network';
      }
    }
  });

  return {
    show() {
      const saved = +store.get('tuto', '0');
      page = saved > 0 && saved < LAST ? saved : 0;
      render();
    },
    /** Retour d'Android : page précédente, ou faux s'il faut refermer le tutoriel. */
    back() {
      if (!page || page === LAST) { store.set('tuto', 'vu'); return false; }
      go(page - 1);
      return true;
    },
  };
}
