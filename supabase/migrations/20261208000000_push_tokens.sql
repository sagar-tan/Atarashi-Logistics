-- Expo push tokens for the customer and driver apps.
--
-- * Written only by the API (service key), via POST /v1/push-tokens. Clients have no write grant.
-- * One row per device token. When a phone signs in as someone else, the API reassigns the token.
-- * `app` says which store app the token belongs to. A driver usually also holds the customer role
--   and may have both apps on one phone, so pushes target (user_id, app), never the role.
-- * Push is only a nudge: the apps still poll the API for the booking state.

create table public.push_tokens (
  token text primary key check (token ~ '^Expo(nent)?PushToken\[[^\]]+\]$'),
  user_id uuid not null references auth.users (id) on delete cascade,
  app text not null check (app in ('customer', 'driver')),
  platform text not null check (platform in ('android', 'ios')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index push_tokens_user_app on public.push_tokens (user_id, app);

alter table public.push_tokens enable row level security;

-- A signed-in user may see their own device registrations. Nothing else.
create policy "push_tokens: owner can read"
  on public.push_tokens for select
  to authenticated
  using ((select auth.uid()) = user_id);

revoke insert, update, delete, truncate on public.push_tokens from anon, authenticated;
revoke all on public.push_tokens from anon;
