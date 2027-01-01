-- NFL All Day Trade-in report: a wallet's top sets are counted per edition, then looked up (2026-12-31).
--
-- get_wallet_allday_tc_sections looked up the edition AND its set once per Moment held: 108k to 234k blocks a
-- call on the eight largest wallets, and 3 of the day's 5 calls ran into its 8 s limit. Counting by edition key
-- from an index first: 13k to 20k blocks. 48 wallets compared on production: same answer on 46; the other two
-- hold sets tied on count AND name ("Base" from two series), which had no fixed order. They now go by series.
--
-- anon-exec: unchanged (get_wallet_allday_tc_sections) — CREATE OR REPLACE of an existing fn; ACL is postgres + service_role.
-- Revert: re-apply the CREATE from 20261029030831_audit_20261028_allday_tc_report_sections.sql.
DO $guard$
BEGIN
  IF (SELECT md5(prosrc) FROM pg_proc WHERE oid = 'public.get_wallet_allday_tc_sections(text)'::regprocedure)
     <> '52a3732cc4e278d3197acbbaff89d0d8' THEN
    RAISE EXCEPTION 'get_wallet_allday_tc_sections changed since this was written';
  END IF;
END $guard$;

CREATE OR REPLACE FUNCTION public.get_wallet_allday_tc_sections(p_wallet text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 -- solana-lower: flow-only (every NFL All Day holder is a Flow address; lower() unchanged from 20261029030831)
 SET search_path TO 'public', 'pg_temp'
 SET statement_timeout TO '8s'
AS $function$
DECLARE
  v_wallet text := LOWER(p_wallet);
  v_top_sets jsonb;
  v_acquisitions jsonb;
BEGIN
  -- COUNT PER EDITION, THEN LOOK UP (2026-12-31). The edition and its set were looked up once per Moment held:
  -- 17,842 Moments, 132,621 blocks. A wallet holds a few thousand editions at most, so the Moments are counted
  -- by edition key from an index first. (external_id, collection_id) is unique, so one key is one edition.
  WITH held AS MATERIALIZED (
    SELECT w.edition_key, COUNT(*) AS n
    FROM wallet_moments_cache w
    WHERE w.wallet_address = v_wallet
      AND w.collection_id = 'dee28451-5d62-409e-a1ad-a83f763ac070'
      AND w.edition_key IS NOT NULL
    GROUP BY w.edition_key
  ),
  per_set AS MATERIALIZED (
    SELECT e.set_id, COUNT(*) AS owned_eds, SUM(h.n)::bigint AS total_moments
    FROM held h
    JOIN editions e ON e.external_id::text = h.edition_key
                   AND e.collection_id = 'dee28451-5d62-409e-a1ad-a83f763ac070'
    GROUP BY e.set_id
  ),
  wallet_set_holdings AS (
    SELECT s.id AS set_id, s.name AS set_name, s.series AS series,
      p.owned_eds, p.total_moments
    FROM per_set p
    JOIN sets s ON s.id = p.set_id
    ORDER BY p.total_moments DESC, s.name, s.series, s.id
    LIMIT 5
  ),
  set_totals AS (
    SELECT e.set_id, COUNT(DISTINCT e.id) AS set_total
    FROM editions e
    WHERE e.collection_id = 'dee28451-5d62-409e-a1ad-a83f763ac070'
      AND e.set_id IN (SELECT set_id FROM wallet_set_holdings)
    GROUP BY e.set_id
  )
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'set_name', wsh.set_name,
    'series', wsh.series,
    'series_label', public.series_display_label('dee28451-5d62-409e-a1ad-a83f763ac070'::uuid, wsh.series::int),
    'owned_eds', wsh.owned_eds,
    'set_total_eds', st.set_total,
    'completion_pct', ROUND(100.0 * wsh.owned_eds / NULLIF(st.set_total, 0), 1),
    'total_moments_held', wsh.total_moments
  ) ORDER BY wsh.total_moments DESC, wsh.set_name, wsh.series, wsh.set_id), '[]'::jsonb)
  INTO v_top_sets
  FROM wallet_set_holdings wsh
  LEFT JOIN set_totals st ON st.set_id = wsh.set_id;

  WITH recent AS (
    SELECT s.sold_at, s.price_usd, s.serial_number, e.player_name, e.set_name, e.tier::text AS tier, e.external_id
    FROM sales s
    JOIN editions e ON e.id = s.edition_id
    WHERE s.collection_id = 'dee28451-5d62-409e-a1ad-a83f763ac070'
      AND s.buyer_address = v_wallet
      AND s.sold_at >= NOW() - INTERVAL '90 days'
      AND s.price_usd > 0
    ORDER BY s.sold_at DESC
    LIMIT 10
  )
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'sold_at',     sold_at,
    'price_usd',   ROUND(price_usd, 2),
    'player_name', player_name,
    'set_name',    set_name,
    'tier',        tier,
    'serial',      serial_number,
    'external_id', external_id
  ) ORDER BY sold_at DESC), '[]'::jsonb)
  INTO v_acquisitions FROM recent;

  RETURN jsonb_build_object(
    'wallet',              v_wallet,
    'collection',          'nfl_all_day',
    'top_sets',            v_top_sets,
    'recent_acquisitions', v_acquisitions
  );
END;
$function$;
