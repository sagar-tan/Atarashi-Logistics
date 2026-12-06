-- Packers & Movers (house shifting): served cities with their pricing, move requests and status history.
-- NOT YET APPLIED to any remote project: review, then apply with `supabase db push` or the dashboard.
-- Depends on 20261202000000_driver_verification.sql (app_private.has_role) and the wallet_ledger table.
--
-- Lifecycle: requested -> quoted -> confirmed -> crew_assigned -> in_progress -> completed, or cancelled.
-- Writes happen only in apps/api with the service key. Customers can read their own moves and history,
-- admins can read everything. The two money operations (accept quote + pay booking amount from the wallet,
-- cancel + refund) are single-transaction functions callable by service_role only.
-- No invoices yet: Atarashi's GSTIN is pending, so nothing here produces tax documents.

create type public.move_status as enum (
  'requested', 'quoted', 'confirmed', 'crew_assigned', 'in_progress', 'completed', 'cancelled'
);

-- 1. Served cities. Each row is a city ops can switch on or off, with its own prices and payment options.
--    Add a city by inserting a row; change prices by updating it. All money in paise.
create table public.move_cities (
  id text primary key check (id ~ '^[a-z0-9_]{2,40}$'),
  name text not null,
  state text not null,
  active boolean not null default true,
  sort_order integer not null default 0,
  -- Customers may choose to pay the whole bill in cash after the move (no wallet booking amount).
  cash_on_delivery_enabled boolean not null default true,
  base_today_paise integer not null check (base_today_paise >= 0),
  base_tomorrow_paise integer not null check (base_tomorrow_paise >= 0),
  base_weekend_paise integer not null check (base_weekend_paise >= 0),
  base_weekday_paise integer not null check (base_weekday_paise >= 0),
  included_items integer not null check (included_items >= 0),
  extra_item_paise integer not null check (extra_item_paise >= 0),
  -- Charged per floor climbed by stairs, at each end that has no lift.
  stair_per_floor_paise integer not null check (stair_per_floor_paise >= 0),
  packing_superior_paise integer not null check (packing_superior_paise >= 0),
  unpacking_paise integer not null check (unpacking_paise >= 0),
  carpentry_paise integer not null check (carpentry_paise >= 0),
  -- Booking amount (wallet moves) = quote * bps / 10000, clamped to [min, max] and never above the quote.
  booking_amount_bps integer not null check (booking_amount_bps between 0 and 10000),
  booking_amount_min_paise integer not null check (booking_amount_min_paise >= 0),
  booking_amount_max_paise integer not null check (booking_amount_max_paise >= booking_amount_min_paise),
  -- A customer cancelling at least this long before the slot gets the booking amount back.
  free_cancel_hours integer not null check (free_cancel_hours >= 0),
  max_advance_days integer not null check (max_advance_days between 1 and 365),
  -- A slot must start at least this many hours after the request.
  min_lead_hours integer not null check (min_lead_hours >= 0),
  updated_at timestamptz not null default now()
);

-- Launch cities (tier-2). Starting prices sit just under published local rates for the Greater Noida area
-- (a typical 1 BHK comes to about Rs 2,700 and a 2 BHK about Rs 3,700). Ops should review them before launch.
insert into public.move_cities (
  id, name, state, sort_order, cash_on_delivery_enabled,
  base_today_paise, base_tomorrow_paise, base_weekend_paise, base_weekday_paise,
  included_items, extra_item_paise, stair_per_floor_paise,
  packing_superior_paise, unpacking_paise, carpentry_paise,
  booking_amount_bps, booking_amount_min_paise, booking_amount_max_paise,
  free_cancel_hours, max_advance_days, min_lead_hours
) values
  ('greater_noida', 'Greater Noida', 'Uttar Pradesh', 1, true,
   249900, 219900, 229900, 199900,
   5, 12000, 10000,
   39900, 14900, 24900,
   1000, 49900, 200000,
   24, 30, 3),
  ('bhiwadi', 'Bhiwadi', 'Rajasthan', 2, true,
   249900, 219900, 229900, 199900,
   5, 12000, 10000,
   39900, 14900, 24900,
   1000, 49900, 200000,
   24, 30, 3);

alter table public.move_cities enable row level security;
create policy "move_cities_select_active_or_admin" on public.move_cities
  for select to authenticated
  using (active or (select app_private.has_role('admin')));
grant select on public.move_cities to authenticated;

