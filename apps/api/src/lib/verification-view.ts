import { canSubmitDocuments, licenceExpired, type DriverVerificationRecord } from '../store/driver-verification.js';

/** What the driver sees about their own verification. Never includes storage paths. */
export function driverVerificationView(r: DriverVerificationRecord, slaHours: number, now = Date.now()) {
  const expired = licenceExpired(r, now);
  const expected =
    r.status === 'pending_review' && r.submitted_at
      ? new Date(new Date(r.submitted_at).getTime() + slaHours * 3_600_000).toISOString()
      : null;
  return {
    status: r.status,
    can_take_jobs: r.status === 'approved' && !expired,
    can_submit: canSubmitDocuments(r, now),
    full_name: r.full_name,
    aadhaar_last4: r.aadhaar_last4,
    driving_licence_expiry: r.driving_licence_expiry,
    licence_expired: expired,
    vehicle_type: r.vehicle_type,
    vehicle_registration_number: r.vehicle_registration_number,
    rejection_reason: r.status === 'rejected' ? r.rejection_reason : null,
    submitted_at: r.submitted_at,
    reviewed_at: r.reviewed_at,
    review_sla_hours: slaHours,
    expected_review_by: expected,
  };
}

/** Queue row for admins: waiting time and whether the review target has passed. */
export function adminQueueView(r: DriverVerificationRecord, slaHours: number, now = Date.now()) {
  const waitingMinutes = r.submitted_at ? Math.max(0, Math.floor((now - new Date(r.submitted_at).getTime()) / 60_000)) : 0;
  return {
    driver_id: r.driver_id,
    status: r.status,
    full_name: r.full_name,
    aadhaar_last4: r.aadhaar_last4,
    driving_licence_number: r.driving_licence_number,
    driving_licence_expiry: r.driving_licence_expiry,
    licence_expired: licenceExpired(r, now),
    vehicle_type: r.vehicle_type,
    vehicle_registration_number: r.vehicle_registration_number,
    rejection_reason: r.rejection_reason,
    submitted_at: r.submitted_at,
    reviewed_at: r.reviewed_at,
    reviewed_by: r.reviewed_by,
    waiting_minutes: r.status === 'pending_review' ? waitingMinutes : null,
    sla_breached: r.status === 'pending_review' && waitingMinutes > slaHours * 60,
  };
}
