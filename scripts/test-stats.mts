/**
 * Local test for the stats functions: runs collect + stats against a local
 * Netlify Blobs server. Usage: node scripts/test-stats.mts <tmp-dir>
 */
import { BlobsServer } from '@netlify/blobs/server';

const dir = process.argv[2];
const server = new BlobsServer({ directory: dir, token: 'test', port: 0 });
const { port } = await server.start();
process.env.NETLIFY_BLOBS_CONTEXT = Buffer.from(
  JSON.stringify({ siteID: 'site', token: 'test', edgeURL: `http://localhost:${port}`, uncachedEdgeURL: `http://localhost:${port}` }),
).toString('base64');
process.env.STATS_PASSWORD = 'secret-pw';

const collect = (await import('../netlify/functions/collect.mts')).default;
const stats = (await import('../netlify/functions/stats.mts')).default;
const core = await import('../netlify/lib/stats-core.mts');

let failures = 0;
const check = (label: string, ok: boolean, extra: unknown = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}`, ok ? '' : extra);
  if (!ok) failures++;
};

const post = (body: unknown, headers: Record<string, string> = {}, country = 'NL') =>
  collect(
    new Request('https://cozy-bbq.netlify.app/api/collect', {
      method: 'POST',
      body: typeof body === 'string' ? body : JSON.stringify(body),
      headers: { origin: 'https://cozy-bbq.netlify.app', 'user-agent': 'Mozilla/5.0', ...headers },
    }),
    { geo: { country: { code: country } } },
  );

// --- channel classification
check('IG utm → Instagram', core.classifyChannel({ us: 'instagram', um: 'social' }) === 'Instagram');
check('IG referrer → Instagram', core.classifyChannel({ r: 'l.instagram.com' }) === 'Instagram');
check('Meta paid → Meta Ads', core.classifyChannel({ us: 'meta', um: 'paid_social' }) === 'Meta Ads');
check('partner → Partners', core.classifyChannel({ us: 'maeur', um: 'partner' }) === 'Partners');
check('google → Search', core.classifyChannel({ r: 'www.google.com' }) === 'Search');
check('wa.me → WhatsApp', core.classifyChannel({ r: 'wa.me' }) === 'WhatsApp');
check('none → Direct', core.classifyChannel({}) === 'Direct');
check('Meta dynamic ig → Meta Ads', core.classifyChannel({ us: 'ig', um: 'paid_social' }) === 'Meta Ads');
check('Meta dynamic an → Meta Ads', core.classifyChannel({ us: 'an', um: 'paid_social' }) === 'Meta Ads');
check('google cpc → Paid (other)', core.classifyChannel({ us: 'google', um: 'cpc' }) === 'Paid (other)');
check('qr → QR code', core.classifyChannel({ us: 'qr', um: 'offline' }) === 'QR code');

// --- collect validation
check('valid page_view → 204', (await post({ n: 'page_view', p: '/', sid: 'aaaaaaaa1', d: 'mobile', ns: 1, us: 'instagram', um: 'social', uc: 'cozy_bbq_2026', ux: 'story' })).status === 204);
check('bad event name → 400', (await post({ n: 'purchase', p: '/', sid: 'aaaaaaaa1' })).status === 400);
check('bad path → 400', (await post({ n: 'page_view', p: 'javascript:alert(1)', sid: 'aaaaaaaa1' })).status === 400);
check('bad sid → 400', (await post({ n: 'page_view', p: '/', sid: 'x' })).status === 400);
check('not JSON → 400', (await post('nope')).status === 400);
check('foreign origin → 403', (await post({ n: 'page_view', p: '/', sid: 'aaaaaaaa1' }, { origin: 'https://evil.example' })).status === 403);
check('bot UA ignored → 204', (await post({ n: 'page_view', p: '/', sid: 'botbotbot1' }, { 'user-agent': 'Googlebot/2.1' })).status === 204);
check('GET → 405', (await collect(new Request('https://cozy-bbq.netlify.app/api/collect'), {})).status === 405);

// --- a few more sessions
await post({ n: 'page_view', p: '/menu', sid: 'aaaaaaaa1', d: 'mobile' });
await post({ n: 'view_item_list', p: '/menu', sid: 'aaaaaaaa1', d: 'mobile', l: 'menu_combos' });
await post({ n: 'ticket_shop_click', p: '/menu', sid: 'aaaaaaaa1', d: 'mobile', c: 'burger_drink_combo' });
await post({ n: 'page_view', p: '/', sid: 'bbbbbbbb2', d: 'desktop', ns: 1, r: 'www.google.com' }, {}, 'BE');
await post({ n: 'page_view', p: '/cause', sid: 'bbbbbbbb2', d: 'desktop' });
await post({ n: 'donate_click', p: '/cause', sid: 'bbbbbbbb2', d: 'desktop', l: 'cause_hero' });
await post({ n: 'page_view', p: '/faq', sid: 'cccccccc3', d: 'tablet', ns: 1 });

// --- stats auth
const getStats = (pw?: string, range = '30') =>
  stats(new Request(`https://cozy-bbq.netlify.app/api/stats?range=${range}`, { headers: pw ? { authorization: `Bearer ${pw}` } : {} }));
