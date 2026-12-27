-- audit_20261227_tonight_moments_and_followed_new_editions
--
-- Trevor 2026-12-27 12:00 PM PT ("Do it all"), after reading Top Shot's builder page
-- (nbatopshot.com/build): tonight's NBA games beside the Moments a collector holds of players on
-- those teams, and the editions minted lately for the players they follow.
--
-- 1. get_tonight_players_held(wallets, teams): the wallets' NBA Top Shot Moments, grouped by the
--    player, for players whose CURRENT team is one of the teams passed in (nba_players, fed hourly
--    by the ESPN lane), never the team printed on the Moment. Names resolve the way Fast Break
--    resolves them (normalize_player_name keeps "Jr." and "II", so a father's Moments are never
--    counted for his son; then nba_player_aliases). A player the feed has not listed for 45 days is
--    left out: his team is last season's (23 rows, read 2026-12-27).
--    `held_total` = every Top Shot Moment cached for the wallets, so the caller can tell "none of
--    your players play tonight" from "we have not read this wallet yet".
-- 2. get_followed_new_editions(user, days): NBA Top Shot ONLY, on purpose. `editions` carries no
--    release date (first_minted_at is NULL on every row), and created_at is when RPC first saw the
--    edition. On Top Shot that is minutes after it appears in Top Shot's catalogue (read every two
--    hours or so); on Panini and Candy it is a back-catalogue walk (20,120 and 5,763 rows in 30
--    days), where "new" would be false. The newest-series gate keeps a late backfill of an old set
--    from reading as new. Parallels of one play count once.
-- 3. One nba_player_aliases row: Top Shot spells "Luguentz Dort", ESPN "Lu Dort", so his Moments
--    matched nobody (Fast Break included).
--
-- No table or existing function is changed.
-- Revert: drop function public.get_tonight_players_held(text[], text[]);
--         drop function public.get_followed_new_editions(uuid, integer);
--         delete from public.nba_player_aliases where alias_normalized = 'luguentzdort';

create or replace function public.get_tonight_players_held(p_wallets text[], p_teams text[])
returns jsonb
language sql
stable
set search_path to 'pg_catalog', 'public'
as $function$
  with held as (
    select w.player_name, count(*)::int as n
      from wallet_moments_cache w
     where w.wallet_address = any (p_wallets)
       and w.collection_id = '95f28a17-224a-4025-96ad-adf8a4c63bfd'
     group by w.player_name
  ),
  named as (
    select h.player_name, h.n, normalize_player_name(h.player_name) as norm
      from held h where h.player_name is not null
  ),
  matched as (
    select coalesce(d.id, a.nba_player_id) as pid, m.player_name, m.n
      from named m
      left join nba_players d on d.full_name_normalized = m.norm
      left join nba_player_aliases a on a.alias_normalized = m.norm
  ),
  tonight as (
    select np.id, np.full_name, np.current_team_abbr as team, sum(m.n)::int as moments,
           regexp_replace(lower(btrim((array_agg(m.player_name order by m.n desc, m.player_name))[1])), '[^a-z0-9]+', '-', 'g') as slug
      from matched m
      join nba_players np on np.id = m.pid
     where np.current_team_abbr = any (p_teams)
       and np.last_synced_at > now() - interval '45 days'
     group by np.id, np.full_name, np.current_team_abbr
  )
  select jsonb_build_object(
    'held_total', (select coalesce(sum(n), 0)::int from held),
    'players', (select coalesce(jsonb_agg(jsonb_build_object(
        'name', t.full_name, 'team', t.team, 'moments', t.moments, 'slug', t.slug)
        order by t.moments desc, t.full_name), '[]'::jsonb) from tonight t));
$function$;
-- anon-exec: revoked (get_tonight_players_held) - new; only the signed-in /api/profile/tonight route calls it, as service_role.
revoke execute on function public.get_tonight_players_held(text[], text[]) from public, anon, authenticated;
grant execute on function public.get_tonight_players_held(text[], text[]) to service_role;

create or replace function public.get_followed_new_editions(p_user_id uuid, p_days integer default 30)
returns jsonb
language sql
stable
set search_path to 'pg_catalog', 'public'
as $function$
  with follows as (
    select f.player_slug, f.display_name, f.created_at
      from user_favorite_players f
     where f.user_id = p_user_id
       and f.collection_slug in ('', 'nba-top-shot')
  ),
  -- The followed slug is the page's; Top Shot may spell the name another way ("Steph Curry").
  people as (
    select distinct f.player_slug, f.display_name, p.id, p.name
      from follows f
      join players p
        on p.collection_id = '95f28a17-224a-4025-96ad-adf8a4c63bfd'
       and (regexp_replace(lower(btrim(extensions.unaccent(p.name))), '[^a-z0-9]+', '-', 'g') = f.player_slug
            or regexp_replace(lower(btrim(p.name)), '[^a-z0-9]+', '-', 'g') = f.player_slug
            or exists (select 1 from player_name_aliases a where a.player_id = p.id and a.alias_slug = f.player_slug))
  ),
  newest as (
    select max(series) as series from editions where collection_id = '95f28a17-224a-4025-96ad-adf8a4c63bfd'
  ),
  fresh as (
    select pe.player_slug, pe.display_name,
           split_part(e.external_id, '::', 1) as base,
           count(distinct e.id)::int as printings,
           min(e.created_at) as added_at,
           (array_agg(e.set_name order by (e.external_id like '%::%'), e.external_id))[1] as set_name,
           (array_agg(e.tier::text order by (e.external_id like '%::%'), e.external_id))[1] as tier
      from people pe
      join editions e
        on e.collection_id = '95f28a17-224a-4025-96ad-adf8a4c63bfd'
       and (e.player_id = pe.id
            or (e.player_name = pe.name and not edition_player_is_other_person(e.player_id, pe.id)))
     where e.created_at > now() - make_interval(days => least(greatest(coalesce(p_days, 30), 1), 90))
       and e.series = (select series from newest)
       and e.external_id ~ '^[0-9]+:[0-9]+(::[0-9]+)?$'
     group by 1, 2, 3
  )
  select coalesce(jsonb_agg(jsonb_build_object(
      'slug', x.player_slug, 'name', x.display_name, 'editions', x.eds) order by x.newest_at desc, x.player_slug), '[]'::jsonb)
    from (
      select player_slug, display_name, max(added_at) as newest_at,
             jsonb_agg(jsonb_build_object('key', base, 'set_name', set_name, 'tier', tier,
                                          'printings', printings, 'added_at', added_at)
                       order by added_at desc, base) as eds
        from fresh group by 1, 2
    ) x;
$function$;
-- anon-exec: revoked (get_followed_new_editions) - new; only the signed-in /api/players/new-editions route calls it, as service_role.
revoke execute on function public.get_followed_new_editions(uuid, integer) from public, anon, authenticated;
grant execute on function public.get_followed_new_editions(uuid, integer) to service_role;

insert into public.nba_player_aliases (nba_player_id, alias_normalized, source)
select np.id, 'luguentzdort', 'manual'
  from public.nba_players np
 where np.full_name_normalized = 'ludort'
   and not exists (select 1 from public.nba_player_aliases a where a.alias_normalized = 'luguentzdort');
