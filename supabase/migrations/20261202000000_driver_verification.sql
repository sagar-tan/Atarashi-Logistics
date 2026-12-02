-- Driver verification: manual Aadhaar + driving licence review by an admin before a driver can see or accept jobs.
-- NOT YET APPLIED to any remote project: review, then apply with `supabase db push` or the dashboard.
--
-- Writes happen only in apps/api with the service key. Clients can read their own row; admins can read all.
-- Aadhaar and licence images live in the private `driver-documents` bucket. The API hands out short-lived signed
-- upload and read URLs, so storage.objects gets no client policies at all (default deny).
-- Only the last 4 Aadhaar digits are stored. The licence number is stored in full (admins compare it with the photo).

-- 1. Close the role-escalation hole: never take a role from client-writable user metadata.
--    Every new account starts as 'customer'. The driver role is granted by POST /v1/driver/register (API),
--    and admin/moderator roles are granted by SQL only.
create or replace function app_private.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.profiles (id, full_name, email, phone)
  values (
    new.id,
    new.raw_user_meta_data->>'full_name',
    new.email,
    new.phone
  )
  on conflict (id) do update set
    full_name = coalesce(excluded.full_name, public.profiles.full_name),
    email = coalesce(excluded.email, public.profiles.email),
    phone = coalesce(excluded.phone, public.profiles.phone),
    updated_at = now();

  insert into public.user_roles (user_id, role)
  values (new.id, 'customer'::public.app_role)
  on conflict (user_id, role) do nothing;

  return new;
end;
$$;

-- 2. Role helper for policies (security definer so it can read user_roles regardless of caller RLS).
create or replace function app_private.has_role(check_role public.app_role)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.user_roles
    where user_id = (select auth.uid()) and role = check_role
  );
$$;
revoke all on function app_private.has_role(public.app_role) from public, anon;
grant usage on schema app_private to authenticated;
grant execute on function app_private.has_role(public.app_role) to authenticated;

-- 3. Verification state. One row per driver; driver_verifications is the single source of truth,
--    so the unused driver_status.kyc_status column is dropped.
create type public.driver_verification_status as enum ('not_submitted', 'pending_review', 'approved', 'rejected');

create table public.driver_verifications (
  driver_id uuid primary key references public.profiles(id) on delete cascade,
  status public.driver_verification_status not null default 'not_submitted',
  full_name text,
  aadhaar_last4 text check (aadhaar_last4 ~ '^\d{4}$'),
  aadhaar_front_path text,
  aadhaar_back_path text,
  driving_licence_number text check (driving_licence_number ~ '^[A-Z]{2}[0-9]{2}[A-Z0-9]{7,14}$'),
  driving_licence_expiry date,
  licence_front_path text,
  licence_back_path text,
  vehicle_type public.vehicle_type,
  vehicle_registration_number text,
  rejection_reason text,
  submitted_at timestamptz,
  reviewed_at timestamptz,
  reviewed_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint driver_verifications_reviewer_not_self check (reviewed_by is null or reviewed_by <> driver_id),
  constraint driver_verifications_rejection_has_reason check (status <> 'rejected' or rejection_reason is not null)
);
-- Admin queue: oldest pending first.
create index driver_verifications_status_submitted_idx on public.driver_verifications (status, submitted_at);

alter table public.driver_status drop column if exists kyc_status;

alter table public.driver_verifications enable row level security;

create policy "driver_verifications_select_self_or_admin" on public.driver_verifications
  for select to authenticated
  using ((select auth.uid()) = driver_id or (select app_private.has_role('admin')));

-- No insert/update/delete grants: the API (service key) is the only writer.
grant select on public.driver_verifications to authenticated;

-- 4. Private bucket for Aadhaar and driving licence images. 5 MB cap, images only.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('driver-documents', 'driver-documents', false, 5242880, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do nothing;
