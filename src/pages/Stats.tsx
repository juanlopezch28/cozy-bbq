/**
 * Private stats dashboard (/stats). Reads /api/stats with the team password
 * (STATS_PASSWORD in Netlify). Not linked from the site and not indexed.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { usePageMeta } from '../hooks/usePageMeta';
import { statsGoals } from '../config/site';
import { isStatsOptOut, setStatsOptOut } from '../lib/firstParty';
import '../styles/stats.css';

type Pair = [string, number];
interface StatsData {
  generatedAt: number;
  range: { from: string; to: string; days: number };
  totals: { sessions: number; pageviews: number; ticketClicks: number; donateClicks: number; whatsappClicks: number; menuViews: number };
  daily: { date: string; sessions: number; pageviews: number }[];
  channels: Pair[];
  referrers: Pair[];
  campaigns: Pair[];
  pages: Pair[];
  landing: Pair[];
  devices: Pair[];
  countries: Pair[];
  combos: Pair[];
  donate: Pair[];
  funnel: { sessions: number; menu: number; ticket: number; donate: number };
  byChannel?: { channel: string; sessions: number; menu: number; ticket: number; donate: number }[];
  realtime: {
    activeNow: number;
    recent: { t: number; n: string; p: string; d: string; cc: string | null; ch: string | null; c: string | null; l: string | null }[];
  };
}

const PW_KEY = 'cozybbq_stats_pw';
const SPEND_KEY = 'cozybbq_stats_adspend';
const META_PLACEMENT: Record<string, string> = {
  ig: 'Instagram',
  instagram: 'Instagram',
  fb: 'Facebook',
  facebook: 'Facebook',
  msg: 'Messenger',
  an: 'Audience Network',
  meta: 'Meta (placement not tagged)',
};
const euro = (n: number) => new Intl.NumberFormat('en-IE', { style: 'currency', currency: 'EUR' }).format(n);
const RANGES = [
  { id: '7', label: '7 days' },
  { id: '30', label: '30 days' },
  { id: 'all', label: 'All time' },
];

const PAGE_LABELS: Record<string, string> = {
  '/': 'Home',
  '/cause': 'The Cause',
  '/menu': 'Menu & Tickets',
  '/faq': 'FAQs',
  '/privacy': 'Privacy & cookies',
};
const EVENT_LABELS: Record<string, string> = {
  page_view: 'Viewed a page',
  view_item_list: 'Saw the combos',
  ticket_shop_click: 'Clicked the ticket shop',
  donate_click: 'Clicked donate',
  whatsapp_click: 'Clicked WhatsApp',
};
const COMBO_LABELS: Record<string, string> = {
  burger_drink_combo: 'Burger combo',
  hotdog_drink_combo: 'Hot dog combo',
  none: 'General button',
  unknown: 'Unknown',
};
const DONATE_LABELS: Record<string, string> = {
  header: 'Header button',
  mobile_menu: 'Mobile menu',
  home_donate_band: 'Home banner',
  cause_hero: 'The Cause (top)',
  cause_donate_card: 'The Cause (donate card)',
  menu_wide_button: 'Menu (under the combos)',
  footer: 'Footer',
  faq: 'FAQ answer',
  unknown: 'Unknown',
};
const DEVICE_LABELS: Record<string, string> = { mobile: 'Mobile', tablet: 'Tablet', desktop: 'Desktop' };

const fmt = new Intl.NumberFormat('en-GB');
const pct = (part: number, whole: number) => (whole > 0 ? `${Math.round((part / whole) * 100)}%` : '–');
const pageLabel = (p: string) => PAGE_LABELS[p] ?? p;
const countryName = (() => {
  let dn: Intl.DisplayNames | null = null;
  try {
    dn = new Intl.DisplayNames(['en'], { type: 'region' });
  } catch {
    dn = null;
  }
  return (cc: string) => (cc === '??' ? 'Unknown' : (dn?.of(cc) ?? cc));
})();
const shortDate = (iso: string) =>
  new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' }).format(new Date(`${iso}T00:00:00Z`));
const timeAgo = (ms: number, now: number) => {
  const s = Math.max(0, Math.round((now - ms) / 1000));
  if (s < 60) return `${s}s ago`;
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  return `${Math.round(s / 3600)} h ago`;
};

/* ---------------- small building blocks ---------------- */

