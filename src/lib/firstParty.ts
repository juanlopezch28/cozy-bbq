/**
 * First-party visit statistics (our own /stats dashboard).
 *
 * Runs ONLY after the visitor accepts analytics (same consent as GA4).
 * Sends small anonymous events to /api/collect (a Netlify Function that
 * stores them in Netlify Blobs). No cookies, no IP address, no personal data:
 * just page, event name, a random per-tab session id (sessionStorage), the
 * traffic source of the session, and a rough device type.
 */

export const COLLECT_ENDPOINT = '/api/collect';
const SID_KEY = 'cozybbq_sid';
const OPT_OUT_KEY = 'cozybbq_stats_optout';
const SESSION_TIMEOUT_MS = 30 * 60 * 1000;

let active = false;
let referrerUsed = false;

/** External referrer host of the landing page, captured once at load (memory only). */
const landingReferrer: string = (() => {
  if (typeof document === 'undefined' || !document.referrer) return '';
  try {
    const host = new URL(document.referrer).hostname.toLowerCase();
    return host === window.location.hostname ? '' : host;
  } catch {
    return '';
  }
})();

/** utm_* from the landing URL, kept in memory only. */
const landingUtm: Record<string, string> = (() => {
  if (typeof window === 'undefined') return {};
  const out: Record<string, string> = {};
  new URLSearchParams(window.location.search).forEach((v, k) => {
    if (['utm_source', 'utm_medium', 'utm_campaign', 'utm_content'].includes(k)) out[k] = v.slice(0, 80);
  });
  return out;
})();

export function setFirstPartyActive(on: boolean) {
  active = on;
  if (!on) {
    try {
      window.sessionStorage.removeItem(SID_KEY);
    } catch {
      /* ignore */
    }
  }
}

/** Lets the team exclude their own browser from the stats (toggle on /stats). */
export function isStatsOptOut(): boolean {
  try {
    return window.localStorage.getItem(OPT_OUT_KEY) === '1';
  } catch {
    return false;
  }
}
export function setStatsOptOut(on: boolean) {
  try {
    if (on) window.localStorage.setItem(OPT_OUT_KEY, '1');
    else window.localStorage.removeItem(OPT_OUT_KEY);
  } catch {
    /* ignore */
  }
}

function randomId() {
  const a = new Uint8Array(10);
  crypto.getRandomValues(a);
  return Array.from(a, (b) => b.toString(36).padStart(2, '0')).join('').slice(0, 16);
}

function getSession(): { id: string; isNew: boolean } {
  const now = Date.now();
  try {
    const raw = window.sessionStorage.getItem(SID_KEY);
    const prev = raw ? (JSON.parse(raw) as { id: string; last: number }) : null;
    const isNew = !prev || now - prev.last > SESSION_TIMEOUT_MS;
    const id = isNew ? randomId() : prev!.id;
    window.sessionStorage.setItem(SID_KEY, JSON.stringify({ id, last: now }));
    return { id, isNew };
  } catch {
    return { id: randomId(), isNew: true };
  }
}

function deviceType() {
  const w = window.innerWidth;
  return w < 768 ? 'mobile' : w < 1100 ? 'tablet' : 'desktop';
}

/** Never send events from the private dashboard itself. */
const isAdminPath = (path: string) => path.startsWith('/stats');

export function sendFirstParty(name: string, path: string, params: Record<string, unknown> = {}) {
  if (!active || isStatsOptOut() || isAdminPath(path) || isAdminPath(window.location.pathname)) return;
  const session = getSession();
  const payload: Record<string, unknown> = {
    n: name,
    p: path.split('?')[0].split('#')[0] || '/',
    sid: session.id,
    d: deviceType(),
  };
  if (typeof params.combo_id === 'string') payload.c = params.combo_id;
  if (typeof params.link_location === 'string') payload.l = params.link_location;
  if (typeof params.item_list_id === 'string') payload.l = params.item_list_id;
  if (session.isNew) {
    payload.ns = 1;
    // Only the first session of this tab inherits the landing referrer/UTM.
    if (!referrerUsed) {
      referrerUsed = true;
      if (landingReferrer) payload.r = landingReferrer;
      if (landingUtm.utm_source) payload.us = landingUtm.utm_source;
      if (landingUtm.utm_medium) payload.um = landingUtm.utm_medium;
      if (landingUtm.utm_campaign) payload.uc = landingUtm.utm_campaign;
      if (landingUtm.utm_content) payload.ux = landingUtm.utm_content;
    }
  }
  const body = JSON.stringify(payload);
  try {
    if (navigator.sendBeacon && navigator.sendBeacon(COLLECT_ENDPOINT, new Blob([body], { type: 'text/plain' }))) return;
  } catch {
    /* fall through */
  }
  fetch(COLLECT_ENDPOINT, { method: 'POST', body, keepalive: true, headers: { 'Content-Type': 'text/plain' } }).catch(
    () => undefined,
  );
}
