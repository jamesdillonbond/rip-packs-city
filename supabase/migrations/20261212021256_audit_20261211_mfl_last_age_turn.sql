-- audit_20261211_mfl_last_age_turn
--
-- MFL season turn → stale ages (2026-12-11). Players age a year at a season turn (Season 18 began
-- early November; seasons run ~6 weeks, so a turn is due mid-to-late December). mfl_player_api holds
-- the age RPC last read from MFL's API, so after a turn every age read BEFORE it is one season old,
-- and the age multiplier would price those Players as a year younger than they are.
--
-- get_mfl_last_age_turn(p_min_players) returns the moment the most recent turn started: the first
-- OLDER change within two days before (or on) the most recent Pacific day on which at least p_min_players Players were re-read
-- OLDER (mfl_player_age_changes, logged by trigger since 20261212002555). Null = no turn seen since
-- the log began (12-11), which is the truth until one happens; outside a turn, ages do not change.
-- The page then marks an age read before that moment as read before the turn and stops adjusting
-- the price range for it.
--
-- anon-exec: revoked (get_mfl_last_age_turn) — service_role only; it reads mfl_player_age_changes, which has no anon policy.
-- Revert: drop function public.get_mfl_last_age_turn(integer);

create or replace function public.get_mfl_last_age_turn(p_min_players integer default 200)
returns timestamptz
language sql
stable
set search_path = public
as $$
  with d as (
    select (c.new_read_at at time zone 'America/Los_Angeles')::date as day,
           count(*) filter (where c.new_age > c.old_age) as older
    from mfl_player_age_changes c
    group by 1
  )
  , t as (
    select d.day from d where d.older >= greatest(coalesce(p_min_players, 200), 1) order by d.day desc limit 1
  )
  -- A turn trickles in as Players are re-read, so it starts at the first OLDER change in the two
  -- days before the qualifying day as well (an age read after that moment is already post-turn).
  select min(c.new_read_at)
  from mfl_player_age_changes c, t
  where c.new_age > c.old_age
    and (c.new_read_at at time zone 'America/Los_Angeles')::date between t.day - 2 and t.day
$$;

revoke execute on function public.get_mfl_last_age_turn(integer) from public, anon, authenticated;
grant execute on function public.get_mfl_last_age_turn(integer) to service_role;