function Card({ title, sub, children, className = '' }: { title: string; sub?: string; children: ReactNode; className?: string }) {
  return (
    <section className={`st-card ${className}`} aria-label={title}>
      <header className="st-card__head">
        <h2>{title}</h2>
        {sub && <p>{sub}</p>}
      </header>
      {children}
    </section>
  );
}

function Empty({ children = 'No data yet for this period.' }: { children?: ReactNode }) {
  return <p className="st-empty">{children}</p>;
}

/** Horizontal bars: one series, value + share always printed as text. */
function BarList({ rows, label = (k) => k, total }: { rows: Pair[]; label?: (k: string) => string; total?: number }) {
  if (!rows.length) return <Empty />;
  const max = Math.max(...rows.map((r) => r[1]));
  const sum = total ?? rows.reduce((a, r) => a + r[1], 0);
  return (
    <ul className="st-bars">
      {rows.map(([k, v]) => (
        <li key={k} className="st-bars__row" title={`${label(k)}: ${fmt.format(v)} (${pct(v, sum)})`}>
          <span className="st-bars__label">{label(k)}</span>
          <span className="st-bars__track" aria-hidden="true">
            <span className="st-bars__fill" style={{ width: `${Math.max(2, (v / max) * 100)}%` }} />
          </span>
          <span className="st-bars__value">
            {fmt.format(v)} <small>{pct(v, sum)}</small>
          </span>
        </li>
      ))}
    </ul>
  );
}

function Tile({ label, value, hint, live }: { label: string; value: ReactNode; hint?: ReactNode; live?: boolean }) {
  return (
    <div className="st-tile">
      <p className="st-tile__label">
        {live && <span className="st-live" aria-hidden="true" />}
        {label}
      </p>
      <p className="st-tile__value">{value}</p>
      {hint && <p className="st-tile__hint">{hint}</p>}
    </div>
  );
}

function Goal({ label, value, goal, note }: { label: string; value: number; goal: number; note?: string }) {
  const done = Math.min(100, Math.round((value / goal) * 100));
  return (
    <div className="st-goal">
      <div className="st-goal__top">
        <span>{label}</span>
        <strong>
          {fmt.format(value)} / {fmt.format(goal)}
        </strong>
      </div>
      <div className="st-goal__track" role="progressbar" aria-valuemin={0} aria-valuemax={goal} aria-valuenow={value} aria-label={label}>
        <span style={{ width: `${done}%` }} />
      </div>
      <p className="st-goal__note">
        {done}% of the goal{note ? ` · ${note}` : ''}
      </p>
    </div>
  );
}

