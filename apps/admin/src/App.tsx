import { useEffect, useState } from 'react'
import type { Session } from '@supabase/supabase-js'
import './App.css'
import { supabase } from './lib/supabase'
import { SignIn } from './components/SignIn'
import { DriverVerifications } from './pages/DriverVerifications'
import { MoveRequests } from './pages/MoveRequests'
import { Overview } from './pages/Overview'
import { Bookings } from './pages/Bookings'

const NAV = [
  { hash: '#overview', icon: '◫', label: 'Overview' },
  { hash: '#bookings', icon: '↗', label: 'Bookings' },
  { hash: '#moves', icon: '▣', label: 'Packers & Movers' },
  { hash: '#drivers', icon: '⌖', label: 'Driver verification' },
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
        {current.hash === '#drivers' ? (
          <DriverVerifications />
        ) : current.hash === '#moves' ? (
          <MoveRequests />
        ) : current.hash === '#bookings' ? (
          <Bookings />
        ) : (
          <Overview />
        )}
      </main>
    </div>
  )
}

export default App
