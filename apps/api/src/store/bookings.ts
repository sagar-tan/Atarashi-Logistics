/**
 * Booking and driver-status persistence.
 *
 * One booking shape everywhere: the API speaks `createBookingSchema` field names (pickup/dropoff objects,
 * sender_* / recipient_*, item, driver_notes). Supabase stores them in `public.bookings` columns
 * (pickup_contact_* / dropoff_contact_*, goods_type, ...). `bookingToRow` / `rowToBooking` are the only
 * place the two meet.
 *
 * The pickup OTP and delivery OTP state live in `public.booking_handover_codes`, which has no client
 * policy at all: the assigned driver can read their booking row through RLS, so the codes must not be on it.
 *
 * Every state change is a compare-and-set on the current status (and driver), so two drivers accepting the
 * same job, or a customer cancelling while a driver accepts, cannot both win.
 */
import crypto from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import {
  WEIGHT_BAND_KG,
  parcelSizeForWeightBand,
  type BookingStatus,
  type Coordinates,
  type CreateBookingInput,
  type DriverStatusInput,
  type ItemDetails,
  type ParcelSize,
  type VehicleType,
} from '@atarashi/domain';
import type { DeliveryOtpState } from '../lib/delivery-otp.js';

/** Mirrors public.payment_status. Cash bookings stay 'pending' until the driver completes the trip. */
export type PaymentStatus = 'pending' | 'authorized' | 'paid' | 'failed' | 'refunded';

/** The booking as the API returns it to its customer (drivers get it via `withoutHandoverCodes`). */
export interface BookingRecord extends Omit<CreateBookingInput, 'prohibited_items_accepted' | 'prohibited_items_policy_version'> {
  id: string;
  customer_id: string;
  distance_km: number;
  duration_mins: number;
  fare_paise: number;
  /** From item.weight_band when given (band upper bound), else a default for the parcel size. */
  weight_kg: number;
  pickup_otp: string;
  /** Issued at the drop-off (not at booking time); null until then. */
  delivery_otp: DeliveryOtpState | null;
  status: BookingStatus;
  /** Online and wallet bookings reach drivers only once this is 'paid'. */
  payment_status: PaymentStatus;
  payment_confirmed_at?: string;
  /** Platform commission rate and amount, snapshotted when the booking completes. */
  commission_bps?: number;
  commission_paise?: number;
  driver_id: string | null;
  created_at: string;
  updated_at: string;
  accepted_at?: string;
  completed_at?: string;
  cancelled_at?: string;
}

/** Drivers may see and accept the booking: cash, or online/wallet already paid. */
export function isDispatchable(b: Pick<BookingRecord, 'payment_method' | 'payment_status'>): boolean {
  return b.payment_method === 'cash' || b.payment_status === 'paid';
}

/** The driver already holds an active job (one active job per driver, enforced in the DB too). */
export class DriverBusyError extends Error {
  constructor() {
    super('Driver already has an active job');
    this.name = 'DriverBusyError';
  }
}

/** Audit trail row; mirrors public.booking_events. */
export interface BookingEventRecord {
  id: string;
  booking_id: string;
  actor_id: string | null;
  event_type: string;
  from_status?: BookingStatus | null;
  to_status?: BookingStatus | null;
  details: Record<string, unknown>;
  created_at: string;
}

export interface DriverStatusRecord extends DriverStatusInput {
  driver_id: string;
  /** When the location was last reported. Dispatch ignores locations older than the configured age. */
  updated_at: string;
}

/** Fields a state change may set. */
export interface BookingPatch {
  status?: BookingStatus;
  driver_id?: string | null;
  delivery_otp?: DeliveryOtpState | null;
  accepted_at?: string;
  completed_at?: string;
  cancelled_at?: string;
  payment_status?: PaymentStatus;
  payment_confirmed_at?: string;
  commission_bps?: number;
  commission_paise?: number;
}

/** The booking must still be in this state for the change to apply. */
export interface BookingExpectation {
  status: BookingStatus | readonly BookingStatus[];
  /** When set, the booking must belong to this driver. */
  driver_id?: string;
  /** When set, the booking's payment status must be this. */
  payment_status?: PaymentStatus;
}