-- 2. Move requests.
create table public.move_requests (
  id uuid primary key default extensions.gen_random_uuid(),
  customer_id uuid not null references public.profiles(id) on delete restrict,
  status public.move_status not null default 'requested',
  city_id text not null references public.move_cities(id),
  -- 'wallet': booking amount from the wallet on accepting the quote, rest after the move.
  -- 'cash': no booking amount; the whole bill is paid in cash after the move.
  payment_method text not null check (payment_method in ('wallet', 'cash')),

  pickup_address text not null check (char_length(pickup_address) between 10 and 300),
  pickup_floor smallint not null check (pickup_floor between 0 and 5),
  pickup_access text not null check (pickup_access in ('lift', 'no_lift', 'ground_floor')),
  drop_address text not null check (char_length(drop_address) between 10 and 300),
  drop_floor smallint not null check (drop_floor between 0 and 5),
  drop_access text not null check (drop_access in ('lift', 'no_lift', 'ground_floor')),

  -- [{item_id, name, quantity, weight_kg}] validated against the catalog in the API.
  items jsonb not null check (jsonb_typeof(items) = 'array' and jsonb_array_length(items) > 0),
  item_count integer not null check (item_count > 0),
  total_weight_kg integer not null check (total_weight_kg >= 0),

  move_date date not null,
  slot_start_hour smallint not null check (slot_start_hour between 0 and 23),
  -- move_date + slot_start_hour in Asia/Kolkata; drives the free-cancellation cutoff.
  slot_start_at timestamptz not null,
  packing text not null check (packing in ('superior', 'none')),
  unpacking boolean not null,
  carpentry boolean not null,
  notes text check (notes is null or char_length(notes) <= 500),

  estimate_lines jsonb not null,
  estimate_paise integer not null check (estimate_paise >= 0),
  quote_paise integer check (quote_paise is null or quote_paise > 0),
  quote_note text,
  booking_amount_paise integer check (booking_amount_paise is null or booking_amount_paise >= 0),
  booking_amount_paid_paise integer not null default 0 check (booking_amount_paid_paise >= 0),
  booking_amount_refunded_paise integer not null default 0,

  crew_name text,
  crew_phone text,
  crew_size smallint check (crew_size is null or crew_size between 1 and 30),
  crew_vehicle_number text,

  cancel_reason text,
  cancelled_by text check (cancelled_by is null or cancelled_by in ('customer', 'admin')),

  -- Who made the latest status change. The history trigger copies these into move_request_events.
  status_actor_id uuid,
  status_actor_role text not null default 'customer' check (status_actor_role in ('customer', 'admin', 'system')),
  status_note text,

  client_request_id text,
  quoted_at timestamptz,
  confirmed_at timestamptz,
  started_at timestamptz,
  completed_at timestamptz,
  cancelled_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),

  constraint move_requests_refund_within_paid check (
    booking_amount_refunded_paise between 0 and booking_amount_paid_paise
  ),
  constraint move_requests_quote_before_confirm check (
    status in ('requested', 'quoted', 'cancelled') or (quote_paise is not null and booking_amount_paise is not null)
  ),
  constraint move_requests_crew_when_assigned check (
    status not in ('crew_assigned', 'in_progress', 'completed') or crew_name is not null
  ),
  constraint move_requests_cancel_has_reason check (status <> 'cancelled' or cancelled_by is not null),
  constraint move_requests_client_request_unique unique (customer_id, client_request_id)
);

create index move_requests_customer_created_idx on public.move_requests (customer_id, created_at desc);
-- Ops queue: by status, soonest move first, optionally per city.
create index move_requests_status_slot_idx on public.move_requests (status, slot_start_at);
create index move_requests_city_status_slot_idx on public.move_requests (city_id, status, slot_start_at);

-- 3. Status history. Written only by the trigger below, so no status change can skip it.
create table public.move_request_events (
  id bigint generated always as identity primary key,
  move_id uuid not null references public.move_requests(id) on delete cascade,
  from_status public.move_status,
  to_status public.move_status not null,
  actor_id uuid,
  actor_role text not null,
  note text,
  created_at timestamptz not null default now()
);
create index move_request_events_move_idx on public.move_request_events (move_id, created_at);

create or replace function app_private.log_move_status()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.move_request_events (move_id, from_status, to_status, actor_id, actor_role, note)
  values (
    new.id,
    case when tg_op = 'INSERT' then null else old.status end,
    new.status,
    new.status_actor_id,
    new.status_actor_role,
    new.status_note
  );
  return null;
end;
$$;

create trigger move_requests_log_insert
  after insert on public.move_requests
  for each row execute function app_private.log_move_status();

-- Fires whenever an UPDATE sets the status column (the API always does on a transition, including re-quotes).
create trigger move_requests_log_status
  after update of status on public.move_requests
  for each row execute function app_private.log_move_status();

-- 4. RLS: read-only for clients.
alter table public.move_requests enable row level security;
alter table public.move_request_events enable row level security;

create policy "move_requests_select_owner_or_admin" on public.move_requests
  for select to authenticated
  using ((select auth.uid()) = customer_id or (select app_private.has_role('admin')));

