-- audit_20261229_playerless_items_carry_their_own_name — 2026-12-29 6:00 PM PT (Claude Code cloud; Trevor: "Keep going").
--
-- WHY: 12,984 Candy editions (comics, tickets, collectibles) and 36 All Day ones (draft Moments) have no player. The
-- wallet CSV left their name cell empty, and the concierge's "by player" breakdown put them all in one group with no
-- name. One Candy wallet: 176 of 3,852 rows, $1,416 of $4,779, shown as nobody.
-- WHAT: both fall back to the edition's own name (editions.name). Nothing else changes: no filter, count or price.
-- READ BACK on that wallet: 3,676 -> 3,852 named rows; set, serial and price hash of the CSV unchanged; breakdown totals
-- unchanged (3,852 items, 684 priced, $4,779.23) and the nameless group gone.
--
-- PIN: supabase/tests/acquisition_reads_are_collection_scoped.sql (export_wallet_csv, re-pinned to this file).
-- anon-exec: unchanged (export_wallet_csv) — CREATE OR REPLACE of an existing fn, SECURITY INVOKER; ACL preserved (read back: anon true, as before).
-- anon-exec: unchanged (concierge_wallet_breakdown) — CREATE OR REPLACE of an existing fn; ACL preserved (read back: anon false, authenticated false, service_role true).
-- Revert: apply this file again without ", e.name" in the two coalesce() lines.

CREATE OR REPLACE FUNCTION public.export_wallet_csv(p_wallet text)
 RETURNS TABLE(player_name text, set_name text, series text, tier text, serial_number integer, circulation_count integer, fmv numeric, buy_price numeric, acquisition_method text, is_locked boolean)
 LANGUAGE sql
 STABLE
 SET search_path TO 'public', 'pg_temp'
AS $function$
  select
    -- 2026-12-29: an item with no player (a comic, a ticket, a draft Moment) carries its own name.
    coalesce(e.player_name, w.player_name, e.name)       as player_name,
    coalesce(e.set_name, w.set_name)                     as set_name,
    coalesce(w.series_number::text, e.series::text)      as series,
    coalesce(e.tier::text, w.tier)                       as tier,
    w.serial_number                                       as serial_number,
    e.circulation_count                                   as circulation_count,
    coalesce(lf.fmv_usd, w.fmv_usd)                      as fmv,
    ma.buy_price                                          as buy_price,
    ma.acquisition_method                                 as acquisition_method,
    case when w.lock_checked_at is not null then coalesce(w.is_locked, false) end as is_locked
  from wallet_moments_cache w
  left join editions e
    on e.external_id = w.edition_key
   and e.collection_id = w.collection_id
  -- 2026-11-22: the latest price per edition is edition_fmv_current (database.md). The old CTE ran
  -- DISTINCT ON over every fmv_snapshots row (~3.2M) on each call to then join a handful of editions.
  left join edition_fmv_current lf on lf.edition_id = e.id
  left join lateral (
    select ma2.buy_price, ma2.acquisition_method
    from moment_acquisitions ma2
    where ma2.wallet = w.wallet_address
      and ma2.collection_id = w.collection_id
      and ma2.nft_id = w.moment_id
    order by ma2.created_at desc
    limit 1
  ) ma on true
  -- 2026-11-22: lower() only for a hex (0x) address; a Solana address is case-sensitive.
  where w.wallet_address = CASE WHEN p_wallet ~* '^0x' THEN lower(p_wallet) ELSE p_wallet END;
$function$;

CREATE OR REPLACE FUNCTION public.concierge_wallet_breakdown(p_wallet text, p_collection_id uuid DEFAULT '95f28a17-224a-4025-96ad-adf8a4c63bfd'::uuid, p_group_by text DEFAULT NULL::text, p_team text DEFAULT NULL::text, p_player text DEFAULT NULL::text, p_set text DEFAULT NULL::text, p_tier text DEFAULT NULL::text, p_badge text DEFAULT NULL::text, p_limit integer DEFAULT 10)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
 SET statement_timeout TO '15s'
AS $function$
DECLARE
  v_result jsonb;
