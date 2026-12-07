'use client';

import { useCallback, useEffect, useState } from 'react';
import {
  adminApi,
  ApiError,
  type MoveAccess,
  type MoveCityRow,
  type MoveDetail,
  type MoveRow,
  type MoveStatus,
} from '@/lib/admin-api';

const TABS: { key: string; label: string }[] = [
  { key: 'requested', label: 'New requests' },
  { key: 'quoted', label: 'Quoted' },
  { key: 'confirmed', label: 'Confirmed' },
  { key: 'crew_assigned', label: 'Crew assigned' },
  { key: 'in_progress', label: 'In progress' },
  { key: 'completed', label: 'Completed' },
  { key: 'cancelled', label: 'Cancelled' },
];

const STATUS_LABEL: Record<MoveStatus, string> = {
  requested: 'Requested',
  quoted: 'Quoted',
  confirmed: 'Confirmed',
  crew_assigned: 'Crew assigned',
  in_progress: 'In progress',
  completed: 'Completed',
  cancelled: 'Cancelled',
};

const rupees = (paise: number | null | undefined) =>
  paise == null ? '—' : `₹${(paise / 100).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;

/** Rupees typed by ops -> integer paise, or null when not a valid amount. */
function toPaise(input: string): number | null {
  const n = Number(input.replace(/[,\s₹]/g, ''));
  return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) : null;
}

function floorLabel(floor: number, access: MoveAccess) {
  const f = floor === 0 ? 'Ground floor' : floor >= 5 ? '5th floor or above' : `Floor ${floor}`;
  return access === 'no_lift' ? `${f}, no lift` : access === 'lift' ? `${f}, lift` : f;
}

function slotLabel(m: Pick<MoveRow, 'move_date' | 'slot_start_hour'>) {
  const date = new Date(`${m.move_date}T00:00:00+05:30`).toLocaleDateString('en-IN', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    timeZone: 'Asia/Kolkata',
  });
  const h = (x: number) => `${((x + 11) % 12) + 1}${x < 12 ? ' AM' : ' PM'}`;
  return `${date}, ${h(m.slot_start_hour)}–${h(m.slot_start_hour + 1)}`;
}

function formatDate(iso: string) {
  return new Date(iso).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Kolkata' });
}

/**
 * Packers & Movers ops queue: review new requests, send a quote, confirm (only when the booking amount
 * is waived; otherwise the customer confirms by paying it), assign a crew, start, complete or cancel.
 */
export function MoveRequests() {
  const [tab, setTab] = useState('requested');
  const [city, setCity] = useState('');
  const [cities, setCities] = useState<MoveCityRow[]>([]);
  const [rows, setRows] = useState<MoveRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<MoveDetail | null>(null);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [acting, setActing] = useState(false);

  // Action form state
  const [quote, setQuote] = useState('');
  const [bookingAmount, setBookingAmount] = useState('');
  const [quoteNote, setQuoteNote] = useState('');
  const [crewName, setCrewName] = useState('');
  const [crewPhone, setCrewPhone] = useState('');
  const [crewSize, setCrewSize] = useState('');
  const [crewVehicle, setCrewVehicle] = useState('');
  const [cancelReason, setCancelReason] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await adminApi.listMoves(tab, city || undefined);
      setRows(res.items);
    } catch (e) {
      setError(
        e instanceof ApiError && e.status === 403
          ? 'This account does not have admin access.'
          : e instanceof Error
          ? e.message
          : 'Could not load move requests.'
      );
    } finally {
      setLoading(false);
    }
  }, [tab, city]);

  // The city list only feeds the filter and labels; the queue still loads if it fails.
  useEffect(() => {
    adminApi
      .listMoveCities()
      .then((res) => setCities(res.items))
      .catch(() => setCities([]));
  }, []);

  const cityName = (id: string) => cities.find((c) => c.id === id)?.name ?? id;

  useEffect(() => {
    // Fetching the queue is synchronising with an external system; the loading flag is set inside load().
    // oxlint-disable-next-line react/set-state-in-effect
    load();
  }, [load]);

  const fillForms = (m: MoveDetail) => {
    setQuote(String((m.quote_paise ?? m.estimate_paise) / 100));
    setBookingAmount('');
    setQuoteNote(m.quote_note ?? '');
    setCrewName(m.crew?.name ?? '');
    setCrewPhone(m.crew?.phone ?? '');
    setCrewSize(m.crew?.size ? String(m.crew.size) : '');
    setCrewVehicle(m.crew?.vehicle_number ?? '');
    setCancelReason('');
  };

  const open = async (id: string) => {
    setDetailError(null);
    try {
      const m = await adminApi.getMove(id);
      setSelected(m);
      fillForms(m);
    } catch (e) {
      setDetailError(e instanceof Error ? e.message : 'Could not open this move.');
    }
  };

  const run = async (fn: () => Promise<MoveDetail>) => {
    setActing(true);
    setDetailError(null);
    try {
      const m = await fn();
      setSelected(m);
      fillForms(m);
      await load();
    } catch (e) {
      setDetailError(e instanceof Error ? e.message : 'Action failed.');
    } finally {
      setActing(false);
    }
  };

  const sendQuote = () => {
    if (!selected) return;
    const q = toPaise(quote);
    if (q == null || q < 100) return setDetailError('Enter the quote in rupees, e.g. 4500.');
    let booking: number | undefined;
    if (selected.payment_method === 'wallet' && bookingAmount.trim() !== '') {
      const b = toPaise(bookingAmount);
      if (b == null) return setDetailError('Booking amount must be a number of rupees, or leave it empty for the standard 10%.');
      booking = b;
    }
    run(() =>
      adminApi.quoteMove(selected.id, {
        quote_paise: q,
        ...(booking !== undefined ? { booking_amount_paise: booking } : {}),
        ...(quoteNote.trim() ? { note: quoteNote.trim() } : {}),
      })
    );
  };

  const saveCrew = () => {
    if (!selected) return;
    if (crewName.trim().length < 2) return setDetailError('Enter the crew lead or team name.');
    const size = crewSize.trim() ? Number(crewSize) : undefined;
    if (size !== undefined && (!Number.isInteger(size) || size < 1)) return setDetailError('Crew size must be a whole number.');
    run(() =>
      adminApi.assignCrew(selected.id, {
        crew_name: crewName.trim(),
        ...(crewPhone.trim() ? { crew_phone: crewPhone.trim() } : {}),
        ...(size !== undefined ? { crew_size: size } : {}),
        ...(crewVehicle.trim() ? { vehicle_number: crewVehicle.trim() } : {}),
      })
    );
  };

  const cancel = () => {
    if (!selected) return;
    if (cancelReason.trim().length < 5) return setDetailError('Write a reason of at least 5 characters. The customer will see it.');
    if (!window.confirm('Cancel this move? Any booking amount paid goes back to the customer wallet.')) return;
    run(() => adminApi.cancelMove(selected.id, cancelReason.trim()));
  };

  const s = selected?.status;
  const canQuote = s === 'requested' || s === 'quoted';
  const canCrew = s === 'confirmed' || s === 'crew_assigned';
  const canCancel = s !== undefined && s !== 'completed' && s !== 'cancelled';

  return (
    <div className="page-content">
      <section className="welcome-row">
        <div>
          <div className="date-line">PACKERS &amp; MOVERS</div>
          <h1>House shifting requests</h1>
          <p>
            Send a quote, then the customer confirms by paying the booking amount from their wallet. Assign a crew once
            confirmed.
          </p>
        </div>
        <button className="outline-button" onClick={load} disabled={loading}>
          Refresh
        </button>
      </section>

      <div className="move-toolbar">
        <label>
          City
          <select
            value={city}
            onChange={(e) => {
              setCity(e.target.value);
              setSelected(null);
            }}
          >
            <option value="">All cities</option>
            {cities.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
                {c.active ? '' : ' (switched off)'}
                {c.cash_on_delivery_enabled ? '' : ' · no cash'}
              </option>
            ))}
          </select>
        </label>
      </div>

      <div className="review-tabs move-tabs" role="tablist">
        {TABS.map((t) => (
          <button
            key={t.key}
            role="tab"
            aria-selected={tab === t.key}
            className={`review-tab${tab === t.key ? ' selected' : ''}`}
            onClick={() => {
              setTab(t.key);
              setSelected(null);
              setDetailError(null);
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
              <strong>Nothing here</strong>
              <p>No moves are {STATUS_LABEL[tab as MoveStatus]?.toLowerCase() ?? 'in this list'} right now.</p>
            </div>
          )}
          {!loading &&
            !error &&
            rows.map((r) => (
              <button
                key={r.id}
                className={`review-row${selected?.id === r.id ? ' selected' : ''}`}
                onClick={() => open(r.id)}
              >
                <div>
                  <strong>{r.customer?.full_name ?? 'Customer'}</strong>
                  <small className="no-caps">
                    {cityName(r.city_id)} · {slotLabel(r)} · {r.item_count} items
                    {r.payment_method === 'cash' ? ' · cash' : ''}
                  </small>
                </div>
                <div className="review-row-meta">
                  <small className="no-caps">{rupees(r.quote_paise ?? r.estimate_paise)}</small>
                </div>
              </button>
            ))}
        </section>

        <section className="panel review-detail">
          {!selected && !detailError && (
            <div className="review-empty">
              <strong>Select a move</strong>
              <p>Its addresses, items, estimate and history will show here.</p>
            </div>
          )}
          {detailError && <div className="form-error">{detailError}</div>}
          {selected && (
            <>
              <div className="panel-heading">
                <div>
                  <h2>{selected.customer?.full_name ?? 'Customer'}</h2>
                  <p>
                    {selected.customer?.phone ?? 'No phone on file'} · requested {formatDate(selected.created_at)}
                  </p>
                </div>
                <span className={`status-chip move-${selected.status}`}>{STATUS_LABEL[selected.status]}</span>
              </div>

              <dl className="review-facts">
                <div>
                  <dt>City</dt>
                  <dd>{cityName(selected.city_id)}</dd>
                </div>
                <div>
                  <dt>Payment</dt>
                  <dd>
                    {selected.payment_method === 'cash'
                      ? 'Cash after the move (no booking amount)'
                      : 'Wallet booking amount, rest after the move'}
                  </dd>
                </div>
                <div>
                  <dt>Slot</dt>
                  <dd>{slotLabel(selected)}</dd>
                </div>
                <div>
                  <dt>Pickup</dt>
                  <dd>
                    {selected.pickup.address}
                    <br />
                    <small>{floorLabel(selected.pickup.floor, selected.pickup.access)}</small>
                  </dd>
                </div>
                <div>
                  <dt>Drop</dt>
                  <dd>
                    {selected.drop.address}
                    <br />
                    <small>{floorLabel(selected.drop.floor, selected.drop.access)}</small>
                  </dd>
                </div>
                <div>
                  <dt>Services</dt>
                  <dd>
                    {selected.packing === 'superior' ? 'Superior packing' : 'No packing'}
                    {selected.unpacking && ' · unpacking'}
                    {selected.carpentry && ' · carpentry'}
                  </dd>
                </div>
              </dl>

              <div className="move-columns">
                <div>
                  <h3 className="move-subhead">
                    Items ({selected.item_count}, about {selected.total_weight_kg} kg)
                  </h3>
                  <ul className="move-list">
                    {selected.items.map((i) => (
                      <li key={i.item_id}>
                        <span>{i.name}</span>
                        <b>× {i.quantity}</b>
                      </li>
                    ))}
                  </ul>
                  {selected.notes && <p className="hint">Customer note: {selected.notes}</p>}
                </div>
                <div>
                  <h3 className="move-subhead">Customer estimate</h3>
                  <ul className="move-list">
                    {selected.estimate_lines.map((l) => (
                      <li key={l.code}>
                        <span>{l.label}</span>
                        <b>{rupees(l.amount_paise)}</b>
                      </li>
                    ))}
                    <li className="move-total">
                      <span>Estimate</span>
                      <b>{rupees(selected.estimate_paise)}</b>
                    </li>
                  </ul>
                  <ul className="move-list">
                    <li>
                      <span>Quote</span>
                      <b>{rupees(selected.quote_paise)}</b>
                    </li>
                    <li>
                      <span>Booking amount</span>
                      <b>{rupees(selected.booking_amount_paise)}</b>
                    </li>
                    <li>
                      <span>Paid from wallet</span>
                      <b>{rupees(selected.booking_amount_paid_paise)}</b>
                    </li>
                    {selected.booking_amount_refunded_paise > 0 && (
                      <li>
                        <span>Refunded</span>
                        <b>{rupees(selected.booking_amount_refunded_paise)}</b>
                      </li>
                    )}
                    {selected.balance_due_paise != null && (
                      <li className="move-total">
                        <span>Due after the move</span>
                        <b>{rupees(selected.balance_due_paise)}</b>
                      </li>
                    )}
                  </ul>
                </div>
              </div>

              {selected.crew && (
                <p className="hint">
                  Crew: {selected.crew.name}
                  {selected.crew.phone && ` · ${selected.crew.phone}`}
                  {selected.crew.size && ` · ${selected.crew.size} people`}
                  {selected.crew.vehicle_number && ` · ${selected.crew.vehicle_number}`}
                </p>
              )}
              {selected.cancel_reason && (
                <p className="hint">
                  Cancelled by {selected.cancelled_by}: {selected.cancel_reason}
                </p>
              )}

              {canQuote && (
                <div className="review-actions">
                  <h3 className="move-subhead">{s === 'quoted' ? 'Revise quote' : 'Send quote'}</h3>
                  <div className="move-form">
                    <label>
                      Quote (₹)
                      <input value={quote} onChange={(e) => setQuote(e.target.value)} inputMode="decimal" />
                    </label>
                    {selected.payment_method === 'wallet' && (
                      <label>
                        Booking amount (₹)
                        <input
                          value={bookingAmount}
                          onChange={(e) => setBookingAmount(e.target.value)}
                          placeholder="Standard 10%"
                          inputMode="decimal"
                        />
                      </label>
                    )}
                  </div>
                  <textarea
                    rows={2}
                    placeholder="Note for the customer (optional), e.g. truck size or what changed from the estimate"
                    value={quoteNote}
                    onChange={(e) => setQuoteNote(e.target.value)}
                  />
                  <div className="review-buttons">
                    {s === 'quoted' && selected.booking_amount_paise === 0 && (
                      <button
                        className="outline-button inline"
                        disabled={acting}
                        onClick={() => run(() => adminApi.setMoveStatus(selected.id, 'confirmed'))}
                      >
                        Confirm (no booking amount)
                      </button>
                    )}
                    <button className="primary-button" onClick={sendQuote} disabled={acting}>
                      {s === 'quoted' ? 'Update quote' : 'Send quote'}
                    </button>
                  </div>
                  <p className="hint">
                    {selected.payment_method === 'cash'
                      ? 'Cash move: there is no booking amount. The customer confirms by accepting the quote and pays in cash after the move.'
                      : "Leave the booking amount empty for the city's standard rule. Enter 0 to waive it; you can then confirm the move yourself."}
                  </p>
                </div>
              )}

              {canCrew && (
                <div className="review-actions">
                  <h3 className="move-subhead">{s === 'crew_assigned' ? 'Change crew' : 'Assign crew'}</h3>
                  <div className="move-form">
                    <label>
                      Crew lead or team
                      <input value={crewName} onChange={(e) => setCrewName(e.target.value)} />
                    </label>
                    <label>
                      Phone
                      <input value={crewPhone} onChange={(e) => setCrewPhone(e.target.value)} inputMode="tel" />
                    </label>
                    <label>
                      Crew size
                      <input value={crewSize} onChange={(e) => setCrewSize(e.target.value)} inputMode="numeric" />
                    </label>
                    <label>
                      Vehicle number
                      <input value={crewVehicle} onChange={(e) => setCrewVehicle(e.target.value)} />
                    </label>
                  </div>
                  <div className="review-buttons">
                    {s === 'crew_assigned' && (
                      <button
                        className="outline-button inline"
                        disabled={acting}
                        onClick={() => run(() => adminApi.setMoveStatus(selected.id, 'in_progress'))}
                      >
                        Start move
                      </button>
                    )}
                    <button className="primary-button" onClick={saveCrew} disabled={acting}>
                      {s === 'crew_assigned' ? 'Save crew' : 'Assign crew'}
                    </button>
                  </div>
                </div>
              )}

              {s === 'in_progress' && (
                <div className="review-actions">
                  <div className="review-buttons">
                    <button
                      className="primary-button"
                      disabled={acting}
                      onClick={() => run(() => adminApi.setMoveStatus(selected.id, 'completed'))}
                    >
                      Mark completed
                    </button>
                  </div>
                </div>
              )}

              {canCancel && (
                <div className="review-actions">
                  <textarea
                    rows={2}
                    placeholder="Reason for cancelling (the customer will see this)"
                    value={cancelReason}
                    onChange={(e) => setCancelReason(e.target.value)}
                  />
                  <div className="review-buttons">
                    <button className="danger-button" onClick={cancel} disabled={acting}>
                      Cancel move
                    </button>
                  </div>
                </div>
              )}

              <h3 className="move-subhead">History</h3>
              <ol className="move-history">
                {selected.history.map((e) => (
                  <li key={e.id}>
                    <b>{STATUS_LABEL[e.to_status]}</b>
                    <span>
                      {e.actor_role} · {formatDate(e.created_at)}
                    </span>
                    {e.note && <em>{e.note}</em>}
                  </li>
                ))}
              </ol>
            </>
          )}
        </section>
      </div>
    </div>
  );
}
