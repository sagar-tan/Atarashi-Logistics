-- Phase 0: bookings and driver status are saved here by the API (service key), not in API memory.
--
-- * Plain lat/lng columns sit next to the geography columns so the API can read coordinates without
--   parsing PostGIS output. The API writes both together.
-- * Pickup/delivery handover codes live in their own table with no client policy and no client grant:
--   the assigned driver can read their booking row through RLS, so the codes must not be on it.
-- * Clients never write bookings, events, codes or driver status directly (CLAUDE.md): revoke the
--   default Supabase write grants so a future permissive policy cannot open them by accident.

alter table public.bookings
  add column pickup_lat double precision,
  add column pickup_lng double precision,
  add column dropoff_lat double precision,
  add column dropoff_lng double precision,
  add column duration_mins integer not null default 0 check (duration_mins >= 0),
  add column has_item_details boolean not null default false,
  add column accepted_at timestamptz,
  add column completed_at timestamptz,
  add column cancelled_at timestamptz;

-- No rows exist yet (checked 2026-12-07), so the coordinates can be required straight away.
alter table public.bookings
  alter column pickup_lat set not null,
  alter column pickup_lng set not null,
  alter column dropoff_lat set not null,
  alter column dropoff_lng set not null,
  add constraint bookings_pickup_lat_range check (pickup_lat between -90 and 90),
  add constraint bookings_pickup_lng_range check (pickup_lng between -180 and 180),
  add constraint bookings_dropoff_lat_range check (dropoff_lat between -90 and 90),
  add constraint bookings_dropoff_lng_range check (dropoff_lng between -180 and 180),
  -- An assigned or later booking always has a driver; a pending one never does.
  add constraint bookings_driver_matches_status check (
    (status = 'pending' and driver_id is null)
    or (status in ('assigned', 'picked_up', 'in_transit', 'completed') and driver_id is not null)
    or status in ('cancelled', 'timed_out')
  );

-- A driver can hold at most one active job. Enforced here so two concurrent accepts cannot both win.
create unique index bookings_one_active_job_per_driver
  on public.bookings (driver_id)
  where status in ('assigned', 'picked_up', 'in_transit');

create index bookings_pending_by_vehicle on public.bookings (vehicle_type, created_at) where status = 'pending';
create index bookings_customer_created on public.bookings (customer_id, created_at desc);
create index bookings_driver_completed on public.bookings (driver_id, completed_at) where status = 'completed';

create table public.booking_handover_codes (
  booking_id uuid primary key references public.bookings (id) on delete cascade,
  pickup_otp text not null check (pickup_otp ~ '^[0-9]{4}$'),
  -- {code_hash|code, issued_at, expires_at, attempts, resend_count} as managed by the API.
  delivery_otp jsonb,
  updated_at timestamptz not null default now()
);
alter table public.booking_handover_codes enable row level security;
-- Deliberately no policies: only the service role reads or writes handover codes.
revoke all on public.booking_handover_codes from anon, authenticated;

alter table public.driver_status
  add column current_lat double precision,
  add column current_lng double precision,
  add column heading double precision not null default 0 check (heading >= 0 and heading <= 360);

revoke insert, update, delete, truncate on public.bookings from anon, authenticated;
revoke insert, update, delete, truncate on public.booking_events from anon, authenticated;
revoke insert, update, delete, truncate on public.driver_status from anon, authenticated;
