'use client';

import { useCallback, useEffect, useState } from 'react';
import { adminApi, ApiError, type VerificationDetail, type VerificationRow, type VerificationStatus } from '@/lib/admin-api';

const TABS: { key: VerificationStatus; label: string }[] = [
  { key: 'pending_review', label: 'Pending review' },
  { key: 'approved', label: 'Approved' },
  { key: 'rejected', label: 'Rejected' },
];

function formatWaiting(minutes: number | null) {
  if (minutes == null) return '—';
  if (minutes < 60) return `${minutes} min`;
  const h = Math.floor(minutes / 60);
  return `${h} h ${minutes % 60} min`;
}

function formatDate(iso: string | null) {
  return iso ? new Date(iso).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' }) : '—';
}

const DOC_SLOTS = [
  { key: 'aadhaar_front_url', label: 'Aadhaar front' },
  { key: 'aadhaar_back_url', label: 'Aadhaar back' },
  { key: 'licence_front_url', label: 'Licence front' },
  { key: 'licence_back_url', label: 'Licence back' },
] as const;

/**
 * Manual Aadhaar + driving licence review queue. Oldest submissions first; anything past the review target is flagged.
 * Approving unlocks jobs for the driver immediately; rejecting needs a reason the driver will see.
 */
export function DriverVerifications() {
  const [tab, setTab] = useState<VerificationStatus>('pending_review');
  const [rows, setRows] = useState<VerificationRow[]>([]);
  const [slaHours, setSlaHours] = useState(2);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<VerificationDetail | null>(null);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [reason, setReason] = useState('');
  const [acting, setActing] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await adminApi.listVerifications(tab);
      setRows(res.items);
      setSlaHours(res.review_sla_hours);
    } catch (e) {
      setError(
        e instanceof ApiError && e.status === 403
          ? 'This account does not have admin access.'
          : e instanceof Error
          ? e.message
          : 'Could not load the queue.'
      );
    } finally {
      setLoading(false);
    }
  }, [tab]);

  useEffect(() => {
    // Fetching the queue is synchronising with an external system; the loading flag is set inside load().
    // oxlint-disable-next-line react/set-state-in-effect
    load();
  }, [load]);

  const open = async (driverId: string) => {
    setDetailError(null);
    setReason('');
    try {
      setSelected(await adminApi.getVerification(driverId));
    } catch (e) {
      setDetailError(e instanceof Error ? e.message : 'Could not open this submission.');
    }
  };

  const act = async (kind: 'approve' | 'reject') => {
    if (!selected) return;
    if (kind === 'reject' && reason.trim().length < 5) {
      setDetailError('Write a reason of at least 5 characters. The driver will see it.');
      return;
    }
    setActing(true);
    setDetailError(null);
    try {
      if (kind === 'approve') await adminApi.approve(selected.driver_id);
      else await adminApi.reject(selected.driver_id, reason.trim());
      setSelected(null);
      await load();
    } catch (e) {
      setDetailError(e instanceof Error ? e.message : 'Action failed.');
    } finally {
      setActing(false);
    }
  };

  const overdue = rows.filter((r) => r.sla_breached).length;

  return (
    <div className="page-content">
      <section className="welcome-row">
        <div>
          <div className="date-line">DRIVER ONBOARDING</div>
          <h1>Driver verification</h1>
          <p>
            Review target: {slaHours} hours from submission. Drivers cannot go online or accept jobs until approved.
          </p>
        </div>
        <button className="outline-button" onClick={load} disabled={loading}>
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
            {t.key === 'pending_review' && tab === t.key && overdue > 0 && (
              <span className="overdue-pill">{overdue} overdue</span>
            )}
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
              <p>{tab === 'pending_review' ? 'No drivers are waiting for review.' : 'No drivers in this list yet.'}</p>
            </div>
          )}
          {!loading &&
            !error &&
            rows.map((r) => (
              <button
                key={r.driver_id}
                className={`review-row${selected?.driver_id === r.driver_id ? ' selected' : ''}`}
                onClick={() => open(r.driver_id)}
              >
                <div>
                  <strong>{r.full_name ?? 'Unnamed driver'}</strong>
                  <small>
                    {r.vehicle_type ?? '—'} · {r.vehicle_registration_number ?? 'no plate'}
                  </small>
                </div>
                <div className="review-row-meta">
                  {r.status === 'pending_review' ? (
                    <span className={r.sla_breached ? 'waiting overdue' : 'waiting'}>
                      {formatWaiting(r.waiting_minutes)}
                    </span>
                  ) : (
                    <small>{formatDate(r.reviewed_at)}</small>
                  )}
                </div>
              </button>
            ))}
        </section>

        <section className="panel review-detail">
          {!selected && !detailError && (
            <div className="review-empty">
              <strong>Select a driver</strong>
              <p>Their Aadhaar, driving licence and vehicle details will show here.</p>
            </div>
          )}
          {detailError && <div className="form-error">{detailError}</div>}
          {selected && (
            <>
              <div className="panel-heading">
                <div>
                  <h2>{selected.full_name}</h2>
                  <p>
                    Submitted {formatDate(selected.submitted_at)}
                    {selected.status === 'pending_review' && ` · waiting ${formatWaiting(selected.waiting_minutes)}`}
                  </p>
                </div>
                <span className={`status-chip ${selected.status}`}>{selected.status.replace('_', ' ')}</span>
              </div>

              <dl className="review-facts">
                <div>
                  <dt>Aadhaar</dt>
                  <dd>XXXX XXXX {selected.aadhaar_last4}</dd>
                </div>
                <div>
                  <dt>Driving licence</dt>
                  <dd>
                    {selected.driving_licence_number ?? 'Not provided'}
                    {selected.driving_licence_expiry && (
                      <span style={selected.licence_expired ? { color: '#a33b2f' } : undefined}>
                        {' '}· valid to {selected.driving_licence_expiry}
                        {selected.licence_expired && ' (expired)'}
                      </span>
                    )}
                  </dd>
                </div>
                <div>
                  <dt>Vehicle</dt>
                  <dd>
                    {selected.vehicle_type} · {selected.vehicle_registration_number}
                  </dd>
                </div>
                {selected.rejection_reason && (
                  <div>
                    <dt>Rejection reason</dt>
                    <dd>{selected.rejection_reason}</dd>
                  </div>
                )}
              </dl>

              <div className="doc-grid">
                {DOC_SLOTS.map(({ key, label }) => (
                  <figure key={key}>
                    {selected.documents[key] ? (
                      <a href={selected.documents[key]!} target="_blank" rel="noreferrer">
                        <img src={selected.documents[key]!} alt={label} />
                      </a>
                    ) : (
                      <div className="doc-missing">Image unavailable</div>
                    )}
                    <figcaption>{label}</figcaption>
                  </figure>
                ))}
              </div>
              <p className="hint">
                Check the name matches on both documents, the photos are clear, the Aadhaar ends in {selected.aadhaar_last4}, and
                the licence number and expiry match the licence photo. Links
                expire in {Math.round(selected.documents.expires_in_seconds / 60)} min; reopen the driver to refresh.
              </p>

              {(selected.status === 'pending_review' || selected.status === 'approved') && (
                <div className="review-actions">
                  <textarea
                    placeholder={
                      selected.status === 'approved'
                        ? 'Reason for revoking (the driver will see this)'
                        : 'Reason for rejecting (the driver will see this)'
                    }
                    value={reason}
                    onChange={(e) => setReason(e.target.value)}
                    rows={2}
                  />
                  <div className="review-buttons">
                    <button className="danger-button" onClick={() => act('reject')} disabled={acting}>
                      {selected.status === 'approved' ? 'Revoke' : 'Reject'}
                    </button>
                    {selected.status === 'pending_review' && (
                      <button className="primary-button" onClick={() => act('approve')} disabled={acting}>
                        Approve driver
                      </button>
                    )}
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
