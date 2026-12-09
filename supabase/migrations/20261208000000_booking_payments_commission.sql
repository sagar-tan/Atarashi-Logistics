-- Online and wallet payment for parcel bookings, platform commission, and what each driver is owed.
-- Apply BEFORE deploying the API that reads these columns (booking reads select commission_* and payment_*).
--
-- Money is integer paise everywhere.
--
-- * vehicle_pricing.driver_commission_basis_points is the PLATFORM's cut of the fare (2000 = 20%).
--   The API snapshots the rate and the amount onto the booking when it completes, so a later price change
--   never rewrites history.
-- * Online payments: each Razorpay order for a booking is a row in booking_payments. A booking with
--   payment_method 'online' is only shown to drivers once payment_status = 'paid'.
-- * Wallet payments: one debit in wallet_ledger (key booking_<id>), refunded by one credit
--   (key booking_refund_<id>). Online payments and card refunds never touch wallet_ledger, because
--   wallet_ledger is the customer's spendable balance.
-- * Driver balance = sum over completed bookings of
--     (online/wallet: fare - commission, the platform holds the money and owes the driver)
--     (cash: -commission, the driver holds the cash and owes the platform the commission)
--   minus the settlements recorded in driver_payouts. Positive: Atarashi owes the driver.
--   One source of truth: completing a booking is the earning, there is no second write to lose.

-- ---------------------------------------------------------------------------------------------
-- Bookings: commission snapshot and payment confirmation time
-- ---------------------------------------------------------------------------------------------
alter table public.bookings
  add column commission_bps integer check (commission_bps between 0 and 10000),
  add column commission_paise integer check (commission_paise >= 0),
  add column payment_confirmed_at timestamptz;

-- Completed bookings from before this migration get the current rate (none existed on 2026-12-08).
update public.bookings b
set commission_bps = p.driver_commission_basis_points,
    commission_paise = round(coalesce(b.final_fare_paise, b.estimated_fare_paise) * p.driver_commission_basis_points / 10000.0)::integer
from public.vehicle_pricing p
where b.status = 'completed' and b.commission_paise is null and p.vehicle_type = b.vehicle_type;

alter table public.bookings
  add constraint bookings_completed_has_commission check (
    status <> 'completed' or (commission_bps is not null and commission_paise is not null)
  ),
  add constraint bookings_commission_within_fare check (
    commission_paise is null or commission_paise <= coalesce(final_fare_paise, estimated_fare_paise)
  );

-- ---------------------------------------------------------------------------------------------
-- Razorpay orders for bookings
-- ---------------------------------------------------------------------------------------------
create table public.booking_payments (
  id text primary key, -- Razorpay order id (order_xxx)
  booking_id uuid not null references public.bookings (id) on delete cascade,
  customer_id uuid not null references public.profiles (id),
  amount_paise integer not null check (amount_paise > 0),
  currency text not null default 'INR' check (currency = 'INR'),
  status text not null default 'created'
    check (status in ('created', 'paid', 'refund_pending', 'refunded', 'refund_failed')),
  payment_id text unique, -- Razorpay payment that paid the order
  refund_id text unique, -- Razorpay refund, once requested
  refund_error text,
  created_at timestamptz not null default now(),
  paid_at timestamptz,
  refund_requested_at timestamptz,
  refunded_at timestamptz,
  constraint booking_payments_paid_has_payment check (status = 'created' or payment_id is not null)
);
create index booking_payments_booking_idx on public.booking_payments (booking_id);
create index booking_payments_customer_idx on public.booking_payments (customer_id, created_at desc);

alter table public.booking_payments enable row level security;
create policy "booking_payments_select_owner" on public.booking_payments
  for select to authenticated
  using ((select auth.uid()) = customer_id);
-- Created, settled and refunded by apps/api (service key) only.
revoke all on public.booking_payments from anon;
revoke insert, update, delete, truncate on public.booking_payments from authenticated;
grant select on public.booking_payments to authenticated;

