-- audit_20261206_mfl_rating_counts
--
-- get_mfl_rating_rarity counted flow_items on every Player page: measured on prod 12-06 after the
-- catalog filled (421,335 Players), 201 ms and 114,715 buffers a call — the index-only scan it was
-- written for needs a visibility map the day's 60k catalog writes keep stale. A page read must not
-- cost that. The histogram (one row per rating, ~70 rows) is now stored in mfl_rating_counts and
-- rebuilt by mfl_refresh_rating_counts(), which the catalog walk calls after its writes; the
-- reader sums those rows.
--
-- The rebuild writes every rating it counted and zeroes a rating that no longer has a Player; it
-- never truncates first (a reader mid-rebuild sees the old rows, not an empty table).
-- An empty table = not built yet: the reader returns players_read 0 and the page shows no line.
--
-- anon-exec: revoked (mfl_refresh_rating_counts) — service_role only; a writer.
-- anon-exec: revoked (get_mfl_rating_rarity) — service_role only, like every other flow_items reader.
-- Revert: re-apply get_mfl_rating_rarity from 20261206221138; drop function public.mfl_refresh_rating_counts(); drop table public.mfl_rating_counts;

set local lock_timeout = '3s';

create table if not exists public.mfl_rating_counts (
  overall integer primary key,
  players integer not null,
  counted_at timestamptz not null
);
alter table public.mfl_rating_counts enable row level security;
revoke all on public.mfl_rating_counts from anon, authenticated;

create or replace function public.mfl_refresh_rating_counts()
returns jsonb
language plpgsql
security invoker
set search_path = public
set statement_timeout = '90s'
as $$
declare
  v_now timestamptz := now();
  v_ratings integer;
  v_players bigint;
begin
  with c as (
    select f.overall, count(*)::integer as players
    from flow_items f
    where f.collection_id = '46701f87-dc58-4edd-b38a-7b44d7acf6d4' and f.kind = 'player' and f.overall is not null
    group by f.overall
  ), up as (
    insert into mfl_rating_counts (overall, players, counted_at)
    select c.overall, c.players, v_now from c
    on conflict (overall) do update set players = excluded.players, counted_at = excluded.counted_at
    returning players
  )
  select count(*), coalesce(sum(players), 0) into v_ratings, v_players from up;

  -- Only after a count that found Players: a rating nobody holds any more reads 0, not its old count.
  if v_players > 0 then
    update mfl_rating_counts set players = 0, counted_at = v_now where counted_at < v_now and players <> 0;
  end if;

  return jsonb_build_object('ratings', v_ratings, 'players', v_players);
end
$$;

create or replace function public.get_mfl_rating_rarity(p_overall integer)
returns jsonb
language sql
stable
security invoker
set search_path = public
as $$
  select jsonb_build_object(
    'overall', p_overall,
    'players_read', coalesce(sum(c.players), 0),
    'at_or_above', coalesce(sum(c.players) filter (where c.overall >= p_overall), 0),
    'same', coalesce(sum(c.players) filter (where c.overall = p_overall), 0),
    'counted_at', max(c.counted_at))
  from mfl_rating_counts c
$$;

comment on function public.get_mfl_rating_rarity(integer) is
  'MFL Players rated p_overall or higher, and exactly p_overall, among the Players RPC has read from the chain (players_read), from the stored histogram mfl_rating_counts. players_read 0 = histogram not built yet.';

revoke execute on function public.mfl_refresh_rating_counts() from public, anon, authenticated;
grant execute on function public.mfl_refresh_rating_counts() to service_role;
revoke execute on function public.get_mfl_rating_rarity(integer) from public, anon, authenticated;
grant execute on function public.get_mfl_rating_rarity(integer) to service_role;