export interface NewEvent {
  actor_id: string | null;
  event_type: string;
  from_status?: BookingStatus | null;
  to_status?: BookingStatus | null;
  details?: Record<string, unknown>;
}

export interface BookingRepo {
  /** Saves a new booking with its handover codes and opening events. */
  insert(booking: BookingRecord, events: NewEvent[]): Promise<BookingRecord>;
  get(id: string): Promise<BookingRecord | null>;
  /** Pending bookings for one vehicle type that drivers may take (see isDispatchable), oldest first. */
  listPending(vehicleType: VehicleType, limit?: number): Promise<BookingRecord[]>;
  /** The customer's own bookings with one of the statuses, newest first. */
  listForCustomer(
    customerId: string,
    statuses: readonly BookingStatus[],
    limit: number,
    before?: string
  ): Promise<BookingRecord[]>;
  /** The driver's current job (assigned, picked up or in transit), if any. */
  activeForDriver(driverId: string): Promise<BookingRecord | null>;
  /** Completed by this driver at or after `sinceIso`. */
  completedByDriverSince(driverId: string, sinceIso: string): Promise<BookingRecord[]>;
  /** The driver's own trips with one of the statuses, newest first (driver history). No handover codes. */
  listForDriver(driverId: string, statuses: readonly BookingStatus[], limit: number, before?: string): Promise<BookingRecord[]>;
  /**
   * Applies the patch only if the booking still matches `expect`. Returns the updated booking, or null
   * when the booking is missing or someone else changed it first. The event is recorded on success.
   */
  update(id: string, expect: BookingExpectation, patch: BookingPatch, nowIso: string, event?: NewEvent): Promise<BookingRecord | null>;
  recordEvent(bookingId: string, event: NewEvent): Promise<void>;
  /** Admin: every booking (optionally only these statuses), newest first. */
  listAll(statuses: readonly BookingStatus[] | null, limit: number, before?: string): Promise<BookingRecord[]>;
  /** Admin: number of bookings per status. */
  countByStatus(): Promise<Partial<Record<BookingStatus, number>>>;
  /** Admin: all bookings completed at or after `sinceIso`. */
  completedSince(sinceIso: string): Promise<BookingRecord[]>;
  /** Admin: drivers marked online whose last position is at or after `sinceIso`. */
  onlineDrivers(sinceIso: string): Promise<DriverStatusRecord[]>;
  upsertDriverStatus(record: DriverStatusRecord): Promise<DriverStatusRecord>;
  getDriverStatus(driverId: string): Promise<DriverStatusRecord | null>;
}

export const ACTIVE_DRIVER_STATUSES: readonly BookingStatus[] = ['assigned', 'picked_up', 'in_transit'];

/** Weight stored when the customer gave no item details (the DB needs a positive weight). */
export const DEFAULT_WEIGHT_KG: Record<ParcelSize, number> = { small: 5, medium: 20, large: 50 };

/** Builds the record for a new booking. Size and weight come from the weight band when item details are given. */
export function newBookingRecord(
  customerId: string,
  data: CreateBookingInput,
  quote: { distance_km: number; duration_mins: number; fare_paise: number },
  pickupOtp: string,
  nowIso: string,
  id: string = crypto.randomUUID()
): BookingRecord {
  const {
    prohibited_items_accepted: _accepted,
    prohibited_items_policy_version: _version,
    ...input
  } = data;
  const parcel_size = input.item ? parcelSizeForWeightBand(input.item.weight_band) : input.parcel_size;
  return {
    ...input,
    parcel_size,
    weight_kg: input.item ? WEIGHT_BAND_KG[input.item.weight_band] : DEFAULT_WEIGHT_KG[parcel_size],
    id,
    customer_id: customerId,
    distance_km: quote.distance_km,
    duration_mins: quote.duration_mins,
    fare_paise: quote.fare_paise,
    pickup_otp: pickupOtp,
    delivery_otp: null,
    status: 'pending',
    payment_status: 'pending',
    driver_id: null,
    created_at: nowIso,
    updated_at: nowIso,
  };
}

