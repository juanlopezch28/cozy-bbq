/**
 * Shared logic for the first-party stats (collect + stats functions).
 * Pure functions here; storage access is passed in, so it can be tested
 * against a local Blobs server.
 */

export const STORE_NAME = 'cozy-bbq-stats';
export const TIME_ZONE = 'Europe/Amsterdam';
export const EVENT_NAMES = ['page_view', 'view_item_list', 'ticket_shop_click', 'donate_click', 'whatsapp_click'] as const;
export type EventName = (typeof EVENT_NAMES)[number];

/** One stored event. No IP, no personal data. */
export interface StoredEvent {
  t: number; // timestamp (ms)
  n: EventName;
  p: string; // path
  sid: string; // random per-tab session id
  d: 'mobile' | 'tablet' | 'desktop';
  ns?: 1; // first event of a session
  ch?: string; // channel (only on session start)
  r?: string; // referrer host (only on session start)
  us?: string; // utm_source
  um?: string; // utm_medium
  uc?: string; // utm_campaign
  ux?: string; // utm_content (where the link was placed: bio, story, qr…)
  c?: string; // combo id
  l?: string; // link location / list id
  cc?: string; // country code (from the hosting provider's geo lookup)
}

type Counter = Record<string, number>;

export interface DayAgg {
  date: string;
  pageviews: number;
  sessions: number;
  events: Counter;
  pages: Counter;
  landing: Counter;
  channels: Counter;
  referrers: Counter;
  campaigns: Counter;
  devices: Counter;
  countries: Counter;
  combos: Counter;
  donate: Counter;
  funnel: Funnel;
  /** Funnel split by the channel each visit came from. */
  byChannel?: Record<string, Funnel>;
}

export interface Funnel {
  sessions: number;
  menu: number;
  ticket: number;
  donate: number;
}
const emptyFunnel = (): Funnel => ({ sessions: 0, menu: 0, ticket: 0, donate: 0 });

/* ---------------- validation ---------------- */

