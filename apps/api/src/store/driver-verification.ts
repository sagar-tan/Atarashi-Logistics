/**
 * Driver verification persistence (manual Aadhaar + driving licence review).
 *
 * Verification decisions must survive restarts, so production uses Supabase
 * (`driver_verifications` table + private `driver-documents` bucket). Tests and
 * local runs without a service key use the in-memory implementation.
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import type { DriverDocumentKind, DriverVerificationStatus, VehicleType } from '@atarashi/domain';

export const DRIVER_DOCUMENTS_BUCKET = 'driver-documents';

export interface DriverVerificationRecord {
  driver_id: string;
  status: DriverVerificationStatus;
  full_name: string | null;
  aadhaar_last4: string | null;
  aadhaar_front_path: string | null;
  aadhaar_back_path: string | null;
  /** Normalised, e.g. HR0619850034761. */
  driving_licence_number: string | null;
  /** YYYY-MM-DD as printed on the licence. */
  driving_licence_expiry: string | null;
  licence_front_path: string | null;
  licence_back_path: string | null;
  vehicle_type: VehicleType | null;
  vehicle_registration_number: string | null;
  rejection_reason: string | null;
  submitted_at: string | null;
  reviewed_at: string | null;
  reviewed_by: string | null;
  created_at: string;
  updated_at: string;
}

export type VehicleClaimResult = { ok: true } | { ok: false; reason: 'registration_taken' };

export interface DriverVerificationRepo {
  get(driverId: string): Promise<DriverVerificationRecord | null>;
  save(record: DriverVerificationRecord): Promise<DriverVerificationRecord>;
  /** Oldest submission first. */
  listByStatus(status: DriverVerificationStatus): Promise<DriverVerificationRecord[]>;
  /** Adds the 'driver' role to an existing account. Idempotent. */
  grantDriverRole(userId: string): Promise<void>;
  /** Registers the vehicle to this driver; fails if another driver already owns the plate. */
  claimVehicle(driverId: string, vehicleType: VehicleType, registration: string): Promise<VehicleClaimResult>;
}

export interface SignedUpload {
  path: string;
  signed_url: string;
  token: string;
}

export interface DocumentStorage {
  createUploadUrl(path: string): Promise<SignedUpload>;
  /** Short-lived read URL, or null if the object cannot be signed. */
  createReadUrl(path: string, expiresInSeconds: number): Promise<string | null>;
}

export function emptyVerification(driverId: string): DriverVerificationRecord {
  const now = new Date().toISOString();
  return {
    driver_id: driverId,
    status: 'not_submitted',
    full_name: null,
    aadhaar_last4: null,
    aadhaar_front_path: null,
    aadhaar_back_path: null,
    driving_licence_number: null,
    driving_licence_expiry: null,
    licence_front_path: null,
    licence_back_path: null,
    vehicle_type: null,
    vehicle_registration_number: null,
    rejection_reason: null,
    submitted_at: null,
    reviewed_at: null,
    reviewed_by: null,
    created_at: now,
    updated_at: now,
  };
}

/** Storage path for a driver's document. The driver id prefix is what the submit check relies on. */
export function documentPath(driverId: string, kind: DriverDocumentKind, ext: string, nonce: string): string {
  return `${driverId}/${kind}-${nonce}.${ext}`;
}

/** Today's calendar date in India (IST, UTC+5:30), YYYY-MM-DD. Licence expiry dates are Indian dates. */
export function indiaDate(nowMs: number): string {
  return new Date(nowMs + 330 * 60_000).toISOString().slice(0, 10);
}

/** A licence is valid through its printed expiry date and stops counting the day after. */
export function licenceExpired(r: Pick<DriverVerificationRecord, 'driving_licence_expiry'>, nowMs: number): boolean {
  return !!r.driving_licence_expiry && r.driving_licence_expiry < indiaDate(nowMs);
}

/**
 * Documents can be (re)submitted when nothing was sent yet, after a rejection, or when an approved driver's
 * licence has expired and needs renewing.
 */
export function canSubmitDocuments(r: DriverVerificationRecord | null, nowMs: number): boolean {
  if (!r) return true;
  return r.status === 'not_submitted' || r.status === 'rejected' || (r.status === 'approved' && licenceExpired(r, nowMs));
}

export function isOwnDocumentPath(driverId: string, kind: DriverDocumentKind, path: string): boolean {
  return path.startsWith(`${driverId}/${kind}-`) && !path.includes('..');
}

// ---------------------------------------------------------------------------
// In-memory implementation (tests, local without service key)
// ---------------------------------------------------------------------------

export class MemoryDriverVerificationRepo implements DriverVerificationRepo {
  private records = new Map<string, DriverVerificationRecord>();
  private vehicles = new Map<string, string>(); // registration -> driver id
  public readonly driverRoleGrants = new Set<string>();

  async get(driverId: string) {
    const r = this.records.get(driverId);
    return r ? { ...r } : null;
  }

