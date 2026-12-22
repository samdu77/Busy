import '@fontsource-variable/figtree';
import './styles.css';
import { Capacitor, registerPlugin } from '@capacitor/core';
import { StatusBar, Style } from '@capacitor/status-bar';
import { MapView } from './map/mapview.js';
import { prim, KeyError } from './api/prim.js';
import { demo } from './api/demo.js';
import { buildLineModel, Fleet, sideOf } from './lib/vehicles.js';
import { shortestTree, dist, bearing } from './lib/geo.js';
import { buildSteps, status as stepStatus, advance, matchDeparture, isFresh, lookAhead } from './lib/guide.js';
import { setupTutorial } from './tutorial.js';
import { setupSupporter } from './supporter.js';
import { Supporter } from './lib/supporter.js';
import { LOOKS, byId } from './lib/looks.js';
import { OFFER } from './offer.js';
import { postJSON } from './api/http.js';
import { Sheet } from './sheet.js';
import { fx } from './feedback.js';

const $ = (s) => document.querySelector(s);
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const pad = (n) => String(n).padStart(2, '0');
/** « demain », « mar. 5 janv. »… vide si c'est aujourd'hui. */
const day = (ms) => {
  const d0 = new Date(); d0.setHours(0, 0, 0, 0);
  const d1 = new Date(ms); d1.setHours(0, 0, 0, 0);
  const n = Math.round((d1 - d0) / 86400000);
  return n === 0 ? '' : n === 1 ? 'demain' : d1.toLocaleDateString('fr-FR', { weekday: 'short', day: 'numeric', month: 'short' });
};
const clock = (ms) => { const d = new Date(ms); return `${pad(d.getHours())}:${pad(d.getMinutes())}`; };
const store = {
  get(k, d = '') { try { return localStorage.getItem('busy.' + k) ?? d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem('busy.' + k, v); } catch { /* stockage indisponible */ } },
};

const ICON = {
  pin: '<svg class="ico" viewBox="0 0 24 24"><path d="M12 21s-7-6.2-7-11.5a7 7 0 0 1 14 0C19 14.8 12 21 12 21z"/><circle cx="12" cy="9.5" r="2.5"/></svg>',
  walk: '<svg class="ico" viewBox="0 0 24 24"><circle cx="13" cy="4.5" r="1.8"/><path d="m9 21 2.5-6.5L9 12l1.5-4.5L14 9l2 3h3M11.5 14.5 15 17l1 4"/></svg>',
  go: '<svg class="ico" viewBox="0 0 24 24"><path d="M20 4 4 11l7 2 2 7z" fill="currentColor"/></svg>',
  redo: '<svg class="ico" viewBox="0 0 24 24"><path d="M20 12a8 8 0 1 1-2.5-5.8M20 3v5h-5"/></svg>',
  back: '<svg class="ico" viewBox="0 0 24 24"><path d="M15 5l-7 7 7 7"/></svg>',
  flag: '<svg class="ico" viewBox="0 0 24 24"><path d="m5 12.5 4.5 4.5L19 7"/></svg>',
  close: '<svg class="ico" viewBox="0 0 24 24"><path d="M6 6l12 12M18 6 6 18"/></svg>',
  past: '<svg class="ico" viewBox="0 0 24 24"><circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/></svg>',
  me: '<svg class="ico" viewBox="0 0 24 24"><circle cx="12" cy="12" r="3.2"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3"/></svg>',
};

const WAVES = '<svg class="waves" viewBox="0 0 12 12" aria-label="Temps réel"><path d="M2 10a0 0 0 0 1 0 0M2 6a4 4 0 0 1 4 4M2 2a8 8 0 0 1 8 8"/></svg>';

// Petites fonctions Android : écran allumé, presse-papiers, vibrations, bouton Retour.
const Native = registerPlugin('BusyNative');
const onPhone = Capacitor.isNativePlatform();

const S = {
  api: prim,
  themePref: store.get('theme', 'auto'),
  theme: 'dark',
  stop: null, // arrêt affiché dans le bandeau
  filterLine: null, // ne montrer que cette ligne à l'arrêt
  line: null, // ligne affichée en 3D
  opening: null, // ligne choisie, en cours de chargement
  lineToken: 0,
  deps: [],
  depsState: 'idle',
  pick: null,
  vehicles: 0,
  journey: null,
  guide: null, // guidage en cours
  user: null,
  nearby: [],
  recents: [], // dernières lignes et derniers arrêts cherchés
  shown: '', // vue affichée dans le volet
  route: { from: null, to: null, active: 'from' },
  when: { mode: 'now', at: 0 },
};
// Abonnement : la clé reçue après le paiement est vérifiée une fois par jour au plus.
const supporter = new Supporter({
  org: OFFER.org,
  post: (url, body) => postJSON(url, body, { 'Polar-Version': '2026-10' }),
  load: () => { try { return JSON.parse(store.get('supporter')); } catch { return null; } },
  save: (s) => store.set('supporter', s ? JSON.stringify(s) : ''),
});
/** Les bonus sont ouverts aux abonnés, et à tout le monde dans la démo. */
const unlocked = () => supporter.active || !!S.api.demo;

let map;
let sheet;
let depTimer = 0;
let vehTimer = 0;
let toastTimer = 0;

/* ---------- Apparence ---------- */

function resolveTheme() {
  if (S.themePref === 'dark' || S.themePref === 'light') return S.themePref;
  return matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
}

function applyTheme() {
  S.theme = resolveTheme();
  document.documentElement.dataset.theme = S.theme;
  pickSeg($('#theme-seg'), (b) => b.dataset.themePref === S.themePref);
  if (map) map.ready.then(() => map.setTheme(S.theme));
  barStyle(S.theme === 'dark');
}

/** Icônes de la barre d'état : claires sur fond sombre. */
function barStyle(dark) {
  if (onPhone) StatusBar.setStyle({ style: dark ? Style.Dark : Style.Light }).catch(() => {});
}

/** Livrée, couleurs et ambiance réservées aux Supporters ; sinon, l'apparence d'origine. */
function applyLook() {
  const on = unlocked();
  const look = byId(LOOKS, on ? store.get('look') : '');
  const root = document.documentElement;
  root.style.setProperty('--accent', look.accent);
  if (look.id) root.dataset.look = look.id; else delete root.dataset.look;
  if (map) map.setLook(look, on ? store.get('livree') : '');
  const mood = on && store.get('arcade') === '1' ? 'arcade' : store.get('ambiance');
  if (mood !== fx.player.mood) fx.player.setMood(mood);
}

/** Sélecteur à trois choix : la pastille jaune glisse jusqu'au bouton choisi. */
function pickSeg(seg, chosen) {
  [...seg.children].forEach((b, i) => {
    const on = chosen(b);
    b.classList.toggle('on', on);
    b.setAttribute('aria-pressed', on);
    if (on) seg.style.setProperty('--i', i);
  });
  seg.classList.toggle('none', !seg.querySelector('.on'));
}

function fixInsets() {
  const probe = document.createElement('div');
  probe.style.cssText = 'position:fixed;padding-top:env(safe-area-inset-top,0px);visibility:hidden';
  document.body.appendChild(probe);
  const top = parseFloat(getComputedStyle(probe).paddingTop) || 0;
  probe.remove();
  const m = /Android (\d+)/.exec(navigator.userAgent);
  // Android 15+ dessine l'appli sous les barres système : marge de secours si la WebView ne la donne pas.
  if (onPhone && m && +m[1] >= 15 && top === 0) {
    document.documentElement.style.setProperty('--sat', '34px');
    document.documentElement.style.setProperty('--sab', '18px');
  }
}

function toast(msg, { bad = false } = {}) {
  const t = $('#toast');
  t.hidden = true; // relance l'animation
  t.textContent = msg;
  t.classList.toggle('bad', bad);
  void t.offsetWidth;
  t.hidden = false;
  if (bad) fx.play('error');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.hidden = true; }, 1800 + msg.length * 45);
}

let keyToastAt = 0;
function fail(e) {
  if (e instanceof KeyError) {
    // Message discret, une fois par minute au plus, sans ouvrir les réglages.
    if (Date.now() - keyToastAt < 60000) return;
    keyToastAt = Date.now();
    toast(prim.hasKey() ? 'Clé PRIM refusée par le serveur.' : 'Ajoute ta clé dans les réglages pour voir les horaires.', { bad: true });
  } else {
    console.warn(e);
    toast('Données indisponibles pour le moment.', { bad: true });
  }
}

const badge = (l, cls = '') => {
  const round = l.mode !== 'bus' && String(l.code).length <= 2;
  return `<span class="badge ${round ? 'round' : ''} ${cls}" style="background:${esc(l.color)};color:${esc(l.textColor)}">${esc(l.code)}</span>`;
};
const MODE_NAME = { bus: 'Bus', tram: 'Tram', metro: 'Métro', rer: 'RER', train: 'Train' };