const statusList = (s: BookingExpectation['status']): readonly BookingStatus[] =>
  typeof s === 'string' ? [s] : s;

// ---------------------------------------------------------------------------------------------
// In memory: tests and local runs without a Supabase service key. Production refuses to start without
// Supabase (see buildApp), so this can never silently hold real bookings.
// ---------------------------------------------------------------------------------------------

export class MemoryBookingRepo implements BookingRepo {
  private readonly bookings = new Map<string, BookingRecord>();
  private readonly drivers = new Map<string, DriverStatusRecord>();
  readonly events: BookingEventRecord[] = [];

  /** Copies so callers can never mutate stored state by accident (the DB would not let them either). */
  private copy(b: BookingRecord | undefined): BookingRecord | null {
    return b ? structuredClone(b) : null;
  }

  async insert(booking: BookingRecord, events: NewEvent[]) {
    this.bookings.set(booking.id, structuredClone(booking));
    for (const e of events) await this.recordEvent(booking.id, e);
    return structuredClone(booking);
  }

  async get(id: string) {
    return this.copy(this.bookings.get(id));
  }

  async listPending(vehicleType: VehicleType, limit = 200) {
    return [...this.bookings.values()]
      .filter((b) => b.status === 'pending' && b.vehicle_type === vehicleType && isDispatchable(b))
      .sort((a, b) => a.created_at.localeCompare(b.created_at))
      .slice(0, limit)
      .map((b) => structuredClone(b));
  }

  async listForCustomer(customerId: string, statuses: readonly BookingStatus[], limit: number, before?: string) {
    return [...this.bookings.values()]
      .filter((b) => b.customer_id === customerId && statuses.includes(b.status))
      .filter((b) => !before || b.created_at < before)
      .sort((a, b) => b.created_at.localeCompare(a.created_at))
      .slice(0, limit)
      .map((b) => structuredClone(b));
  }

  async activeForDriver(driverId: string) {
    const active = [...this.bookings.values()]
      .filter((b) => b.driver_id === driverId && ACTIVE_DRIVER_STATUSES.includes(b.status))
      .sort((a, b) => b.updated_at.localeCompare(a.updated_at));
    return this.copy(active[0]);
  }

  async listForDriver(driverId: string, statuses: readonly BookingStatus[], limit: number, before?: string) {
    return [...this.bookings.values()]
      .filter((b) => b.driver_id === driverId && statuses.includes(b.status))
      .filter((b) => !before || b.created_at < before)
      .sort((a, b) => b.created_at.localeCompare(a.created_at))
      .slice(0, limit)
      .map((b) => structuredClone(b));
  }

  async completedByDriverSince(driverId: string, sinceIso: string) {
    return [...this.bookings.values()]
      .filter((b) => b.driver_id === driverId && b.status === 'completed' && (b.completed_at ?? '') >= sinceIso)
      .map((b) => structuredClone(b));
  }

  async update(id: string, expect: BookingExpectation, patch: BookingPatch, nowIso: string, event?: NewEvent) {
    const booking = this.bookings.get(id);
    if (!booking) return null;
    if (!statusList(expect.status).includes(booking.status)) return null;
    if (expect.driver_id !== undefined && booking.driver_id !== expect.driver_id) return null;
    if (expect.payment_status !== undefined && booking.payment_status !== expect.payment_status) return null;
    // Mirrors bookings_one_active_job_per_driver in the DB.
    if (patch.driver_id && patch.status && ACTIVE_DRIVER_STATUSES.includes(patch.status)) {
      for (const other of this.bookings.values()) {
        if (other.id !== id && other.driver_id === patch.driver_id && ACTIVE_DRIVER_STATUSES.includes(other.status)) {
          throw new DriverBusyError();
        }
      }
    }
    Object.assign(booking, patch, { updated_at: nowIso });
    if (event) await this.recordEvent(id, event);
    return structuredClone(booking);
  }