  async save(record: DriverVerificationRecord) {
    const saved = { ...record, updated_at: new Date().toISOString() };
    this.records.set(record.driver_id, saved);
    return { ...saved };
  }

  async listByStatus(status: DriverVerificationStatus) {
    return [...this.records.values()]
      .filter((r) => r.status === status)
      .sort((a, b) => (a.submitted_at ?? '').localeCompare(b.submitted_at ?? ''))
      .map((r) => ({ ...r }));
  }

  async grantDriverRole(userId: string) {
    this.driverRoleGrants.add(userId);
  }

  async claimVehicle(driverId: string, _vehicleType: VehicleType, registration: string): Promise<VehicleClaimResult> {
    const owner = this.vehicles.get(registration);
    if (owner && owner !== driverId) return { ok: false, reason: 'registration_taken' };
    this.vehicles.set(registration, driverId);
    return { ok: true };
  }

  /** Test helper: put a driver straight into a given state. */
  seed(driverId: string, patch: Partial<DriverVerificationRecord>) {
    this.records.set(driverId, { ...emptyVerification(driverId), ...patch, driver_id: driverId });
  }
}

export class MemoryDocumentStorage implements DocumentStorage {
  async createUploadUrl(path: string): Promise<SignedUpload> {
    return { path, signed_url: `memory://upload/${path}`, token: 'memory-token' };
  }
  async createReadUrl(path: string) {
    return `memory://read/${path}`;
  }
}

// ---------------------------------------------------------------------------
// Supabase implementation (service key; RLS does not apply)
// ---------------------------------------------------------------------------

export class SupabaseDriverVerificationRepo implements DriverVerificationRepo {
  constructor(private readonly db: SupabaseClient) {}

  async get(driverId: string) {
    const { data, error } = await this.db
      .from('driver_verifications')
      .select('*')
      .eq('driver_id', driverId)
      .maybeSingle();
    if (error) throw error;
    return (data as DriverVerificationRecord | null) ?? null;
  }

  async save(record: DriverVerificationRecord) {
    const { data, error } = await this.db
      .from('driver_verifications')
      .upsert({ ...record, updated_at: new Date().toISOString() }, { onConflict: 'driver_id' })
      .select('*')
      .single();
    if (error) throw error;
    return data as DriverVerificationRecord;
  }

  async listByStatus(status: DriverVerificationStatus) {
    const { data, error } = await this.db
      .from('driver_verifications')
      .select('*')
      .eq('status', status)
      .order('submitted_at', { ascending: true, nullsFirst: false })
      .limit(200);
    if (error) throw error;
    return (data ?? []) as DriverVerificationRecord[];
  }

  async grantDriverRole(userId: string) {
    const { error } = await this.db
      .from('user_roles')
      .upsert({ user_id: userId, role: 'driver' }, { onConflict: 'user_id,role', ignoreDuplicates: true });
    if (error) throw error;
  }

  async claimVehicle(driverId: string, vehicleType: VehicleType, registration: string): Promise<VehicleClaimResult> {
    const { data: existing, error: readErr } = await this.db
      .from('vehicles')
      .select('id, driver_id')
      .eq('registration_number', registration)
      .maybeSingle();
    if (readErr) throw readErr;
    if (existing && existing.driver_id !== driverId) return { ok: false, reason: 'registration_taken' };

    if (existing) {
      const { error } = await this.db
        .from('vehicles')
        .update({ vehicle_type: vehicleType, active: true })
        .eq('id', existing.id);
      if (error) throw error;
    } else {
      // One active vehicle per driver: retire any previous one first.
      const { error: retireErr } = await this.db.from('vehicles').update({ active: false }).eq('driver_id', driverId);
      if (retireErr) throw retireErr;
      const { error } = await this.db
        .from('vehicles')
        .insert({ driver_id: driverId, vehicle_type: vehicleType, registration_number: registration, active: true });
      if (error) {
        // Unique violation: someone claimed it between our read and insert.
        if ((error as { code?: string }).code === '23505') return { ok: false, reason: 'registration_taken' };
        throw error;
      }
    }
    return { ok: true };
  }
}

export class SupabaseDocumentStorage implements DocumentStorage {
  constructor(private readonly db: SupabaseClient) {}

  async createUploadUrl(path: string): Promise<SignedUpload> {
    const { data, error } = await this.db.storage.from(DRIVER_DOCUMENTS_BUCKET).createSignedUploadUrl(path);
    if (error || !data) throw error ?? new Error('Could not create upload URL');
    return { path: data.path, signed_url: data.signedUrl, token: data.token };
  }

  async createReadUrl(path: string, expiresInSeconds: number) {
    const { data, error } = await this.db.storage.from(DRIVER_DOCUMENTS_BUCKET).createSignedUrl(path, expiresInSeconds);
    if (error || !data) return null;
    return data.signedUrl;
  }
}
