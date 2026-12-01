/**
 * POST /api/collect — stores one anonymous analytics event in Netlify Blobs.
 * Called by the website only after the visitor accepted analytics.
 * Stores no IP address and sets no cookies.
 */
import { getStore } from '@netlify/blobs';
import { STORE_NAME, eventKey, parseEvent } from '../lib/stats-core.mts';

const BOT_UA = /(bot\b|bot\/|crawl|spider|slurp|facebookexternalhit|preview|monitor|pingdom|lighthouse)/i;

export default async (req: Request, context: { geo?: { country?: { code?: string } } }) => {
  if (req.method !== 'POST') return new Response('Method not allowed', { status: 405 });

  // Only accept events sent from our own site.
  const origin = req.headers.get('origin');
  if (origin) {
    try {
      if (new URL(origin).host !== new URL(req.url).host) return new Response(null, { status: 403 });
    } catch {
      return new Response(null, { status: 403 });
    }
  }
  if (BOT_UA.test(req.headers.get('user-agent') || '')) return new Response(null, { status: 204 });

  const text = await req.text();
  if (text.length > 2000) return new Response(null, { status: 413 });
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return new Response(null, { status: 400 });
  }

  const ev = parseEvent(raw, Date.now(), context?.geo?.country?.code);
  if (!ev) return new Response(null, { status: 400 });

  const rand = Math.random().toString(36).slice(2, 8);
  await getStore(STORE_NAME).setJSON(eventKey(ev, rand), ev);
  return new Response(null, { status: 204 });
};

export const config = { path: '/api/collect' };