-- ---------------------------------------------------------------------------------------------
-- Driver payouts (settlements). Positive amount: Atarashi paid the driver. Negative: the driver paid
-- Atarashi (cash commission owed). No automatic bank transfer: an admin records a settlement done
-- outside the system.
-- ---------------------------------------------------------------------------------------------
create table public.driver_payouts (
  id uuid primary key default extensions.gen_random_uuid(),
  driver_id uuid not null references public.profiles (id),
  amount_paise integer not null check (amount_paise <> 0),
  balance_before_paise integer not null,
  reference text check (char_length(reference) <= 200),
  settled_by uuid references public.profiles (id) on delete set null,
  idempotency_key text not null unique,
  created_at timestamptz not null default now()
);
create index driver_payouts_driver_idx on public.driver_payouts (driver_id, created_at desc);

alter table public.driver_payouts enable row level security;
create policy "driver_payouts_select_own" on public.driver_payouts
  for select to authenticated
  using ((select auth.uid()) = driver_id or (select app_private.has_role('admin')));
revoke all on public.driver_payouts from anon;
revoke insert, update, delete, truncate on public.driver_payouts from authenticated;
grant select on public.driver_payouts to authenticated;

-- ---------------------------------------------------------------------------------------------
-- Pay a booking from the wallet: lock the customer, check the balance, debit once.
-- ---------------------------------------------------------------------------------------------
create or replace function public.booking_pay_from_wallet(p_booking_id uuid, p_customer_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  b public.bookings;
  amount integer;
  bal bigint;
begin
  perform 1 from public.profiles where id = p_customer_id for update;
  select * into b from public.bookings where id = p_booking_id for update;
  if not found or b.customer_id <> p_customer_id then
    return jsonb_build_object('result', 'not_found');
  end if;
  if b.payment_method <> 'wallet' then
    return jsonb_build_object('result', 'wrong_method');
  end if;
  if b.payment_status = 'paid' then
    return jsonb_build_object('result', 'ok', 'paid_paise', 0);
  end if;
  if b.payment_status <> 'pending' or b.status <> 'pending' then
    return jsonb_build_object('result', 'wrong_status', 'status', b.status);
  end if;

  amount := coalesce(b.final_fare_paise, b.estimated_fare_paise);
  select coalesce(sum(amount_paise), 0) into bal from public.wallet_ledger where user_id = p_customer_id;
  if bal < amount then
    return jsonb_build_object('result', 'insufficient_funds', 'balance_paise', bal, 'required_paise', amount);
  end if;

  insert into public.wallet_ledger (user_id, booking_id, amount_paise, entry_type, idempotency_key)
  values (p_customer_id, b.id, -amount, 'debit', 'booking_' || b.id::text);

  update public.bookings
  set payment_status = 'paid', payment_confirmed_at = now(), updated_at = now()
  where id = b.id;

  return jsonb_build_object('result', 'ok', 'paid_paise', amount);
end;
$$;

-- Return a cancelled wallet booking's payment to the wallet. Idempotent on the ledger key.
create or replace function public.booking_refund_to_wallet(p_booking_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  b public.bookings;
  debited integer;
begin
  select * into b from public.bookings where id = p_booking_id for update;
  if not found then
    return jsonb_build_object('result', 'not_found');
  end if;
  if b.status not in ('cancelled', 'timed_out') then
    return jsonb_build_object('result', 'wrong_status', 'status', b.status);
  end if;

  select -amount_paise into debited from public.wallet_ledger where idempotency_key = 'booking_' || b.id::text;
  if debited is null then
    return jsonb_build_object('result', 'ok', 'refunded_paise', 0);
  end if;

  insert into public.wallet_ledger (user_id, booking_id, amount_paise, entry_type, idempotency_key)
  values (b.customer_id, b.id, debited, 'refund', 'booking_refund_' || b.id::text)
  on conflict (idempotency_key) do nothing;

  update public.bookings set payment_status = 'refunded', updated_at = now() where id = b.id;
  return jsonb_build_object('result', 'ok', 'refunded_paise', debited);
end;
$$;

-- ---------------------------------------------------------------------------------------------
-- Driver balances
-- ---------------------------------------------------------------------------------------------
create or replace function public.driver_balances(p_driver_id uuid default null)
returns table (
  driver_id uuid,
  trips_count bigint,
  gross_fares_paise bigint,
  cash_collected_paise bigint,
  online_fares_paise bigint,
  commission_paise bigint,
  net_earnings_paise bigint,
  settled_paise bigint,
  balance_paise bigint,
  last_settled_at timestamptz
)
language sql
stable
security definer
set search_path = ''
as $$
  with trips as (
    select
      b.driver_id,
      count(*) as trips_count,
      sum(coalesce(b.final_fare_paise, b.estimated_fare_paise)) as gross,
      sum(case when b.payment_method = 'cash' then coalesce(b.final_fare_paise, b.estimated_fare_paise) else 0 end) as cash,
      sum(case when b.payment_method <> 'cash' then coalesce(b.final_fare_paise, b.estimated_fare_paise) else 0 end) as online,
      sum(b.commission_paise) as commission
    from public.bookings b
    where b.status = 'completed' and b.driver_id is not null
      and (p_driver_id is null or b.driver_id = p_driver_id)
    group by b.driver_id
  ),
  paid as (
    select p.driver_id, sum(p.amount_paise) as settled, max(p.created_at) as last_at
    from public.driver_payouts p
    where p_driver_id is null or p.driver_id = p_driver_id
    group by p.driver_id
  )
  select
    coalesce(t.driver_id, p.driver_id),
    coalesce(t.trips_count, 0),
    coalesce(t.gross, 0),
    coalesce(t.cash, 0),
    coalesce(t.online, 0),
    coalesce(t.commission, 0),
    coalesce(t.gross, 0) - coalesce(t.commission, 0),
    coalesce(p.settled, 0),
    coalesce(t.online, 0) - coalesce(t.commission, 0) - coalesce(p.settled, 0),
    p.last_at
  from trips t
  full join paid p on p.driver_id = t.driver_id;
$$;

-- Record a settlement of the driver's whole current balance. p_expected_balance must match, so a
-- double click or a stale screen cannot settle twice; a repeated idempotency key returns the first result.
create or replace function public.driver_payout_settle(
  p_driver_id uuid,
  p_admin_id uuid,
  p_expected_balance integer,
  p_reference text,
  p_idempotency_key text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  existing public.driver_payouts;
  bal bigint;
  new_id uuid;
begin
  perform pg_advisory_xact_lock(hashtext('driver_payout_' || p_driver_id::text));

  select * into existing from public.driver_payouts where idempotency_key = p_idempotency_key;
  if found then
    return jsonb_build_object('result', 'ok', 'payout_id', existing.id, 'amount_paise', existing.amount_paise, 'repeated', true);
  end if;

  select coalesce(balance_paise, 0) into bal from public.driver_balances(p_driver_id);
  bal := coalesce(bal, 0);
  if bal <> p_expected_balance then
    return jsonb_build_object('result', 'balance_changed', 'balance_paise', bal);
  end if;
  if bal = 0 then
    return jsonb_build_object('result', 'nothing_to_settle');
  end if;

  insert into public.driver_payouts (driver_id, amount_paise, balance_before_paise, reference, settled_by, idempotency_key)
  values (p_driver_id, bal, bal, nullif(trim(p_reference), ''), p_admin_id, p_idempotency_key)
  returning id into new_id;

  return jsonb_build_object('result', 'ok', 'payout_id', new_id, 'amount_paise', bal, 'repeated', false);
end;
$$;

revoke all on function public.booking_pay_from_wallet(uuid, uuid) from public, anon, authenticated;
revoke all on function public.booking_refund_to_wallet(uuid) from public, anon, authenticated;
revoke all on function public.driver_balances(uuid) from public, anon, authenticated;
revoke all on function public.driver_payout_settle(uuid, uuid, integer, text, text) from public, anon, authenticated;
grant execute on function public.booking_pay_from_wallet(uuid, uuid) to service_role;
grant execute on function public.booking_refund_to_wallet(uuid) to service_role;
grant execute on function public.driver_balances(uuid) to service_role;
grant execute on function public.driver_payout_settle(uuid, uuid, integer, text, text) to service_role;