BEGIN
  IF p_group_by IS NOT NULL AND p_group_by NOT IN ('player','team','set','tier','series') THEN
    RETURN jsonb_build_object('status','error','message','group_by must be one of: player, team, set, tier, series');
  END IF;

  WITH base AS (
    -- 2026-12-29: an item with no player (a comic, a ticket) carries its own name; they all fell in one unnamed group.
    SELECT coalesce(w.player_name, w.character_name, e.name) AS player,
           e.team_name AS team,
           coalesce(w.set_name, w.edition_name) AS set_name,
           w.tier::text AS tier,
           w.series_number::text AS series,
           w.serial_number,
           w.mint_count,
           w.fmv_usd
    FROM wallet_moments_cache w
    LEFT JOIN editions e
      ON e.external_id = w.edition_key AND e.collection_id = w.collection_id
    WHERE w.wallet_address = p_wallet
      AND w.collection_id = p_collection_id
      AND (p_team IS NULL OR e.team_name ILIKE '%' || p_team || '%')
      AND (p_player IS NULL OR w.player_name ILIKE '%' || p_player || '%' OR w.character_name ILIKE '%' || p_player || '%')
      AND (p_set IS NULL OR w.set_name ILIKE '%' || p_set || '%' OR w.edition_name ILIKE '%' || p_set || '%')
      AND (p_tier IS NULL OR w.tier::text ILIKE p_tier)
      AND (p_badge IS NULL OR EXISTS (
            SELECT 1 FROM badge_editions be
            WHERE be.external_id = w.edition_key
              AND be.collection_id = w.collection_id
              AND EXISTS (
                SELECT 1 FROM jsonb_array_elements(
                  coalesce(be.set_play_tags, '[]'::jsonb) || coalesce(be.play_tags, '[]'::jsonb)) tag
                WHERE tag->>'title' ILIKE '%' || p_badge || '%')))
  ),
  totals AS (
    SELECT count(*) AS n, round(coalesce(sum(fmv_usd), 0)::numeric, 2) AS fmv,
           count(fmv_usd) AS priced
    FROM base
  ),
  grouped AS (
    SELECT CASE p_group_by
             WHEN 'player' THEN player
             WHEN 'team'   THEN team
             WHEN 'set'    THEN set_name
             WHEN 'tier'   THEN tier
             WHEN 'series' THEN series
           END AS gkey,
           count(*) AS n,
           round(coalesce(sum(fmv_usd), 0)::numeric, 2) AS fmv
    FROM base
    WHERE p_group_by IS NOT NULL
    GROUP BY 1
    ORDER BY count(*) DESC NULLS LAST
    LIMIT greatest(coalesce(p_limit, 10), 1)
  ),
  top5 AS (
    SELECT player, team, set_name, tier, serial_number, mint_count, fmv_usd
    FROM base
    ORDER BY fmv_usd DESC NULLS LAST
    LIMIT 5
  )
  SELECT jsonb_build_object(
    'status', 'ok',
    'wallet', p_wallet,
    'collection_id', p_collection_id,
    'filters', jsonb_strip_nulls(jsonb_build_object(
      'team', p_team, 'player', p_player, 'set', p_set, 'tier', p_tier, 'badge', p_badge)),
    'total_moments', (SELECT n FROM totals),
    'total_fmv', (SELECT fmv FROM totals),
    'moments_with_fmv', (SELECT priced FROM totals),
    'group_by', p_group_by,
    'groups', CASE WHEN p_group_by IS NULL THEN NULL ELSE (
      SELECT coalesce(jsonb_agg(jsonb_build_object('key', gkey, 'moments', n, 'fmv', fmv) ORDER BY n DESC), '[]'::jsonb)
      FROM grouped) END,
    'top_moments', (
      SELECT coalesce(jsonb_agg(jsonb_build_object(
        'player', player, 'team', team, 'set', set_name, 'tier', tier,
        'serial', serial_number, 'mint_count', mint_count, 'fmv', fmv_usd)
        ORDER BY fmv_usd DESC NULLS LAST), '[]'::jsonb)
      FROM top5)
  ) INTO v_result;

  RETURN v_result;
END
$function$;
