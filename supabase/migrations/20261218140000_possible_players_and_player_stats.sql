-- Roster catalog, weekly stat lines, and admin-only edits.

create table public.possible_players (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  team text not null,
  position text not null check (position in ('QB', 'RB', 'WR', 'TE', 'K', 'DEF', 'SB Winner')),
  espn_athlete_id text unique,
  created_at timestamp with time zone default now()
);

create unique index possible_players_identity_idx
  on public.possible_players (lower(name), lower(team), position);

-- One defense row and one Super Bowl row for every playoff team.
insert into public.possible_players (name, team, position)
select lower(team), team, pos
from (
  values
    ('Broncos'),
    ('Patriots'),
    ('Jaguars'),
    ('Steelers'),
    ('Texans'),
    ('Bills'),
    ('Chargers'),
    ('Seahawks'),
    ('Bears'),
    ('Eagles'),
    ('Panthers'),
    ('Rams'),
    ('49ers'),
    ('Packers')
) as teams(team)
cross join (
  values ('DEF'), ('SB Winner')
) as roles(pos);

alter table public.players
  add column if not exists possible_player_id uuid references public.possible_players(id) on delete set null,
  add column if not exists stats jsonb[] default ARRAY[NULL, NULL, NULL, NULL]::jsonb[],
  add column if not exists updated_at timestamp with time zone default now();

alter table public.players
  alter column updated_at set default now();

create unique index players_def_sb_name_position_idx
  on public.players (lower(name), position)
  where position in ('DEF', 'SB Winner');

create or replace function public.set_players_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

create trigger players_set_updated_at
before update on public.players
for each row
execute function public.set_players_updated_at();

-- Commissioner allow list. Create this user in the Supabase Auth dashboard.
create table public.admins (
  email text primary key
);

insert into public.admins (email)
values ('brandonewilson2002@gmail.com');

create or replace function public.is_admin()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.admins
    where lower(email) = lower(coalesce(auth.jwt() ->> 'email', ''))
  );
$$;

revoke all on function public.is_admin() from public;
grant execute on function public.is_admin() to anon, authenticated, service_role;

grant select on public.possible_players to anon, authenticated, service_role;
grant select on public.admins to authenticated, service_role;

alter table public.players enable row level security;
alter table public.fantasy_teams enable row level security;
alter table public.invited_emails enable row level security;
alter table public.possible_players enable row level security;
alter table public.admins enable row level security;

create policy "players are public to read"
  on public.players
  for select
  to anon, authenticated
  using (true);

create policy "anyone can insert players"
  on public.players
  for insert
  to anon, authenticated
  with check (true);

create policy "admins can update players"
  on public.players
  for update
  to authenticated
  using (public.is_admin())
  with check (public.is_admin());

create policy "fantasy teams are public to read"
  on public.fantasy_teams
  for select
  to anon, authenticated
  using (true);

create policy "anyone can insert fantasy teams"
  on public.fantasy_teams
  for insert
  to anon, authenticated
  with check (true);

create policy "admins can update fantasy teams"
  on public.fantasy_teams
  for update
  to authenticated
  using (public.is_admin())
  with check (public.is_admin());

create policy "invites are public to read"
  on public.invited_emails
  for select
  to anon, authenticated
  using (true);

create policy "anyone can mark an invite used"
  on public.invited_emails
  for update
  to anon, authenticated
  using (true)
  with check (true);

create policy "possible players are public to read"
  on public.possible_players
  for select
  to anon, authenticated
  using (true);

create policy "admins can read their own row"
  on public.admins
  for select
  to authenticated
  using (lower(email) = lower(coalesce(auth.jwt() ->> 'email', '')));