const clean = (v: unknown, max = 80) =>
  typeof v === 'string' ? v.replace(/[\u0000-\u001f<>"'`]/g, '').trim().slice(0, max) : '';

export function parseEvent(raw: unknown, now: number, country?: string): StoredEvent | null {
  if (!raw || typeof raw !== 'object') return null;
  const o = raw as Record<string, unknown>;
  const n = o.n as EventName;
  if (!EVENT_NAMES.includes(n)) return null;
  const p = typeof o.p === 'string' ? o.p : '';
  if (!/^\/[A-Za-z0-9\-_/.]{0,100}$/.test(p)) return null;
  const sid = typeof o.sid === 'string' ? o.sid : '';
  if (!/^[a-z0-9]{8,32}$/.test(sid)) return null;
  const d = o.d === 'mobile' || o.d === 'tablet' || o.d === 'desktop' ? o.d : 'desktop';

  const ev: StoredEvent = { t: now, n, p, sid, d };
  if (typeof o.c === 'string' && /^[a-z_]{1,40}$/.test(o.c)) ev.c = o.c;
  if (typeof o.l === 'string' && /^[a-z0-9_]{1,40}$/.test(o.l)) ev.l = o.l;
  if (country && /^[A-Z]{2}$/.test(country)) ev.cc = country;
  if (o.ns === 1) {
    ev.ns = 1;
    const r = clean(o.r, 100).toLowerCase();
    if (r && /^[a-z0-9.-]+$/.test(r)) ev.r = r;
    const us = clean(o.us);
    const um = clean(o.um);
    const uc = clean(o.uc);
    const ux = clean(o.ux);
    if (us) ev.us = us;
    if (um) ev.um = um;
    if (uc) ev.uc = uc;
    if (ux) ev.ux = ux;
    ev.ch = classifyChannel(ev);
  }
  return ev;
}

/* ---------------- channels ---------------- */

export function classifyChannel(e: { r?: string; us?: string; um?: string }): string {
  const s = (e.us || '').toLowerCase();
  const m = (e.um || '').toLowerCase();
  const host = (e.r || '').toLowerCase();
  // Meta's dynamic {{site_source_name}} gives fb / ig / msg / an (Audience Network).
  const isMetaSource = /^(meta|facebook|fb|instagram|ig|msg|messenger|an|audience_network|threads)$/.test(s) || /^(meta|facebook|instagram)/.test(s);
  if (/(paid|cpc|ppc|^ads?$|display)/.test(m)) return isMetaSource ? 'Meta Ads' : 'Paid (other)';
  if (m === 'partner' || m === 'partners') return 'Partners';
  if (s.includes('instagram') || s === 'ig' || /(^|\.)instagram\.com$/.test(host)) return 'Instagram';
  if (s.includes('whatsapp') || /whatsapp\.com$|(^|\.)wa\.me$/.test(host)) return 'WhatsApp';
  if (s.includes('facebook') || /(^|\.)(facebook|fb)\.com$/.test(host)) return 'Facebook';
  if (/(email|newsletter)/.test(m)) return 'Email';
  if (s === 'qr' || /^(qr|offline|print)$/.test(m)) return 'QR code';
  if (/(^|\.)(google|bing|duckduckgo|yahoo|ecosia|qwant|startpage)\./.test(host)) return 'Search';
  if (s) return 'Other campaigns';
  if (host) return 'Other websites';
  return 'Direct';
}

/* ---------------- dates ---------------- */

const dayFmt = new Intl.DateTimeFormat('en-CA', { timeZone: TIME_ZONE, year: 'numeric', month: '2-digit', day: '2-digit' });
export const dayKey = (ms: number) => dayFmt.format(new Date(ms)); // YYYY-MM-DD

/** The last `n` day keys, oldest first, ending today (Amsterdam time). */
export function lastDays(n: number, now: number): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  // Step back in 12h increments so DST changes never skip or repeat a day.
  for (let ms = now; out.length < n; ms -= 12 * 3600 * 1000) {
    const k = dayKey(ms);
    if (!seen.has(k)) {
      seen.add(k);
      out.push(k);
    }
  }
  return out.reverse();
}

export const eventKey = (ev: StoredEvent, rand: string) => `e/${dayKey(ev.t)}/${ev.t.toString(36)}-${rand}`;

/* ---------------- aggregation ---------------- */

export const emptyDay = (date: string): DayAgg => ({
  date,
  pageviews: 0,
  sessions: 0,
  events: {},
  pages: {},
  landing: {},
  channels: {},
  referrers: {},
  campaigns: {},
  devices: {},
  countries: {},
  combos: {},
  donate: {},
  funnel: { sessions: 0, menu: 0, ticket: 0, donate: 0 },
});

const inc = (c: Counter, k: string | undefined, by = 1) => {
  if (!k) return;
  c[k] = (c[k] || 0) + by;
};

export function aggregateDay(date: string, events: StoredEvent[]): DayAgg {
  const a = emptyDay(date);
  const sorted = [...events].sort((x, y) => x.t - y.t);
  const bySession = new Map<string, StoredEvent[]>();
  for (const e of sorted) {
    inc(a.events, e.n);
    if (e.n === 'page_view') {
      a.pageviews++;
      inc(a.pages, e.p);
    }
    if (e.n === 'ticket_shop_click') inc(a.combos, e.c || 'unknown');
    if (e.n === 'donate_click') inc(a.donate, e.l || 'unknown');
    if (e.ns) {
      a.sessions++;
      inc(a.landing, e.p);
      inc(a.channels, e.ch || 'Direct');
      inc(a.referrers, e.r);
      const camp = [e.us, e.um, e.uc, e.ux].filter(Boolean).join(' / ');
      inc(a.campaigns, camp || undefined);
      inc(a.devices, e.d);
      inc(a.countries, e.cc || '??');
    }
    const list = bySession.get(e.sid) || [];
    list.push(e);
    bySession.set(e.sid, list);
  }
  a.byChannel = {};
  for (const list of bySession.values()) {
    const start = list.find((e) => e.ns);
    if (!start) continue; // session started on an earlier day
    const ch = (a.byChannel[start.ch || 'Direct'] ??= emptyFunnel());
    const menu = list.some((e) => (e.n === 'page_view' && e.p === '/menu') || (e.n === 'view_item_list' && e.l === 'menu_combos'));
    const ticket = list.some((e) => e.n === 'ticket_shop_click');
    const donate = list.some((e) => e.n === 'donate_click');
    for (const f of [a.funnel, ch]) {
      f.sessions++;
      if (menu) f.menu++;
      if (ticket) f.ticket++;
      if (donate) f.donate++;
    }
  }
  return a;
}

export function mergeDays(days: DayAgg[]) {
  const total = emptyDay('total');
  const maps: (keyof DayAgg)[] = ['events', 'pages', 'landing', 'channels', 'referrers', 'campaigns', 'devices', 'countries', 'combos', 'donate'];
  for (const d of days) {
    total.pageviews += d.pageviews;
    total.sessions += d.sessions;
    for (const m of maps) {
      const src = d[m] as Counter;
      const dst = total[m] as Counter;
      for (const [k, v] of Object.entries(src)) dst[k] = (dst[k] || 0) + v;
    }
    total.funnel.sessions += d.funnel.sessions;
    total.funnel.menu += d.funnel.menu;
    total.funnel.ticket += d.funnel.ticket;
    total.funnel.donate += d.funnel.donate;
    for (const [ch, f] of Object.entries(d.byChannel ?? {})) {
      const t = ((total.byChannel ??= {})[ch] ??= emptyFunnel());
      t.sessions += f.sessions;
      t.menu += f.menu;
      t.ticket += f.ticket;
      t.donate += f.donate;
    }
  }
  return total;
}

export const top = (c: Counter, n = 10): [string, number][] =>
  Object.entries(c)
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, n);

/* ---------------- auth ---------------- */

export async function passwordMatches(given: string, expected: string): Promise<boolean> {
  const enc = new TextEncoder();
  const [a, b] = await Promise.all([
    crypto.subtle.digest('SHA-256', enc.encode(given)),
    crypto.subtle.digest('SHA-256', enc.encode(expected)),
  ]);
  const x = new Uint8Array(a);
  const y = new Uint8Array(b);
  let diff = 0;
  for (let i = 0; i < x.length; i++) diff |= x[i] ^ y[i];
  return diff === 0 && given.length > 0;
}