/** Visits per day: single-series column chart with hover tooltip + table view. */
function DailyChart({ daily }: { daily: StatsData['daily'] }) {
  const [hover, setHover] = useState<number | null>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(720);
  // Draw at the real pixel width so axis text stays legible on phones.
  useEffect(() => {
    const el = boxRef.current;
    if (!el || !('ResizeObserver' in window)) return;
    const ro = new ResizeObserver(([entry]) => setWidth(Math.max(260, Math.round(entry.contentRect.width))));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const max = Math.max(1, ...daily.map((d) => d.sessions));
  // Even top value → the mid tick is a whole number of visits.
  const niceMax = max <= 4 ? 4 : Math.ceil(max / 4) * 4;
  const W = width;
  const H = width < 480 ? 200 : 220;
  const padL = 32;
  const padB = 26;
  const plotW = W - padL;
  const plotH = H - padB - 8;
  const slot = plotW / daily.length;
  const barW = Math.max(2, Math.min(28, slot - 2));
  const y = (v: number) => 8 + plotH - (v / niceMax) * plotH;
  const ticks = [0, niceMax / 2, niceMax];
  const labelEvery = Math.ceil(daily.length / Math.max(3, Math.floor(W / 90)));
  const h = hover !== null ? daily[hover] : null;

  return (
    <div className="st-chart">
      <div className="st-chart__plot" ref={boxRef}>
        <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Visits per day" onMouseLeave={() => setHover(null)}>
          {ticks.map((t) => (
            <g key={t}>
              <line x1={padL} x2={W} y1={y(t)} y2={y(t)} className="st-chart__grid" />
              <text x={padL - 8} y={y(t) + 4} className="st-chart__axis" textAnchor="end">
                {fmt.format(t)}
              </text>
            </g>
          ))}
          {daily.map((d, i) => {
            const x = padL + i * slot + (slot - barW) / 2;
            const top = y(d.sessions);
            const hgt = 8 + plotH - top;
            return (
              <g key={d.date}>
                {d.sessions > 0 && (
                  <path
                    className={`st-chart__bar${hover === i ? ' is-hover' : ''}`}
                    d={`M${x},${top + Math.min(4, hgt)} a4,4 0 0 1 4,-4 h${barW - 8} a4,4 0 0 1 4,4 V${8 + plotH} H${x} Z`}
                  />
                )}
                {(i % labelEvery === 0 || i === daily.length - 1) && (
                  <text x={x + barW / 2} y={H - 6} className="st-chart__axis" textAnchor="middle">
                    {shortDate(d.date)}
                  </text>
                )}
                {/* hit target: the whole column */}
                <rect
                  x={padL + i * slot}
                  y={0}
                  width={slot}
                  height={H - padB}
                  fill="transparent"
                  onMouseEnter={() => setHover(i)}
                  onFocus={() => setHover(i)}
                  tabIndex={0}
                  aria-label={`${shortDate(d.date)}: ${d.sessions} visits, ${d.pageviews} page views`}
                />
              </g>
            );
          })}
        </svg>
        {h && hover !== null && (
          <div
            className="st-tooltip"
            style={{ left: `${((padL + hover * slot + slot / 2) / W) * 100}%`, top: `${(y(h.sessions) / H) * 100}%` }}
            role="status"
          >
            <strong>{shortDate(h.date)}</strong>
            <span>
              {fmt.format(h.sessions)} visits · {fmt.format(h.pageviews)} page views
            </span>
          </div>
        )}
      </div>
      <details className="st-table-toggle">
        <summary>Show as table</summary>
        <table className="st-table">
          <thead>
            <tr>
              <th scope="col">Day</th>
              <th scope="col">Visits</th>
              <th scope="col">Page views</th>
            </tr>
          </thead>
          <tbody>
            {[...daily].reverse().map((d) => (
              <tr key={d.date}>
                <td>{shortDate(d.date)}</td>
                <td>{fmt.format(d.sessions)}</td>
                <td>{fmt.format(d.pageviews)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </div>
  );
}

function Funnel({ f }: { f: StatsData['funnel'] }) {
  const steps = [
    { label: 'Visits', v: f.sessions },
    { label: 'Saw the menu', v: f.menu },
    { label: 'Clicked ticket shop', v: f.ticket },
  ];
  if (!f.sessions) return <Empty />;
  return (
    <>
      <ol className="st-funnel">
        {steps.map((s, i) => (
          <li key={s.label}>
            <span className="st-funnel__label">{s.label}</span>
            <span className="st-bars__track" aria-hidden="true">
              <span className="st-bars__fill" style={{ width: `${Math.max(2, (s.v / f.sessions) * 100)}%` }} />
            </span>
            <span className="st-bars__value">
              {fmt.format(s.v)} <small>{i === 0 ? '100%' : pct(s.v, f.sessions)}</small>
            </span>
          </li>
        ))}
      </ol>
      <p className="st-note">
        {fmt.format(f.donate)} visits ({pct(f.donate, f.sessions)}) clicked donate. Actual bookings and donations happen on Weeztix and
        3FM: check those dashboards for the real numbers.
      </p>
    </>
  );
}

function SimpleTable({ rows, head, label = (k) => k }: { rows: Pair[]; head: [string, string]; label?: (k: string) => string }) {
  if (!rows.length) return <Empty />;
  return (
    <table className="st-table">
      <thead>
        <tr>
          <th scope="col">{head[0]}</th>
          <th scope="col">{head[1]}</th>
        </tr>
      </thead>
      <tbody>
        {rows.map(([k, v]) => (
          <tr key={k}>
            <td>{label(k)}</td>
            <td>{fmt.format(v)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function ChannelTable({ rows }: { rows: NonNullable<StatsData['byChannel']> }) {
  if (!rows.length) return <Empty />;
  return (
    <div className="st-scroll">
      <table className="st-table st-table--num">
        <thead>
          <tr>
            <th scope="col">Channel</th>
            <th scope="col">Visits</th>
            <th scope="col">Saw menu</th>
            <th scope="col">Ticket shop</th>
            <th scope="col">Conversion</th>
            <th scope="col">Donate</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.channel}>
              <td>{r.channel}</td>
              <td>{fmt.format(r.sessions)}</td>
              <td>{fmt.format(r.menu)}</td>
              <td>{fmt.format(r.ticket)}</td>
              <td>{pct(r.ticket, r.sessions)}</td>
              <td>{fmt.format(r.donate)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function MetaAds({ data }: { data: StatsData }) {
  const [spend, setSpend] = useState<string>(() => {
    try {
      return localStorage.getItem(SPEND_KEY) || String(statsGoals.metaAdBudget);
    } catch {
      return String(statsGoals.metaAdBudget);
    }
  });
  const row = data.byChannel?.find((r) => r.channel === 'Meta Ads');
  const visits = row?.sessions ?? 0;
  const clicks = row?.ticket ?? 0;
  const amount = Math.max(0, parseFloat(spend.replace(',', '.')) || 0);
  const cpc = clicks ? amount / clicks : null;
  const placements: Pair[] = [];
  for (const [label, n] of data.campaigns) {
    const [source, medium] = label.split(' / ');
    if (!/(paid|cpc|ppc|^ads?$)/.test(medium || '')) continue;
    const key = META_PLACEMENT[(source || '').toLowerCase()];
    if (!key) continue;
    const found = placements.find((p) => p[0] === key);
    if (found) found[1] += n;
    else placements.push([key, n]);
  }
  placements.sort((a, b) => b[1] - a[1]);
  const onTarget = cpc !== null && cpc <= statsGoals.metaCpaMax;

  return (
    <>
      <div className="st-meta">
        <div>
          <p className="st-meta__label">Visits from ads</p>
          <p className="st-meta__value">{fmt.format(visits)}</p>
        </div>
        <div>
          <p className="st-meta__label">Clicked ticket shop</p>
          <p className="st-meta__value">{fmt.format(clicks)}</p>
        </div>
        <div>
          <p className="st-meta__label">Cost per visit</p>
          <p className="st-meta__value">{visits ? euro(amount / visits) : '–'}</p>
        </div>
        <div>
          <p className="st-meta__label">Cost per ticket-shop click</p>
          <p className="st-meta__value">
            {cpc === null ? '–' : euro(cpc)}
            {cpc !== null && (
              <span className={`st-badge ${onTarget ? 'is-good' : 'is-bad'}`}>
                {onTarget ? '✓ under' : '✗ over'} {euro(statsGoals.metaCpaMax)}
              </span>
            )}
          </p>
        </div>
      </div>
      <label className="st-spend">
        Ad spend so far (€, from Meta Ads Manager)
        <input
          type="number"
          min="0"
          step="0.01"
          inputMode="decimal"
          value={spend}
          onChange={(e) => {
            setSpend(e.target.value);
            try {
              localStorage.setItem(SPEND_KEY, e.target.value);
            } catch {
              /* ignore */
            }
          }}
        />
      </label>
      {placements.length > 0 && (
        <>
          <p className="st-meta__label st-meta__sub">Where the ad was seen</p>
          <BarList rows={placements} />
        </>
      )}
      <p className="st-note">
        Only counts ad visitors who accept analytics, so real numbers are higher. Real CPA = spend ÷ bookings from ads:
        compare with Weeztix sales. CTR and reach come from Meta Ads Manager.
      </p>
    </>
  );
}

/* ---------------- page ---------------- */

const meta = { title: 'Stats — Cozy BBQ', description: 'Private dashboard.' };

export default function Stats() {
  usePageMeta(null, meta);
  const [password, setPassword] = useState<string>(() => {
    try {
      return sessionStorage.getItem(PW_KEY) || '';
    } catch {
      return '';
    }
  });
  const [input, setInput] = useState('');
  const [range, setRange] = useState('30');
  const [data, setData] = useState<StatsData | null>(null);
  const [error, setError] = useState<'' | 'unauthorized' | 'not_configured' | 'unavailable'>('');
  const [loading, setLoading] = useState(false);
  const [optOut, setOptOut] = useState(isStatsOptOut());
  const [now, setNow] = useState(Date.now());
  const reqId = useRef(0);

  useEffect(() => {
    const m = document.createElement('meta');
    m.name = 'robots';
    m.content = 'noindex, nofollow';
    document.head.appendChild(m);
    return () => m.remove();
  }, []);

  const load = useCallback(
    async (pw: string, r: string) => {
      if (!pw) return;
      const id = ++reqId.current;
      setLoading(true);
      try {
        const res = await fetch(`/api/stats?range=${encodeURIComponent(r)}`, { headers: { Authorization: `Bearer ${pw}` } });
        if (id !== reqId.current) return;
        if (res.status === 401) {
          setError('unauthorized');
          setData(null);
          try {
            sessionStorage.removeItem(PW_KEY);
          } catch {
            /* ignore */
          }
          setPassword('');
          return;
        }
        if (res.status === 503) return setError('not_configured');
        if (!res.ok || !(res.headers.get('content-type') || '').includes('json')) return setError('unavailable');
        setData((await res.json()) as StatsData);
        setError('');
        setNow(Date.now());
      } catch {
        if (id === reqId.current) setError('unavailable');
      } finally {
        if (id === reqId.current) setLoading(false);
      }
    },
    [],
  );

  useEffect(() => {
    load(password, range);
  }, [password, range, load]);

  // Refresh every minute while the tab is visible.
  useEffect(() => {
    if (!password) return;
    const t = window.setInterval(() => {
      if (document.visibilityState === 'visible') load(password, range);
    }, 60_000);
    return () => window.clearInterval(t);
  }, [password, range, load]);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const pw = input.trim();
    if (!pw) return;
    try {
      sessionStorage.setItem(PW_KEY, pw);
    } catch {
      /* ignore */
    }
    setError('');
    setPassword(pw);
  };

  const logout = () => {
    try {
      sessionStorage.removeItem(PW_KEY);
    } catch {
      /* ignore */
    }
    setPassword('');
    setData(null);
  };

  const instagramVisits = useMemo(() => {
    if (!data) return 0;
    const c = Object.fromEntries(data.channels);
    return (c['Instagram'] || 0) + (c['Meta Ads'] || 0);
  }, [data]);

  /* ----- login / error states ----- */
  if (!password || error === 'not_configured' || (error === 'unavailable' && !data)) {
    return (
      <section className="st-page">
        <div className="container st-login">
          <h1 className="display display--xl">Stats</h1>
          {error === 'not_configured' ? (
            <div className="st-alert" role="alert">
              <strong>The dashboard isn't set up yet.</strong> In Netlify, add an environment variable{' '}
              <code>STATS_PASSWORD</code> with a password of your choice, then redeploy.
            </div>
          ) : error === 'unavailable' ? (
            <div className="st-alert" role="alert">
              <strong>Can't reach the stats service.</strong> It only runs on the deployed Netlify site (or with{' '}
              <code>netlify dev</code>), not with <code>npm run dev</code>.
              <button type="button" className="btn btn--sm" onClick={() => load(password, range)}>
                Try again
              </button>
            </div>
          ) : (
            <form className="st-login__form" onSubmit={submit}>
              <label htmlFor="stats-pw">Team password</label>
              <input
                id="stats-pw"
                type="password"
                autoComplete="current-password"
                value={input}
                onChange={(e) => setInput(e.target.value)}
                aria-describedby={error === 'unauthorized' ? 'stats-pw-err' : undefined}
                aria-invalid={error === 'unauthorized'}
              />
              {error === 'unauthorized' && (
                <p id="stats-pw-err" className="st-error" role="alert">
                  Wrong password. Try again.
                </p>
              )}
              <button type="submit" className="btn btn--dark">
                Open dashboard
              </button>
            </form>
          )}
        </div>
      </section>
    );
  }

  const t = data?.totals;
  const pagesPerVisit = t && t.sessions ? (t.pageviews / t.sessions).toFixed(1) : '–';

  return (
    <section className="st-page" aria-busy={loading}>
      <div className="container">
        <div className="st-top">
          <div>
            <h1 className="display display--xl">Stats</h1>
            <p className="st-sub">
              {data ? `${shortDate(data.range.from)} – ${shortDate(data.range.to)} · updated ${timeAgo(data.generatedAt, now)}` : 'Loading…'}
            </p>
          </div>
          <div className="st-controls">
            <div className="st-seg" role="group" aria-label="Time range">
              {RANGES.map((r) => (
                <button key={r.id} type="button" aria-pressed={range === r.id} onClick={() => setRange(r.id)}>
                  {r.label}
                </button>
              ))}
            </div>
            <button type="button" className="btn btn--sm" onClick={() => load(password, range)} disabled={loading}>
              {loading ? 'Refreshing…' : 'Refresh'}
            </button>
            <button type="button" className="btn btn--sm btn--ghost" onClick={logout}>
              Log out
            </button>
          </div>
        </div>

        {error === 'unavailable' && (
          <p className="st-alert" role="alert">
            Couldn't refresh. Showing the last data loaded.
          </p>
        )}

        {data && (
          <>
            <div className="st-tiles">
              <Tile label="Visits" value={fmt.format(t!.sessions)} hint="Sessions (30 min of inactivity ends one)" />
              <Tile label="Page views" value={fmt.format(t!.pageviews)} hint={`${pagesPerVisit} pages per visit`} />
              <Tile
                label="Ticket shop clicks"
                value={fmt.format(t!.ticketClicks)}
                hint={`${pct(data.funnel.ticket, data.funnel.sessions)} of visits clicked`}
              />
              <Tile label="Donate clicks" value={fmt.format(t!.donateClicks)} hint={`${fmt.format(t!.whatsappClicks)} WhatsApp clicks`} />
              <Tile label="Active now" value={fmt.format(data.realtime.activeNow)} hint="Last 5 minutes" live />
            </div>

            <div className="st-grid">
              <Card title="Visits per day" className="st-span-2">
                <DailyChart daily={data.daily} />
              </Card>

              <Card title="Campaign goals" sub="From the SMART objectives">
                <Goal label="Visits from Instagram & Meta Ads" value={instagramVisits} goal={statsGoals.instagramVisits} />
                <Goal
                  label="Ticket shop clicks vs. registrations goal"
                  value={t!.ticketClicks}
                  goal={statsGoals.registrations}
                  note="real bookings: see Weeztix"
                />
              </Card>

              <Card title="Where visitors come from" sub="Channel of each visit">
                <BarList rows={data.channels} />
                <p className="st-note">
                  Instagram's in-app browser often hides where a visit comes from, so those visits can show up as "Direct".
                  Use UTM links in the bio and stories.
                </p>
              </Card>

              <Card title="Results by channel" sub="Which channels bring visits that act" className="st-span-2">
                <ChannelTable rows={data.byChannel ?? []} />
              </Card>

              <Card title="Meta Ads" sub="Paid campaign performance">
                <MetaAds data={data} />
              </Card>

              <Card title="Most viewed pages" sub="Page views">
                <BarList rows={data.pages} label={pageLabel} />
              </Card>

              <Card title="From visit to booking" sub="Share of visits reaching each step">
                <Funnel f={data.funnel} />
              </Card>

              <Card title="Ticket shop clicks" sub="Which combo button">
                <BarList rows={data.combos} label={(k) => COMBO_LABELS[k] ?? k} />
              </Card>

              <Card title="Donate clicks" sub="Which button people used">
                <BarList rows={data.donate} label={(k) => DONATE_LABELS[k] ?? k} />
              </Card>

              <Card title="Campaigns (UTM)" sub="source / medium / campaign / placement">
                <SimpleTable rows={data.campaigns} head={['Campaign', 'Visits']} />
              </Card>

              <Card title="Referring websites">
                <SimpleTable rows={data.referrers} head={['Website', 'Visits']} />
              </Card>

              <Card title="Landing pages" sub="First page of each visit">
                <BarList rows={data.landing} label={pageLabel} />
              </Card>

              <Card title="Devices">
                <BarList rows={data.devices} label={(k) => DEVICE_LABELS[k] ?? k} />
              </Card>

              <Card title="Countries">
                <BarList rows={data.countries} label={countryName} />
              </Card>

              <Card title="Live activity" sub="Latest actions today" className="st-span-2">
                {data.realtime.recent.length ? (
                  <table className="st-table st-table--feed">
                    <thead>
                      <tr>
                        <th scope="col">When</th>
                        <th scope="col">Action</th>
                        <th scope="col">Page</th>
                        <th scope="col">Source</th>
                        <th scope="col">Device</th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.realtime.recent.map((e, i) => (
                        <tr key={`${e.t}-${i}`}>
                          <td>{timeAgo(e.t, now)}</td>
                          <td>
                            {EVENT_LABELS[e.n] ?? e.n}
                            {e.c ? ` · ${COMBO_LABELS[e.c] ?? e.c}` : ''}
                            {e.n === 'donate_click' && e.l ? ` · ${DONATE_LABELS[e.l] ?? e.l}` : ''}
                          </td>
                          <td>{pageLabel(e.p)}</td>
                          <td>{e.ch ?? '–'}</td>
                          <td>
                            {DEVICE_LABELS[e.d] ?? e.d}
                            {e.cc ? ` · ${e.cc}` : ''}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                ) : (
                  <Empty>No activity yet today.</Empty>
                )}
              </Card>
            </div>

            <div className="st-footer">
              <p>
                Only visitors who accept analytics are counted. Bots and this dashboard are excluded. No names, emails or IP
                addresses are stored.
              </p>
              <label className="st-optout">
                <input
                  type="checkbox"
                  checked={optOut}
                  onChange={(e) => {
                    setStatsOptOut(e.target.checked);
                    setOptOut(e.target.checked);
                  }}
                />
                Don't count my own visits from this browser
              </label>
            </div>
          </>
        )}
      </div>
    </section>
  );
}