create policy "move_request_events_select_owner_or_admin" on public.move_request_events
  for select to authenticated
  using (
    (select app_private.has_role('admin'))
    or exists (
      select 1 from public.move_requests m
      where m.id = move_id and m.customer_id = (select auth.uid())
    )
  );

-- No insert/update/delete grants: the API (service key) is the only writer.
grant select on public.move_requests to authenticated;
grant select on public.move_request_events to authenticated;

-- 5. Money operations. Each runs in one transaction. The customer's profile row is locked first so
--    two wallet debits for the same customer cannot both pass the balance check.

-- Customer accepts the ops quote: debit the booking amount from the wallet and confirm the move.
create or replace function public.move_accept_quote(p_move_id uuid, p_customer_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  m public.move_requests;
  bal bigint;
  amount integer;
begin
  perform 1 from public.profiles where id = p_customer_id for update;

  select * into m from public.move_requests where id = p_move_id for update;
  if not found or m.customer_id <> p_customer_id then
    return jsonb_build_object('result', 'not_found');
  end if;
  if m.status <> 'quoted' then
    return jsonb_build_object('result', 'wrong_status', 'status', m.status);
  end if;

  -- Cash moves never take a wallet booking amount.
  amount := case when m.payment_method = 'cash' then 0 else coalesce(m.booking_amount_paise, 0) end;
  if amount > 0 then
    select coalesce(sum(amount_paise), 0) into bal from public.wallet_ledger where user_id = p_customer_id;
    if bal < amount then
      return jsonb_build_object('result', 'insufficient_funds', 'balance_paise', bal, 'required_paise', amount);
    end if;
    insert into public.wallet_ledger (user_id, amount_paise, entry_type, idempotency_key)
    values (p_customer_id, -amount, 'debit', 'move_booking_' || m.id::text);
  end if;

  update public.move_requests set
    status = 'confirmed',
    booking_amount_paid_paise = amount,
    confirmed_at = now(),
    status_actor_id = p_customer_id,
    status_actor_role = 'customer',
    status_note = case
      when amount > 0 then 'Booking amount paid from wallet'
      when m.payment_method = 'cash' then 'Quote accepted, paying in cash after the move'
      else 'Quote accepted'
    end,
    updated_at = now()
  where id = m.id;

  return jsonb_build_object('result', 'ok', 'paid_paise', amount);
end;
$$;

-- Cancel a move and, when p_refund is true, return the paid booking amount to the wallet.
-- The API decides p_refund from the cancellation policy. p_customer_id is set for customer
-- cancellations so the function also enforces ownership.
create or replace function public.move_cancel(
  p_move_id uuid,
  p_actor_id uuid,
  p_actor_role text,
  p_allowed_from public.move_status[],
  p_reason text,
  p_refund boolean,
  p_customer_id uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  m public.move_requests;
  refund_amount integer := 0;
begin
  if p_actor_role not in ('customer', 'admin') then
    raise exception 'invalid actor role %', p_actor_role;
  end if;

  select * into m from public.move_requests where id = p_move_id for update;
  if not found or (p_customer_id is not null and m.customer_id <> p_customer_id) then
    return jsonb_build_object('result', 'not_found');
  end if;
  if not (m.status = any (p_allowed_from)) then
    return jsonb_build_object('result', 'wrong_status', 'status', m.status);
  end if;

  if p_refund and m.booking_amount_paid_paise > m.booking_amount_refunded_paise then
    refund_amount := m.booking_amount_paid_paise - m.booking_amount_refunded_paise;
    insert into public.wallet_ledger (user_id, amount_paise, entry_type, idempotency_key)
    values (m.customer_id, refund_amount, 'refund', 'move_refund_' || m.id::text)
    on conflict (idempotency_key) do nothing;
  end if;

  update public.move_requests set
    status = 'cancelled',
    booking_amount_refunded_paise = booking_amount_refunded_paise + refund_amount,
    cancel_reason = p_reason,
    cancelled_by = p_actor_role,
    cancelled_at = now(),
    status_actor_id = p_actor_id,
    status_actor_role = p_actor_role,
    status_note = p_reason,
    updated_at = now()
  where id = m.id;

  return jsonb_build_object('result', 'ok', 'refunded_paise', refund_amount);
end;
$$;

-- Functions are executable by PUBLIC by default and public.* is exposed through the Data API,
-- so lock both down to the service role.
revoke all on function public.move_accept_quote(uuid, uuid) from public, anon, authenticated;
revoke all on function public.move_cancel(uuid, uuid, text, public.move_status[], text, boolean, uuid)
  from public, anon, authenticated;
grant execute on function public.move_accept_quote(uuid, uuid) to service_role;
grant execute on function public.move_cancel(uuid, uuid, text, public.move_status[], text, boolean, uuid)
  to service_role;
revoke all on function app_private.log_move_status() from public, anon, authenticated;
