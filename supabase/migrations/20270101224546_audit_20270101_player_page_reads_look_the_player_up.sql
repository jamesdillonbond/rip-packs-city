-- The player page's recent-games and bio reads scanned the whole player table for one person.
--
-- get_player_recent_games and get_player_bio picked the person with
--   case when p_player_id is not null then pi.player_id = p_player_id else pi.name_slug = any (p_slugs) end
-- and a CASE cannot use an index, so every call read all 2,150 blocks of player_identities (28k rows) for one row.
-- Recent games also joined player_game_stats without its per-athlete index and read a player's whole market-cap
-- history (91 days) to show the day before and after five games. 4,204 blocks a call warm; 195 ms a call on average at
-- the gateway in the 30 minutes to 2:40 PM PT 01-01.
--
-- Now: one arm per key, one index probe per league and athlete, and only the market-cap days that are shown.
-- Same answers: 260 people across the five collections that use these, 0 different from the old bodies, before applying.
--
-- anon-exec: unchanged (get_player_recent_games) — CREATE OR REPLACE of an existing fn; ACL preserved, verified anon=false.
-- anon-exec: unchanged (get_player_bio) — CREATE OR REPLACE of an existing fn; ACL preserved, verified anon=false.
-- Revert: re-apply get_player_recent_games from 20261108213822 and get_player_bio from 20261109001623.

do $guard$
begin
  if (select md5(prosrc) from pg_proc where oid = 'public.get_player_recent_games(text,text[],uuid,integer)'::regprocedure) <> '39730fec87006e150a9e8894906e78ce'
     or (select md5(prosrc) from pg_proc where oid = 'public.get_player_bio(text,text[],uuid)'::regprocedure) <> '468ca65add2a92fcdc27a9d9503a857b' then
    raise exception 'a live body is not the one this migration was written from';
  end if;
end
$guard$;

create or replace function public.get_player_recent_games(p_collection_slug text, p_slugs text[], p_player_id uuid default null, p_limit int default 5)
returns jsonb language sql stable
set search_path = pg_catalog, public
as $$
  with ids as (
    select distinct pi.espn_id,
           case pi.league when 'nfl' then 'football' when 'mlb' then 'baseball' else 'basketball' end as sport
      from public.player_identities pi
      join public.collections c on c.id = pi.collection_id
     where c.slug = p_collection_slug and pi.espn_id is not null
       and pi.player_id = p_player_id
    union
    -- By name only when no player was given. Its own arm: as one CASE the two keys used no index at all.
    select distinct pi.espn_id,
           case pi.league when 'nfl' then 'football' when 'mlb' then 'baseball' else 'basketball' end as sport
      from public.player_identities pi
      join public.collections c on c.id = pi.collection_id
     where c.slug = p_collection_slug and pi.espn_id is not null
       and p_player_id is null and pi.name_slug = any (p_slugs)
    union
    select x.espn_id, 'soccer'
      from public.golazos_espn_crosswalk x
     where p_collection_slug = 'laliga_golazos' and x.espn_id is not null and x.name_slug = any (p_slugs)
    union
    select p.espn_id, p.sport
      from public.panini_espn_crosswalk p
     where p_collection_slug = 'panini_blockchain' and p.espn_id is not null and p.name_slug = any (p_slugs)
    union
    select s.espn_id, s.sport
      from public.espn_search_crosswalk s
     where s.collection_slug = p_collection_slug and s.espn_id is not null and s.name_slug = any (p_slugs)
  ), g as (
    select s.league, s.event_id, s.game_date, s.season,
           max(s.opponent_abbr) as opponent, bool_or(s.is_home) as is_home,
           bool_and(s.did_not_play) as did_not_play, max(s.minutes) as minutes,
           sum(s.fantasy_points) as fantasy_points,
           jsonb_object_agg(case when s.category = '' then 'line' else s.category end, s.stats)
             filter (where s.stats <> '{}'::jsonb) as stats
      from ids
      join public.espn_leagues l on l.sport = ids.sport
      -- OFFSET 0 keeps this one index probe per league and athlete.
      cross join lateral (
        select gs.* from public.player_game_stats gs
         where gs.league = l.league and gs.espn_id = ids.espn_id
        offset 0
      ) s
     where (select count(distinct espn_id) from ids) = 1
     group by s.league, s.event_id, s.game_date, s.season
  ), latest_season as (
    select league, season from g order by game_date desc limit 1
  ), recent as (
    select g.* from g order by g.game_date desc, g.event_id limit greatest(1, least(coalesce(p_limit, 5), 15))
  )
  select jsonb_build_object(
    'linked', (select count(distinct espn_id) from ids),
    'espn_ids', (select coalesce(jsonb_agg(distinct espn_id), '[]'::jsonb) from ids),
    'season_avg_fp', (select round(avg(g.fantasy_points)::numeric, 2) from g join latest_season ls using (league, season)
                       where not g.did_not_play),
    'games_in_season', (select count(*) from g join latest_season ls using (league, season) where not g.did_not_play),
    'first_game_date', (select min(game_date) from g),
    'mcap_now', (select n.mcap_usd
                   from unnest(p_slugs) as k(group_key)
                  cross join lateral (
                    select m.snapshot_date, m.mcap_usd from public.market_cap_daily m
                     where m.collection_slug = p_collection_slug and m.grain = 'player' and m.group_key = k.group_key
                     order by m.snapshot_date desc limit 1) n
                  order by n.snapshot_date desc, k.group_key limit 1),
    'games', coalesce((
      select jsonb_agg(jsonb_build_object(
               'date', r.game_date, 'league', r.league, 'opponent', r.opponent, 'is_home', r.is_home,
               'did_not_play', r.did_not_play, 'minutes', r.minutes, 'fantasy_points', r.fantasy_points,
               'stats', r.stats,
               'mcap_before', b.mcap_usd,
               'mcap_after', a.mcap_usd,
               'held_before', b.collector_held,
               'held_after', a.collector_held)
             order by r.game_date desc, r.event_id)
        from recent r
        -- Only the day before and the day after each shown game, not the player's whole market-cap history.
        left join lateral (
          select m.mcap_usd, m.collector_held from public.market_cap_daily m
           where m.collection_slug = p_collection_slug and m.grain = 'player' and m.group_key = any (p_slugs)
             and m.snapshot_date = r.game_date - 1
           order by m.group_key limit 1) b on true
        left join lateral (
          select m.mcap_usd, m.collector_held from public.market_cap_daily m
           where m.collection_slug = p_collection_slug and m.grain = 'player' and m.group_key = any (p_slugs)
             and m.snapshot_date = r.game_date + 1
           order by m.group_key limit 1) a on true), '[]'::jsonb))
