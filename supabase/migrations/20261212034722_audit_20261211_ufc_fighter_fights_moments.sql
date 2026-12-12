-- audit_20261211: get_ufc_fighter_fights v2 — each listed fight links to the fighter's UFC Strike Moment from that
-- fight (moment_edition_key / moment_set_name, by event and opponent), and `fights_with_moments` counts how many of
-- the fighter's UFC bouts have one, and `moment_fights` lists those bouts (newest first, ≤ 20) with the Moment. The fighter's Moment fights are now read once (they also anchor the ESPN
-- athlete, as before). Everything else is 20261212024424 (live prosrc md5 98332f2fc55028cfa81cc4626eef42c1
-- re-read immediately before this replace).
--
-- anon-exec: unchanged (get_ufc_fighter_fights) — CREATE OR REPLACE of an existing fn; ACL preserved (service_role only).
-- Revert: re-apply 20261212024424's function body.

create or replace function public.get_ufc_fighter_fights(p_player_id uuid, p_limit int default 5)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
-- UFC Strike fighter page "UFC Fights" (audit_20261211). Reads ESPN's UFC scoreboard lane (espn_mma_fight_sides).
-- A NAME IS NOT A PERSON: the ESPN athlete is anchored on the fighter's own editions first (each edition's
-- fight, via get_ufc_moment_fight, names an event and an opponent: the side in that event facing that
-- opponent is this fighter); only when no edition places a fight does a name key decide, and then only when
-- exactly one ESPN athlete carries it. Two candidates -> status 'ambiguous', no fights (never a guess).
-- THE LANE IS ADD-ONLY: a bout dropped or rebooked keeps its old row (Adesanya vs Magomedov stayed beside
-- the Kopylov bout he fought). Only rows from the event's latest pass (refreshed_at >= its max - 1 h) count,
-- one row per competition.
declare
  v_coll   uuid := '9b4824a8-736d-4a96-b450-8dcc0c46b023';
  v_name   text;
  v_keys   text[];
  v_ids    text[];
  v_ath    text;
  v_res    jsonb;
  v_mom    jsonb;
