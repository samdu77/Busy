import '@fontsource-variable/figtree';
import './styles.css';
import { Capacitor, registerPlugin } from '@capacitor/core';
import { StatusBar, Style } from '@capacitor/status-bar';
import { MapView } from './map/mapview.js';
import { prim, KeyError } from './api/prim.js';
import { demo } from './api/demo.js';
import { buildLineModel, Fleet } from './lib/vehicles.js';
import { shortestTree, dist, bearing } from './lib/geo.js';
import { buildSteps, status as stepStatus, advance, matchDeparture, isFresh, lookAhead } from './lib/guide.js';
import { setupTutorial } from './tutorial.js';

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
  me: '<svg class="ico" viewBox="0 0 24 24"><circle cx="12" cy="12" r="3.2"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3"/></svg>',
};

const WAVES = '<svg class="waves" viewBox="0 0 12 12" aria-label="Temps réel"><path d="M2 10a0 0 0 0 1 0 0M2 6a4 4 0 0 1 4 4M2 2a8 8 0 0 1 8 8"/></svg>';

// Petites fonctions Android : garder l'écran allumé, lire le presse-papiers.
const Native = registerPlugin('BusyNative');
const onPhone = Capacitor.isNativePlatform();

const S = {
  api: prim,
  themePref: store.get('theme', 'auto'),
  theme: 'dark',
  stop: null, // arrêt affiché dans le bandeau
  filterLine: null, // ne montrer que cette ligne à l'arrêt
  line: null, // ligne affichée en 3D
  lineToken: 0,
  deps: [],
  depsState: 'idle',
  pick: null,
  vehicles: 0,
  journey: null,
  guide: null, // guidage en cours
  user: null,
  nearby: [],
  route: { from: null, to: null, active: 'from' },
  when: { mode: 'now', at: 0 },
};
let map;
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
  document.querySelectorAll('[data-theme-pref]').forEach((b) => b.classList.toggle('on', b.dataset.themePref === S.themePref));
  if (map) map.ready.then(() => map.setTheme(S.theme));
  if (onPhone) {
    StatusBar.setStyle({ style: S.theme === 'dark' ? Style.Dark : Style.Light }).catch(() => {});
  }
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

function toast(msg, ms = 3200) {
  const t = $('#toast');
  t.textContent = msg;
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.hidden = true; }, ms);
}

