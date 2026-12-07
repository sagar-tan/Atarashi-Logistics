'use client';

import { useCallback, useEffect, useState } from 'react';
import { adminApi, ApiError, type AdminOverview } from '@/lib/admin-api';
import { formatDate, rupees } from '@/lib/format';
import { BookingRow } from './Bookings';

const REFRESH_MS = 30_000;

/** Live operations numbers from GET /v1/admin/overview. Refreshes every 30 seconds. */
export function Overview() {
  const [data, setData] = useState<AdminOverview | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setData(await adminApi.overview());
      setError(null);
    } catch (e) {
      setError(e instanceof ApiError && e.status === 403 ? 'This account does not have admin access.' : e instanceof Error ? e.message : 'Could not load.');
    }
  }, []);

  useEffect(() => {
    // Polling an external system; state is set inside load().
    // oxlint-disable-next-line react/set-state-in-effect
    load();
    const t = setInterval(load, REFRESH_MS);
    return () => clearInterval(t);
  }, [load]);

  const stats = data
    ? [
        { label: 'Active deliveries', value: String(data.active_bookings), note: `${data.waiting_for_driver} waiting for a driver`, tone: 'green', href: '/admin/bookings' },
        { label: 'Drivers online', value: String(data.drivers_online), note: 'Location reported in the last 2 min', tone: 'blue', href: '/admin/drivers' },
        { label: 'Customers', value: data.customers == null ? '—' : String(data.customers), note: 'Registered accounts', tone: 'sand', href: '/admin' },
        { label: 'Delivered today', value: String(data.completed_today), note: `${rupees(data.completed_today_fares_paise)} in fares (IST day)`, tone: 'lavender', href: '/admin/bookings' },
      ]
    : [];

  return (
    <div className="page-content">
      <section className="welcome-row">
        <div>
          <div className="date-line">OPERATIONS</div>
          <h1>Overview</h1>
          <p>{data ? `Live from the database · updated ${formatDate(data.as_of)}` : 'Loading live numbers…'}</p>
        </div>
        <button className="select-button" onClick={load}>
          Refresh
        </button>
      </section>

      {error && (
        <section className="panel">
          <div className="form-error">{error}</div>
          <button className="outline-button" onClick={load}>
            Try again
          </button>
        </section>
      )}

      {data && (
        <>
          <section className="stat-grid">
            {stats.map((s) => (
              <a className="stat-card" key={s.label} href={s.href}>
                <div className="stat-top">
                  <span>{s.label}</span>
                  <span className={`stat-icon ${s.tone}`}>◌</span>
                </div>
                <strong>{s.value}</strong>
                <small>{s.note}</small>
              </a>
            ))}
          </section>

          <section className="content-grid">
            <article className="panel">
              <div className="panel-heading">
                <div>
                  <h2>Needs attention</h2>
                  <p>Queues waiting on the operations team</p>
                </div>
              </div>
              <dl className="review-facts">
                <div>
                  <dt>Driver verifications</dt>
                  <dd>
                    <a className="text-link" href="/admin/drivers">
                      {data.pending_driver_verifications} waiting for review
                    </a>
                  </dd>
                </div>
                <div>
                  <dt>House shifting requests</dt>
                  <dd>
                    <a className="text-link" href="/admin/moves">
                      {data.open_move_requests} open
                    </a>
                  </dd>
                </div>
                <div>
                  <dt>Bookings without a driver</dt>
                  <dd>
                    <a className="text-link" href="/admin/bookings">
                      {data.waiting_for_driver} waiting
                    </a>
                  </dd>
                </div>
              </dl>
            </article>
            <article className="panel">
              <div className="panel-heading">
                <div>
                  <h2>All bookings by status</h2>
                  <p>Since launch</p>
                </div>
              </div>
              <dl className="review-facts">
                {(['pending', 'assigned', 'picked_up', 'in_transit', 'completed', 'cancelled'] as const).map((st) => (
                  <div key={st}>
                    <dt>{st.replace('_', ' ')}</dt>
                    <dd>{data.bookings_by_status[st] ?? 0}</dd>
                  </div>
                ))}
              </dl>
            </article>
          </section>

          <section className="panel bookings-panel">
            <div className="panel-heading">
              <div>
                <h2>Recent bookings</h2>
                <p>The latest 10 delivery requests</p>
              </div>
              <a className="text-link" href="/admin/bookings">
                View all <span>→</span>
              </a>
            </div>
            <div className="table-head">
              <span>BOOKING</span>
              <span>ROUTE</span>
              <span>VEHICLE / DRIVER</span>
              <span>STATUS</span>
              <span>FARE</span>
            </div>
            {data.recent_bookings.length === 0 ? (
              <div className="empty-table">
                <span className="empty-icon">▤</span>
                <strong>No bookings yet</strong>
                <p>New delivery requests will appear in this list.</p>
              </div>
            ) : (
              data.recent_bookings.map((b) => <BookingRow key={b.id} b={b} />)
            )}
          </section>
        </>
      )}
    </div>
  );
}
