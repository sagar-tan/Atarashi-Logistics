'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { createClient } from '@/lib/supabase/client';

const NAV = [
  { href: '/admin', icon: '◫', label: 'Overview' },
  { href: '/admin/bookings', icon: '↗', label: 'Bookings' },
  { href: '/admin/payouts', icon: '₹', label: 'Driver payouts' },
  { href: '/admin/moves', icon: '▣', label: 'Packers & Movers' },
  { href: '/admin/drivers', icon: '⌖', label: 'Driver verification' },
];

export function AdminShell({ email, children }: { email: string; children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const current = NAV.find((n) => (n.href === '/admin' ? pathname === '/admin' : pathname.startsWith(n.href))) ?? NAV[0];

  const signOut = async () => {
    await createClient().auth.signOut();
    router.replace('/admin/login');
    router.refresh();
  };

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div className="brand">
          <span className="brand-mark">a</span>
          <span>
            atarashi<span className="brand-light"> / ops</span>
          </span>
        </div>
        <div className="nav-label">WORKSPACE</div>
        <nav>
          {NAV.map((n) => (
            <Link key={n.href} className={`nav-item${n.href === current.href ? ' selected' : ''}`} href={n.href}>
              <span>{n.icon}</span> {n.label}
            </Link>
          ))}
        </nav>
        <div className="sidebar-bottom">
          <div className="user-chip">
            <div className="user-avatar">{email[0]?.toUpperCase()}</div>
            <div>
              <strong>{email}</strong>
              <small>Operations</small>
            </div>
            <button className="link-button" onClick={signOut}>
              Sign out
            </button>
          </div>
        </div>
      </aside>
      <main className="main-content">
        <header className="topbar">
          <div className="breadcrumb">
            <Link href="/">Website</Link> <span>/</span> <strong>{current.label}</strong>
          </div>
        </header>
        {children}
      </main>
    </div>
  );
}

export function NoAccess({ email }: { email: string }) {
  const router = useRouter();
  return (
    <div className="auth-screen">
      <div className="auth-card">
        <h1>No admin access</h1>
        <p>{email} is signed in but does not have the admin role. Ask the Atarashi team to grant it.</p>
        <button
          className="primary-button"
          onClick={async () => {
            await createClient().auth.signOut();
            router.replace('/admin/login');
            router.refresh();
          }}
        >
          Sign out
        </button>
      </div>
    </div>
  );
}
