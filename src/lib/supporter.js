// Abonnement Supporter : le paiement donne une clé, que Busy fait vérifier par Polar, le vendeur.
// Aucun secret dans l'appli : ces trois adresses sont faites pour être appelées depuis un téléphone.
const API = 'https://api.polar.sh/v1/customer-portal/license-keys/';
const HOUR = 3600000;

export const RECHECK = 20 * HOUR; // une vérification par jour au plus
export const GRACE = 14 * 24 * HOUR; // sans réseau, les bonus restent deux semaines

const ok = (r) => r.status >= 200 && r.status < 300;
/** Réponse claire de Polar : clé inconnue, résiliée ou expirée (et non une panne ou un portail Wi-Fi). */
const gone = (r) => r.status === 404 && !!r.data && r.data.error === 'ResourceNotFound';

export class Supporter {
  /**
   * @param org  identifiant public de l'organisation Polar
   * @param post (url, corps) → Promise<{status, data}> ; ne lève une erreur que si le réseau manque
   * @param load () → état enregistré ou null
   * @param save (état ou null)
   */
  constructor({ org, post, load, save, now = Date.now }) {
    Object.assign(this, { org, post, save, now });
    const s = load();
    /** { key, activation, since, okAt, triedAt, status: 'active' ou 'ended' } */
    this.state = s && s.key ? s : null;
  }

  /** Bonus débloqués ? */
  get active() {
    const s = this.state;
    return !!s && s.status === 'active' && this.now() - s.okAt < GRACE;
  }

  get ended() { return !!this.state && this.state.status === 'ended'; }
  get since() { return this.state ? this.state.since : 0; }

  write(state) {
    this.state = state;
    this.save(state);
  }

  call(what, body) {
    return this.post(API + what, { ...body, organization_id: this.org });
  }

  /** Première utilisation d'une clé. @returns ok, empty, unknown, full, network ou server */
  async activate(raw) {
    const key = String(raw || '').replace(/\s+/g, '');
    if (!key) return 'empty';
    let r, activation = null, since = 0;
    try {
      r = await this.call('activate', { key, label: 'Busy Android' });
      if (ok(r)) {
        activation = r.data.id || null;
        since = Date.parse(r.data.license_key && r.data.license_key.created_at);
      } else if (r.status === 403) {
        // Trop de téléphones, clé résiliée, ou offre sans limite de téléphones : la vérification tranche.
        r = await this.call('validate', { key });
        if (gone(r)) return 'unknown';
        if (!ok(r)) return 'server';
        if (r.data.limit_activations) return 'full';
        since = Date.parse(r.data.created_at);
      }
    } catch {
      return 'network';
    }
    if (r.status === 404 || r.status === 422) return 'unknown';
    if (!ok(r)) return 'server';
    const now = this.now();
    this.write({ key, activation, since: since || now, okAt: now, triedAt: now, status: 'active' });
    return 'ok';
  }

  /** Contrôle régulier. @returns ok, ended, network, ou skip s'il est trop tôt */
  async check(force = false) {
    const s = this.state, now = this.now();
    if (!s || (!force && now - (s.triedAt || 0) < RECHECK)) return 'skip';
    let r;
    try {
      r = await this.call('validate', { key: s.key, ...(s.activation ? { activation_id: s.activation } : {}) });
    } catch {
      return 'network'; // on réessaie au prochain démarrage
    }
    if (this.state !== s) return 'skip'; // clé changée ou retirée entre-temps
    if (ok(r)) { this.write({ ...s, okAt: now, triedAt: now, status: 'active' }); return 'ok'; }
    if (gone(r)) { this.write({ ...s, triedAt: now, status: 'ended' }); return 'ended'; }
    return 'network';
  }

  /** Retire la clé de ce téléphone et libère sa place. @returns ok ou network */
  async release() {
    const s = this.state;
    if (s && s.activation && s.status === 'active') {
      try { await this.call('deactivate', { key: s.key, activation_id: s.activation }); } catch { return 'network'; }
    }
    this.write(null);
    return 'ok';
  }
}
