// Guidage pas à pas d'un itinéraire : découpage en étapes et avancement (GPS, sinon horaires).
import { dist, norm } from './geo.js';

const FRESH = 40_000; // ms : au-delà, la position GPS n'est plus fiable (tunnel, métro)

/** Projection d'un point sur une polyligne : écart, abscisse et longueur totale (m). */
export function along(coords, pos) {
  const kx = Math.cos((pos[1] * Math.PI) / 180) * 111320, ky = 110540;
  let best = { off: Infinity, s: 0 }, total = 0;
  if (coords.length === 1) return { off: dist(coords[0], pos), s: 0, total: 0 };
  for (let i = 1; i < coords.length; i++) {
    const [a, b] = [coords[i - 1], coords[i]];
    const ax = (a[0] - pos[0]) * kx, ay = (a[1] - pos[1]) * ky;
    const dx = (b[0] - a[0]) * kx, dy = (b[1] - a[1]) * ky;
    const l = Math.hypot(dx, dy);
    const t = l ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / (l * l))) : 0;
    const off = Math.hypot(ax + t * dx, ay + t * dy);
    if (off < best.off) best = { off, s: total + t * l };
    total += l;
  }
  return { ...best, total };
}

/** Point visé sur le tracé, `ahead` mètres devant la position : sert à orienter la carte. */
export function lookAhead(coords, pos, ahead = 120) {
  if (!coords || coords.length < 2) return coords && coords[0] ? coords[0] : null;
  const target = along(coords, pos).s + ahead;
  let s = 0;
  for (let i = 1; i < coords.length; i++) {
    const l = dist(coords[i - 1], coords[i]);
    if (s + l >= target) {
      const t = l ? (target - s) / l : 0;
      return [coords[i - 1][0] + (coords[i][0] - coords[i - 1][0]) * t, coords[i - 1][1] + (coords[i][1] - coords[i - 1][1]) * t];
    }
    s += l;
  }
  return coords.at(-1);
}

/**
 * Étapes d'un itinéraire :
 * walk (marcher jusqu'à un point), board (attendre et monter), ride (rester à bord puis descendre), done.
 */
export function buildSteps(journey) {
  const steps = [];
  const secs = journey.sections.filter((s) => s.kind !== 'wait');
  secs.forEach((s, i) => {
    const next = secs[i + 1], prev = secs[i - 1];
    if (s.kind === 'walk') {
      const end = s.coords.at(-1) || (next && next.coords[0]) || null;
      const start = s.coords[0] || (prev && prev.coords.at(-1)) || end;
      if (s.duration < 30 && start && end && dist(start, end) < 40) return; // déjà sur place
      steps.push({ type: 'walk', to: s.to || (next && next.from) || 'ton arrivée', transfer: !!s.transfer, coords: s.coords.length > 1 ? s.coords : [start, end].filter(Boolean), end, dep: s.dep, arr: s.arr, duration: s.duration });
    } else {
      const start = s.coords[0] || null, end = s.coords.at(-1) || null;
      const base = { line: s.line, direction: s.direction, dep: s.dep, arr: s.arr, from: s.from, to: s.to, coords: s.coords };
      steps.push({ ...base, type: 'board', stopId: s.fromId || '', end: start });
      steps.push({ ...base, type: 'ride', end, stopList: s.stopList || [], stops: s.stops, duration: s.duration });
    }
  });
  const last = secs.at(-1);
  steps.push({ type: 'done', to: last ? last.to : '', arr: journey.arr });
  return steps;
}

export const isFresh = (fix, now) => !!fix && now - fix.t < FRESH && (fix.acc || 0) < 150;

/**
 * État de l'étape en cours.
 * @param fix   {pos:[lon,lat], acc, t} dernière position GPS, ou null
 * @param delay retard connu du véhicule (ms), ajouté aux horaires prévus
 * @returns {done, meters?, left?, next?, soon?, missed?, gps}
 */
export function status(step, fix, now, delay = 0) {
  const gps = isFresh(fix, now);
  const tol = gps ? Math.min(40, fix.acc || 0) : 0;
  const far = gps && step.end ? dist(fix.pos, step.end) : null;
  if (step.type === 'walk') {
    if (!gps || !step.end) return { done: now >= step.arr + delay, meters: null, gps };
    const p = along(step.coords, fix.pos);
    // Hors du trajet conseillé : distance à vol d'oiseau, plus honnête.
    const meters = p.off < 60 + tol ? Math.max(far, p.total - p.s) : far;
    return { done: far < 35 + tol, meters, gps };
  }
  if (step.type === 'board') {
    const dep = step.dep + delay;
    if (!gps || !step.end) return { done: now >= dep + 20_000, wait: dep - now, gps };
    const p = along(step.coords, fix.pos);
    const moving = p.off < 120 + tol && p.s > 180 + tol && now >= dep - 120_000;
    return { done: moving, wait: dep - now, away: far, missed: !moving && now > dep + 75_000, gps };
  }
  if (step.type === 'ride') {
    const arr = step.arr + delay;
    const rest = step.stopList.slice(1); // le premier est l'arrêt de montée
    let left = null, next = '';
    if (rest.length) {
      let ahead;
      if (gps) {
        const here = along(step.coords, fix.pos).s;
        ahead = rest.filter((s) => along(step.coords, [s.lon, s.lat]).s > here + 40);
      } else ahead = rest.filter((s) => s.arr + delay > now);
      left = ahead.length;
      next = ahead.length ? ahead[0].name : step.to;
    }
    const done = gps ? far < 90 + tol : now >= arr + 20_000;
    const soon = !done && (left === null ? arr - now < 75_000 : left <= 1);
    return { done, left, next, soon, eta: arr - now, gps };
  }
  return { done: false, gps };
}

/** Avance d'autant d'étapes que nécessaire ; ne revient jamais en arrière tout seul. */
export function advance(steps, index, fix, now, delay = 0) {
  let i = index;
  while (i < steps.length - 1 && status(steps[i], fix, now, delay).done) {
    i++;
    if (steps[i].type === 'board') delay = 0; // autre véhicule : son retard est suivi à part
  }
  return i;
}

/** Prochain passage réel correspondant à une montée : même direction, au plus près de l'heure prévue. */
export function matchDeparture(step, deps) {
  const dir = norm(step.direction);
  if (!dir) return null;
  const same = deps.filter((d) => {
    if (d.cancelled || !d.realtime) return false;
    const n = norm(d.destName);
    return n && (n === dir || n.includes(dir) || dir.includes(n));
  });
  const ok = same.filter((d) => d.time > step.dep - 90_000 && d.time < step.dep + 20 * 60_000);
  return ok.sort((a, b) => Math.abs(a.time - step.dep) - Math.abs(b.time - step.dep))[0] || null;
}
