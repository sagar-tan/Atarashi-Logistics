'use client';

import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { adminApi, ApiError, type AdminBooking, type BookingStatus } from '@/lib/admin-api';
import { STATUS_TEXT, VEHICLE_TEXT, formatDate, rupees } from '@/lib/format';

type Filter = BookingStatus | 'active' | 'all';

const TABS: { key: Filter; label: string }[] = [
  { key: 'active', label: 'Active' },
  { key: 'pending', label: 'Waiting for driver' },
  { key: 'completed', label: 'Completed' },
  { key: 'cancelled', label: 'Cancelled' },
  { key: 'all', label: 'All' },
];

export function BookingRow({ b, onOpen, selected }: { b: AdminBooking; onOpen?: () => void; selected?: boolean }) {
  return (
    <button className={`booking-row${selected ? ' selected' : ''}`} onClick={onOpen} disabled={!onOpen}>
      <span>
        <strong>#{b.id.slice(0, 8).toUpperCase()}</strong>
        <small>{formatDate(b.created_at)}</small>
      </span>
      <span className="booking-route">
        <small>{b.pickup.address}</small>
        <small>→ {b.dropoff.address}</small>
      </span>
      <span>
        {VEHICLE_TEXT[b.vehicle_type]}
        <small>{b.driver?.name ?? '—'}</small>
      </span>
      <span>
        <span className={`status-chip booking-${b.status}`}>{STATUS_TEXT[b.status]}</span>
      </span>
      <span>{rupees(b.fare_paise)}</span>
    </button>
  );
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <dt>{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}

/** All parcel bookings from the database, newest first, with cancel for anything not finished. */
const PAYMENT_STATUS_TEXT: Record<AdminBooking['payment_status'], string> = {
  pending: 'not paid',
  authorized: 'authorized',
  paid: 'paid',
  failed: 'failed',
  refunded: 'refunded',
};

export function Bookings() {
  const [tab, setTab] = useState<Filter>('active');
  const [rows, setRows] = useState<AdminBooking[]>([]);
  const [nextBefore, setNextBefore] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<AdminBooking | null>(null);
  const [reason, setReason] = useState('');
  const [acting, setActing] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await adminApi.listBookings(tab);
      setRows(res.items);
      setNextBefore(res.next_before);
    } catch (e) {
      setError(e instanceof ApiError && e.status === 403 ? 'This account does not have admin access.' : e instanceof Error ? e.message : 'Could not load bookings.');
    } finally {
      setLoading(false);
    }
  }, [tab]);

  useEffect(() => {
    // Fetching is synchronising with an external system; the loading flag is set inside load().
    // oxlint-disable-next-line react/set-state-in-effect
    load();
  }, [load]);

  const loadMore = async () => {
    if (!nextBefore) return;
    try {
      const res = await adminApi.listBookings(tab, nextBefore);
      setRows((r) => [...r, ...res.items]);
      setNextBefore(res.next_before);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not load more.');
    }
  };

  const cancel = async () => {
    if (!selected) return;
    if (reason.trim().length < 3) {
      setActionError('Write a short reason for the cancellation (it is kept in the audit trail).');
      return;
    }
    setActing(true);
    setActionError(null);
    try {
      const updated = await adminApi.cancelBooking(selected.id, reason.trim());
      setSelected(updated);
      setReason('');
      if (updated.refund.failed) setActionError('Cancelled, but the refund could not be started. Use Retry refund.');
      load();
    } catch (e) {
      setActionError(e instanceof Error ? e.message : 'Could not cancel.');
    } finally {
      setActing(false);
    }
  };

  const retryRefund = async () => {
    if (!selected) return;
    setActing(true);
    setActionError(null);
    try {
      const updated = await adminApi.retryRefund(selected.id);
      setSelected(updated);
      if (updated.refund.failed) setActionError('The refund failed again. Check the Razorpay dashboard.');
      load();
    } catch (e) {
      setActionError(e instanceof Error ? e.message : 'Could not retry the refund.');
    } finally {
      setActing(false);
    }
  };

  const cancellable = selected && ['pending', 'assigned', 'picked_up', 'in_transit'].includes(selected.status);
  // Cancelled but still marked paid: the automatic refund did not go through.
  const refundOutstanding =
    selected && ['cancelled', 'timed_out'].includes(selected.status) && selected.payment_method !== 'cash' && selected.payment_status === 'paid';

  return (
    <div className="page-content">
      <section className="welcome-row">
        <div>
          <div className="date-line">PARCEL DELIVERIES</div>
          <h1>Bookings</h1>
          <p>Every booking placed in the customer app, straight from the database.</p>
        </div>
        <button className="select-button" onClick={load}>
          Refresh
        </button>
      </section>

      <div className="review-tabs" role="tablist">
        {TABS.map((t) => (
          <button
            key={t.key}
            role="tab"
            aria-selected={tab === t.key}
            className={`review-tab${tab === t.key ? ' selected' : ''}`}
            onClick={() => {
              setTab(t.key);
              setSelected(null);
            }}
          >
            {t.label}
          </button>
        ))}
      </div>

      <div className="review-layout">
        <section className="panel review-list">
          {loading && <div className="review-empty">Loading…</div>}
          {!loading && error && (
            <div className="review-empty">
              <strong>{error}</strong>
              <button className="outline-button" onClick={load}>
                Try again
              </button>
            </div>
          )}
          {!loading && !error && rows.length === 0 && (
            <div className="review-empty">
              <strong>No bookings here</strong>
              <p>Bookings appear as soon as customers place them.</p>
            </div>
          )}
          {!loading &&
            !error &&
            rows.map((b) => (
              <BookingRow
                key={b.id}
                b={b}
                selected={selected?.id === b.id}
                onOpen={() => {
                  setSelected(b);
                  setActionError(null);
                  setReason('');
                }}
              />
            ))}
          {!loading && nextBefore && (
            <button className="outline-button" onClick={loadMore}>
              Load more
            </button>
          )}
        </section>

        <section className="panel review-detail">
          {!selected ? (
            <div className="review-empty">
              <strong>Select a booking</strong>
              <p>Route, contacts, driver and timeline will show here.</p>
            </div>
          ) : (
            <>
              <div className="panel-heading">
                <div>
                  <h2>#{selected.id.slice(0, 8).toUpperCase()}</h2>
                  <p>Booked {formatDate(selected.created_at)}</p>
                </div>
                <span className={`status-chip booking-${selected.status}`}>{STATUS_TEXT[selected.status]}</span>
              </div>
              <dl className="review-facts">
                <Fact label="Pickup">
                  {selected.pickup.unit ? `${selected.pickup.unit}, ` : ''}
                  {selected.pickup.address}
                  <br />
                  <small>
                    {selected.sender_name} · {selected.sender_phone}
                  </small>
                </Fact>
                <Fact label="Drop-off">
                  {selected.dropoff.unit ? `${selected.dropoff.unit}, ` : ''}
                  {selected.dropoff.address}
                  <br />
                  <small>
                    {selected.recipient_name} · {selected.recipient_phone}
                  </small>
                </Fact>
                <Fact label="Vehicle">
                  {VEHICLE_TEXT[selected.vehicle_type]} · {selected.distance_km.toFixed(1)} km
                </Fact>
                <Fact label="Fare">
                  {rupees(selected.fare_paise)} · {selected.payment_method} · {PAYMENT_STATUS_TEXT[selected.payment_status]}
                  {selected.commission_paise != null ? (
                    <>
                      <br />
                      <small>
                        Commission {rupees(selected.commission_paise)} ({(selected.commission_bps ?? 0) / 100}%) · driver{' '}
                        {rupees(selected.fare_paise - selected.commission_paise)}
                      </small>
                    </>
                  ) : null}
                </Fact>
                <Fact label="Driver">
                  {selected.driver
                    ? `${selected.driver.name ?? 'Unnamed'} · ${selected.driver.vehicle_registration_number ?? 'no plate'}`
                    : 'Not assigned'}
                </Fact>
                {selected.driver_notes ? <Fact label="Note to driver">{selected.driver_notes}</Fact> : null}
                <Fact label="Accepted">{formatDate(selected.accepted_at)}</Fact>
                <Fact label="Delivered">{formatDate(selected.completed_at)}</Fact>
                <Fact label="Cancelled">{formatDate(selected.cancelled_at)}</Fact>
              </dl>
              {refundOutstanding && (
                <div className="review-actions">
                  <p className="hint">
                    This booking was cancelled but its payment has not been refunded: either the automatic refund failed, or it
                    was cancelled after pickup (no automatic refund). Refund if the customer should get the money back.
                  </p>
                  {actionError && <div className="form-error">{actionError}</div>}
                  <div className="review-buttons">
                    <button className="primary-button" onClick={retryRefund} disabled={acting}>
                      {acting ? 'Refunding…' : 'Refund payment'}
                    </button>
                  </div>
                </div>
              )}
              {cancellable && (
                <div className="review-actions">
                  <textarea
                    value={reason}
                    onChange={(e) => setReason(e.target.value)}
                    placeholder="Reason for cancelling (kept in the audit trail)"
                    rows={2}
                    maxLength={200}
                  />
                  {actionError && <div className="form-error">{actionError}</div>}
                  <div className="review-buttons">
                    <button className="danger-button" onClick={cancel} disabled={acting}>
                      {acting ? 'Cancelling…' : 'Cancel booking'}
                    </button>
                  </div>
                </div>
              )}
            </>
          )}
        </section>
      </div>
    </div>
  );
}
