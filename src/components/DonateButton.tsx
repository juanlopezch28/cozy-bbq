import type { ReactNode } from 'react';
import { useLocation } from 'react-router-dom';
import { links, isDonationConfigured } from '../config/site';
import { track } from '../lib/analytics';

interface Props {
  /** Where the button sits (sent to GA4 as link_location). */
  location: string;
  label?: ReactNode;
  className?: string;
}

/**
 * Opens OUR action page on the 3FM Serious Request platform in a new tab and
 * registers `donate_click`. Renders nothing while no donation URL is configured.
 */
export function DonateButton({ location, label = 'Donate to the cause', className = 'btn btn--primary' }: Props) {
  const { pathname } = useLocation();
  if (!isDonationConfigured) return null;
  return (
    <a
      className={className}
      href={links.donationUrl}
      target="_blank"
      rel="noopener"
      onClick={() => track('donate_click', { source_page: pathname, link_location: location })}
    >
      {label}
      <span className="visually-hidden"> (opens the 3FM Serious Request donation page in a new tab)</span>
      <span aria-hidden="true" className="btn__arrow">↗</span>
    </a>
  );
}
