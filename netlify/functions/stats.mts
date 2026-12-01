/**
 * GET /api/stats?range=7|30|90|all — aggregated stats for the /stats dashboard.
 * Protected by the STATS_PASSWORD environment variable (set it in Netlify).
 */
import { getStore } from '@netlify/blobs';
import {
  STORE_NAME,
  aggregateDay,
  dayKey,
  lastDays,
  mergeDays,
  passwordMatches,
  top,
  type DayAgg,
  type StoredEvent,
} from '../lib/stats-core.mts';

const MAX_DAYS = 180;

type Store = ReturnType<typeof getStore>;

async function readDayEvents(store: Store, day: string): Promise<StoredEvent[]> {
  const { blobs } = await store.list({ prefix: `e/${day}/` });
  const out: StoredEvent[] = [];
  for (let i = 0; i < blobs.length; i += 25) {
    const batch = await Promise.all(
      blobs.slice(i, i + 25).map((b) => store.get(b.key, { type: 'json' }) as Promise<StoredEvent | null>),
    );
    for (const e of batch) if (e) out.push(e);
  }
  return out;
}

/** Days before yesterday never change, so their aggregate is cached. */
async function dayAgg(store: Store, day: string, cacheable: boolean): Promise<{ agg: DayAgg; events?: StoredEvent[] }> {
  if (cacheable) {
    const cached = (await store.get(`agg/${day}`, { type: 'json' })) as DayAgg | null;
    if (cached) return { agg: cached };
  }
  const events = await readDayEvents(store, day);
  const agg = aggregateDay(day, events);
  if (cacheable) await store.setJSON(`agg/${day}`, agg);
  return { agg, events };
}

async function firstDay(store: Store): Promise<string | null> {
  const { directories } = await store.list({ prefix: 'e/', directories: true });
  const days = directories.map((d) => d.replace(/^e\//, '').replace(/\/$/, '')).filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d));
  return days.sort()[0] ?? null;
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex' },
  });

export default async (req: Request) => {
  const expected = process.env.STATS_PASSWORD || '';
  if (!expected) return json({ error: 'not_configured' }, 503);
  const given = (req.headers.get('authorization') || '').replace(/^Bearer\s+/i, '');
  if (!(await passwordMatches(given, expected))) return json({ error: 'unauthorized' }, 401);

  const store = getStore({ name: STORE_NAME, consistency: 'strong' });
  const now = Date.now();
  const today = dayKey(now);
  const yesterday = dayKey(now - 24 * 3600 * 1000);

  const rangeParam = new URL(req.url).searchParams.get('range') || '30';
  let n = rangeParam === 'all' ? MAX_DAYS : Math.min(MAX_DAYS, Math.max(1, parseInt(rangeParam, 10) || 30));
  let days = lastDays(n, now);
  if (rangeParam === 'all') {
    const first = await firstDay(store);
    days = first ? days.filter((d) => d >= first) : [today];
    n = days.length;
  }

  const results = [];
  for (let i = 0; i < days.length; i += 6) {
    results.push(
      ...(await Promise.all(days.slice(i, i + 6).map((d) => dayAgg(store, d, d < yesterday)))),
    );
  }
  const aggs = results.map((r) => r.agg);
  const total = mergeDays(aggs);

  // Realtime from today's raw events.
  const todayEvents = results[results.length - 1]?.events ?? (await readDayEvents(store, today));
  const sessionChannel = new Map<string, string>();
  for (const e of todayEvents) if (e.ns && e.ch) sessionChannel.set(e.sid, e.ch);
  const activeNow = new Set(todayEvents.filter((e) => e.t > now - 5 * 60 * 1000).map((e) => e.sid)).size;
  const recent = [...todayEvents]
    .sort((a, b) => b.t - a.t)
    .slice(0, 15)
    .map((e) => ({ t: e.t, n: e.n, p: e.p, d: e.d, cc: e.cc ?? null, ch: sessionChannel.get(e.sid) ?? null, c: e.c ?? null, l: e.l ?? null }));

  const ev = total.events;
  return json({
    generatedAt: now,
    range: { from: days[0], to: days[days.length - 1], days: n },
    totals: {
      sessions: total.sessions,
      pageviews: total.pageviews,
      ticketClicks: ev.ticket_shop_click || 0,
      donateClicks: ev.donate_click || 0,
      whatsappClicks: ev.whatsapp_click || 0,
      menuViews: ev.view_item_list || 0,
    },
    daily: aggs.map((a) => ({ date: a.date, sessions: a.sessions, pageviews: a.pageviews })),
    channels: top(total.channels, 12),
    referrers: top(total.referrers, 10),
    campaigns: top(total.campaigns, 10),
    pages: top(total.pages, 12),
    landing: top(total.landing, 8),
    devices: top(total.devices, 3),
    countries: top(total.countries, 8),
    combos: top(total.combos, 5),
    donate: top(total.donate, 10),
    funnel: total.funnel,
    byChannel: Object.entries(total.byChannel ?? {})
      .sort((a, b) => b[1].sessions - a[1].sessions)
      .map(([channel, f]) => ({ channel, ...f })),
    realtime: { activeNow, recent },
  });
};

export const config = { path: '/api/stats' };
