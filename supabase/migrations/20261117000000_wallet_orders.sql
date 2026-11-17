-- Wallet top-up orders (Razorpay). Written by the API with the service key only; customers may read their own.
-- NOT YET APPLIED to any remote project: review, then apply with `supabase db push` or the dashboard.
--
-- Ledger sign convention (documented here because wallet_ledger.amount_paise is a signed integer):
-- credits / refunds / settlements are positive, debits are stored as NEGATIVE amounts, so a balance is SUM(amount_paise).

create table public.wallet_orders (
  id text primary key, -- Razorpay order id (order_xxx)
  user_id uuid not null references public.profiles(id),
  amount_paise integer not null check (amount_paise > 0),
  currency text not null default 'INR' check (currency = 'INR'),
  status text not null default 'created' check (status in ('created', 'paid')),
  payment_id text unique, -- Razorpay payment id that settled the order
  created_at timestamptz not null default now(),
  paid_at timestamptz
);

create index wallet_orders_user_id_idx on public.wallet_orders (user_id);
create index if not exists wallet_ledger_user_id_idx on public.wallet_ledger (user_id);

alter table public.wallet_orders enable row level security;

create policy "wallet_orders_select_owner" on public.wallet_orders
  for select to authenticated
  using ((select auth.uid()) = user_id);

-- No insert/update/delete grants: orders are created and settled by apps/api (service key) only.
grant select on public.wallet_orders to authenticated;
