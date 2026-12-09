-- Website team list: the people shown on the public /about page, edited by admins in /admin/team.
-- Not booking, wallet or pricing data, so admins write it directly through PostgREST with their own session;
-- RLS (app_private.has_role) is the guard. Anyone may read published rows; the website reads with the publishable key.
-- Photos are not stored yet: the site shows initials.

create table public.team_members (
  id uuid primary key default extensions.gen_random_uuid(),
  name text not null check (char_length(name) between 2 and 80),
  role text not null check (char_length(role) between 2 and 120),
  bio text check (char_length(bio) <= 600),
  sort_order integer not null default 100 check (sort_order between 0 and 10000),
  published boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index team_members_order_idx on public.team_members (sort_order, created_at);

alter table public.team_members enable row level security;

create policy "team_members_select_public" on public.team_members
  for select to anon using (published);
create policy "team_members_select_signed_in" on public.team_members
  for select to authenticated using (published or (select app_private.has_role('admin')));
create policy "team_members_insert_admin" on public.team_members
  for insert to authenticated with check ((select app_private.has_role('admin')));
create policy "team_members_update_admin" on public.team_members
  for update to authenticated
  using ((select app_private.has_role('admin')))
  with check ((select app_private.has_role('admin')));
create policy "team_members_delete_admin" on public.team_members
  for delete to authenticated using ((select app_private.has_role('admin')));

revoke all on public.team_members from anon, authenticated;
grant select on public.team_members to anon;
grant select, delete on public.team_members to authenticated;
-- Column-level writes: ids and timestamps stay server-controlled.
grant insert (name, role, bio, sort_order, published) on public.team_members to authenticated;
grant update (name, role, bio, sort_order, published) on public.team_members to authenticated;

create or replace function app_private.team_members_touch()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;
revoke all on function app_private.team_members_touch() from public, anon, authenticated;

create trigger team_members_touch_updated_at
  before update on public.team_members
  for each row execute function app_private.team_members_touch();
