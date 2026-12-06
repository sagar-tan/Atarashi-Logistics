-- Saved addresses: a customer's address book for pickup and drop stops.
-- One row per saved place, with the floor/unit line and the contact the driver should call.
-- Customers manage their own rows directly through PostgREST; RLS limits every operation to the owner.
-- Not booking, wallet or pricing data, so a direct client write is allowed (see CLAUDE.md conventions).

create table public.saved_addresses (
  id uuid primary key default extensions.gen_random_uuid(),
  user_id uuid not null default auth.uid() references public.profiles(id) on delete cascade,
  label text not null default 'Other' check (label in ('Home', 'Shop', 'Other')),
  address text not null check (char_length(address) between 3 and 300),
  -- Plain lat/lng instead of geography: supabase-js reads these without WKB decoding.
  latitude double precision not null check (latitude between -90 and 90),
  longitude double precision not null check (longitude between -180 and 180),
  unit text check (char_length(unit) <= 120), -- House / flat / floor / landmark
  contact_name text check (char_length(contact_name) <= 80),
  contact_phone text check (contact_phone ~ '^\+?[0-9]{10,13}$'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index saved_addresses_user_created_idx on public.saved_addresses (user_id, created_at desc);

alter table public.saved_addresses enable row level security;

create policy "saved_addresses_select_owner" on public.saved_addresses
  for select to authenticated using ((select auth.uid()) = user_id);
create policy "saved_addresses_insert_owner" on public.saved_addresses
  for insert to authenticated with check ((select auth.uid()) = user_id);
create policy "saved_addresses_update_owner" on public.saved_addresses
  for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy "saved_addresses_delete_owner" on public.saved_addresses
  for delete to authenticated using ((select auth.uid()) = user_id);

grant select, insert, update, delete on public.saved_addresses to authenticated;
revoke all on public.saved_addresses from anon;

-- Keep updated_at honest without trusting the client.
create or replace function app_private.saved_addresses_touch()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;
revoke all on function app_private.saved_addresses_touch() from public, anon, authenticated;

create trigger saved_addresses_touch_updated_at
  before update on public.saved_addresses
  for each row execute function app_private.saved_addresses_touch();

-- A sane cap so one account cannot fill the table.
create or replace function app_private.saved_addresses_limit()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if (select count(*) from public.saved_addresses where user_id = new.user_id) >= 50 then
    raise exception 'You can save up to 50 addresses' using errcode = 'check_violation';
  end if;
  return new;
end;
$$;
revoke all on function app_private.saved_addresses_limit() from public, anon, authenticated;

create trigger saved_addresses_limit
  before insert on public.saved_addresses
  for each row execute function app_private.saved_addresses_limit();