let keyToastAt = 0;
function fail(e) {
  if (e instanceof KeyError) {
    // Message discret, une fois par minute au plus, sans ouvrir les réglages.
    if (Date.now() - keyToastAt < 60000) return;
    keyToastAt = Date.now();
    toast(prim.hasKey() ? 'Clé PRIM refusée par le serveur.' : 'Ajoute ta clé dans les réglages pour voir les horaires.');
  } else {
    console.warn(e);
    toast('Données indisponibles pour le moment.');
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

/** Regroupe les passages par ligne et direction, dans l'ordre d'arrivée. */
function groupDeps(deps) {
  const groups = new Map();
  deps.forEach((d, i) => {
    const k = `${d.lineId}|${d.destName}`;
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
  if (S.line) countVehicles();
  if (S.guide) tickGuide();
}

/* ---------- Bandeau du bas ---------- */

function status() {
  if (S.api.demo) return '<i class="dot demo"></i>Démo · données fictives';
  if (S.depsState === 'loading') return '<i class="dot"></i>Chargement…';
  if (S.depsState === 'error') return '<i class="dot"></i>Indisponible';
  const live = S.deps.some((d) => d.realtime);
  return live ? '<i class="dot live"></i>Temps réel' : '<i class="dot"></i>Horaires théoriques';
}

/** En-tête d'une ligne : tout le haut du bandeau prend sa couleur. */
function lineHead(l, sub, closeBtn = '') {
  tint(l);
  return `<span class="code">${esc(l.code)}</span><div class="title"><h1>${esc(l.name || MODE_NAME[l.mode] + ' ' + l.code)}</h1><div class="sub">${sub}</div></div>${closeBtn}`;
}

function tint(l) {
  const band = $('#band');
  band.classList.toggle('tinted', !!l);
  band.style.setProperty('--lc', l ? l.color : '');
  band.style.setProperty('--lt', l ? l.textColor : '');
}

function renderBand() {
  if (S.journey || S.stop || !S.line) tint(null);
  const head = $('#band-head');
  const body = $('#band-body');
  const closeBtn = `<button class="icon-btn" id="band-close" aria-label="Fermer">${ICON.close}</button>`;
  const now = Date.now();

  if (S.guide) {
    renderGuideBand(head, body);
  } else if (S.journey) {
    const j = S.journey;
    const first = j.sections[0], last = j.sections[j.sections.length - 1];
    head.innerHTML = `<div class="title"><h1>${esc(first.from || 'Départ')} → ${esc(last.to || 'Arrivée')}</h1>
      <div class="sub">${day(j.dep) ? day(j.dep) + ' · ' : ''}${clock(j.dep)} – ${clock(j.arr)} · ${Math.round(j.duration / 60)} min${j.transfers ? ` · ${j.transfers} corresp.` : ''}</div></div>${closeBtn}`;
    body.innerHTML = `<div class="trip-hero"><div class="big" data-trip></div><div class="meta"></div><button class="go" id="go-btn">${ICON.go}Commencer</button></div>
      <div class="legs">${legs(j)}</div>
      ${j.sections.map((s) => s.kind === 'wait' ? '' : `<div class="step"><div class="rail" style="${s.kind === 'pt' ? `background:${esc(s.line.color)};opacity:1` : ''}"></div><div>
        <div class="s1">${s.kind === 'pt' ? `${badge(s.line, 'sm')} ${esc(s.direction ? 'vers ' + s.direction : s.line.name)}` : (s.transfer ? 'Correspondance à pied' : 'Marche')}</div>
        <div class="s2">${clock(s.dep)} ${esc(s.from)} → ${clock(s.arr)} ${esc(s.to)}${s.kind === 'pt' && s.stops ? ` · ${s.stops} arrêt${s.stops > 1 ? 's' : ''}` : ` · ${Math.max(1, Math.round(s.duration / 60))} min`}</div></div></div>`).join('')}`;
  } else if (S.stop) {
    S.deps = S.deps.filter((d) => d.time >= now - 15000);
    const only = S.filterLine && S.line ? ` · ${MODE_NAME[S.line.mode]} ${esc(S.line.code)}` : '';
    head.innerHTML = `<div class="title"><h1>${esc(S.stop.name)}</h1><div class="sub">${status()}${only}${S.vehicles ? ` · ${S.vehicles} véhicule${S.vehicles > 1 ? 's' : ''} en ligne` : ''}</div></div>${closeBtn}`;
    if (S.depsState === 'loading' && !S.deps.length) body.innerHTML = '<div class="spin"></div>';
    else if (!S.deps.length) body.innerHTML = `<div class="empty">${S.depsState === 'error' ? 'Horaires indisponibles pour le moment.' : 'Aucun passage prévu prochainement.'}</div>`;
    else {
      const groups = groupDeps(S.deps);
      const picked = S.deps.find((d) => depKey(d) === S.pick) || S.deps[0];
      body.innerHTML = groups.slice(0, 20).map((g, gi) => {
        const { d, i } = g[0];
        const c = countdown(d, gi === 0, now);
        const on = groups.length > 1 && d.lineId === picked.lineId && d.destName === picked.destName;
        const sub = [d.platform && 'Voie ' + d.platform, d.note, !d.realtime && 'théorique'].filter(Boolean).join(' · ');
        const code = String(d.line.code);
        return `<button class="dep ${on ? 'active' : ''}" data-row="${i}" style="--lc:${esc(d.line.color)};--lt:${esc(d.line.textColor)}">
          <span class="code ${code.length > 3 ? 'long' : ''}">${esc(code)}</span>
          <span class="dest"><span class="d1">${esc(d.destName || d.line.name)}</span>${sub ? `<span class="d2">${esc(sub)}</span>` : ''}</span>
          <span class="when"><span class="time ${c.cls}" data-dep="${i}" data-big="${gi === 0 ? 1 : 0}"><b>${c.text}</b><small>${c.unit}</small></span>
          <span class="next">${d.realtime && !d.cancelled ? WAVES : ''}${later(g.slice(1).map((x) => x.d), now)}</span></span></button>`;
      }).join('');
    }
  } else if (S.line) {
    const l = S.line;
    head.innerHTML = lineHead(l, `${S.api.demo ? 'Démo · ' : ''}${S.vehicles ? `${S.vehicles} véhicule${S.vehicles > 1 ? 's' : ''} · positions estimées` : 'Recherche des véhicules…'}`, closeBtn);
    body.innerHTML = `<div class="stop-list" style="--lc:${esc(l.color)}">${l.stops.map((s) => `<button class="stop-row" data-stop="${esc(s.id)}"><i></i>${esc(s.name)}</button>`).join('')}</div>`;
  } else {
    const chips = S.api.demo
      ? DEMO_LINES.map((l) => `<button class="chip" data-line="${esc(l.id)}">${badge(l, 'sm')}${esc(l.name)}</button>`).join('')
      : S.nearby.map((s) => `<button class="chip" data-near="${esc(s.id)}">${ICON.pin}${esc(s.name)}</button>`).join('');
    head.innerHTML = `<div class="title home"><h1>On va où ?</h1><div class="sub">${S.api.demo ? '<i class="dot demo"></i>Démo · données fictives' : prim.hasKey() ? 'Bus, tram, métro, RER et trains d\'Île-de-France' : 'Clé PRIM requise pour les horaires'}</div></div>`;
    body.innerHTML = `<div class="hint">${S.api.demo ? 'Choisis une ligne de démonstration.' : 'Cherche un arrêt ou une ligne pour voir les prochains passages.'}</div>
      <div class="chips">${!S.api.demo && !prim.hasKey() ? '<button class="chip hot" id="tuto-chip">Ajouter ma clé</button>' : ''}${chips}<button class="chip" id="near-btn">${ICON.me}Autour de moi</button>${!S.api.demo && !prim.hasKey() ? '<button class="chip" id="demo-chip">Voir la démo</button>' : ''}</div>`;
  }
  tick();
}

const depKey = (d) => d.journeyId || `${d.lineId}|${d.destName}|${d.time}`;

function legs(j) {
  return j.sections.filter((s) => s.kind !== 'wait').map((s) =>
    s.kind === 'pt' ? badge(s.line, 'sm') : `<span class="walk">${ICON.walk}${Math.max(1, Math.round(s.duration / 60))}</span>`,
  ).join('<span class="sep">›</span>');
}

/* ---------- Sélections ---------- */

function reset() {
  S.stop = null; S.filterLine = null; S.journey = null; S.deps = []; S.depsState = 'idle'; S.pick = null; S.vehicles = 0;
  clearInterval(depTimer);
  unfocusLine();
  map.selectStop(null);
  map.showJourney(null);
  document.body.classList.remove('band-open');
  renderBand();
}

function unfocusLine() {
  S.lineToken++;
  S.line = null;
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
    if (token !== S.lineToken || !det.line) return;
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
    S.line = { ...det.line, stops: det.stops, model, fleet: new Fleet(model, det.line.mode) };
    S.vehicles = 0;
    await map.ready;
    map.showLine(S.line, det.lines, det.stops, { fit, live: !!S.guide });
    if (S.stop) map.selectStop(S.stop, S.line.color);
    renderBand();
    refreshVehicles(token);
  } catch (e) {
    if (token === S.lineToken) fail(e);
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
    countVehicles();
  } catch (e) {
    if (token !== S.lineToken) return;
    if (e instanceof KeyError) fail(e); // sinon : les véhicules continuent sur leur lancée
  }
  clearTimeout(vehTimer);
  vehTimer = setTimeout(() => refreshVehicles(token), every);
}

function countVehicles() {
  const n = S.line ? S.line.fleet.visible(Date.now()).length : 0;
  if (n === S.vehicles) return;
  S.vehicles = n;
  if (!S.journey) renderHeadOnly();
}

function renderHeadOnly() {
  // Met à jour l'en-tête sans toucher à la liste (évite de perdre le défilement).
  const body = $('#band-body');
  const keep = body.scrollTop;
  renderBand();
  body.scrollTop = keep;
}

async function selectStop(stop, { lineId = null, fly = true } = {}) {
  S.journey = null;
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
    renderHeadOnly();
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
  if (!S.line) {
    $('#band-head').innerHTML = lineHead(line, 'Chargement de la ligne…');
    $('#band-body').innerHTML = '<div class="spin"></div>';
    focusLine(line.id, { fit: true });
  } else {
    renderBand();
    map.fit(S.line.stops.map((s) => [s.lon, s.lat]));
  }
}

function selectJourney(j) {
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

function onSearchInput() {
  const q = $('#q').value.trim();
  $('#q-clear').hidden = !q;
  clearTimeout(searchTimer);
  if (!S.api.demo && q.length < 2) { $('#results').hidden = true; return; }
  searchTimer = setTimeout(async () => {
    const seq = ++searchSeq;
    try {
      const r = await S.api.search(q);
      if (seq !== searchSeq) return;
      renderResults(r);
    } catch (e) {
      if (seq === searchSeq) { $('#results').hidden = true; fail(e); }
    }
  }, 260);
}

let lastResults = { lines: [], stops: [] };
function renderResults(r) {
  lastResults = r;
  const box = $('#results');
  const parts = [];
  if (r.lines.length) {
    parts.push('<div class="res-title">Lignes</div>');
    r.lines.slice(0, 6).forEach((l, i) => parts.push(`<button class="res" data-rl="${i}">${badge(l)}<div class="txt"><div class="t1">${esc(l.name || l.code)}</div><div class="t2">${esc([MODE_NAME[l.mode], l.network].filter(Boolean).join(' · '))}</div></div></button>`));
  }
  if (r.stops.length) {
    parts.push('<div class="res-title">Arrêts</div>');
    r.stops.slice(0, 8).forEach((s, i) => parts.push(`<button class="res" data-rs="${i}"><span class="pin">${ICON.pin}</span><div class="txt"><div class="t1">${esc(s.name)}</div><div class="t2">${esc(s.label !== s.name ? s.label : '')}</div></div></button>`));
  }
  box.innerHTML = parts.join('') || '<div class="empty">Aucun résultat</div>';
  box.hidden = false;
}

function closeSearch() {
  $('#results').hidden = true;
  $('#q').blur();
}

/* ---------- Itinéraire ---------- */

let placeSeq = 0;
let placeTimer = 0;
let lastPlaces = [];
let lastJourneys = [];

function routeSuggest(which) {
  S.route.active = which;
  const q = $('#' + which).value.trim();
  clearTimeout(placeTimer);
  const me = `<button class="res" data-me><span class="pin">${ICON.me}</span><div class="txt"><div class="t1">Ma position</div></div></button>`;
  if (!S.api.demo && q.length < 2) { $('#route-list').innerHTML = me; return; }
  placeTimer = setTimeout(async () => {
    const seq = ++placeSeq;
    try {
      lastPlaces = await S.api.places(q);
      if (seq !== placeSeq) return;
      $('#route-list').innerHTML = me + (lastPlaces.map((p, i) => `<button class="res" data-pl="${i}"><span class="pin">${ICON.pin}</span><div class="txt"><div class="t1">${esc(p.name)}</div><div class="t2">${esc(p.label !== p.name ? p.label : p.kind === 'stop' ? 'Arrêt' : '')}</div></div></button>`).join('') || '<div class="empty">Aucun lieu trouvé</div>');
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
  $('#route-list').innerHTML = '<div class="spin"></div>';
  try {
    const found = await S.api.journeys(from, to, S.when);
    if (seq !== placeSeq) return;
    lastJourneys = found.map((j) => ({ ...j, dest: to }));
    $('#route-list').innerHTML = lastJourneys.map((j, i) => `<button class="jr" data-jr="${i}"><div class="top"><span class="dur">${Math.round(j.duration / 60)} min</span><span class="hrs">${day(j.dep) ? `${day(j.dep)} · ` : ''}${clock(j.dep)} – ${clock(j.arr)}</span></div><div class="legs">${legs(j)}</div></button>`).join('') || '<div class="empty">Aucun itinéraire trouvé.</div>';
  } catch (e) {
    if (seq !== placeSeq) return;
    $('#route-list').innerHTML = '<div class="empty">Itinéraire indisponible.</div>';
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
      if (S.nearby.length) selectStop(S.nearby[0], { fly: false });
      else renderBand();
    }
  } catch (e) {
    if (e instanceof KeyError) fail(e);
    else toast('Position indisponible. Autorise la localisation pour Busy.');
  }
}

/* ---------- Heure de l'itinéraire ---------- */

const isoDay = (ms) => { const d = new Date(ms); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };

function renderWhen() {
  const w = S.when;
  document.querySelectorAll('[data-when]').forEach((b) => b.classList.toggle('on', b.dataset.when === w.mode));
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

const buzz = (p) => { try { navigator.vibrate && navigator.vibrate(p); } catch { /* sans vibreur */ } };

function saveGuide() {
  const G = S.guide;
  store.set('guide', G ? JSON.stringify({ journey: G.journey, i: G.i, demo: S.api.demo }) : '');
}

function startGuide(journey, i = 0) {
  if (S.guide) stopWatch();
  S.journey = journey;
  S.guide = { journey, steps: buildSteps(journey), i, fix: S.guide ? S.guide.fix : null, delay: 0, nextDelay: 0, live: false, vehicle: '', follow: true, holdUntil: 0, warned: -1, watch: null };
  document.body.classList.add('guiding');
  document.body.classList.remove('band-open');
  $('#guide').hidden = false;
  map.ready.then(() => { map.showJourney(journey); enterStep(); });
  if (navigator.geolocation) {
    S.guide.watch = navigator.geolocation.watchPosition(onFix, () => {}, { enableHighAccuracy: true, maximumAge: 5000, timeout: 20000 });
  }
  keepScreenOn(true);
  renderBand();
  syncPad();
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
  syncPad();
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
  else buzz(150);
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
      if (G.warned !== G.i) { G.warned = G.i; buzz([250, 120, 250]); }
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

function renderGuideBand(head, body) {
  const G = S.guide;
  const keep = body.scrollTop;
  const done = G.steps[G.i].type === 'done';
  head.innerHTML = `<div class="title"><h1 id="guide-arr"></h1><div class="sub" id="guide-eta"></div></div><button class="stop-btn" id="guide-stop">${done ? 'Terminer' : 'Quitter'}</button>`;
  const row = (s, i) => {
    const [t, u] = s.type === 'walk' ? [s.transfer ? 'Correspondance à pied' : `Marche jusqu’à ${s.to}`, `${Math.max(1, Math.round(s.duration / 60))} min`]
      : s.type === 'board' ? [`${s.direction ? 'Direction ' + s.direction : 'Monte à bord'}`, `${clock(s.dep)} · ${s.from}`]
        : s.type === 'ride' ? [`Descends à ${s.to}`, `${clock(s.arr)}${s.stops ? ` · ${s.stops} arrêt${s.stops > 1 ? 's' : ''}` : ''}`]
          : ['Arrivée', s.to];
    return `<div class="gs ${i < G.i ? 'past' : i === G.i ? 'cur' : ''}" style="--lc:${s.line ? esc(s.line.color) : 'var(--muted)'}"><i></i><div><div class="s1">${s.type === 'board' ? badge(s.line, 'sm') + ' ' : ''}${esc(t)}</div><div class="s2">${esc(u)}</div></div></div>`;
  };
  body.innerHTML = `${done ? '' : `<div class="gnav"><button class="btn sq" id="g-prev" aria-label="Étape précédente" ${G.i ? '' : 'disabled'}>${ICON.back}</button>
    <button class="btn primary grow" id="g-next">Étape suivante</button><button class="btn" id="g-redo">${ICON.redo}Recalculer</button></div>`}
    <div class="gsteps">${G.steps.map(row).join('')}</div>`;
  // Nouvelle étape : on la montre juste sous les boutons.
  const cur = body.querySelector('.gs.cur'), nav = body.querySelector('.gnav');
  if (G.shown !== G.i && cur && nav) body.scrollTop = cur.offsetTop - nav.offsetHeight - 2;
  else body.scrollTop = keep;
  G.shown = G.i;
}

async function recalc() {
  const G = S.guide;
  const dest = G.journey.dest;
  const s = G.steps[G.i];
  const fresh = isFresh(G.fix, Date.now());
  const at = fresh ? G.fix.pos : s.type === 'ride' || s.type === 'walk' ? (s.coords[0] || s.end) : s.end;
  if (!dest || !at) return toast('Recalcul impossible ici.');
  toast('Recalcul en cours…');
  try {
    const [j] = await S.api.journeys({ name: 'Ma position', lon: at[0], lat: at[1] }, dest);
    if (S.guide !== G) return;
    if (!j) return toast('Aucun autre itinéraire trouvé.');
    startGuide({ ...j, dest });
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

function openPanel(id) {
  closeSearch();
  document.querySelectorAll('.panel').forEach((p) => { p.hidden = p.id !== id; });
  if (history.state && history.state.panel) history.replaceState({ panel: id }, '');
  else history.pushState({ panel: id }, '');
  if (id === 'tuto') tutorial.show();
  if (id === 'settings') {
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
  if (history.state && history.state.panel) history.back();
  else document.querySelectorAll('.panel').forEach((p) => { p.hidden = true; });
}

async function setDemo(on) {
  if (S.guide) stopGuide();
  S.api = on ? demo : prim;
  store.set('demo', on ? '1' : '');
  S.route = { from: null, to: null, active: 'from' };
  $('#from').value = ''; $('#to').value = '';
  reset();
  if (on) {
    DEMO_LINES = (await demo.search('')).lines;
    renderBand();
    toast('Démo : lignes et horaires fictifs.');
    selectLine(DEMO_LINES[0]);
  }
}

/* ---------- Démarrage ---------- */

function bind() {
  $('#q').addEventListener('input', onSearchInput);
  $('#q').addEventListener('focus', () => { if ($('#q').value.trim() || S.api.demo) onSearchInput(); });
  $('#q-clear').addEventListener('click', () => { $('#q').value = ''; $('#q-clear').hidden = true; $('#results').hidden = true; $('#q').focus(); });
  $('#results').addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    closeSearch();
    if (b.dataset.rl != null) { const l = lastResults.lines[+b.dataset.rl]; $('#q').value = l.name || l.code; selectLine(l); }
    if (b.dataset.rs != null) { const s = lastResults.stops[+b.dataset.rs]; $('#q').value = s.name; selectStop(s); }
    $('#q-clear').hidden = !$('#q').value;
  });
  $('#map').addEventListener('pointerdown', closeSearch);
  $('#route-btn').addEventListener('click', () => openPanel('route'));
  $('#settings-btn').addEventListener('click', () => openPanel('settings'));
  document.querySelectorAll('[data-close]').forEach((b) => b.addEventListener('click', closePanels));
  window.addEventListener('popstate', () => document.querySelectorAll('.panel').forEach((p) => { p.hidden = true; }));
  $('#locate').addEventListener('click', () => {
    if (!S.guide) return aroundMe();
    S.guide.follow = true;
    if (isFresh(S.guide.fix, Date.now())) followUser(); else toast('Position GPS indisponible pour le moment.');
  });
  $('#when-seg').addEventListener('click', (e) => { const b = e.target.closest('[data-when]'); if (b) setWhen(b.dataset.when); });
  $('#when-date').addEventListener('change', onWhenInput);
  $('#when-time').addEventListener('change', onWhenInput);
  $('#tuto-btn').addEventListener('click', () => openPanel('tuto'));
  $('#band-handle').addEventListener('click', () => document.body.classList.toggle('band-open'));

  $('#band').addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    if (b.id === 'go-btn') startGuide(S.journey);
    else if (b.id === 'guide-stop') stopGuide();
    else if (b.id === 'g-next') goStep(S.guide.i + 1, true);
    else if (b.id === 'g-prev') goStep(S.guide.i - 1, true);
    else if (b.id === 'g-redo') recalc();
    else if (b.id === 'tuto-chip') openPanel('tuto');
    else if (b.id === 'band-close') {
      // Depuis un arrêt choisi sur une ligne, on revient à la ligne ; sinon à l'accueil.
      if (S.stop && S.filterLine && S.line) {
        S.stop = null; S.filterLine = null; S.deps = [];
        clearInterval(depTimer);
        map.selectStop(null);
        renderBand();
      } else {
        $('#q').value = ''; $('#q-clear').hidden = true;
        reset();
      }
    } else if (b.id === 'near-btn') aroundMe();
    else if (b.id === 'demo-chip') setDemo(true);
    else if (b.dataset.line) selectLine(DEMO_LINES.find((l) => l.id === b.dataset.line));
    else if (b.dataset.near) selectStop(S.nearby.find((s) => s.id === b.dataset.near));
    else if (b.dataset.stop && S.line) {
      const s = S.line.stops.find((x) => x.id === b.dataset.stop);
      document.body.classList.remove('band-open');
      if (s) selectStop({ id: s.id, name: s.name, lon: s.lon, lat: s.lat }, { lineId: S.line.id });
    } else if (b.dataset.row != null) {
      const d = S.deps[+b.dataset.row];
      if (!d) return;
      S.pick = depKey(d);
      renderHeadOnly();
      if (d.lineId && (!S.line || S.line.id !== d.lineId)) { unfocusLine(); focusLine(d.lineId, { fit: false }); }
    }
  });

  for (const which of ['from', 'to']) {
    const el = $('#' + which);
    el.addEventListener('input', () => { S.route[which] = null; routeSuggest(which); });
    el.addEventListener('focus', () => { el.select(); routeSuggest(which); });
  }
  $('#swap').addEventListener('click', () => {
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
      try { const u = await locate(); setRoutePoint(S.route.active, { name: 'Ma position', ...u }); } catch { toast('Position indisponible.'); }
    } else if (b.dataset.pl != null) setRoutePoint(S.route.active, lastPlaces[+b.dataset.pl]);
    else if (b.dataset.jr != null) { closePanels(); selectJourney(lastJourneys[+b.dataset.jr]); }
  });

  $('#key-save').addEventListener('click', async () => {
    const k = $('#key').value.trim();
    store.set('key', k);
    prim.setKey(k);
    if (S.api.demo) await setDemo(false);
    closePanels();
    renderBand();
    toast(k ? 'Clé enregistrée.' : 'Clé supprimée.');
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
    if (document.hidden) return;
    if (S.stop) loadDepartures(false);
    if (S.line) refreshVehicles(S.lineToken);
  });
}

/** Zone libre de la carte : entre le haut (recherche ou consigne) et le bandeau. */
function syncPad() {
  const top = $(S.guide ? '#guide' : '#top').getBoundingClientRect();
  map.setPadding(top.bottom + 24, $('#band').getBoundingClientRect().height + 24);
}

const tutorial = setupTutorial($('#tuto'), {
  store,
  check: (k) => prim.check(k),
  paste: async () => (onPhone ? (await Native.paste()).text : navigator.clipboard.readText()),
  async save(k) {
    store.set('key', k);
    prim.setKey(k);
    if (S.api.demo) await setDemo(false);
    renderBand();
  },
  close: closePanels,
  demo: async () => { closePanels(); await setDemo(true); },
  near: () => { closePanels(); aroundMe(); },
});

async function start() {
  fixInsets();
  S.theme = resolveTheme();
  document.documentElement.dataset.theme = S.theme;
  prim.setKey(store.get('key'));
  map = new MapView($('#map'), S.theme, {
    onDrag: () => { if (S.guide) S.guide.follow = false; },
    onStop: (id) => {
      if (!S.line) return;
      const s = S.line.stops.find((x) => x.id === id);
      if (s) selectStop({ id: s.id, name: s.name, lon: s.lon, lat: s.lat }, { lineId: S.line.id, fly: false });
    },
  });
  syncPad();
  addEventListener('resize', syncPad);
  bind();
  applyTheme();
  renderBand();
  setInterval(tick, 1000);
  window.__busy = { S, map };
  const params = new URLSearchParams(location.search);
  if (params.has('demo') || store.get('demo') === '1') await setDemo(true);
  else if (!prim.hasKey() && store.get('tuto') !== 'vu') openPanel('tuto');
  resumeGuide();
}

start();