  async recordEvent(bookingId: string, e: NewEvent) {
    this.events.push({
      id: crypto.randomUUID(),
      booking_id: bookingId,
      actor_id: e.actor_id,
      event_type: e.event_type,
      from_status: e.from_status ?? null,
      to_status: e.to_status ?? null,
      details: e.details ?? {},
      created_at: new Date().toISOString(),
    });
  }

  async listAll(statuses: readonly BookingStatus[] | null, limit: number, before?: string) {
    return [...this.bookings.values()]
      .filter((b) => !statuses || statuses.includes(b.status))
      .filter((b) => !before || b.created_at < before)
      .sort((a, b) => b.created_at.localeCompare(a.created_at))
      .slice(0, limit)
      .map((b) => structuredClone(b));
  }

  async countByStatus() {
    const counts: Partial<Record<BookingStatus, number>> = {};
    for (const b of this.bookings.values()) counts[b.status] = (counts[b.status] ?? 0) + 1;
    return counts;
  }

  async completedSince(sinceIso: string) {
    return [...this.bookings.values()]
      .filter((b) => b.status === 'completed' && (b.completed_at ?? '') >= sinceIso)
      .map((b) => structuredClone(b));
  }

  async onlineDrivers(sinceIso: string) {
    return [...this.drivers.values()].filter((d) => d.is_online && d.updated_at >= sinceIso).map((d) => ({ ...d }));
  }

  async upsertDriverStatus(record: DriverStatusRecord) {
    this.drivers.set(record.driver_id, { ...record });
    return { ...record };
  }

  async getDriverStatus(driverId: string) {
    const r = this.drivers.get(driverId);
    return r ? { ...r } : null;
  }
}

// ---------------------------------------------------------------------------------------------
// Supabase (production). Service key only; never used from a client.
// ---------------------------------------------------------------------------------------------

export interface BookingRow {
  id: string;
  customer_id: string;
  driver_id: string | null;
  vehicle_type: VehicleType;
  parcel_size: ParcelSize;
  weight_kg: number | string;
  pickup_address: string;
  pickup_location: string;
  pickup_lat: number;
  pickup_lng: number;
  pickup_unit: string | null;
  pickup_contact_name: string;
  pickup_contact_phone: string;
  dropoff_address: string;
  dropoff_location: string;
  dropoff_lat: number;
  dropoff_lng: number;
  dropoff_unit: string | null;
  dropoff_contact_name: string;
  dropoff_contact_phone: string;
  driver_notes: string | null;
  goods_type: ItemDetails['goods_type'];
  goods_value_band: ItemDetails['value_band'];
  weight_band: ItemDetails['weight_band'];
  handle_upright: boolean;
  handle_fragile: boolean;
  has_item_details: boolean;
  distance_meters: number;
  duration_mins: number;
  estimated_fare_paise: number;
  final_fare_paise: number | null;
  status: BookingStatus;
  payment_method: BookingRecord['payment_method'];
  payment_status: PaymentStatus;
  payment_confirmed_at: string | null;
  commission_bps: number | null;
  commission_paise: number | null;
  created_at: string;
  updated_at: string;
  accepted_at: string | null;
  completed_at: string | null;
  cancelled_at: string | null;
}

export interface HandoverCodesRow {
  booking_id: string;
  pickup_otp: string;
  delivery_otp: DeliveryOtpState | null;
}

/** PostGIS EWKT. Longitude first. */
export function pointEwkt(c: Coordinates): string {
  return `SRID=4326;POINT(${c.longitude} ${c.latitude})`;
}

