import { supabase } from './supabase';

const BASE_URL = (import.meta.env.VITE_API_BASE_URL as string | undefined) ?? 'https://atarashi-logistics-api.onrender.com';

export type VerificationStatus = 'not_submitted' | 'pending_review' | 'approved' | 'rejected';

export interface VerificationRow {
  driver_id: string;
  status: VerificationStatus;
  full_name: string | null;
  aadhaar_last4: string | null;
  driving_licence_number: string | null;
  /** YYYY-MM-DD */
  driving_licence_expiry: string | null;
  licence_expired: boolean;
  vehicle_type: 'bike' | 'auto' | 'car' | 'pickup' | null;
  vehicle_registration_number: string | null;
  rejection_reason: string | null;
  submitted_at: string | null;
  reviewed_at: string | null;
  reviewed_by: string | null;
  waiting_minutes: number | null;
  sla_breached: boolean;
}

export interface VerificationDetail extends VerificationRow {
  documents: {
    aadhaar_front_url: string | null;
    aadhaar_back_url: string | null;
    licence_front_url: string | null;
    licence_back_url: string | null;
    expires_in_seconds: number;
  };
}

export class ApiError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const { data } = (await supabase?.auth.getSession()) ?? { data: { session: null } };
  const token = data.session?.access_token;
  const res = await fetch(`${BASE_URL}${path}`, {
    ...init,
    headers: {
      ...(init.body ? { 'Content-Type': 'application/json' } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...init.headers,
    },
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(res.status, body.error ?? body.message ?? `Request failed (${res.status})`);
  return body as T;
}

export const adminApi = {
  listVerifications: (status: VerificationStatus) =>
    request<{ review_sla_hours: number; items: VerificationRow[] }>(
      `/v1/admin/driver-verifications?status=${encodeURIComponent(status)}`
    ),
  getVerification: (driverId: string) =>
    request<VerificationDetail>(`/v1/admin/driver-verifications/${encodeURIComponent(driverId)}`),
  approve: (driverId: string) =>
    request<VerificationRow>(`/v1/admin/driver-verifications/${encodeURIComponent(driverId)}/approve`, {
      method: 'POST',
    }),
  reject: (driverId: string, reason: string) =>
    request<VerificationRow>(`/v1/admin/driver-verifications/${encodeURIComponent(driverId)}/reject`, {
      method: 'POST',
      body: JSON.stringify({ reason }),
    }),
};