/* ---------- Compte à rebours ---------- */

/** Texte principal et unité du compte à rebours. Le premier passage défile à la seconde. */
function countdown(d, big, now) {
  if (d.cancelled) return { text: 'Supprimé', unit: '', cls: 'word' };
  const s = Math.max(0, Math.round((d.time - now) / 1000));
  if (d.atStop && s < 60) return { text: 'À quai', unit: '', cls: 'word now' };
  if (s >= 3600) return { text: clock(d.time), unit: '', cls: 'word' };
  if (big) return { text: `${Math.floor(s / 60)}:${pad(s % 60)}`, unit: '', cls: s < 60 ? 'now' : '' };
  if (s < 45) return { text: '<1', unit: 'min', cls: 'now' };
  return { text: `${Math.round(s / 60)}`, unit: 'min', cls: '' };
}

/** Passages suivants de la même ligne et direction : « puis 12, 19 min ». */
function later(list, now) {
  const next = list.filter((d) => !d.cancelled).slice(0, 2);
  if (!next.length) return '';
  const far = next.some((d) => d.time - now >= 3600000);
  return 'puis ' + (far ? next.map((d) => clock(d.time)).join(', ') : next.map((d) => Math.max(1, Math.round((d.time - now) / 60000))).join(', ') + ' min');
}

const rowKey = (d) => `${d.lineId}|${d.destName}`;

/** Regroupe les passages par ligne et direction, dans l'ordre d'arrivée. */
function groupDeps(deps) {
  const groups = new Map();
  deps.forEach((d, i) => {
    const k = rowKey(d);
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push({ d, i });
  });
  return [...groups.values()];
}

function tick() {
  const now = Date.now();
  if (S.stop && S.deps.length && S.deps[0].time < now - 15000) renderBand();
  document.querySelectorAll('[data-dep]').forEach((el) => {
    const d = S.deps[+el.dataset.dep];
    if (!d) return;
    const c = countdown(d, el.dataset.big === '1', now);
    const [num, unit] = el.children;
    if (num.textContent !== c.text) num.textContent = c.text;
    if (unit.textContent !== c.unit) unit.textContent = c.unit;
    el.className = 'time ' + c.cls;
  });
  const j = document.querySelector('[data-trip]');
  if (j && S.journey) {
    const s = Math.max(0, Math.round((S.journey.dep - now) / 1000));
    j.textContent = s >= 3600 ? clock(S.journey.dep) : `${Math.floor(s / 60)}:${pad(s % 60)}`;
    const meta = s >= 3600 ? ['départ', day(S.journey.dep)].filter(Boolean).join(' ') : 'avant le départ';
    if (j.nextElementSibling.textContent !== meta) j.nextElementSibling.textContent = meta;
  }
  document.querySelectorAll('[data-in]').forEach((el) => {
    const t = leaves(+el.dataset.in, now);
    if (el.textContent !== t) el.textContent = t;
  });
  if (S.line) { countVehicles(); placeVehicles(now); }
  if (S.guide) tickGuide();
}

/** « Départ dans 5 min », « Départ demain à 08:12 »… */
function leaves(t, now) {
  const s = (t - now) / 1000;
  if (s < -30) return 'Déjà parti';
  if (s < 60) return 'Départ maintenant';
  if (s < 3600) return `Départ dans ${Math.round(s / 60)} min`;
  return `Départ ${[day(t), 'à ' + clock(t)].filter(Boolean).join(' ')}`;
}

/* ---------- Bandeau du bas ---------- */

function status() {
  if (S.api.demo) return ['demo', 'Démo'];
  if (S.depsState === 'loading') return ['', 'Chargement…'];
  if (S.depsState === 'error') return ['', 'Indisponible'];
  return S.deps.some((d) => d.realtime) ? ['live', 'Temps réel'] : ['', 'Horaires théoriques'];
}

const plural = (n, word) => `${n} ${word}${n > 1 ? 's' : ''}`;

function lineStatus() {
  if (!S.line) return 'Chargement de la ligne…';
  const text = S.vehicles ? `${plural(S.vehicles, 'véhicule')} · positions estimées`
    : { ok: 'Aucun véhicule en ligne', error: 'Positions indisponibles' }[S.line.state] || 'Recherche des véhicules…';
  return (S.api.demo ? 'Démo · ' : '') + text;
}

/** En-tête d'une ligne : tout le haut du bandeau prend sa couleur. */
function lineHead(l, sub, closeBtn = '') {
  tint(l);
  return `<span class="code">${esc(l.code)}</span><div class="title"><h1>${esc(l.name || MODE_NAME[l.mode] + ' ' + l.code)}</h1><div class="sub"><span>${sub}</span></div></div>${closeBtn}`;
}

function tint(l) {
  const band = $('#band');
  band.classList.toggle('tinted', !!l);
  band.style.setProperty('--lc', l ? l.color : '');
  band.style.setProperty('--lt', l ? l.textColor : '');
}

let headHtml = '';
let bodyHtml = '';
let pressed = false; // un doigt est posé sur le volet
let late = false; // mise à jour retenue jusqu'à ce qu'il se lève

/** Ne touche à la page que si le contenu a changé, et jamais sous le doigt : aucun appui perdu. */
function fill(head, body) {
  if (pressed && viewKey() === S.shown) { late = true; return; }
  if (head !== headHtml) $('#band-head').innerHTML = headHtml = head;
  if (body !== bodyHtml) $('#band-body').innerHTML = bodyHtml = body;
}

/** Vue affichée, puis son état (« # »). */
function viewKey() {
  if (S.guide) return 'guide';
  if (S.journey) return `journey:${S.journey.dep}`;
  if (S.stop) return `stop:${S.stop.id}|${S.filterLine || ''}#${S.depsState === 'loading' && !S.deps.length ? 'wait' : ''}`;
  if (S.line || S.opening) return `line:${(S.line || S.opening).id}#${S.line ? '' : 'wait'}`;
  return 'home';
}

function renderBand() {
  tint(S.journey || S.stop || S.guide ? null : S.line || S.opening);
  const body = $('#band-body');
  const keep = body.scrollTop;
  const closeBtn = `<button class="icon-btn" id="band-close" data-fx="close" aria-label="Fermer">${ICON.close}</button>`;
  const now = Date.now();

  if (S.guide) renderGuideBand(body);
  else if (S.journey) fill(...journeyView(S.journey, closeBtn));
  else if (S.stop) fill(...stopView(now, closeBtn));
  else if (S.line || S.opening) {
    const l = S.line || S.opening;
    fill(lineHead(l, lineStatus(), closeBtn), S.line
      ? `<div class="stop-list" style="--lc:${esc(l.color)};--lt:${esc(l.textColor)}">${l.stops.map((s) => `<button class="stop-row" data-stop="${esc(s.id)}" data-fx="stop"><i></i><span>${esc(s.name)}</span></button>`).join('')}<div id="vehs" aria-hidden="true"></div></div>`
      : '<div class="sk-stop"><div class="sk"></div><div class="sk"></div></div>'.repeat(8));
  } else fill(...homeView());
  tick();

  const view = viewKey();
  if (view !== S.shown) {
    const moved = view.split('#')[0] !== S.shown.split('#')[0];
    S.shown = view;
    if (moved && !S.guide) body.scrollTop = 0;
    body.classList.remove('enter');
    void body.offsetWidth;
    body.classList.add('enter');
    clearTimeout(enterTimer);
    enterTimer = setTimeout(() => body.classList.remove('enter'), 520);
    if (moved) sheet.to('low');
  } else if (!S.guide) body.scrollTop = keep;
  sheet.update();
  syncPad();
  syncBack();
}
let enterTimer = 0;

function homeView() {
  const key = prim.hasKey();
  const recents = S.nearby.length ? S.nearby.map((s) => ({ ...s, kind: 'stop' })) : S.recents.slice(0, 4);
  const chips = S.api.demo
    ? DEMO_LINES.map((l) => `<button class="chip" data-line="${esc(l.id)}" data-fx="${l.mode}">${badge(l, 'sm')}${esc(l.name)}</button>`)
    : [
      key ? '' : '<button class="chip hot" id="tuto-chip">Ajouter ma clé</button>',
      `<button class="chip ${key ? 'hot' : ''}" id="near-btn">${ICON.me}Autour de moi</button>`,
      key ? '' : '<button class="chip" id="demo-chip">Voir la démo</button>',
      ...recents.map((r) => (r.kind === 'line'
        ? `<button class="chip" data-again="${esc(r.id)}" data-fx="${esc(r.mode)}">${badge(r, 'sm')}${esc(r.name || MODE_NAME[r.mode])}</button>`
        : `<button class="chip" data-again="${esc(r.id)}" data-fx="stop">${ICON.pin}${esc(r.name)}</button>`)),
    ];
  const sub = S.api.demo ? 'Lignes et horaires fictifs. Choisis une ligne.' : key ? 'Cherche une ligne ou un arrêt, ou regarde autour de toi.' : 'Ajoute ta clé gratuite pour voir les vrais horaires.';
  return [`<div class="title home"><h1>On va où ?</h1></div>${supporter.active ? '<button class="sup-pill" id="sup-pill" data-fx="open">Supporter</button>' : ''}`, `<p class="hint">${sub}</p><div class="chips">${chips.join('')}</div>`];
}