$$;

create or replace function public.get_player_bio(p_collection_slug text, p_slugs text[], p_player_id uuid default null)
returns jsonb language sql stable
set search_path = pg_catalog, public
as $$
  with ids as (
    select distinct l.sport, pi.espn_id
      from public.player_identities pi
      join public.collections c on c.id = pi.collection_id
      join public.espn_leagues l on l.league = coalesce(pi.espn_league, pi.league)
     where c.slug = p_collection_slug and pi.espn_id is not null
       and pi.player_id = p_player_id
    union
    -- By name only when no player was given. Its own arm: as one CASE the two keys used no index at all.
    select distinct l.sport, pi.espn_id
      from public.player_identities pi
      join public.collections c on c.id = pi.collection_id
      join public.espn_leagues l on l.league = coalesce(pi.espn_league, pi.league)
     where c.slug = p_collection_slug and pi.espn_id is not null
       and p_player_id is null and pi.name_slug = any (p_slugs)
    union
    select 'soccer', x.espn_id
      from public.golazos_espn_crosswalk x
     where p_collection_slug = 'laliga_golazos' and x.espn_id is not null and x.name_slug = any (p_slugs)
    union
    select p.sport, p.espn_id
      from public.panini_espn_crosswalk p
     where p_collection_slug = 'panini_blockchain' and p.espn_id is not null and p.name_slug = any (p_slugs)
    union
    select s.sport, s.espn_id
      from public.espn_search_crosswalk s
     where s.collection_slug = p_collection_slug and s.espn_id is not null and s.name_slug = any (p_slugs)
  ), one as (
    select b.*, col.name as college_name
      from public.espn_athlete_bio b
      join ids on ids.sport = b.sport and ids.espn_id = b.espn_id
      left join public.espn_colleges col on col.college_id = b.college_id and col.status = 'ok'
     where (select count(*) from ids) = 1 and b.status in ('ok', 'no_dob') and b.fields_version >= 2
  ), onchain as (
    select e.player_birthdate as dob, e.player_birthplace as place, count(*) as n
      from public.editions e
      join public.collections c on c.id = e.collection_id and c.slug = 'nba_top_shot'
     where p_collection_slug = 'nba_top_shot' and p_player_id is not null and e.player_id = p_player_id
       and (e.player_birthdate is not null or e.player_birthplace is not null)
     group by 1, 2
     order by n desc
     limit 1
  ), nflverse as (
    select pi.birth_date
      from public.player_identities pi
      join public.collections c on c.id = pi.collection_id
     where p_collection_slug = 'nfl_all_day' and p_player_id is not null and pi.player_id = p_player_id
       and pi.birth_date is not null
     limit 1
  ), official as (
    -- One name slug behind the request, and every official row for it states the SAME date of birth
    -- (or none): then the row with a birthplace is shown (LALIGA has Zidane's DOB but no place; Real
    -- Madrid's page has both). Official rows that disagree publish nothing.
    select o.*
      from public.player_official_bio o
     where o.collection_slug = p_collection_slug and o.name_slug = any (p_slugs)
       and (select count(distinct o2.name_slug) from public.player_official_bio o2
             where o2.collection_slug = p_collection_slug and o2.name_slug = any (p_slugs)) = 1
       and (select count(distinct o2.date_of_birth) from public.player_official_bio o2
             where o2.collection_slug = p_collection_slug and o2.name_slug = any (p_slugs)) <= 1
     order by (o.birth_place is null), (o.source <> 'laliga.com'), o.source
     limit 1
  )
  select jsonb_build_object(
    'linked', (select count(*) from ids),
    'espn', (select jsonb_build_object('espn_id', espn_id, 'date_of_birth', date_of_birth, 'birth_city', birth_city,
                                       'birth_state', birth_state, 'birth_country', birth_country, 'citizenship', citizenship,
                                       'college', college_name, 'college_id', college_id, 'fetched_at', fetched_at)
               from one),
    'onchain', (select jsonb_build_object('date_of_birth', dob, 'birthplace', place) from onchain),
    'nflverse_date_of_birth', (select birth_date from nflverse),
    'official', (select jsonb_build_object('source', source, 'url', source_url, 'date_of_birth', date_of_birth,
                                           'birth_place', birth_place, 'college', college,
                                           'verified_by', verified_by, 'fetched_at', fetched_at)
                   from official))
$$;