begin
  select pl.name into v_name from public.players pl where pl.id = p_player_id and pl.collection_id = v_coll;
  if v_name is null then
    return null;
  end if;

  -- the fighter's Moments and the fight each one shows (get_ufc_moment_fight), read ONCE: it anchors the
  -- ESPN athlete below and links each listed fight to a Moment from it (v2)
  select coalesce(jsonb_agg(jsonb_build_object(
           'key', e.external_id, 'set', e.set_name, 'ev', f->>'event_id',
           'opp', public.ufc_name_key(f->>'opponent_name')) order by e.external_id), '[]'::jsonb)
    into v_mom
    from public.editions e
    cross join lateral public.get_ufc_moment_fight(e.id) f
   where e.collection_id = v_coll and e.player_id = p_player_id and f is not null;

  -- 1) anchor on the fighter's editions
  select array_agg(distinct s.athlete_id) into v_ids
    from jsonb_array_elements(v_mom) m
    join public.espn_mma_fight_sides s
      on s.event_id = m->>'ev'
     and public.ufc_name_key(s.opponent_name) = m->>'opp';

  -- 2) else the name key (the player's name and its alias slugs), one athlete only
  if coalesce(array_length(v_ids, 1), 0) = 0 then
    select array_agg(distinct k) into v_keys from (
      select public.ufc_name_key(v_name) k
      union all
      select public.ufc_name_key(a.alias_slug) from public.player_name_aliases a
       where a.player_id = p_player_id and a.collection_id = v_coll) q;
    select array_agg(distinct s.athlete_id) into v_ids
      from public.espn_mma_fight_sides s
     where public.ufc_name_key(s.athlete_name) = any (v_keys);
  end if;

  if coalesce(array_length(v_ids, 1), 0) = 0 then
    return jsonb_build_object('status', 'unmatched');
  elsif array_length(v_ids, 1) > 1 then
    return jsonb_build_object('status', 'ambiguous');
  end if;
  v_ath := v_ids[1];

  with ev as (
    select s.event_id, max(s.refreshed_at) mx from public.espn_mma_fight_sides s
     where s.event_id in (select event_id from public.espn_mma_fight_sides where athlete_id = v_ath)
     group by s.event_id
  ), mine as (
    select distinct on (s.competition_id) s.*
      from public.espn_mma_fight_sides s
      join ev on ev.event_id = s.event_id and s.refreshed_at >= ev.mx - interval '1 hour'
     where s.athlete_id = v_ath
       -- Dana White's Contender Series is a tryout, not a UFC bout: it is not on a fighter's UFC record
       and s.event_name !~* 'contender series'
     order by s.competition_id, s.refreshed_at desc
  ), done as (
    select * from mine where completed
  ), nxt as (
    select * from mine where not completed and event_at > now() - interval '30 hours'
     order by event_at limit 1
  )
  select jsonb_build_object(
    'status', 'ok',
    'athlete_name', (select athlete_name from mine order by event_at desc limit 1),
    'fights', (select count(*) from done),
    'wins', (select count(*) from done where winner is true),
    'losses', (select count(*) from done d where winner is false and exists (
                select 1 from public.espn_mma_fight_sides o
                 where o.competition_id = d.competition_id and o.athlete_id = d.opponent_id and o.winner is true)),
    'first_fight_at', (select min(event_at) from done),
    -- how many of the fighter's UFC bouts have a UFC Strike Moment (v2)
    'fights_with_moments', (select count(*) from done d where exists (
                              select 1 from jsonb_array_elements(v_mom) m
                               where m->>'ev' = d.event_id and m->>'opp' = public.ufc_name_key(d.opponent_name))),
    -- every UFC bout of this fighter that has a UFC Strike Moment, newest first (v2), each with that Moment
    'moment_fights', coalesce((select jsonb_agg(x.o order by x.at desc) from (
        select d.event_at at, jsonb_build_object(
                 'event_name', d.event_name,
                 'event_date', to_char(d.event_at at time zone 'America/New_York', 'YYYY-MM-DD'),
                 'opponent_name', d.opponent_name,
                 'result', case when d.winner is true then 'W'
                                when exists (select 1 from public.espn_mma_fight_sides o
                                              where o.competition_id = d.competition_id and o.athlete_id = d.opponent_id
                                                and o.winner is true) then 'L'
                                else 'D/NC' end,
                 'moment_edition_key', mm.k, 'moment_set_name', mm.st, 'moments', mm.n) o
          from done d
          cross join lateral (select min(m->>'key') k, (array_agg(m->>'set' order by m->>'key'))[1] st, count(*)::int n
                                from jsonb_array_elements(v_mom) m
                               where m->>'ev' = d.event_id and m->>'opp' = public.ufc_name_key(d.opponent_name)) mm
         where mm.n > 0
         order by d.event_at desc
         limit 20) x), '[]'::jsonb),
    'next', (select jsonb_build_object('event_name', event_name, 'event_at', event_at, 'opponent_name', opponent_name,
                                       'weight_class', weight_class, 'rounds', rounds) from nxt),
    'recent', coalesce((select jsonb_agg(jsonb_build_object(
                 'event_name', d.event_name,
                 'event_date', to_char(d.event_at at time zone 'America/New_York', 'YYYY-MM-DD'),
                 'opponent_name', d.opponent_name,
                 'weight_class', d.weight_class,
                 'result', case when d.winner is true then 'W'
                                when exists (select 1 from public.espn_mma_fight_sides o
                                              where o.competition_id = d.competition_id and o.athlete_id = d.opponent_id
                                                and o.winner is true) then 'L'
                                else 'D/NC' end,
                 'end_period', d.end_period, 'end_clock', d.end_clock,
                 'moment_edition_key', (select m->>'key' from jsonb_array_elements(v_mom) m
                                         where m->>'ev' = d.event_id and m->>'opp' = public.ufc_name_key(d.opponent_name)
                                         order by m->>'key' limit 1),
                 'moment_set_name', (select m->>'set' from jsonb_array_elements(v_mom) m
                                      where m->>'ev' = d.event_id and m->>'opp' = public.ufc_name_key(d.opponent_name)
                                      order by m->>'key' limit 1)) order by d.event_at desc)
               from (select * from done order by event_at desc limit greatest(1, least(coalesce(p_limit, 5), 20))) d), '[]'::jsonb)
  ) into v_res;
  return v_res;
end
$$;