function stopView(now, closeBtn) {
  S.deps = S.deps.filter((d) => d.time >= now - 15000);
  const [dot, state] = status();
  const sub = [state, S.filterLine && S.line && `${MODE_NAME[S.line.mode]} ${S.line.code}`, S.vehicles && `${plural(S.vehicles, 'véhicule')} en ligne`].filter(Boolean).join(' · ');
  const head = `<div class="title"><h1>${esc(S.stop.name)}</h1><div class="sub"><i class="dot ${dot}"></i><span>${esc(sub)}</span></div></div>${closeBtn}`;
  if (S.depsState === 'loading' && !S.deps.length) return [head, '<div class="sk-dep"><div class="sk"></div><div class="sk"></div><div class="sk"></div></div>'.repeat(3)];
  if (!S.deps.length) return [head, `<div class="empty">${S.depsState === 'error' ? 'Horaires indisponibles pour le moment.<br><button class="btn" id="retry">Réessayer</button>' : 'Aucun passage prévu prochainement.'}</div>`];
  const groups = groupDeps(S.deps);
  const picked = S.deps.find((d) => depKey(d) === S.pick) || S.deps[0];
  return [head, groups.slice(0, 20).map((g, gi) => {
    const { d, i } = g[0];
    const on = groups.length > 1 && d.lineId === picked.lineId && d.destName === picked.destName;
    const note = [d.platform && 'Voie ' + d.platform, d.note, !d.realtime && 'théorique'].filter(Boolean).join(' · ');
    const code = String(d.line.code);
    const known = S.line && S.line.id === d.lineId;
    return `<button class="dep ${on ? 'active' : ''}" data-row="${esc(rowKey(d))}" data-fx="${known ? 'tap' : esc(d.line.mode)}" style="--lc:${esc(d.line.color)};--lt:${esc(d.line.textColor)}">
      <span class="code ${code.length > 3 ? 'long' : ''}">${esc(code)}</span>
      <span class="dest"><span class="d1">${esc(d.destName || d.line.name)}</span>${note ? `<span class="d2">${esc(note)}</span>` : ''}</span>
      <span class="when"><span class="time" data-dep="${i}" data-big="${gi === 0 ? 1 : 0}"><b></b><small></small></span>
      <span class="next">${d.realtime && !d.cancelled ? WAVES : ''}${later(g.slice(1).map((x) => x.d), now)}</span></span></button>`;
  }).join('')];
}

/** Place des véhicules le long de la liste des arrêts, chacun du côté où il roule. */
function placeVehicles(now) {
  const box = $('#vehs');
  if (!box) return;
  const { line } = S;
  line.rows ||= new Map(line.stops.map((s, i) => [s, i]));
  const left = new Set([...box.children]);
  for (const v of line.fleet.visible(now)) {
    const w = v.between(now);
    const a = w && line.rows.get(w.from.area), b = w && line.rows.get(w.to.area);
    if (a === undefined || b === undefined || a === b) continue;
    const way = Math.sign(b - a);
    // Arrêts éloignés dans la liste (branches) : on se place juste avant le prochain.
    const y = Math.abs(b - a) === 1 ? a + way * w.part : b - way * (1 - w.part);
    let el = [...box.children].find((x) => x.dataset.id === v.id);
    if (!el) {
      el = document.createElement('i');
      el.className = 'veh';
      el.dataset.id = v.id;
      box.append(el);
    }
    left.delete(el);
    el.style.setProperty('--y', y.toFixed(3));
    el.style.translate = `${-way * sideOf(line.mode) * 15}px 0`;
    el.style.rotate = way > 0 ? '180deg' : '0deg';
  }
  for (const el of left) el.remove();
}

const depKey = (d) => d.journeyId || `${d.lineId}|${d.destName}|${d.time}`;

