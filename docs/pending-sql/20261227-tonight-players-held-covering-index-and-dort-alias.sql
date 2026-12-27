-- NOT APPLIED. Three corrections to 20261227200817 (audit_20261227_tonight_moments_and_followed_new_editions).
-- A first version was sent 2026-12-27 ~12:15 PM PT: a DELETE needs Trevor's yes in the chat, none came in 120 s,
-- and nothing changed. Waiting on his answer.
--
-- 1. COST. `held` did not say `player_name is not null`, so the planner could not use the partial covering index
--    idx_wmc_topshot_fb_wallet_cover. Same 16,313-Moment wallet, 2026-12-27: 14,345 blocks as applied, 1,426 with the
--    line (1,344 player names both ways). First load took 7.8 s against the route's 8 s limit; 0.33 to 0.37 s once in memory.
--    held_total then counts named Moments only, which is what the card can match.
-- 2. SLUG. "nikola-jokic" (canonical) instead of "nikola-joki-". Both pages open.
-- 3. ALIAS. Removes the nba_player_aliases row that migration added by mistake ('luguentzdort' -> the "Lu Dort" row,
--    last synced 2026-05-06). The ESPN feed carries him as "Luguentz Dort" (espn_id 4397020, Atlanta). It changes no
--    answer meanwhile: the readers take the direct name match first.
--
-- Revert: re-run the get_tonight_players_held body in 20261227200817. The alias row should not return.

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
       and w.player_name is not null
     group by w.player_name
  ),
  named as (
    select h.player_name, h.n, normalize_player_name(h.player_name) as norm
      from held h
  ),
  matched as (
    select coalesce(d.id, a.nba_player_id) as pid, m.player_name, m.n
      from named m
      left join nba_players d on d.full_name_normalized = m.norm
      left join nba_player_aliases a on a.alias_normalized = m.norm
  ),
  tonight as (
    select np.id, np.full_name, np.current_team_abbr as team, sum(m.n)::int as moments,
           regexp_replace(lower(btrim(extensions.unaccent((array_agg(m.player_name order by m.n desc, m.player_name))[1]))), '[^a-z0-9]+', '-', 'g') as slug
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
-- anon-exec: unchanged (get_tonight_players_held) - CREATE OR REPLACE of an existing fn; ACL preserved, anon=false read 2026-12-27.

delete from public.nba_player_aliases a
 using public.nba_players np
 where a.alias_normalized = 'luguentzdort'
   and a.nba_player_id = np.id
   and np.full_name_normalized = 'ludort';
