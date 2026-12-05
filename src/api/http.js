// Requêtes HTTP : natives sur Android (pas de blocage CORS), fetch dans un navigateur.
import { Capacitor, CapacitorHttp } from '@capacitor/core';

export class HttpError extends Error {
  constructor(status, body) {
    super(`HTTP ${status}`);
    this.status = status;
    this.body = body;
  }
}

export async function getJSON(url, headers = {}, timeout = 15000) {
  if (Capacitor.isNativePlatform()) {
    const r = await CapacitorHttp.get({ url, headers, connectTimeout: timeout, readTimeout: timeout });
    let data = r.data;
    if (typeof data === 'string') {
      try { data = JSON.parse(data); } catch { /* corps non JSON */ }
    }
    if (r.status < 200 || r.status >= 300) throw new HttpError(r.status, data);
    return data;
  }
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeout);
  try {
    const r = await fetch(url, { headers, signal: ctrl.signal });
    const text = await r.text();
    let data = text;
    try { data = JSON.parse(text); } catch { /* corps non JSON */ }
    if (!r.ok) throw new HttpError(r.status, data);
    return data;
  } finally {
    clearTimeout(timer);
  }
}

export function qs(params) {
  const parts = [];
  for (const [k, v] of Object.entries(params || {})) {
    if (v === undefined || v === null || v === '') continue;
    for (const x of Array.isArray(v) ? v : [v]) parts.push(encodeURIComponent(k) + '=' + encodeURIComponent(x));
  }
  return parts.length ? '?' + parts.join('&') : '';
}
