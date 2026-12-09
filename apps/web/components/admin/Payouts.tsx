'use client';

import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { adminApi, ApiError, type DriverPayoutRow, type PayoutSummary } from '@/lib/admin-api';
import { formatDate, rupees } from '@/lib/format';

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <dt>{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}

/** Signed amount in words: who owes whom. */
function balanceText(paise: number) {
  if (paise > 0) return `Atarashi owes ${rupees(paise)}`;
  if (paise < 0) return `Driver owes ${rupees(-paise)}`;
  return 'Settled';
}

/**
 * Driver payouts. Every figure comes from GET /v1/admin/payouts: completed trips (with the commission
 * snapshotted on each) minus settlements already recorded. Settling records a payment made outside the
 * system (bank transfer, UPI, cash collected); nothing is transferred from here.
 */
export function Payouts() {
  const [data, setData] = useState<PayoutSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<DriverPayoutRow | null>(null);
  const [reference, setReference] = useState('');
  const [acting, setActing] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  // One key per settle attempt on a driver, so a double click records one settlement.
  const [settleKey, setSettleKey] = useState(() => crypto.randomUUID());

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await adminApi.payouts();
      setData(res);
      setSelected((s) => (s ? res.items.find((i) => i.driver_id === s.driver_id) ?? null : null));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not load payouts.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const open = (row: DriverPayoutRow) => {
    setSelected(row);
    setReference('');
    setActionError(null);
    setDone(null);
    setSettleKey(crypto.randomUUID());
  };

  const settle = async () => {
    if (!selected) return;
    const what = selected.balance_paise > 0 ? `paid ${rupees(selected.balance_paise)} to` : `collected ${rupees(-selected.balance_paise)} from`;
    if (!window.confirm(`Record that you ${what} ${selected.driver_name ?? 'this driver'}? This cannot be undone.`)) return;
    setActing(true);
    setActionError(null);
    try {
      const res = await adminApi.settlePayout(selected.driver_id, selected.balance_paise, reference, settleKey);
      setDone(`Recorded ${rupees(Math.abs(res.amount_paise))}.`);
      setReference('');
      setSettleKey(crypto.randomUUID());
      await load();
    } catch (e) {
      setActionError(e instanceof ApiError || e instanceof Error ? e.message : 'Could not record the settlement.');
      if (e instanceof ApiError && e.status === 409) await load();
    } finally {
      setActing(false);
    }
  };

  return (
    <div className="page-content">
      <section className="welcome-row">
        <div>
          <div className="date-line">DRIVER PAYOUTS</div>
          <h1>Payouts</h1>
          <p>
            What each driver is owed: online and wallet fares minus commission, less the commission on cash they
            collected, less settlements already recorded.
          </p>
        </div>
        <button className="select-button" onClick={load}>
          Refresh
        </button>
      </section>

      {data && (
        <section className="stat-grid payout-stats">
          <div className="stat-card">
            <div className="stat-top">Owed to drivers</div>
            <strong>{rupees(data.totals.owed_to_drivers_paise)}</strong>
            <small>Online and wallet fares not yet paid out</small>
          </div>
          <div className="stat-card">
            <div className="stat-top">Owed by drivers</div>
            <strong>{rupees(data.totals.owed_by_drivers_paise)}</strong>
            <small>Commission on cash trips not yet collected</small>
          </div>
          <div className="stat-card">
            <div className="stat-top">Commission earned</div>
            <strong>{rupees(data.totals.commission_paise)}</strong>
            <small>All completed trips</small>
          </div>
        </section>
      )}

      <div className="review-layout">
        <section className="panel review-list">
          {loading && !data && <div className="review-empty">Loading…</div>}
          {error && (
            <div className="review-empty">
              <strong>{error}</strong>
              <button className="outline-button" onClick={load}>
                Try again
              </button>
            </div>
          )}
          {data && !error && data.items.length === 0 && (
            <div className="review-empty">
              <strong>No driver earnings yet</strong>
              <p>Drivers appear here after their first completed trip.</p>
            </div>
          )}
          {data &&
            !error &&
            data.items.map((row) => (
              <button
                key={row.driver_id}
                className={`review-row${selected?.driver_id === row.driver_id ? ' selected' : ''}`}
                onClick={() => open(row)}
              >
                <span>
                  <strong>{row.driver_name ?? 'Unnamed driver'}</strong>
                  <br />
                  <small>
                    {row.trips_count} trips · {row.vehicle_registration_number ?? 'no plate'}
                  </small>
                </span>
                <span className={`waiting${row.balance_paise < 0 ? ' owed-by-driver' : ''}`}>{balanceText(row.balance_paise)}</span>
              </button>
            ))}
        </section>

        <section className="panel review-detail">
          {!selected ? (
            <div className="review-empty">
              <strong>Select a driver</strong>
              <p>Their trips, commission and balance will show here.</p>
            </div>
          ) : (
            <>
              <div className="panel-heading">
                <div>
                  <h2>{selected.driver_name ?? 'Unnamed driver'}</h2>
                  <p>Last settled {formatDate(selected.last_settled_at)}</p>
                </div>
                <span className="status-chip">{balanceText(selected.balance_paise)}</span>
              </div>
              <dl className="review-facts">
                <Fact label="Completed trips">{selected.trips_count}</Fact>
                <Fact label="Gross fares">{rupees(selected.gross_fares_paise)}</Fact>
                <Fact label="Cash collected by driver">{rupees(selected.cash_collected_paise)}</Fact>
                <Fact label="Online and wallet fares">{rupees(selected.online_fares_paise)}</Fact>
                <Fact label="Commission">{rupees(selected.commission_paise)}</Fact>
                <Fact label="Driver earnings (net)">{rupees(selected.net_earnings_paise)}</Fact>
                <Fact label="Settled so far">{rupees(selected.settled_paise)}</Fact>
                <Fact label="Balance">{balanceText(selected.balance_paise)}</Fact>
              </dl>
              {selected.balance_paise !== 0 && (
                <div className="review-actions">
                  <p className="hint">
                    {selected.balance_paise > 0
                      ? `Pay ${rupees(selected.balance_paise)} to the driver (bank transfer or UPI), then record it here.`
                      : `Collect ${rupees(-selected.balance_paise)} commission from the driver, then record it here.`}
                  </p>
                  <input
                    value={reference}
                    onChange={(e) => setReference(e.target.value)}
                    placeholder="Payment reference (UTR / UPI id), optional"
                    maxLength={200}
                  />
                  {actionError && <div className="form-error">{actionError}</div>}
                  {done && <div className="hint">{done}</div>}
                  <div className="review-buttons">
                    <button className="primary-button" onClick={settle} disabled={acting}>
                      {acting ? 'Recording…' : 'Mark as settled'}
                    </button>
                  </div>
                </div>
              )}
              {selected.balance_paise === 0 && done && <div className="hint">{done}</div>}
            </>
          )}
        </section>
      </div>

      {data && data.recent_payouts.length > 0 && (
        <section className="panel bookings-panel">
          <div className="panel-heading">
            <div>
              <h2>Recent settlements</h2>
              <p>Newest first. Positive: paid to the driver. Negative: collected from the driver.</p>
            </div>
          </div>
          <ul className="move-history">
            {data.recent_payouts.map((p) => (
              <li key={p.id}>
                <strong>{p.driver_name ?? 'Unnamed driver'}</strong> · {p.amount_paise > 0 ? 'paid' : 'collected'}{' '}
                {rupees(Math.abs(p.amount_paise))} · {formatDate(p.created_at)}
                {p.reference ? ` · ${p.reference}` : ''}
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
