-- audit_20261211_mfl_age_change_log
--
-- MFL Players age at each season turn (six-week Pro Manager seasons; Season 18 kicked off in early
-- November 2026). RPC prices non-fresh Players with an age multiplier and shows "Age N" on Player
-- pages, both from mfl_player_api — and that table is an UPSERT, so the day every Player turns a
-- year older left no trace: an age read the day before the turn reads identically to one read after.
-- This logs every change of a Player's age as the Chrome reader re-reads it, so the turn becomes a
-- MEASURED date (a day on which many re-read Players are a year older), not a guessed calendar.
--   mfl_player_age_changes   one row per observed change (old/new age, both read times)
--   get_mfl_age_turns(days)  per Pacific day: Players re-read older / younger
-- Nothing reads it yet; once the next turn is seen, ages read before it get flagged stale on the
-- page and left out of the age multiplier (docs/strategy/collections/mfl.md, 12-11 section).
--
-- anon-exec: revoked (mfl_log_player_age_change) — trigger function; service_role only.
-- anon-exec: revoked (get_mfl_age_turns) — service_role only; it reads mfl_player_age_changes, which has no anon policy.
-- Revert: drop trigger mfl_player_api_age_change_trg on public.mfl_player_api;
--         drop function public.mfl_log_player_age_change(); drop function public.get_mfl_age_turns(integer);
--         drop table public.mfl_player_age_changes;

set local lock_timeout = '3s';

create table if not exists public.mfl_player_age_changes (
  player_id bigint not null,
  old_age integer,
  new_age integer not null,
  old_read_at timestamptz,
  new_read_at timestamptz not null,
  logged_at timestamptz not null default now(),
  primary key (player_id, new_read_at)
);
create index if not exists mfl_player_age_changes_read_idx on public.mfl_player_age_changes (new_read_at);
alter table public.mfl_player_age_changes enable row level security;
revoke all on public.mfl_player_age_changes from anon, authenticated;

create or replace function public.mfl_log_player_age_change()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.age is distinct from old.age then
    insert into mfl_player_age_changes (player_id, old_age, new_age, old_read_at, new_read_at)
    values (new.player_id, old.age, new.age, old.read_at, new.read_at)
    on conflict (player_id, new_read_at) do nothing;
  end if;
  return new;
end
$$;

revoke execute on function public.mfl_log_player_age_change() from public, anon, authenticated;
grant execute on function public.mfl_log_player_age_change() to service_role;

create or replace function public.get_mfl_age_turns(p_days integer default 60)
returns table (day date, older integer, younger integer, players integer)
language sql
stable
set search_path = public
as $$
  select (new_read_at at time zone 'America/Los_Angeles')::date,
         count(*) filter (where new_age > coalesce(old_age, new_age))::integer,
         count(*) filter (where new_age < coalesce(old_age, new_age))::integer,
         count(*)::integer
  from mfl_player_age_changes
  where new_read_at >= now() - make_interval(days => greatest(1, least(coalesce(p_days, 60), 365)))
  group by 1
  order by 1
$$;

comment on function public.get_mfl_age_turns(integer) is
  'Per Pacific day, MFL Players whose re-read age (mfl_player_api, Chrome reader) went up / down. A day with many "older" = a season turn.';

revoke execute on function public.get_mfl_age_turns(integer) from public, anon, authenticated;
grant execute on function public.get_mfl_age_turns(integer) to service_role;

drop trigger if exists mfl_player_api_age_change_trg on public.mfl_player_api;
create trigger mfl_player_api_age_change_trg
  after update of age on public.mfl_player_api
  for each row execute function public.mfl_log_player_age_change();