/** Columns written on insert. Geography and the plain lat/lng columns are written together and read from lat/lng. */
export function bookingToRow(b: BookingRecord): BookingRow {
  const item = b.item;
  return {
    id: b.id,
    customer_id: b.customer_id,
    driver_id: b.driver_id,
    vehicle_type: b.vehicle_type,
    parcel_size: b.parcel_size,
    weight_kg: b.weight_kg,
    pickup_address: b.pickup.address,
    pickup_location: pointEwkt(b.pickup.coordinates),
    pickup_lat: b.pickup.coordinates.latitude,
    pickup_lng: b.pickup.coordinates.longitude,
    pickup_unit: b.pickup.unit ?? null,
    pickup_contact_name: b.sender_name,
    pickup_contact_phone: b.sender_phone,
    dropoff_address: b.dropoff.address,
    dropoff_location: pointEwkt(b.dropoff.coordinates),
    dropoff_lat: b.dropoff.coordinates.latitude,
    dropoff_lng: b.dropoff.coordinates.longitude,
    dropoff_unit: b.dropoff.unit ?? null,
    dropoff_contact_name: b.recipient_name,
    dropoff_contact_phone: b.recipient_phone,
    driver_notes: b.driver_notes ?? null,
    goods_type: item?.goods_type ?? 'other',
    goods_value_band: item?.value_band ?? 'lt_1k',
    weight_band: item?.weight_band ?? 'lt_1kg',
    handle_upright: item?.upright ?? false,
    handle_fragile: item?.fragile ?? false,
    has_item_details: Boolean(item),
    // The DB requires a positive distance; identical pickup and drop still count as 1 m.
    distance_meters: Math.max(1, Math.round(b.distance_km * 1000)),
    duration_mins: b.duration_mins,
    estimated_fare_paise: b.fare_paise,
    final_fare_paise: b.status === 'completed' ? b.fare_paise : null,
    status: b.status,
    payment_method: b.payment_method,
    payment_status: b.payment_status,
    payment_confirmed_at: b.payment_confirmed_at ?? null,
    commission_bps: b.commission_bps ?? null,
    commission_paise: b.commission_paise ?? null,
    created_at: b.created_at,
    updated_at: b.updated_at,
    accepted_at: b.accepted_at ?? null,
    completed_at: b.completed_at ?? null,
    cancelled_at: b.cancelled_at ?? null,
  };
}