check('no password → 401', (await getStats()).status === 401);
check('wrong password → 401', (await getStats('nope')).status === 401);
const res = await getStats('secret-pw');
check('right password → 200', res.status === 200);
const s = await res.json();
const ch = Object.fromEntries(s.channels);
check('3 sessions', s.totals.sessions === 3, s.totals);
check('5 page views', s.totals.pageviews === 5, s.totals);
check('ticket click 1 (burger)', s.totals.ticketClicks === 1 && s.combos[0][0] === 'burger_drink_combo', s.combos);
check('donate click 1 (cause_hero)', s.totals.donateClicks === 1 && s.donate[0][0] === 'cause_hero', s.donate);
check('channels IG/Search/Direct', ch.Instagram === 1 && ch.Search === 1 && ch.Direct === 1, s.channels);
check('campaign label', s.campaigns[0]?.[0] === 'instagram / social / cozy_bbq_2026 / story', s.campaigns);
check('funnel 3→1 menu→1 ticket→1 donate', JSON.stringify(s.funnel) === JSON.stringify({ sessions: 3, menu: 1, ticket: 1, donate: 1 }), s.funnel);
const byCh = Object.fromEntries(s.byChannel.map((r: any) => [r.channel, r]));
check('byChannel Instagram 1 visit → 1 ticket', byCh.Instagram?.sessions === 1 && byCh.Instagram?.ticket === 1, s.byChannel);
check('byChannel Search 1 visit → 1 donate', byCh.Search?.sessions === 1 && byCh.Search?.donate === 1, s.byChannel);
check('countries NL 2, BE 1', Object.fromEntries(s.countries).NL === 2 && Object.fromEntries(s.countries).BE === 1, s.countries);
check('realtime active 3', s.realtime.activeNow === 3, s.realtime.activeNow);
check('daily has 30 days', s.daily.length === 30 && s.daily[29].sessions === 3, s.daily.slice(-2));
const all = await (await getStats('secret-pw', 'all')).json();
check('range=all starts today', all.range.days === 1 && all.totals.sessions === 3, all.range);
check('no IP stored', !JSON.stringify(s).match(/\b\d{1,3}(\.\d{1,3}){3}\b/));

// --- past days are aggregated once and cached
const { getStore } = await import('@netlify/blobs');
const store = getStore('cozy-bbq-stats');
const past = Date.now() - 3 * 24 * 3600 * 1000;
await store.delete(`agg/${core.dayKey(past)}`); // the first query above cached this (then empty) day
await store.setJSON(core.eventKey({ t: past, n: 'page_view', p: '/', sid: 'dddddddd4', d: 'mobile', ns: 1, ch: 'Instagram' }, 'x1'), { t: past, n: 'page_view', p: '/', sid: 'dddddddd4', d: 'mobile', ns: 1, ch: 'Instagram' });
const s2 = await (await getStats('secret-pw', '7')).json();
check('past day counted', s2.totals.sessions === 4, s2.totals);
check('past day cached', !!(await store.get(`agg/${core.dayKey(past)}`)));
const s3 = await (await getStats('secret-pw', '7')).json();
check('cached result identical', s3.totals.sessions === 4 && s3.daily[3].sessions === 1, s3.daily);

// --- missing password config
delete process.env.STATS_PASSWORD;
check('no STATS_PASSWORD → 503', (await getStats('secret-pw')).status === 503);

await server.stop();
console.log(failures ? `\n${failures} FAILED` : '\nALL PASSED');
process.exit(failures ? 1 : 0);
