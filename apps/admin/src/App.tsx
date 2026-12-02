import { useEffect, useState } from 'react'
import type { Session } from '@supabase/supabase-js'
import './App.css'
import { supabase } from './lib/supabase'
import { SignIn } from './components/SignIn'
import { DriverVerifications } from './pages/DriverVerifications'
import { MoveRequests } from './pages/MoveRequests'

const stats = [
  { label: 'Active deliveries', value: '0', note: 'Live bookings', tone: 'green' },
  { label: 'Drivers online', value: '0', note: 'Ready to accept jobs', tone: 'blue' },
  { label: 'Customers', value: '0', note: 'Registered accounts', tone: 'sand' },
  { label: 'Today’s revenue', value: '₹0', note: 'Across completed trips', tone: 'lavender' },
]

const NAV = [
  { hash: '#overview', icon: '◫', label: 'Overview' },
  { hash: '#bookings', icon: '↗', label: 'Bookings' },
  { hash: '#moves', icon: '▣', label: 'Packers & Movers' },
  { hash: '#drivers', icon: '⌖', label: 'Driver verification' },
  { hash: '#customers', icon: '♧', label: 'Customers' },
  { hash: '#pricing', icon: '₹', label: 'Pricing & promos' },
  { hash: '#support', icon: '☏', label: 'Support' },
]

function useHash() {
  const [hash, setHash] = useState(() => window.location.hash || '#overview')
  useEffect(() => {
    const onChange = () => setHash(window.location.hash || '#overview')
    window.addEventListener('hashchange', onChange)
    return () => window.removeEventListener('hashchange', onChange)
  }, [])
  return hash
}

function Overview() {
  return (
    <div className="page-content">
      <section className="welcome-row"><div><div className="date-line">OPERATIONS</div><h1>Good morning, team <span>✳</span></h1><p>Here’s what’s happening across your delivery network today.</p></div><button className="primary-button">＋ <span>New announcement</span></button></section>
      <section className="stat-grid">{stats.map((stat) => <article className="stat-card" key={stat.label}><div className="stat-top"><span>{stat.label}</span><span className={`stat-icon ${stat.tone}`}>◌</span></div><strong>{stat.value}</strong><small>{stat.note}</small><div className="stat-foot"><span className="flat-trend">—</span> Starting fresh today</div></article>)}</section>
      <section className="content-grid"><article className="panel activity-panel"><div className="panel-heading"><div><h2>Delivery activity</h2><p>Live view of today’s bookings</p></div><button className="select-button">Today <span>⌄</span></button></div><div className="empty-chart"><div className="chart-orbit orbit-one"/><div className="chart-orbit orbit-two"/><div className="chart-center"><span>↗</span></div><strong>It’s a calm start</strong><p>New delivery activity will appear here as bookings come in.</p></div><div className="chart-legend"><span><i className="legend-dot active-dot"/>Active <b>0</b></span><span><i className="legend-dot done-dot"/>Completed <b>0</b></span><span><i className="legend-dot cancelled-dot"/>Cancelled <b>0</b></span></div></article><article className="panel dispatch-panel"><div className="panel-heading"><div><h2>Dispatch pulse</h2><p>Driver availability right now</p></div><span className="pulse-badge"><i/> Live</span></div><div className="pulse-empty"><div className="pulse-illustration"><span className="pulse-ring ring-a"/><span className="pulse-ring ring-b"/><span className="pulse-pin">⌖</span></div><strong>Waiting for drivers</strong><p>When drivers come online, their availability will show here.</p></div><a className="outline-button" href="#drivers">Review drivers <span>→</span></a></article></section>
      <section className="panel bookings-panel"><div className="panel-heading"><div><h2>Recent bookings</h2><p>Your latest delivery requests</p></div><a className="text-link" href="#bookings">View all <span>→</span></a></div><div className="table-head"><span>BOOKING</span><span>ROUTE</span><span>VEHICLE</span><span>STATUS</span><span>FARE</span></div><div className="empty-table"><span className="empty-icon">▤</span><strong>No bookings yet</strong><p>New delivery requests will appear in this list.</p></div></section>
      <footer>ATARASHI LOGISTICS <span>•</span> OPERATIONS CONSOLE <span className="footer-right">Built for better deliveries <b>✳</b></span></footer>
    </div>
  )
}

function App() {
  const hash = useHash()
  const [session, setSession] = useState<Session | null>(null)
  const [ready, setReady] = useState(!supabase)

  useEffect(() => {
    if (!supabase) return
    supabase.auth.getSession().then(({ data }) => {
      setSession(data.session)
      setReady(true)
    })
    const { data } = supabase.auth.onAuthStateChange((_event, s) => setSession(s))
    return () => data.subscription.unsubscribe()
  }, [])

  if (!ready) return null
  if (!session) return <SignIn />

  const current = NAV.find((n) => n.hash === hash) ?? NAV[0]
  const email = session.user.email ?? 'Admin'

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div className="brand"><span className="brand-mark">a</span><span>atarashi<span className="brand-light"> / ops</span></span></div>
        <div className="nav-label">WORKSPACE</div>
        <nav>
          {NAV.map((n) => (
            <a key={n.hash} className={`nav-item${n.hash === current.hash ? ' selected' : ''}`} href={n.hash}><span>{n.icon}</span> {n.label}</a>
          ))}
        </nav>
        <div className="sidebar-bottom"><div className="user-chip"><div className="user-avatar">{email[0]?.toUpperCase()}</div><div><strong>{email}</strong><small>Operations</small></div><button className="link-button" onClick={() => supabase?.auth.signOut()}>Sign out</button></div></div>
      </aside>
      <main className="main-content">
        <header className="topbar"><div className="breadcrumb">Workspace <span>/</span> <strong>{current.label}</strong></div></header>
        {current.hash === '#drivers' ? <DriverVerifications /> : current.hash === '#moves' ? <MoveRequests /> : <Overview />}
      </main>
    </div>
  )
}

export default App
