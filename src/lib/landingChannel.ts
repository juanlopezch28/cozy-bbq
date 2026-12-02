/**
 * Which channel brought the visitor to the site, read once from the landing
 * URL (utm_*) and referrer. Kept in memory only: nothing is stored on the
 * device or sent anywhere. Used to pick a channel-specific Weeztix tracking
 * link, so Weeztix can count ticket sales per channel.
 */
export type LandingChannel = 'meta_ads' | 'instagram' | null;

export function detectChannel(search: string, referrer: string): LandingChannel {
  const q = new URLSearchParams(search);
  const source = (q.get('utm_source') || '').toLowerCase();
  const medium = (q.get('utm_medium') || '').toLowerCase();
  const isMetaSource = /^(meta|facebook|fb|instagram|ig|msg|messenger|an|audience_network|threads)$/.test(source);
  if (/(paid|cpc|ppc|^ads?$)/.test(medium)) return isMetaSource ? 'meta_ads' : null;
  if (source.includes('instagram') || source === 'ig') return 'instagram';
  if (!source) {
    try {
      if (/(^|\.)instagram\.com$/.test(new URL(referrer).hostname)) return 'instagram';
    } catch {
      /* no referrer */
    }
  }
  return null;
}

export const landingChannel: LandingChannel =
  typeof window === 'undefined' ? null : detectChannel(window.location.search, document.referrer);