/** Sections à montrer : sans les attentes ni les pas de quelques mètres sur place. */
const sections = (j) => j.sections.filter((s) => s.kind === 'pt' || (s.kind === 'walk' && s.duration >= 30 && !(s.from === s.to && s.duration < 90)));
const minutes = (s) => Math.max(1, Math.round(s / 60));
const lasting = (s) => { const m = minutes(s); return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${pad(m % 60)}`; };

/** Le trajet en une barre : chaque tronçon a la longueur de sa durée. */
function bar(j) {
  return `<span class="bar">${sections(j).map((s) => (s.kind === 'pt'
    ? `<span class="pt" style="flex-grow:${s.duration};--lc:${esc(s.line.color)};--lt:${esc(s.line.textColor)}">${esc(s.line.code)}</span>`
    : `<span class="wk" style="flex-grow:${s.duration}">${ICON.walk}${s.duration < 3600 ? minutes(s.duration) : lasting(s.duration)}</span>`)).join('')}</span>`;
}

function journeyCard(j, i, all) {
  const walk = sections(j).filter((s) => s.kind === 'walk').reduce((t, s) => t + s.duration, 0);
  const best = all.length > 1 && all.every((o) => o === j || minutes(o.duration) > minutes(j.duration));
  const rides = j.sections.some((s) => s.kind === 'pt');
  const facts = [best && 'Le plus rapide', rides && (j.transfers ? plural(j.transfers, 'correspondance') : 'Direct'), walk >= 60 && `${lasting(walk)} à pied`].filter(Boolean);
  return `<button class="jr" data-jr="${i}" data-fx="open"><span class="top"><span class="dur">${lasting(j.duration)}</span><span class="in" data-in="${j.dep}">${leaves(j.dep, Date.now())}</span></span>${bar(j)}
    <span class="foot"><b>${clock(j.dep)} – ${clock(j.arr)}</b><span>${facts.join(' · ')}</span></span></button>`;
}

function journeyView(j, closeBtn) {
  const secs = sections(j);
  const last = j.sections[j.sections.length - 1];
  const head = `<div class="title"><h1>Vers ${esc(last.to || 'l’arrivée')}</h1><div class="sub"><span>${[day(j.dep), `${clock(j.dep)} – ${clock(j.arr)}`, lasting(j.duration), j.transfers && plural(j.transfers, 'correspondance')].filter(Boolean).join(' · ')}</span></div></div>${closeBtn}`;
  const color = (s) => (s && s.kind === 'pt' ? esc(s.line.color) : 'var(--muted)');
  const point = (t, name, c, cls = '') => `<div class="p ${cls}" style="--lc:${c}"><time>${clock(t)}</time><i></i><b>${esc(name)}</b></div>`;
  const steps = secs.map((s, i) => point(s.dep, s.from || 'Départ', s.kind === 'pt' ? color(s) : color(secs[i - 1])) + (s.kind === 'pt'
    ? `<div class="s" style="--lc:${color(s)}"><i></i><div>${badge(s.line, 'sm')} ${esc(s.direction ? 'vers ' + s.direction : s.line.name)}<small>${[s.stops && plural(s.stops, 'arrêt'), lasting(s.duration)].filter(Boolean).join(' · ')}</small></div></div>`
    : `<div class="s walk"><i></i><div>${s.transfer ? 'Correspondance à pied' : 'Marche'}, ${lasting(s.duration)}</div></div>`)).join('');
  return [head, `<div class="trip-hero"><div class="big" data-trip></div><div class="meta"></div><button class="go" id="go-btn" data-fx="go">${ICON.go}Commencer</button></div>
    ${secs.length > 1 ? `<div class="bar-wrap">${bar(j)}</div>` : ''}<div class="tl">${steps}${point(j.arr, last.to || 'Arrivée', color(secs.at(-1)), 'end')}</div>`];
}

/* ---------- Sélections ---------- */

function reset() {
  S.stop = null; S.filterLine = null; S.journey = null; S.deps = []; S.depsState = 'idle'; S.pick = null; S.vehicles = 0;
  clearInterval(depTimer);
  unfocusLine();
  map.selectStop(null);
  map.showJourney(null);
  renderBand();
}

/** Referme la vue affichée : un arrêt choisi sur une ligne ramène à la ligne, sinon à l'accueil. */
function closeView() {
  if (S.stop && S.filterLine && S.line) {
    S.stop = null; S.filterLine = null; S.deps = [];
    clearInterval(depTimer);
    map.selectStop(null);
    renderBand();
  } else {
    setQuery('');
    reset();
  }
}

function unfocusLine() {
  S.lineToken++;
  S.line = null;
  S.opening = null;
  S.vehicles = 0;
  clearTimeout(vehTimer);
  map.clearLine();
}

async function focusLine(lineId, { fit = true } = {}) {
  if (!lineId) return;
  if (S.line && S.line.id === lineId) return;
  const token = ++S.lineToken;
  clearTimeout(vehTimer);
  try {
    const det = await S.api.lineDetails(lineId);
    if (token !== S.lineToken) return;
    if (!det.line) throw new Error('ligne inconnue');
    const model = buildLineModel(det.lines, det.stops);
    // Arrêts rangés le long de la ligne, depuis un terminus.
    if (model.graph && det.stops.length) {
      const cx = det.stops.reduce((a, s) => a + s.lon, 0) / det.stops.length;
      const cy = det.stops.reduce((a, s) => a + s.lat, 0) / det.stops.length;
      const start = det.stops.reduce((a, s) => (dist([s.lon, s.lat], [cx, cy]) > dist([a.lon, a.lat], [cx, cy]) ? s : a));
      const tree = shortestTree(model.graph, start.node);
      det.stops.sort((a, b) => tree.d[a.node] - tree.d[b.node]);
      // Les stations se posent exactement sur le tracé.
      for (const s of det.stops) {
        const c = model.graph.coords[s.node];
        if (dist(c, [s.lon, s.lat]) < 120) [s.lon, s.lat] = c;
      }
    }
    S.line = { ...det.line, stops: det.stops, model, fleet: new Fleet(model, det.line.mode), state: 'wait' };
    S.opening = null;
    S.vehicles = 0;
    await map.ready;
    map.showLine(S.line, det.lines, det.stops, { fit, live: !!S.guide });
    if (S.stop) map.selectStop(S.stop, S.line.color);
    renderBand();
    refreshVehicles(token);
  } catch (e) {
    if (token !== S.lineToken) return;
    S.opening = null;
    renderBand();
    fail(e);
  }
}

/** Met à jour les véhicules, puis programme la mise à jour suivante. */
async function refreshVehicles(token) {
  clearTimeout(vehTimer);
  if (document.hidden || !S.line || token !== S.lineToken) return;
  const line = S.line;
  let every = 30000;
  try {
    const r = await S.api.lineCalls(line.id, line.model, S.stop && S.stop.id);
    if (token !== S.lineToken) return;
    every = r.every;
    map.setVehicles(line.fleet.update(r.calls, Date.now(), r.asked));
    line.state = 'ok';
  } catch (e) {
    if (token !== S.lineToken) return;
    line.state = 'error';
    if (e instanceof KeyError) fail(e); // sinon : les véhicules continuent sur leur lancée
  }
  countVehicles();
  if (!S.journey || S.guide) renderBand();
  clearTimeout(vehTimer);
  vehTimer = setTimeout(() => refreshVehicles(token), every);
}

function countVehicles() {
  const n = S.line ? S.line.fleet.visible(Date.now()).length : 0;
  if (n === S.vehicles) return;
  S.vehicles = n;
  if (!S.journey) renderBand();
}

async function selectStop(stop, { lineId = null, fly = true } = {}) {
  S.journey = null;
  S.opening = null;
  map.showJourney(null);
  S.stop = stop;
  S.filterLine = lineId;
  S.deps = [];
  S.pick = null;
  S.depsState = 'loading';
  if (!lineId) unfocusLine();
  renderBand();
  await map.ready;
  map.selectStop(stop, S.line ? S.line.color : undefined);
  if (fly) map.flyTo(stop.lon, stop.lat, 14.6);
  clearInterval(depTimer);
  await loadDepartures(true);
  depTimer = setInterval(() => loadDepartures(false), S.api.demo ? 10000 : 20000);
}

async function loadDepartures(first) {
  if (!S.stop || (document.hidden && !first)) return;
  const stop = S.stop;
  try {
    // Au premier chargement, on récupère aussi les lignes de l'arrêt (couleurs, numéros) en une requête.
    const [list] = await Promise.all([
      S.api.departures(stop.id, S.filterLine),
      first && !S.filterLine ? S.api.stopLines(stop.id).catch(() => []) : null,
    ]);
    if (S.stop !== stop) return;
    const ids = [...new Set(list.filter((d) => !d.line && d.lineId).map((d) => d.lineId))];
    const found = await Promise.all(ids.map((id) => S.api.line(id).catch(() => null)));
    const byId = new Map(ids.map((id, i) => [id, found[i]]));
    for (const d of list) {
      if (!d.line) d.line = byId.get(d.lineId) || { id: d.lineId, code: '?', name: '', color: '#6B7280', textColor: '#FFFFFF', mode: 'bus' };
    }
    if (S.stop !== stop) return;
    S.deps = list.filter((d) => d.time >= Date.now() - 15000).sort((a, b) => a.time - b.time);
    S.depsState = 'ok';
    renderBand();
    // La ligne du passage regardé s'affiche en 3D sur la carte.
    if (first && S.deps.length && !S.filterLine) {
      S.pick = depKey(S.deps[0]);
      focusLine(S.deps[0].lineId, { fit: false });
    }
  } catch (e) {
    if (S.stop !== stop) return;
    S.depsState = 'error';
    renderBand();
    if (first) fail(e);
  }
}

function selectLine(line) {
  S.stop = null; S.filterLine = null; S.journey = null; S.deps = []; S.pick = null;
  clearInterval(depTimer);
  map.selectStop(null);
  map.showJourney(null);
  if (S.line && S.line.id !== line.id) unfocusLine();
  if (!S.line) S.opening = line;
  renderBand();
  if (S.line) map.fit(S.line.stops.map((s) => [s.lon, s.lat]));
  else focusLine(line.id, { fit: true });
}

function selectJourney(j) {
  setQuery('');
  S.stop = null; S.filterLine = null; S.deps = [];
  clearInterval(depTimer);
  unfocusLine();
  map.selectStop(null);
  S.journey = j;
  renderBand();
  map.ready.then(() => map.showJourney(j));
}

/* ---------- Recherche ---------- */

let DEMO_LINES = [];
let searchSeq = 0;
let searchTimer = 0;

const searching = () => document.body.classList.contains('searching');

function openSearch() {
  if (searching()) return;
  document.body.classList.add('searching');
  $('#q-back').setAttribute('aria-label', 'Fermer la recherche');
  $('#results').hidden = false;
  $('#results').scrollTop = 0;
  onSearchInput();
  syncBack();
}

function closeSearch() {
  if (!searching()) return;
  document.body.classList.remove('searching');
  $('#q-back').setAttribute('aria-label', 'Rechercher');
  $('#results').hidden = true;
  $('#q').blur();
  searchSeq++;
  syncBack();
}

function setQuery(text) {
  $('#q').value = text;
  $('#q-clear').hidden = !text;
}

function onSearchInput() {
  const q = $('#q').value.trim();
  $('#q-clear').hidden = !$('#q').value;
  clearTimeout(searchTimer);
  if (!S.api.demo && q.length < 2) { searchSeq++; renderRecents(); return; }
  searchTimer = setTimeout(async () => {
    const seq = ++searchSeq;
    try {
      const r = await S.api.search(q);
      if (seq === searchSeq && searching()) renderResults(r);
    } catch (e) {
      if (seq === searchSeq) fail(e);
    }
  }, q ? 260 : 0);
}

const placeRow = (attr, name, label, icon = ICON.pin, cls = '') => `<button class="res" ${attr}><span class="lead"><span class="pin ${cls}">${icon}</span></span><span class="txt"><div class="t1">${esc(name)}</div><div class="t2">${esc(label || '')}</div></span></button>`;
const lineRow = (attr, l) => `<button class="res" ${attr} data-fx="${esc(l.mode)}"><span class="lead">${badge(l)}</span><span class="txt"><div class="t1">${esc(l.name || l.code)}</div><div class="t2">${esc([MODE_NAME[l.mode], l.network].filter(Boolean).join(' · '))}</div></span></button>`;

let lastResults = { lines: [], stops: [] };
function renderResults(r) {
  lastResults = r;
  const parts = [];
  if (r.lines.length) parts.push('<div class="res-title">Lignes</div>', ...r.lines.slice(0, 6).map((l, i) => lineRow(`data-rl="${i}"`, l)));
  if (r.stops.length) parts.push('<div class="res-title">Arrêts</div>', ...r.stops.slice(0, 8).map((x, i) => placeRow(`data-rs="${i}" data-fx="stop"`, x.name, x.label !== x.name ? x.label : '')));
  $('#results').innerHTML = parts.join('') || '<div class="empty">Aucun résultat. Essaie un autre nom, ou juste le numéro de la ligne.</div>';
}

/** Champ vide : les dernières recherches. */
function renderRecents() {
  $('#results').innerHTML = S.recents.length
    ? `<div class="res-title">Récents</div>${S.recents.map((x) => (x.kind === 'line' ? lineRow(`data-again="${esc(x.id)}"`, x) : placeRow(`data-again="${esc(x.id)}" data-fx="stop"`, x.name, x.label !== x.name ? x.label : '', ICON.past))).join('')}<button class="link" id="forget">Effacer</button>`
    : '<div class="empty">Tape un numéro de ligne, un arrêt ou une gare.</div>';
}

function saveRecents(list) {
  S.recents = list.slice(0, 6);
  store.set('recents', JSON.stringify(S.recents));
}

function remember(kind, x) {
  if (S.api.demo) return;
  const keep = kind === 'line' ? ['id', 'code', 'name', 'color', 'textColor', 'mode', 'network'] : ['id', 'name', 'label', 'lon', 'lat'];
  saveRecents([{ kind, ...Object.fromEntries(keep.map((k) => [k, x[k]])) }, ...S.recents.filter((o) => o.id !== x.id)]);
}

/** Ouvre une ligne ou un arrêt choisi dans la recherche ou parmi les récents. */
function pick(kind, x) {
  closeSearch();
  if (!x) return;
  setQuery(x.name || x.code);
  remember(kind, x);
  if (kind === 'line') selectLine(x); else selectStop(x);
}
const pickAgain = (id) => { const x = [...S.nearby.map((n) => ({ ...n, kind: 'stop' })), ...S.recents].find((o) => o.id === id); if (x) pick(x.kind, x); };

/* ---------- Itinéraire ---------- */

let placeSeq = 0;
let placeTimer = 0;
let lastPlaces = [];
let lastJourneys = [];

function routeSuggest(which) {
  S.route.active = which;
  const q = $('#' + which).value.trim();
  clearTimeout(placeTimer);
  const me = placeRow('data-me', 'Ma position', '', ICON.me, 'me');
  if (!S.api.demo && q.length < 2) { $('#route-list').innerHTML = me; return; }
  placeTimer = setTimeout(async () => {
    const seq = ++placeSeq;
    try {
      lastPlaces = await S.api.places(q);
      if (seq !== placeSeq) return;
      $('#route-list').innerHTML = me + (lastPlaces.map((p, i) => placeRow(`data-pl="${i}"`, p.name, p.label !== p.name ? p.label : '')).join('') || '<div class="empty">Aucun lieu trouvé.</div>');
    } catch (e) {
      if (seq === placeSeq) fail(e);
    }
  }, 260);
}

function setRoutePoint(which, place) {
  S.route[which] = place;
  $('#' + which).value = place.name;
  const other = which === 'from' ? 'to' : 'from';
  if (!S.route[other]) { $('#' + other).focus(); routeSuggest(other); } else computeRoute();
}

async function computeRoute() {
  const { from, to } = S.route;
  if (!from || !to) return;
  const seq = ++placeSeq;
  document.activeElement && document.activeElement.blur();
  const list = $('#route-list');
  list.scrollTop = 0;
  list.innerHTML = '<div class="sk sk-jr"></div>'.repeat(3);
  try {
    const found = await S.api.journeys(from, to, S.when);
    if (seq !== placeSeq) return;
    lastJourneys = found.map((j) => ({ ...j, dest: to }));
    list.innerHTML = lastJourneys.map(journeyCard).join('') || '<div class="empty">Aucun itinéraire trouvé.</div>';
    list.classList.add('enter');
    setTimeout(() => list.classList.remove('enter'), 520);
  } catch (e) {
    if (seq !== placeSeq) return;
    list.innerHTML = '<div class="empty">Itinéraire indisponible pour le moment.</div>';
    fail(e);
  }
}

function locate() {
  return new Promise((resolve, reject) => {
    if (!navigator.geolocation) return reject(new Error('geoloc'));
    navigator.geolocation.getCurrentPosition(
      (p) => {
        S.user = { lon: p.coords.longitude, lat: p.coords.latitude };
        map.ready.then(() => map.setUser(S.user.lon, S.user.lat));
        $('#locate').classList.add('on');
        resolve(S.user);
      },
      reject,
      { enableHighAccuracy: true, timeout: 12000, maximumAge: 30000 },
    );
  });
}

async function aroundMe() {
  try {
    const u = await locate();
    map.flyTo(u.lon, u.lat, 15);
    if (S.api.demo) return;
    S.nearby = await S.api.nearby(u.lon, u.lat);
    if (!S.stop && !S.line && !S.journey) {
      if (S.nearby.length) { fx.play('stop'); selectStop(S.nearby[0], { fly: false }); } else renderBand();
    }
  } catch (e) {
    if (e instanceof KeyError) fail(e);
    else toast('Position indisponible. Autorise la localisation pour Busy.', { bad: true });
  }
}

/* ---------- Heure de l'itinéraire ---------- */

const isoDay = (ms) => { const d = new Date(ms); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };

function renderWhen() {
  const w = S.when;
  pickSeg($('#when-seg'), (b) => b.dataset.when === w.mode);
  $('#when-at').hidden = w.mode === 'now';
  $('#when-note').hidden = w.mode === 'now' || w.at > Date.now() - 60000;
  if (w.mode === 'now') return;
  $('#when-date').value = isoDay(w.at);
  $('#when-date').min = isoDay(Date.now());
  $('#when-time').value = clock(w.at);
}

function setWhen(mode) {
  const step = 5 * 60000;
  if (mode !== 'now' && S.when.mode === 'now') S.when.at = Math.ceil((Date.now() + (mode === 'arr' ? 3600000 : 0)) / step) * step;
  S.when.mode = mode;
  renderWhen();
  computeRoute();
}

function onWhenInput() {
  const [y, m, d] = $('#when-date').value.split('-').map(Number);
  const [h, mn] = $('#when-time').value.split(':').map(Number);
  if (!y || !isFinite(h)) return; // champ vidé : on garde l'heure précédente
  S.when.at = new Date(y, m - 1, d, h, mn).getTime();
  renderWhen();
  computeRoute();
}

/* ---------- Guidage ---------- */

let liveTimer = 0;
let wakeLock = null;

async function keepScreenOn(on) {
  try {
    if (onPhone) await Native.keepOn({ on });
    else if (on && navigator.wakeLock) wakeLock = await navigator.wakeLock.request('screen');
    else if (!on && wakeLock) { await wakeLock.release(); wakeLock = null; }
  } catch { /* l'écran s'éteindra normalement */ }
}

function saveGuide() {
  const G = S.guide;
  store.set('guide', G ? JSON.stringify({ journey: G.journey, i: G.i, demo: S.api.demo }) : '');
}

function startGuide(journey, i = 0) {
  if (S.guide) stopWatch();
  S.journey = journey;
  S.guide = { journey, steps: buildSteps(journey), i, fix: S.guide ? S.guide.fix : null, delay: 0, nextDelay: 0, live: false, vehicle: '', follow: true, holdUntil: 0, warned: -1, watch: null };
  document.body.classList.add('guiding');
  sheet.to('low');
  $('#guide').hidden = false;
  map.ready.then(() => { map.showJourney(journey); enterStep(); });
  if (navigator.geolocation) {
    S.guide.watch = navigator.geolocation.watchPosition(onFix, () => {}, { enableHighAccuracy: true, maximumAge: 5000, timeout: 20000 });
  }
  keepScreenOn(true);
  renderBand();
}

function stopWatch() {
  if (S.guide && S.guide.watch !== null) navigator.geolocation.clearWatch(S.guide.watch);
  clearInterval(liveTimer);
}

function stopGuide() {
  stopWatch();
  S.guide = null;
  saveGuide();
  keepScreenOn(false);
  document.body.classList.remove('guiding');
  $('#guide').hidden = true;
  unfocusLine();
  map.selectStop(null);
  if (S.journey) map.showJourney(S.journey);
  renderBand();
}

function onFix(p) {
  const G = S.guide;
  if (!G) return;
  G.fix = { pos: [p.coords.longitude, p.coords.latitude], acc: p.coords.accuracy, t: Date.now() };
  S.user = { lon: G.fix.pos[0], lat: G.fix.pos[1] };
  map.ready.then(() => map.setUser(S.user.lon, S.user.lat));
  // Le cap n'a de sens qu'en mouvement.
  if (!(p.coords.speed > 0.8)) G.heading = null;
  else if (p.coords.heading !== null && !Number.isNaN(p.coords.heading)) G.heading = p.coords.heading;
  tickGuide();
  followUser();
}

function followUser() {
  const G = S.guide;
  if (!G || !G.follow || !isFresh(G.fix, Date.now())) return;
  const step = G.steps[G.i];
  // Sans cap GPS (à l'arrêt), la carte regarde vers la suite du trajet.
  let head = G.heading ?? null;
  if (head === null && step.coords) {
    const to = lookAhead(step.coords, G.fix.pos);
    if (to && dist(to, G.fix.pos) > 15) head = bearing(G.fix.pos, to);
  }
  map.follow(G.fix.pos[0], G.fix.pos[1], { zoom: G.steps[G.i].type === 'ride' ? 15.2 : 16.6, bearing: head });
}

/** Montée concernée par l'étape en cours : celle-ci, ou la suivante quand on marche vers l'arrêt. */
function boardOf(G) {
  const s = G.steps[G.i], n = G.steps[G.i + 1];
  return s.type === 'board' ? s : s.type === 'walk' && n && n.type === 'board' ? n : null;
}

function enterStep() {
  const G = S.guide;
  if (!G) return;
  const s = G.steps[G.i];
  const board = boardOf(G);
  const line = (board || s).line;
  if (S.line && (!line || S.line.id !== line.id)) unfocusLine();
  if (line && line.id) focusLine(line.id, { fit: false });
  map.selectStop(s.end ? { id: 'guide', lon: s.end[0], lat: s.end[1] } : null, s.line ? s.line.color : '#E0A800');
  clearInterval(liveTimer);
  if (board) {
    refreshLive();
    liveTimer = setInterval(refreshLive, S.api.demo ? 10000 : 30000);
  }
  if (isFresh(G.fix, Date.now())) followUser();
  else if (s.coords && s.coords.length > 1) map.fit(s.coords, 16.4);
  saveGuide();
  renderBand();
  tickGuide();
}

/** Heure réelle du véhicule à prendre. */
async function refreshLive() {
  const G = S.guide;
  const b = G && boardOf(G);
  if (!b || !b.stopId || document.hidden) return;
  try {
    const d = matchDeparture(b, await S.api.departures(b.stopId, b.line.id));
    if (S.guide !== G || boardOf(G) !== b) return;
    const atStop = G.steps[G.i] === b;
    const now = Date.now();
    const known = atStop ? G.delay : G.nextDelay;
    // Le véhicule vient de partir : ne pas le confondre avec le suivant.
    if (d && G.vehicle && d.journeyId !== G.vehicle && now > b.dep + known - 45000) return;
    G.live = !!d;
    if (!d) return;
    G.vehicle = d.journeyId;
    G.nextDelay = d.time - b.dep;
    if (atStop) G.delay = G.nextDelay;
    tickGuide();
  } catch { /* on garde l'heure prévue */ }
}

function goStep(i, manual) {
  const G = S.guide;
  G.i = Math.max(0, Math.min(G.steps.length - 1, i));
  const s = G.steps[G.i];
  if (s.type === 'board') G.delay = G.nextDelay;
  if (s.type !== 'board' && s.type !== 'ride') { G.nextDelay = 0; G.vehicle = ''; G.live = false; }
  if (manual) G.holdUntil = Date.now() + 60000; // laisse la main avant de reprendre le suivi automatique
  if (s.type === 'done') fx.play('arrive');
  else if (!manual) fx.play('step');
  enterStep();
}

function tickGuide() {
  const G = S.guide;
  if (!G) return;
  const now = Date.now();
  if (now > G.holdUntil) {
    const i = advance(G.steps, G.i, G.fix, now, G.delay);
    if (i !== G.i) return goStep(i, false);
  }
  renderGuide(now);
}

const mmss = (ms) => { const s = Math.max(0, Math.round(ms / 1000)); return s >= 3600 ? null : `${Math.floor(s / 60)}:${pad(s % 60)}`; };
const metersText = (m) => (m >= 1000 ? [(m / 1000).toFixed(1).replace('.', ','), 'km'] : [String(Math.max(10, Math.round(m / 10) * 10)), 'm']);

function lateText(delay) {
  const m = Math.round(delay / 60000);
  return m > 0 ? ` · retard ${m} min` : m < 0 ? ` · avance ${-m} min` : '';
}

function renderGuide(now) {
  const G = S.guide;
  const s = G.steps[G.i];
  const st = stepStatus(s, G.fix, now, G.delay);
  let icon = '', title = '', sub = '', big = '', unit = '', cls = '';
  if (s.type === 'walk') {
    icon = ICON.walk;
    title = `${s.transfer ? 'Correspondance :' : 'Marche jusqu’à'} ${s.to}`;
    if (st.meters !== null) [big, unit] = metersText(st.meters);
    else [big, unit] = [String(Math.max(1, Math.round(s.duration / 60))), 'min'];
    const b = boardOf(G);
    if (b) {
      const left = b.dep + G.nextDelay - now;
      sub = `${MODE_NAME[b.line.mode]} ${b.line.code} ${left < 0 ? 'est parti' : left >= 3600000 ? `à ${clock(b.dep + G.nextDelay)}` : `dans ${Math.max(1, Math.round(left / 60000))} min`}${lateText(G.nextDelay)}`;
    } else sub = `Arrivée vers ${clock(G.journey.arr + G.delay)}`;
    if (G.i === 0 && s.dep - now > 120000) sub = `Pars ${[day(s.dep), 'à ' + clock(s.dep)].filter(Boolean).join(' ')} · ${sub}`;
  } else if (s.type === 'board') {
    title = s.direction ? `Monte direction ${s.direction}` : 'Monte à bord';
    const t = mmss(st.wait);
    [big, unit] = st.wait <= 0 ? ['0:00', ''] : [t || clock(s.dep + G.delay), ''];
    sub = st.missed ? 'Raté ? Appuie sur Recalculer.' : `${s.from}${G.live ? lateText(G.delay) || ' · à l’heure' : ' · heure prévue'}`;
  } else if (s.type === 'ride') {
    title = `Descends à ${s.to}`;
    if (st.left !== null) [big, unit] = [String(Math.max(1, st.left)), st.left > 1 ? 'arrêts' : 'arrêt'];
    else [big, unit] = [String(Math.max(1, Math.round(st.eta / 60000))), 'min'];
    sub = st.soon ? 'Prépare-toi, c’est le prochain !' : `Prochain : ${st.next || s.to}`;
    if (st.soon) {
      cls = 'soon';
      if (G.warned !== G.i) { G.warned = G.i; fx.play('soon'); }
    }
  } else {
    icon = ICON.flag;
    title = 'Tu es arrivé !';
    sub = s.to;
  }
  const el = $('#guide');
  el.className = `guide ${s.type} ${cls}`;
  el.style.setProperty('--lc', s.line ? s.line.color : 'var(--accent)');
  el.style.setProperty('--lt', s.line ? s.line.textColor : 'var(--ink)');
  const html = `${s.line ? `<span class="code ${String(s.line.code).length > 3 ? 'long' : ''}">${esc(s.line.code)}</span>` : `<span class="gi">${icon}</span>`}
    <div class="gt"><h2>${esc(title)}</h2><p>${esc(sub)}</p></div>${big ? `<div class="gb"><b>${big}</b><small>${unit}</small></div>` : ''}`;
  if (G.html !== html) { G.html = html; el.innerHTML = html; }
  const eta = $('#guide-eta');
  if (eta) {
    const end = G.journey.arr + G.delay;
    const left = Math.max(0, Math.round((end - now) / 60000));
    const txt = s.type === 'done' ? 'Bonne journée !' : `${left < 60 ? `encore ${left} min` : `${Math.floor(left / 60)} h ${pad(left % 60)}`}${G.fix && isFresh(G.fix, now) ? '' : ' · sans GPS, suivi à l’heure'}`;
    if (eta.textContent !== txt) eta.textContent = txt;
    const h = s.type === 'done' ? 'Terminé' : `Arrivée ${clock(end)}`;
    if ($('#guide-arr').textContent !== h) $('#guide-arr').textContent = h;
  }
}

function renderGuideBand(body) {
  const G = S.guide;
  const keep = body.scrollTop;
  const done = G.steps[G.i].type === 'done';
  const head = `<div class="title"><h1 id="guide-arr"></h1><div class="sub"><span id="guide-eta"></span></div></div><button class="stop-btn" id="guide-stop" data-fx="close">${done ? 'Terminer' : 'Quitter'}</button>`;
  const row = (s, i) => {
    const [t, u] = s.type === 'walk' ? [s.transfer ? 'Correspondance à pied' : `Marche jusqu’à ${s.to}`, `${Math.max(1, Math.round(s.duration / 60))} min`]
      : s.type === 'board' ? [`${s.direction ? 'Direction ' + s.direction : 'Monte à bord'}`, `${clock(s.dep)} · ${s.from}`]
        : s.type === 'ride' ? [`Descends à ${s.to}`, `${clock(s.arr)}${s.stops ? ` · ${s.stops} arrêt${s.stops > 1 ? 's' : ''}` : ''}`]
          : ['Arrivée', s.to];
    return `<div class="gs ${i < G.i ? 'past' : i === G.i ? 'cur' : ''}" style="--lc:${s.line ? esc(s.line.color) : 'var(--muted)'}"><i></i><div><div class="s1">${s.type === 'board' ? badge(s.line, 'sm') + ' ' : ''}${esc(t)}</div><div class="s2">${esc(u)}</div></div></div>`;
  };
  fill(head, `${done ? '' : `<div class="gnav"><button class="btn sq" id="g-prev" data-fx="seg0" aria-label="Étape précédente" ${G.i ? '' : 'disabled'}>${ICON.back}</button>
    <button class="btn primary grow" id="g-next" data-fx="seg2">Étape suivante</button><button class="btn" id="g-redo">${ICON.redo}Recalculer</button></div>`}
    <div class="gsteps">${G.steps.map(row).join('')}</div>`);
  // Volet bas : l'étape en cours se place juste sous les boutons, les précédentes passent derrière.
  const list = body.querySelector('.gsteps'), cur = list.querySelector('.gs.cur');
  list.style.setProperty('--up', `${done ? 0 : cur.offsetTop - list.firstElementChild.offsetTop}px`);
  body.scrollTop = G.shown === G.i ? keep : 0;
  G.shown = G.i;
}

async function recalc() {
  const G = S.guide;
  const dest = G.journey.dest;
  const s = G.steps[G.i];
  const fresh = isFresh(G.fix, Date.now());
  const at = fresh ? G.fix.pos : s.type === 'ride' || s.type === 'walk' ? (s.coords[0] || s.end) : s.end;
  if (!dest || !at) return toast('Recalcul impossible ici.', { bad: true });
  toast('Recalcul en cours…');
  try {
    const [j] = await S.api.journeys({ name: 'Ma position', lon: at[0], lat: at[1] }, dest);
    if (S.guide !== G) return;
    if (!j) return toast('Aucun autre itinéraire trouvé.', { bad: true });
    startGuide({ ...j, dest });
    fx.play('ok');
    toast('Nouvel itinéraire prêt.');
  } catch (e) { fail(e); }
}

/** Reprend un guidage interrompu (appli fermée par le téléphone). */
function resumeGuide() {
  try {
    const g = JSON.parse(store.get('guide') || 'null');
    if (!g || g.demo !== S.api.demo || g.journey.arr < Date.now() - 600000) return false;
    startGuide(g.journey, g.i);
    toast('Itinéraire repris.');
    return true;
  } catch { return false; }
}

/* ---------- Panneaux ---------- */

const openedPanel = () => document.querySelector('.panel:not([hidden]):not(.out)');

function openPanel(id) {
  closeSearch();
  if (id !== 'supporter') { supportPage.hide(); barStyle(S.theme === 'dark'); }
  for (const p of document.querySelectorAll('.panel')) {
    p.classList.remove('out');
    p.hidden = p.id !== id;
  }
  syncBack();
  if (map) map.layer3d.sleep(true); // la carte est cachée : inutile de l'animer
  if (id === 'tuto') tutorial.show();
  if (id === 'supporter') supportPage.show();
  if (id === 'settings') {
    $('#sup-sub').textContent = supporter.active ? 'Merci ! Choisis tes livrées et tes couleurs' : 'Livrées 3D, couleurs et sons exclusifs';
    $('#sup-price').textContent = supporter.active ? '' : `${OFFER.price}/mois`;
    showMood();
    $('#key').value = store.get('key');
    $('#demo-btn').textContent = S.api.demo ? 'Quitter la démo' : 'Lancer la démo (données fictives)';
  }
  if (id === 'route') {
    if (S.when.mode !== 'now' && S.when.at < Date.now() - 60000) S.when.mode = 'now';
    renderWhen();
    if (S.route.from && S.route.to) return computeRoute();
    if (!S.route.from && S.user) { S.route.from = { name: 'Ma position', ...S.user }; $('#from').value = 'Ma position'; }
    const which = S.route.from ? 'to' : 'from';
    setTimeout(() => $('#' + which).focus(), 60);
    routeSuggest(which);
  }
}

function closePanels() {
  const p = openedPanel();
  if (!p) return;
  if (p.contains(document.activeElement)) document.activeElement.blur();
  if (p.id === 'supporter') { supportPage.hide(); barStyle(S.theme === 'dark'); renderBand(); }
  map.layer3d.sleep(false);
  p.classList.add('out');
  setTimeout(() => { if (p.classList.contains('out')) { p.hidden = true; p.classList.remove('out'); } }, 150);
  syncBack();
}

/* ---------- Bouton Retour d'Android ---------- */

/** Quelque chose à refermer avant de quitter l'appli ? Pendant le guidage, Retour la met en arrière-plan. */
const canGoBack = () => !!openedPanel() || searching() || sheet.snap === 'high' || (!S.guide && !!(S.stop || S.line || S.opening || S.journey));

let holding = false;
function syncBack() {
  const on = canGoBack();
  if (on === holding) return;
  holding = on;
  if (onPhone) Native.holdBack({ on }).catch(() => {});
}

function goBack() {
  const p = openedPanel();
  if (p) {
    if (p.id === 'supporter') { if (!supportPage.back()) openPanel('settings'); } else if (p.id !== 'tuto' || !tutorial.back()) closePanels();
    return;
  }
  if (searching()) return closeSearch();
  if (sheet.snap === 'high') return sheet.to('low');
  if (S.guide) return;
  // Depuis un itinéraire, on retrouve la liste des propositions.
  const again = S.journey && S.route.from && S.route.to;
  closeView();
  if (again) openPanel('route');
}

async function setDemo(on) {
  if (S.guide) stopGuide();
  S.api = on ? demo : prim;
  store.set('demo', on ? '1' : '');
  applyLook();
  S.route = { from: null, to: null, active: 'from' };
  $('#from').value = ''; $('#to').value = '';
  reset();
  if (on) {
    DEMO_LINES = (await demo.search('')).lines;
    renderBand();
    selectLine(DEMO_LINES[0]);
  }
}

/* ---------- Démarrage ---------- */

function bind() {
  const q = $('#q');
  q.addEventListener('focus', openSearch);
  q.addEventListener('input', onSearchInput);
  q.addEventListener('keydown', (e) => { if (e.key === 'Enter') { const first = $('#results .res'); if (first) first.click(); } });
  $('#q-back').addEventListener('click', () => (searching() ? closeSearch() : q.focus()));
  $('#q-clear').addEventListener('click', () => { setQuery(''); if (searching()) onSearchInput(); q.focus(); });
  $('#results').addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    if (b.id === 'forget') { saveRecents([]); renderRecents(); }
    else if (b.dataset.again) pickAgain(b.dataset.again);
    else if (b.dataset.rl != null) pick('line', lastResults.lines[+b.dataset.rl]);
    else if (b.dataset.rs != null) pick('stop', lastResults.stops[+b.dataset.rs]);
  });
  // Faire défiler une liste range le clavier.
  for (const el of [$('#results'), $('#route-list')]) el.addEventListener('touchmove', () => { if (document.activeElement.tagName === 'INPUT') document.activeElement.blur(); }, { passive: true });
  $('#route-btn').addEventListener('click', () => openPanel('route'));
  $('#settings-btn').addEventListener('click', () => openPanel('settings'));
  document.querySelectorAll('[data-close]').forEach((b) => b.addEventListener('click', closePanels));
  $('#locate').addEventListener('click', () => {
    if (!S.guide) return aroundMe();
    S.guide.follow = true;
    if (isFresh(S.guide.fix, Date.now())) followUser(); else toast('Position GPS indisponible pour le moment.');
  });
  $('#when-seg').addEventListener('click', (e) => { const b = e.target.closest('[data-when]'); if (b) setWhen(b.dataset.when); });
  $('#when-date').addEventListener('change', onWhenInput);
  $('#when-time').addEventListener('change', onWhenInput);
  $('#tuto-btn').addEventListener('click', () => openPanel('tuto'));
  $('#sup-btn').addEventListener('click', () => openPanel('supporter'));
  $('#band-handle').addEventListener('click', () => sheet.toggle());
  $('#band').addEventListener('pointerdown', () => { pressed = true; }, { capture: true, passive: true });
  for (const type of ['pointerup', 'pointercancel']) {
    addEventListener(type, () => {
      if (!pressed) return;
      pressed = false;
      setTimeout(() => { if (late && !pressed) { late = false; renderBand(); } }, 0); // après le clic
    }, { capture: true, passive: true });
  }

  $('#band').addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    if (b.id === 'go-btn') startGuide(S.journey);
    else if (b.id === 'guide-stop') stopGuide();
    else if (b.id === 'g-next') goStep(S.guide.i + 1, true);
    else if (b.id === 'g-prev') goStep(S.guide.i - 1, true);
    else if (b.id === 'g-redo') recalc();
    else if (b.id === 'tuto-chip') openPanel('tuto');
    else if (b.id === 'sup-pill') openPanel('supporter');
    else if (b.id === 'band-close') closeView();
    else if (b.id === 'retry') selectStop(S.stop, { lineId: S.filterLine, fly: false });
    else if (b.id === 'near-btn') aroundMe();
    else if (b.id === 'demo-chip') setDemo(true);
    else if (b.dataset.line) selectLine(DEMO_LINES.find((l) => l.id === b.dataset.line));
    else if (b.dataset.again) pickAgain(b.dataset.again);
    else if (b.dataset.stop && S.line) {
      const s = S.line.stops.find((x) => x.id === b.dataset.stop);
      if (s) selectStop({ id: s.id, name: s.name, lon: s.lon, lat: s.lat }, { lineId: S.line.id });
    } else if (b.dataset.row != null) {
      const d = S.deps.find((x) => rowKey(x) === b.dataset.row);
      if (!d) return;
      S.pick = depKey(d);
      renderBand();
      if (d.lineId && (!S.line || S.line.id !== d.lineId)) { unfocusLine(); focusLine(d.lineId, { fit: false }); }
    }
  });

  for (const which of ['from', 'to']) {
    const el = $('#' + which);
    el.addEventListener('input', () => { S.route[which] = null; routeSuggest(which); });
    el.addEventListener('focus', () => { el.select(); routeSuggest(which); });
  }
  let turns = 0;
  $('#swap').addEventListener('click', () => {
    $('#swap .ico').style.transform = `rotate(${++turns * 180}deg)`;
    const r = S.route;
    [r.from, r.to] = [r.to, r.from];
    $('#from').value = r.from ? r.from.name : '';
    $('#to').value = r.to ? r.to.name : '';
    computeRoute();
  });
  $('#route-list').addEventListener('click', async (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    if (b.dataset.me != null) {
      try { const u = await locate(); setRoutePoint(S.route.active, { name: 'Ma position', ...u }); } catch { toast('Position indisponible.', { bad: true }); }
    } else if (b.dataset.pl != null) setRoutePoint(S.route.active, lastPlaces[+b.dataset.pl]);
    else if (b.dataset.jr != null) { closePanels(); selectJourney(lastJourneys[+b.dataset.jr]); }
  });

  $('#key-save').addEventListener('click', async (e) => {
    const b = e.currentTarget;
    const k = $('#key').value.replace(/\s+/g, '');
    b.disabled = true;
    const state = k ? await prim.check(k) : 'none';
    b.disabled = false;
    if (state === 'refused') return toast('Clé refusée. Vérifie que tu l’as copiée en entier.', { bad: true });
    await saveKey(k);
    closePanels();
    fx.play(k ? 'ok' : 'off');
    toast({ ok: 'Clé vérifiée et enregistrée.', none: 'Clé supprimée.' }[state] || 'Clé enregistrée, mais pas encore testée : pas de réseau.');
  });
  for (const [id, key, set] of [['opt-sound', 'sound', 'setSound'], ['opt-touch', 'touch', 'setTouch']]) {
    const b = $('#' + id);
    b.setAttribute('aria-checked', store.get(key, '1') === '1');
    b.addEventListener('click', () => {
      const on = b.getAttribute('aria-checked') !== 'true';
      b.setAttribute('aria-checked', on);
      store.set(key, on ? '1' : '0');
      fx[set](on);
      showMood();
    });
  }
  showMood();
  $('#mood-seg').addEventListener('click', (e) => {
    const b = e.target.closest('[data-mood]');
    if (!b) return;
    store.set('ambiance', b.dataset.mood);
    store.set('arcade', '');
    fx.setMood(b.dataset.mood);
    showMood();
  });
  $('#demo-btn').addEventListener('click', async () => { closePanels(); await setDemo(!S.api.demo); });
  $('#theme-seg').addEventListener('click', (e) => {
    const b = e.target.closest('[data-theme-pref]');
    if (!b) return;
    S.themePref = b.dataset.themePref;
    store.set('theme', S.themePref);
    applyTheme();
  });
  matchMedia('(prefers-color-scheme: light)').addEventListener('change', applyTheme);
  document.addEventListener('visibilitychange', () => {
    if (openedPanel() && openedPanel().id === 'supporter') supportPage.pause(document.hidden);
    if (document.hidden) return;
    if (S.stop) loadDepartures(false);
    if (S.line) refreshVehicles(S.lineToken);
  });
}

/** Ambiance choisie dans les réglages. Arcade se choisit sur la page Supporter. */
function showMood() {
  const arcade = fx.player.mood === 'arcade';
  pickSeg($('#mood-seg'), (b) => b.dataset.mood === fx.player.mood);
  $('#mood-label').textContent = arcade ? 'Ambiance : Arcade' : 'Ambiance';
  $('#moods').classList.toggle('off', !fx.player.enabled);
}

async function saveKey(k) {
  store.set('key', k);
  prim.setKey(k);
  if (S.api.demo) await setDemo(false);
  renderBand();
}

/** Zone libre de la carte : entre le haut (recherche ou consigne) et le volet, même s'il est grand ouvert. */
function syncPad() {
  if (!map) return;
  const top = $(S.guide ? '#guide' : '#top').getBoundingClientRect();
  map.setPadding(top.bottom + 24, sheet.at[sheet.snap === 'mini' ? 'mini' : 'low'] + 24);
}

/** Le bouton position et les messages suivent le bord du volet. */
function rideSheet(h, ms, ease) {
  const glide = ms ? `translate ${ms}ms ${ease}` : 'translate 0s';
  const fab = $('#locate');
  fab.style.transition = `${glide}, transform 0.26s var(--spring), opacity 0.18s`;
  fab.style.translate = `0 ${-h}px`;
  fab.classList.toggle('off', h > innerHeight * 0.6);
  $('#toast').style.translate = `0 ${-Math.min(h, innerHeight * 0.6)}px`;
}

const tutorial = setupTutorial($('#tuto'), {
  store,
  check: (k) => prim.check(k),
  paste: async () => (onPhone ? (await Native.paste()).text : navigator.clipboard.readText()),
  save: saveKey,
  play: (name) => fx.play(name),
  close: closePanels,
  demo: async () => { closePanels(); await setDemo(true); },
  near: () => { closePanels(); aroundMe(); },
});

const supportPage = setupSupporter($('#supporter'), {
  offer: OFFER,
  supporter,
  unlocked,
  demoOn: () => !!S.api.demo,
  get: (k) => store.get(k),
  set: (k, v) => store.set(k, v),
  apply: applyLook,
  play: (name) => fx.play(name),
  hear: (mood) => fx.player.sample(mood, 'arrive'),
  paste: async () => (onPhone ? (await Native.paste()).text : navigator.clipboard.readText()),
  demo: async () => { closePanels(); await setDemo(true); },
  close: closePanels,
  toast,
  bar: (stage) => barStyle(stage || S.theme === 'dark'),
});

/** Contrôle discret de l'abonnement au démarrage. */
async function checkSupporter() {
  if (await supporter.check() !== 'ended') return;
  applyLook();
  renderBand();
  toast('Ton abonnement Supporter est terminé. Merci pour ton soutien !');
}

async function start() {
  fixInsets();
  S.theme = resolveTheme();
  document.documentElement.dataset.theme = S.theme;
  prim.setKey(store.get('key'));
  try { S.recents = JSON.parse(store.get('recents', '[]')); } catch { /* liste illisible : on repart de zéro */ }
  fx.init({ native: onPhone ? Native : null, sound: store.get('sound', '1') === '1', mood: store.get('ambiance'), touch: store.get('touch', '1') === '1' });
  sheet = new Sheet($('#band'), $('#band-top'), $('#band-body'), {
    move: rideSheet,
    snap: () => fx.play('snap'),
    settle: () => { syncPad(); syncBack(); },
  });
  map = new MapView($('#map'), S.theme, {
    onDrag: () => { if (S.guide) S.guide.follow = false; },
    onStop: (id) => {
      if (!S.line) return;
      const s = S.line.stops.find((x) => x.id === id);
      if (s) { fx.play('stop'); selectStop({ id: s.id, name: s.name, lon: s.lon, lat: s.lat }, { lineId: S.line.id, fly: false }); }
    },
  }, byId(LOOKS, supporter.active ? store.get('look') : ''));
  if (onPhone) Native.addListener('back', goBack);
  addEventListener('keydown', (e) => { if (e.key === 'Escape') goBack(); });
  addEventListener('resize', syncPad);
  bind();
  applyLook();
  applyTheme();
  renderBand();
  checkSupporter();
  setInterval(tick, 1000);
  window.__busy = { S, map, fx, sheet, supporter };
  const params = new URLSearchParams(location.search);
  if (params.has('demo') || store.get('demo') === '1') await setDemo(true);
  else if (!prim.hasKey() && store.get('tuto') !== 'vu') openPanel('tuto');
  resumeGuide();
}

start();
