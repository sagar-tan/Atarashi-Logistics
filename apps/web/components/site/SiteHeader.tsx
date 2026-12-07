import Link from 'next/link';

const LINKS = [
  { href: '/', label: 'Parcel delivery' },
  { href: '/house-shifting', label: 'House shifting' },
  { href: '/drive-with-us', label: 'Drive with us' },
  { href: '/contact', label: 'Contact' },
];

export function SiteHeader() {
  return (
    <header className="site-header">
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
          {LINKS.map((l) => (
            <Link key={l.href} href={l.href}>
              {l.label}
            </Link>
          ))}
        </nav>
      </div>
    </header>
  );
}
