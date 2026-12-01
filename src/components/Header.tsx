import { useEffect, useRef, useState } from 'react';
import { Link, NavLink, useLocation } from 'react-router-dom';
import { Logo } from './Logo';
import { DonateButton } from './DonateButton';

export const navItems = [
  { to: '/', label: 'Home' },
  { to: '/cause', label: 'The Cause' },
  { to: '/menu', label: 'Menu & Tickets' },
  { to: '/faq', label: 'FAQs' },
];

export function Header() {
  const [open, setOpen] = useState(false);
  const location = useLocation();
  const toggleRef = useRef<HTMLButtonElement>(null);

  // Close on every navigation, including taps on a link to the page you're already on.
  useEffect(() => setOpen(false), [location.key]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false);
        toggleRef.current?.focus();
      }
    };
    document.addEventListener('keydown', onKey);
    document.body.classList.add('nav-open');
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.classList.remove('nav-open');
    };
  }, [open]);

  return (
    <header className="site-header">
      <div className="container site-header__inner">
        <Link to="/" className="site-header__logo" aria-label="Cozy BBQ — home">
          <Logo />
        </Link>

        <nav className="main-nav" aria-label="Main">
          <ul>
            {navItems.map((item) => (
              <li key={item.to}>
                <NavLink to={item.to} end={item.to === '/'} className="main-nav__link">
                  {item.label}
                </NavLink>
              </li>
            ))}
          </ul>
        </nav>

        <DonateButton location="header" label="Donate" className="btn btn--outline site-header__donate" />
        <Link to="/menu#combos" className="btn btn--primary site-header__cta">
          Book your spot
        </Link>

        <button
          ref={toggleRef}
          type="button"
          className="nav-toggle"
          aria-expanded={open}
          aria-controls="mobile-nav"
          onClick={() => setOpen((o) => !o)}
        >
          <span className="nav-toggle__bars" aria-hidden="true">
            <span />
            <span />
          </span>
          <span className="nav-toggle__label">{open ? 'Close' : 'Menu'}</span>
        </button>
      </div>

      <div id="mobile-nav" className={`mobile-nav${open ? ' is-open' : ''}`} hidden={!open}>
        <nav aria-label="Mobile">
          <ul>
            {navItems.map((item) => (
              <li key={item.to}>
                <NavLink to={item.to} end={item.to === '/'} className="mobile-nav__link" onClick={() => setOpen(false)}>
                  {item.label}
                </NavLink>
              </li>
            ))}
          </ul>
          <Link to="/menu#combos" className="btn btn--primary btn--lg mobile-nav__cta" onClick={() => setOpen(false)}>
            Book your spot
          </Link>
          <DonateButton location="mobile_menu" className="btn btn--outline btn--lg mobile-nav__donate" />
        </nav>
      </div>
    </header>
  );
}
