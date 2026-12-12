-- 2026-12-11 (Top Shot roadmap, trade-in auctions follow-up): the auction bid board gains a LEAGUE column so it can
-- be filtered to WNBA (Vault Pack trade-in auctions, live since 12-02, take WNBA Moments) or NBA. League is computed by
-- the ONE SQL home of the rule, public.topshot_league_for(set_name, team_name) (#219), at WRITE time inside the SECDEF
-- refresh, because anon has no EXECUTE on topshot_league_for and the public view is security_invoker.
-- NULL league = set unknown (never fabricated); the board's league filter simply does not match those rows.
-- anon-exec: unchanged (refresh_topshot_trade_in_bid_values) — CREATE OR REPLACE of an existing fn; ACL preserved, verified anon=false 2026-12-11.
-- Revert: re-apply the function body from 20261212004043; re-create v_insights_trade_in_bid from 20261212002341
--         (DROP VIEW first — a replace cannot drop a column); ALTER TABLE public.topshot_trade_in_bid_values DROP COLUMN league.
SET LOCAL lock_timeout = '3s';

ALTER TABLE public.topshot_trade_in_bid_values ADD COLUMN IF NOT EXISTS league text;

UPDATE public.topshot_trade_in_bid_values t
   SET league = public.topshot_league_for(e.set_name, e.team_name)
  FROM public.editions e
 WHERE e.id = t.edition_id;

CREATE OR REPLACE FUNCTION public.refresh_topshot_trade_in_bid_values(p_budget integer DEFAULT 400, p_seconds integer DEFAULT 40)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  v_t0 timestamptz := clock_timestamp();
  v_done int := 0; v_dirty int := 0; v_seed int := 0; v_stale int := 0; v_priced int := 0;
  r record;
BEGIN
  FOR r IN
    WITH dirty AS (
      SELECT s.edition_id AS id, max(s.ingested_at) AS ing
        FROM public.sales s
       WHERE s.collection_id = '95f28a17-224a-4025-96ad-adf8a4c63bfd'
         AND s.ingested_at > now() - interval '2 hours'
         -- prunes to the live partition: sales_2020..2025 carry no ingested_at index (first tick: 53 s of seq scans)
         AND s.sold_at > now() - interval '30 days'
         AND s.edition_id IS NOT NULL
       GROUP BY 1
    ), cand AS (
      SELECT d.id, 1 AS kind FROM dirty d
       WHERE NOT EXISTS (SELECT 1 FROM public.topshot_trade_in_bid_values t WHERE t.edition_id = d.id AND t.computed_at >= d.ing)
      UNION ALL
      SELECT x.id, 2 FROM (
        SELECT e.id FROM public.editions e
         WHERE e.collection_id = '95f28a17-224a-4025-96ad-adf8a4c63bfd'
           AND e.external_id ~ '^[0-9]+:[0-9]+(::[0-9]+)?$'
           AND NOT EXISTS (SELECT 1 FROM public.topshot_trade_in_bid_values t WHERE t.edition_id = e.id)
         ORDER BY e.id LIMIT greatest(p_budget, 1)) x
      UNION ALL
      SELECT y.edition_id, 3 FROM (
        SELECT t.edition_id FROM public.topshot_trade_in_bid_values t
         WHERE t.computed_at < now() - interval '20 hours'
           AND t.last_sale_at > now() - interval '366 days'
         ORDER BY t.computed_at LIMIT greatest(p_budget, 1)) y
    )
    SELECT c.id, min(c.kind) AS kind, e.external_id::text AS ext, e.set_name AS set_name, e.team_name AS team_name
      FROM cand c
      JOIN public.editions e ON e.id = c.id
     WHERE e.collection_id = '95f28a17-224a-4025-96ad-adf8a4c63bfd'
       AND e.external_id ~ '^[0-9]+:[0-9]+(::[0-9]+)?$'
     GROUP BY c.id, e.external_id, e.set_name, e.team_name
     ORDER BY min(c.kind), c.id
     LIMIT greatest(p_budget, 1)
  LOOP
    EXIT WHEN clock_timestamp() - v_t0 > make_interval(secs => p_seconds);
    INSERT INTO public.topshot_trade_in_bid_values AS t
           (edition_id, external_id, bid_value, n_sales, oldest_used_at, last_sale_at, capped, computed_at, league)
    SELECT r.id, r.ext, v.bid_value, v.n_sales, v.oldest_used_at, v.last_sale_at, coalesce(v.capped, false), clock_timestamp(),
           public.topshot_league_for(r.set_name, r.team_name)
      FROM public._topshot_trade_in_bid_value(r.id) v
    ON CONFLICT (edition_id) DO UPDATE
       SET external_id = EXCLUDED.external_id, bid_value = EXCLUDED.bid_value, n_sales = EXCLUDED.n_sales,
           oldest_used_at = EXCLUDED.oldest_used_at, last_sale_at = EXCLUDED.last_sale_at,
           capped = EXCLUDED.capped, computed_at = EXCLUDED.computed_at, league = EXCLUDED.league;
    v_done := v_done + 1;
    IF r.kind = 1 THEN v_dirty := v_dirty + 1; ELSIF r.kind = 2 THEN v_seed := v_seed + 1; ELSE v_stale := v_stale + 1; END IF;
  END LOOP;
  SELECT count(*) INTO v_priced FROM public.topshot_trade_in_bid_values WHERE bid_value IS NOT NULL;
  RETURN jsonb_build_object('ok', true, 'computed', v_done, 'dirty', v_dirty, 'seed', v_seed, 'stale', v_stale,
                            'priced_total', v_priced, 'seconds', round(extract(epoch FROM clock_timestamp() - v_t0)::numeric, 1));
END;
$$;

CREATE OR REPLACE VIEW public.v_insights_trade_in_bid WITH (security_invoker = on) AS
 SELECT e.id AS edition_id,
    (e.external_id)::text AS external_id,
    e.player_name,
    e.team_name,
    e.set_name,
    COALESCE(e.subedition_name, 'Standard'::text) AS printing,
    (e.tier)::text AS tier,
    e.series,
    e.circulation_count,
    t.bid_value,
    t.n_sales AS bid_sales,
    t.last_sale_at,
    t.computed_at AS bid_at,
    be.avg_sale_price AS asp,
    be.low_ask,
        CASE
            WHEN (be.low_ask > (0)::numeric) THEN round((t.bid_value / be.low_ask), 2)
            ELSE NULL::numeric
        END AS bid_to_ask,
        CASE
            WHEN (be.low_ask > (0)::numeric) THEN round((t.bid_value - be.low_ask), 2)
            ELSE NULL::numeric
        END AS bid_minus_ask,
    t.league
   FROM ((public.topshot_trade_in_bid_values t
     JOIN public.editions e ON ((e.id = t.edition_id)))
     LEFT JOIN public.badge_editions be ON (((be.collection_id = e.collection_id) AND (be.external_id = (e.external_id)::text))))
  WHERE (t.bid_value > (0)::numeric);
