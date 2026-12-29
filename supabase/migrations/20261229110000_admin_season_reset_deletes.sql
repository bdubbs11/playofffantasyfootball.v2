-- Allow the commissioner to clear last season's league data.
-- Live tables still have dashboard "allow all" policies, which would
-- otherwise keep deletes open to anon and non-admin users.

drop policy if exists "allow all fantasy team actions" on public.fantasy_teams;
drop policy if exists "allow all player actions" on public.players;
drop policy if exists "allow all email access" on public.invited_emails;

revoke delete on public.fantasy_teams from anon;
revoke delete on public.players from anon;
revoke delete on public.possible_players from anon;
revoke delete on public.invited_emails from anon;

grant delete on public.fantasy_teams to authenticated;
grant delete on public.players to authenticated;
grant delete on public.possible_players to authenticated;
grant delete on public.invited_emails to authenticated;

drop policy if exists "admins can delete fantasy teams" on public.fantasy_teams;
create policy "admins can delete fantasy teams"
  on public.fantasy_teams
  for delete
  to authenticated
  using (public.is_admin());

drop policy if exists "admins can delete players" on public.players;
create policy "admins can delete players"
  on public.players
  for delete
  to authenticated
  using (public.is_admin());

drop policy if exists "admins can delete possible players" on public.possible_players;
create policy "admins can delete possible players"
  on public.possible_players
  for delete
  to authenticated
  using (public.is_admin());

drop policy if exists "admins can delete invited emails" on public.invited_emails;
create policy "admins can delete invited emails"
  on public.invited_emails
  for delete
  to authenticated
  using (public.is_admin());
