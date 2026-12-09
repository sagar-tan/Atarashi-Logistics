import Link from 'next/link';

const LINKS = [
  { href: '/', label: 'Parcel delivery' },
  { href: '/drive-with-us', label: 'Drive with us' },
  { href: '/about', label: 'About' },
  { href: '/contact', label: 'Contact' },
];

export function SiteHeader() {
  return (
    <header className="site-header" data-scrolled="false" data-hidden="false">
      <div className="container">
        <Link href="/" className="site-logo">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/emblem.png" alt="" />
          <span>
            Atarashi Logistics
            <small>An Atarashi Group company</small>
          </span>
        </Link>
        <nav className="site-nav" aria-label="Main">
          {LINKS.slice(0, 3).map((l) => (
            <Link key={l.href} href={l.href}>
              {l.label}
            </Link>
          ))}
          <Link className="btn btn-primary btn-sm" href="/contact">
            Talk to us
          </Link>
        </nav>
        <details className="mobile-menu">
          <summary aria-label="Menu">
            <span />
            <span />
          </summary>
          <nav aria-label="Main">
            {LINKS.map((l) => (
              <Link key={l.href} href={l.href}>
                {l.label}
              </Link>
            ))}
          </nav>
        </details>
      </div>
    </header>
  );
}
