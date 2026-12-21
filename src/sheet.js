// Volet du bas : il suit le doigt, puis se cale sur l'une de ses trois hauteurs.
// « mini » : l'en-tête seul ; « low » : quelques lignes ; « high » : grand ouvert, la liste défile.

const SLOP = 6; // px parcourus avant de décider s'il s'agit d'un glissement
const FLICK = 0.35; // px/ms : au-delà, le geste a de l'élan
const OVER = 80; // px de réserve sous l'écran, visibles quand on tire trop haut
const EASE = 'cubic-bezier(0.22, 0.9, 0.3, 1)';

const clamp = (x, a, b) => Math.max(a, Math.min(b, x));

export class Sheet {
  /**
   * @param on.move (hauteur, ms)  à chaque changement de hauteur ; ms : durée de l'animation
   * @param on.snap (nom)          cran atteint par un geste de l'utilisateur
   * @param on.settle ()           cran changé, quelle qu'en soit la cause
   */
  constructor(el, head, body, on) {
    Object.assign(this, { el, head, body, on });
    this.snap = 'low';
    this.h = 0;
    this.at = { mini: 0, low: 0, high: 0 };
    this.g = null; // geste en cours
    this.wheelAt = 0;
    this.listen();
    addEventListener('resize', () => this.update(0));
  }

  /** Hauteurs possibles, d'après l'écran et le contenu. */
  measure() {
    const view = innerHeight;
    const safe = (parseFloat(getComputedStyle(this.el).paddingBottom) || 0) - OVER;
    const top = this.body.offsetTop;
    const last = this.body.lastElementChild;
    const full = top + safe + (last ? last.offsetTop + last.offsetHeight : 0);
    const max = Math.round(view * 0.78);
    const high = Math.min(max, full);
    let low = Math.min(clamp(view * 0.25, 184, 250) + safe, high);
    if (high - low < 48) low = high; // si peu à cacher : autant tout montrer
    this.at = { mini: Math.min(top + safe, low), low, high };
    this.max = max;
    this.el.style.height = `${max + OVER}px`;
  }

  get names() { return this.at.high > this.at.low ? ['mini', 'low', 'high'] : ['mini', 'low']; }

  /** À appeler quand le contenu a changé. */
  update(ms = 300) {
    this.measure();
    if (this.snap === 'high' && this.at.high === this.at.low) this.mark('low');
    if (!this.g || !this.g.on) this.move(this.at[this.snap], ms);
  }

  move(h, ms = 0) {
    if (h === this.h && ms) return;
    this.h = h;
    this.el.style.transition = ms ? `transform ${ms}ms ${EASE}` : 'none';
    this.el.style.transform = `translate3d(0, ${this.max - h}px, 0)`;
    this.on.move(h, ms, EASE);
  }

  mark(name) {
    if (name === this.snap) return;
    this.snap = name;
    this.el.dataset.snap = name;
    if (name !== 'high') this.body.scrollTop = 0;
    this.on.settle(name);
  }

  /** @param v vitesse du geste (px/ms, positive vers le haut) */
  to(name, { user = false, v = 0 } = {}) {
    if (!this.names.includes(name)) name = 'low';
    const changed = name !== this.snap;
    this.mark(name);
    const way = Math.abs(this.at[name] - this.h);
    this.move(this.at[name], clamp(way / Math.max(Math.abs(v), 0.9), 200, 380));
    if (user && changed) this.on.snap(name);
  }

  toggle() { this.to(this.snap === 'low' && this.names.includes('high') ? 'high' : 'low', { user: true }); }

  /* ---------- Geste ---------- */

  down(x, y, t, target) {
    this.g = { x, y, h: this.h, list: this.body.contains(target), on: false, off: false, track: [[t, y]] };
  }

  /** @returns vrai si le geste déplace le volet : la page ne doit alors pas défiler */
  drag(x, y, t) {
    const g = this.g;
    if (!g || g.off) return false;
    if (!g.on) {
      const dx = x - g.x, dy = y - g.y;
      if (Math.abs(dx) < SLOP && Math.abs(dy) < SLOP) return false;
      const scrolls = g.list && this.snap === 'high' && this.body.scrollHeight > this.body.clientHeight + 1;
      if (Math.abs(dx) > Math.abs(dy) || (scrolls && (dy < 0 || this.body.scrollTop > 0))) { g.off = true; return false; }
      g.on = true;
      g.y = y;
      this.el.classList.add('held');
    }
    const { mini, high } = this.at;
    let h = g.h + g.y - y;
    // Au-delà des butées, le volet résiste.
    if (h > high) h = high + (OVER - 20) * (1 - Math.exp((high - h) / 160));
    if (h < mini) h = mini - 30 * (1 - Math.exp((h - mini) / 90));
    this.move(h);
    g.track.push([t, y]);
    while (g.track.length > 2 && t - g.track[0][0] > 90) g.track.shift();
    return true;
  }

  up(t) {
    const g = this.g;
    this.g = null;
    if (!g || !g.on) return false;
    this.el.classList.remove('held');
    const [t0, y0] = g.track[0], [t1, y1] = g.track[g.track.length - 1];
    const v = t1 > t0 && t - t1 < 100 ? (y0 - y1) / (t1 - t0) : 0; // doigt immobile avant de se lever : pas d'élan
    const { names, at, h } = this;
    const below = names.filter((n) => at[n] <= h).pop() || names[0];
    const above = names.find((n) => at[n] >= h) || names[names.length - 1];
    // Un geste vif passe au cran suivant (jamais deux d'un coup), un geste lent au cran le plus proche.
    const up = Math.abs(v) > FLICK ? v > 0 : at[above] - h < h - at[below];
    this.to(up ? above : below, { user: true, v });
    return true;
  }

  listen() {
    const { el } = this;
    el.addEventListener('touchstart', (e) => {
      if (e.touches.length > 1) { this.up(e.timeStamp); return; }
      this.down(e.touches[0].clientX, e.touches[0].clientY, e.timeStamp, e.target);
    }, { passive: true });
    el.addEventListener('touchmove', (e) => {
      if (this.drag(e.touches[0].clientX, e.touches[0].clientY, e.timeStamp) && e.cancelable) e.preventDefault();
    }, { passive: false });
    for (const type of ['touchend', 'touchcancel']) el.addEventListener(type, (e) => this.up(e.timeStamp));
    // Souris : même geste, sans déclencher le bouton sur lequel il s'achève.
    el.addEventListener('mousedown', (e) => {
      if (e.button) return;
      this.down(e.clientX, e.clientY, e.timeStamp, e.target);
      const move = (m) => this.drag(m.clientX, m.clientY, m.timeStamp);
      const stop = (m) => {
        removeEventListener('mousemove', move);
        if (this.up(m.timeStamp)) {
          const block = (c) => c.stopPropagation();
          el.addEventListener('click', block, { capture: true, once: true });
          setTimeout(() => el.removeEventListener('click', block, { capture: true }), 0);
        }
      };
      addEventListener('mousemove', move);
      addEventListener('mouseup', stop, { once: true });
    });
    el.addEventListener('wheel', (e) => {
      if (Math.abs(e.deltaY) < 4 || e.timeStamp - this.wheelAt < 400) return;
      if (this.snap !== 'high' && e.deltaY > 0) this.to(this.snap === 'mini' ? 'low' : 'high', { user: true });
      else if (e.deltaY < 0 && (this.snap !== 'high' || this.body.scrollTop <= 0)) this.to(this.snap === 'high' ? 'low' : 'mini', { user: true });
      else return;
      this.wheelAt = e.timeStamp;
    }, { passive: true });
  }
}