export function rowToBooking(row: BookingRow, codes: HandoverCodesRow | null): BookingRecord {
  const item: ItemDetails | undefined = row.has_item_details
    ? {
        goods_type: row.goods_type,
        value_band: row.goods_value_band,
        weight_band: row.weight_band,
        upright: row.handle_upright,
        fragile: row.handle_fragile,
      }
    : undefined;
  const pickup: BookingRecord['pickup'] = {
    coordinates: { latitude: Number(row.pickup_lat), longitude: Number(row.pickup_lng) },
    address: row.pickup_address,
  };
  if (row.pickup_unit) pickup.unit = row.pickup_unit;
  const dropoff: BookingRecord['dropoff'] = {
    coordinates: { latitude: Number(row.dropoff_lat), longitude: Number(row.dropoff_lng) },
    address: row.dropoff_address,
  };
  if (row.dropoff_unit) dropoff.unit = row.dropoff_unit;

  const record: BookingRecord = {
    id: row.id,
    customer_id: row.customer_id,
    driver_id: row.driver_id,
    pickup,
    dropoff,
    vehicle_type: row.vehicle_type,
    parcel_size: row.parcel_size,
    weight_kg: Number(row.weight_kg),
    sender_name: row.pickup_contact_name,
    sender_phone: row.pickup_contact_phone,
    recipient_name: row.dropoff_contact_name,
    recipient_phone: row.dropoff_contact_phone,
    payment_method: row.payment_method,
    distance_km: row.distance_meters / 1000,
    duration_mins: row.duration_mins,
    fare_paise: row.final_fare_paise ?? row.estimated_fare_paise,
    pickup_otp: codes?.pickup_otp ?? '',
    delivery_otp: codes?.delivery_otp ?? null,
    status: row.status,
    payment_status: row.payment_status,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
  if (row.payment_confirmed_at) record.payment_confirmed_at = row.payment_confirmed_at;
  if (row.commission_bps != null) record.commission_bps = row.commission_bps;
  if (row.commission_paise != null) record.commission_paise = row.commission_paise;
  if (row.driver_notes) record.driver_notes = row.driver_notes;
  if (item) record.item = item;
  if (row.accepted_at) record.accepted_at = row.accepted_at;
  if (row.completed_at) record.completed_at = row.completed_at;
  if (row.cancelled_at) record.cancelled_at = row.cancelled_at;
  return record;
}

/** Everything except the write-only geography columns. */
const BOOKING_COLUMNS = [
  'id', 'customer_id', 'driver_id', 'vehicle_type', 'parcel_size', 'weight_kg',
  'pickup_address', 'pickup_lat', 'pickup_lng', 'pickup_unit', 'pickup_contact_name', 'pickup_contact_phone',
  'dropoff_address', 'dropoff_lat', 'dropoff_lng', 'dropoff_unit', 'dropoff_contact_name', 'dropoff_contact_phone',
  'driver_notes', 'goods_type', 'goods_value_band', 'weight_band', 'handle_upright', 'handle_fragile', 'has_item_details',
  'distance_meters', 'duration_mins', 'estimated_fare_paise', 'final_fare_paise', 'status', 'payment_method',
  'payment_status', 'payment_confirmed_at', 'commission_bps', 'commission_paise',
  'created_at', 'updated_at', 'accepted_at', 'completed_at', 'cancelled_at',
].join(',');

function eventRow(bookingId: string, e: NewEvent) {
  return {
    booking_id: bookingId,
    actor_id: e.actor_id,
    event_type: e.event_type,
    from_status: e.from_status ?? null,
    to_status: e.to_status ?? null,
    details: e.details ?? {},
  };
}

export class SupabaseBookingRepo implements BookingRepo {
  constructor(private readonly db: SupabaseClient) {}

  private async withCodes(rows: BookingRow[]): Promise<BookingRecord[]> {
    if (rows.length === 0) return [];
    const { data, error } = await this.db
      .from('booking_handover_codes')
      .select('booking_id,pickup_otp,delivery_otp')
      .in('booking_id', rows.map((r) => r.id));
    if (error) throw new Error(`booking_handover_codes read failed: ${error.message}`);
    const byId = new Map((data as HandoverCodesRow[]).map((c) => [c.booking_id, c]));
    return rows.map((r) => rowToBooking(r, byId.get(r.id) ?? null));
  }

  async insert(booking: BookingRecord, events: NewEvent[]) {
    const { error } = await this.db.from('bookings').insert(bookingToRow(booking));
    if (error) throw new Error(`booking insert failed: ${error.message}`);
    const { error: codesError } = await this.db
      .from('booking_handover_codes')
      .insert({ booking_id: booking.id, pickup_otp: booking.pickup_otp, delivery_otp: null });
    if (codesError) {
      // No booking without its pickup code: undo the insert (cascades nothing else yet).
      await this.db.from('bookings').delete().eq('id', booking.id);
      throw new Error(`booking codes insert failed: ${codesError.message}`);
    }
    if (events.length > 0) {
      const { error: evError } = await this.db.from('booking_events').insert(events.map((e) => eventRow(booking.id, e)));
      if (evError) {
        // The opening events (e.g. the prohibited-items confirmation) are part of the booking: all or nothing.
        await this.db.from('bookings').delete().eq('id', booking.id);
        throw new Error(`booking_events insert failed: ${evError.message}`);
      }
    }
    return booking;
  }

  async get(id: string) {
    // Ids are uuids in the DB; anything else cannot exist (and would make Postgres raise).
    if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
    const { data, error } = await this.db.from('bookings').select(BOOKING_COLUMNS).eq('id', id).maybeSingle();
    if (error) throw new Error(`booking read failed: ${error.message}`);
    if (!data) return null;
    return (await this.withCodes([data as unknown as BookingRow]))[0];
  }

  async listPending(vehicleType: VehicleType, limit = 200) {
    const { data, error } = await this.db
      .from('bookings')
      .select(BOOKING_COLUMNS)
      .eq('status', 'pending')
      .eq('vehicle_type', vehicleType)
      // Unpaid online/wallet bookings are invisible to drivers.
      .or('payment_method.eq.cash,payment_status.eq.paid')
      .order('created_at', { ascending: true })
      .limit(limit);
    if (error) throw new Error(`pending bookings read failed: ${error.message}`);
    // Job cards never show codes, so skip the second query.
    return (data as unknown as BookingRow[]).map((r) => rowToBooking(r, null));
  }

  async listForCustomer(customerId: string, statuses: readonly BookingStatus[], limit: number, before?: string) {
    let q = this.db
      .from('bookings')
      .select(BOOKING_COLUMNS)
      .eq('customer_id', customerId)
      .in('status', statuses as BookingStatus[])
      .order('created_at', { ascending: false })
      .limit(limit);
    if (before) q = q.lt('created_at', before);
    const { data, error } = await q;
    if (error) throw new Error(`customer bookings read failed: ${error.message}`);
    return this.withCodes(data as unknown as BookingRow[]);
  }

  async listForDriver(driverId: string, statuses: readonly BookingStatus[], limit: number, before?: string) {
    let q = this.db
      .from('bookings')
      .select(BOOKING_COLUMNS)
      .eq('driver_id', driverId)
      .in('status', statuses as BookingStatus[])
      .order('created_at', { ascending: false })
      .limit(limit);
    if (before) q = q.lt('created_at', before);
    const { data, error } = await q;
    if (error) throw new Error(`driver trips read failed: ${error.message}`);
    return (data as unknown as BookingRow[]).map((row) => rowToBooking(row, null));
  }

  async activeForDriver(driverId: string) {
    const { data, error } = await this.db
      .from('bookings')
      .select(BOOKING_COLUMNS)
      .eq('driver_id', driverId)
      .in('status', ACTIVE_DRIVER_STATUSES as BookingStatus[])
      .order('updated_at', { ascending: false })
      .limit(1);
    if (error) throw new Error(`active booking read failed: ${error.message}`);
    const rows = data as unknown as BookingRow[];
    return rows[0] ? rowToBooking(rows[0], null) : null;
  }

  async completedByDriverSince(driverId: string, sinceIso: string) {
    const { data, error } = await this.db
      .from('bookings')
      .select(BOOKING_COLUMNS)
      .eq('driver_id', driverId)
      .eq('status', 'completed')
      .gte('completed_at', sinceIso);
    if (error) throw new Error(`earnings read failed: ${error.message}`);
    return (data as unknown as BookingRow[]).map((r) => rowToBooking(r, null));
  }

  async update(id: string, expect: BookingExpectation, patch: BookingPatch, nowIso: string, event?: NewEvent) {
    const { delivery_otp, ...rowPatch } = patch;
    const set: Record<string, unknown> = { ...rowPatch, updated_at: nowIso };
    if (patch.status === 'completed') {
      // Final fare = estimate until fare adjustments exist.
      const current = await this.get(id);
      if (current) set.final_fare_paise = current.fare_paise;
    }
    let q = this.db.from('bookings').update(set).eq('id', id).in('status', statusList(expect.status) as BookingStatus[]);
    if (expect.driver_id !== undefined) q = q.eq('driver_id', expect.driver_id);
    if (expect.payment_status !== undefined) q = q.eq('payment_status', expect.payment_status);
    const { data, error } = await q.select('id');
    if (error) {
      if (error.code === '23505' && /one_active_job/.test(error.message)) throw new DriverBusyError();
      throw new Error(`booking update failed: ${error.message}`);
    }
    if (!data || data.length === 0) return null;

    if (delivery_otp !== undefined) {
      const { error: codesError } = await this.db
        .from('booking_handover_codes')
        .update({ delivery_otp, updated_at: nowIso })
        .eq('booking_id', id);
      if (codesError) throw new Error(`delivery OTP save failed: ${codesError.message}`);
    }
    if (event) await this.recordEvent(id, event);
    return this.get(id);
  }

  async recordEvent(bookingId: string, e: NewEvent) {
    const { error } = await this.db.from('booking_events').insert(eventRow(bookingId, e));
    if (error) throw new Error(`booking_events insert failed: ${error.message}`);
  }

  async listAll(statuses: readonly BookingStatus[] | null, limit: number, before?: string) {
    let q = this.db.from('bookings').select(BOOKING_COLUMNS).order('created_at', { ascending: false }).limit(limit);
    if (statuses) q = q.in('status', statuses as BookingStatus[]);
    if (before) q = q.lt('created_at', before);
    const { data, error } = await q;
    if (error) throw new Error(`admin bookings read failed: ${error.message}`);
    // Admin views never show handover codes, so skip the codes table.
    return (data as unknown as BookingRow[]).map((r) => rowToBooking(r, null));
  }

  async countByStatus() {
    const statuses: BookingStatus[] = ['pending', 'assigned', 'picked_up', 'in_transit', 'completed', 'cancelled', 'timed_out'];
    const counts: Partial<Record<BookingStatus, number>> = {};
    await Promise.all(
      statuses.map(async (st) => {
        const { count, error } = await this.db.from('bookings').select('id', { count: 'exact', head: true }).eq('status', st);
        if (error) throw new Error(`booking count failed: ${error.message}`);
        counts[st] = count ?? 0;
      })
    );
    return counts;
  }

  async completedSince(sinceIso: string) {
    const { data, error } = await this.db
      .from('bookings')
      .select(BOOKING_COLUMNS)
      .eq('status', 'completed')
      .gte('completed_at', sinceIso);
    if (error) throw new Error(`completed bookings read failed: ${error.message}`);
    return (data as unknown as BookingRow[]).map((r) => rowToBooking(r, null));
  }

  async onlineDrivers(sinceIso: string) {
    const { data, error } = await this.db
      .from('driver_status')
      .select('driver_id,is_online,current_lat,current_lng,heading,location_updated_at,updated_at')
      .eq('is_online', true)
      .gte('location_updated_at', sinceIso);
    if (error) throw new Error(`online drivers read failed: ${error.message}`);
    return (data as { driver_id: string; is_online: boolean; current_lat: number | null; current_lng: number | null; heading: number | null; location_updated_at: string | null; updated_at: string }[])
      .filter((r) => r.current_lat != null && r.current_lng != null)
      .map((r) => ({
        driver_id: r.driver_id,
        is_online: r.is_online,
        location: { latitude: Number(r.current_lat), longitude: Number(r.current_lng) },
        heading: Number(r.heading ?? 0),
        updated_at: r.location_updated_at ?? r.updated_at,
      }));
  }

  async upsertDriverStatus(r: DriverStatusRecord) {
    const { error } = await this.db.from('driver_status').upsert({
      driver_id: r.driver_id,
      is_online: r.is_online,
      current_location: pointEwkt(r.location),
      current_lat: r.location.latitude,
      current_lng: r.location.longitude,
      heading: r.heading ?? 0,
      location_updated_at: r.updated_at,
      updated_at: r.updated_at,
    });
    if (error) throw new Error(`driver_status upsert failed: ${error.message}`);
    return r;
  }

  async getDriverStatus(driverId: string) {
    const { data, error } = await this.db
      .from('driver_status')
      .select('driver_id,is_online,current_lat,current_lng,heading,location_updated_at,updated_at')
      .eq('driver_id', driverId)
      .maybeSingle();
    if (error) throw new Error(`driver_status read failed: ${error.message}`);
    const row = data as {
      driver_id: string;
      is_online: boolean;
      current_lat: number | null;
      current_lng: number | null;
      heading: number | null;
      location_updated_at: string | null;
      updated_at: string;
    } | null;
    if (!row || row.current_lat == null || row.current_lng == null) return null;
    return {
      driver_id: row.driver_id,
      is_online: row.is_online,
      location: { latitude: Number(row.current_lat), longitude: Number(row.current_lng) },
      heading: Number(row.heading ?? 0),
      updated_at: row.location_updated_at ?? row.updated_at,
    };
  }
}

/** Drivers must never see the handover codes: they have to ask the customer for them. */
export function withoutHandoverCodes(b: BookingRecord): Omit<BookingRecord, 'pickup_otp' | 'delivery_otp'> & {
  delivery_otp_expires_at: string | null;
} {
  const { pickup_otp: _otp, delivery_otp, ...rest } = b;
  return { ...rest, delivery_otp_expires_at: delivery_otp?.expires_at ?? null };
}
