-- 2026-12-11 (Cowork cloud; Trevor: "further our progress on our NBA Top Shot roadmap … research recent updates").
-- Top Shot Trade-In Auction bid values, reconstructed from Top Shot's published rule (blog / egamers 2026-11-07, 2026-12-01):
-- an edition's bid value is the MEDIAN of its recent sales — the last 30 days, or the last 10 sales if that is more —
-- ignoring sales older than one year, counting only each buyer's latest purchase, and excluding sell-backs (buybacks).
-- Every Moment in the edition shares the value (#1 / jersey / last serial included). An edition with no qualifying sale
-- has NO value and cannot be committed. This is NOT Atlas `averageSalePriceCents` (badge_editions.avg_sale_price):
-- read 2026-12-11 on 120 editions, that field matched the average of the last 10 sales on 79/120 to the cent (93 within
-- 5 %), the median rule on 23/120 (median gap 9.9 %). So the Top Shot This $10-per-pack board keeps ASP, and trade-in
-- AUCTIONS get this table. It is RPC's reconstruction from RPC's sales ledger, labelled as an estimate on every surface.
SET LOCAL lock_timeout = '3s';

CREATE TABLE public.topshot_trade_in_bid_values (
  edition_id     uuid PRIMARY KEY,
  external_id    text NOT NULL,
  bid_value      numeric(12,2),          -- NULL = no qualifying sale: cannot be committed (Top Shot's rule)
  n_sales        integer NOT NULL DEFAULT 0,
  oldest_used_at timestamptz,
  last_sale_at   timestamptz,
  capped         boolean NOT NULL DEFAULT false,  -- the 365-day read hit its 2,000-row cap (very liquid editions)
  computed_at    timestamptz NOT NULL DEFAULT clock_timestamp()
);
COMMENT ON TABLE public.topshot_trade_in_bid_values IS
  'Top Shot Trade-In Auction bid value per edition, reconstructed from Top Shot''s published median rule (12-01-2026): median of sales in the last 30 days or the last 10 (whichever is more), <1 year old, one per buyer (latest), buybacks excluded. NULL bid = no qualifying sale. Writer: refresh_topshot_trade_in_bid_values() (pg_cron rpc-topshot-trade-in-bid-values). audit_20261211.';
CREATE INDEX topshot_trade_in_bid_values_computed_at_idx ON public.topshot_trade_in_bid_values (computed_at);
ALTER TABLE public.topshot_trade_in_bid_values ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.topshot_trade_in_bid_values FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.topshot_trade_in_bid_values TO anon, authenticated;
CREATE POLICY topshot_trade_in_bid_values_read ON public.topshot_trade_in_bid_values FOR SELECT TO anon, authenticated USING (true);

-- One edition's value. Per-edition index probe on (edition_id, sold_at DESC) with run-time partition pruning.
CREATE FUNCTION public._topshot_trade_in_bid_value(p_edition uuid)
RETURNS TABLE (bid_value numeric, n_sales integer, oldest_used_at timestamptz, last_sale_at timestamptz, capped boolean)
LANGUAGE sql STABLE
SET search_path TO 'public', 'pg_temp'
AS $$
  WITH r AS (
    SELECT s.price_usd, s.sold_at, s.buyer_address
      FROM public.sales s
     WHERE s.edition_id = p_edition
       AND s.collection_id = '95f28a17-224a-4025-96ad-adf8a4c63bfd'
       AND s.sold_at > now() - interval '365 days'
       AND s.price_usd > 0
       AND NOT EXISTS (SELECT 1 FROM public.buyback_wallets b
                        WHERE b.collection_id = s.collection_id AND b.wallet_address = s.buyer_address)
     ORDER BY s.sold_at DESC
     LIMIT 2000
  ), d AS (   -- only each buyer's latest purchase counts (a NULL buyer counts as its own buyer)
    SELECT DISTINCT ON (coalesce(r.buyer_address::text, r.sold_at::text || ':' || r.price_usd::text))
           r.price_usd, r.sold_at
      FROM r
     ORDER BY coalesce(r.buyer_address::text, r.sold_at::text || ':' || r.price_usd::text), r.sold_at DESC
  ), o AS (
    SELECT d.price_usd, d.sold_at, row_number() OVER (ORDER BY d.sold_at DESC) AS rn FROM d
  ), w AS (   -- last 30 days, or the last 10 if that is more: the union of the two is exactly the larger set
    SELECT o.price_usd, o.sold_at FROM o WHERE o.sold_at > now() - interval '30 days' OR o.rn <= 10
  )
  SELECT round(percentile_cont(0.5) WITHIN GROUP (ORDER BY w.price_usd)::numeric, 2),
         count(*)::int, min(w.sold_at), max(w.sold_at),
         (SELECT count(*) FROM r) >= 2000
    FROM w;
$$;
REVOKE EXECUTE ON FUNCTION public._topshot_trade_in_bid_value(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public._topshot_trade_in_bid_value(uuid) TO postgres, service_role;
-- anon-exec: revoked (_topshot_trade_in_bid_value) — internal helper of the refresher; service_role/postgres only.

-- Writer. Order: (1) editions with a sale ingested after their row was computed, (2) editions never computed,
-- (3) rows older than 20 h whose last sale is within a year (the 30-day window and 1-year cutoff age them).
-- Bounded by p_budget editions and p_seconds wall time; stamps clock_timestamp() (stalest-first rotation rule).
CREATE FUNCTION public.refresh_topshot_trade_in_bid_values(p_budget integer DEFAULT 400, p_seconds integer DEFAULT 40)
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
    SELECT c.id, min(c.kind) AS kind, e.external_id::text AS ext
      FROM cand c
      JOIN public.editions e ON e.id = c.id
     WHERE e.collection_id = '95f28a17-224a-4025-96ad-adf8a4c63bfd'
       AND e.external_id ~ '^[0-9]+:[0-9]+(::[0-9]+)?$'
     GROUP BY c.id, e.external_id
     ORDER BY min(c.kind), c.id
     LIMIT greatest(p_budget, 1)
  LOOP
    EXIT WHEN clock_timestamp() - v_t0 > make_interval(secs => p_seconds);
    INSERT INTO public.topshot_trade_in_bid_values AS t
           (edition_id, external_id, bid_value, n_sales, oldest_used_at, last_sale_at, capped, computed_at)
    SELECT r.id, r.ext, v.bid_value, v.n_sales, v.oldest_used_at, v.last_sale_at, coalesce(v.capped, false), clock_timestamp()
      FROM public._topshot_trade_in_bid_value(r.id) v
    ON CONFLICT (edition_id) DO UPDATE
       SET external_id = EXCLUDED.external_id, bid_value = EXCLUDED.bid_value, n_sales = EXCLUDED.n_sales,
           oldest_used_at = EXCLUDED.oldest_used_at, last_sale_at = EXCLUDED.last_sale_at,
           capped = EXCLUDED.capped, computed_at = EXCLUDED.computed_at;
    v_done := v_done + 1;
    IF r.kind = 1 THEN v_dirty := v_dirty + 1; ELSIF r.kind = 2 THEN v_seed := v_seed + 1; ELSE v_stale := v_stale + 1; END IF;
  END LOOP;
  SELECT count(*) INTO v_priced FROM public.topshot_trade_in_bid_values WHERE bid_value IS NOT NULL;
  RETURN jsonb_build_object('ok', true, 'computed', v_done, 'dirty', v_dirty, 'seed', v_seed, 'stale', v_stale,
                            'priced_total', v_priced, 'seconds', round(extract(epoch FROM clock_timestamp() - v_t0)::numeric, 1));
END;
$$;
REVOKE EXECUTE ON FUNCTION public.refresh_topshot_trade_in_bid_values(integer, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.refresh_topshot_trade_in_bid_values(integer, integer) TO postgres, service_role;
-- anon-exec: revoked (refresh_topshot_trade_in_bid_values) — SECDEF writer; postgres/service_role only.

-- Public board: editions with a bid value and a live low ask. bid_to_ask > 1 = the ask is below the trade-in value.
CREATE VIEW public.v_insights_trade_in_bid WITH (security_invoker = on) AS
SELECT e.id AS edition_id,
       e.external_id::text AS external_id,
       e.player_name, e.team_name, e.set_name,
       coalesce(e.subedition_name, 'Standard') AS printing,
       e.tier::text AS tier, e.series, e.circulation_count,
       t.bid_value, t.n_sales AS bid_sales, t.last_sale_at, t.computed_at AS bid_at,
       be.avg_sale_price AS asp,
       be.low_ask,
       CASE WHEN be.low_ask > 0 THEN round(t.bid_value / be.low_ask, 2) END AS bid_to_ask,
       CASE WHEN be.low_ask > 0 THEN round(t.bid_value - be.low_ask, 2) END AS bid_minus_ask
  FROM public.topshot_trade_in_bid_values t
  JOIN public.editions e ON e.id = t.edition_id
  LEFT JOIN public.badge_editions be ON be.collection_id = e.collection_id AND be.external_id = e.external_id::text
 WHERE t.bid_value > 0;
GRANT SELECT ON public.v_insights_trade_in_bid TO anon, authenticated;

-- A wallet's Moments at their trade-in bid value. Moments with no value cannot be committed (Top Shot's rule) and are
-- counted, never valued at $0.
CREATE FUNCTION public.get_topshot_trade_in_bid_wallet(p_wallet text, p_limit integer DEFAULT 50)
RETURNS jsonb
LANGUAGE sql STABLE
SET search_path TO 'public', 'pg_temp'
AS $$
  WITH m AS (
    SELECT w.edition_key, e.id AS edition_id, e.player_name, e.set_name, e.tier::text AS tier, e.series,
           coalesce(e.subedition_name, 'Standard') AS printing, t.bid_value, t.computed_at
      FROM public.wallet_moments_cache w
      LEFT JOIN public.editions e ON e.collection_id = w.collection_id AND e.external_id = w.edition_key
      LEFT JOIN public.topshot_trade_in_bid_values t ON t.edition_id = e.id
     WHERE w.collection_id = '95f28a17-224a-4025-96ad-adf8a4c63bfd'
  -- solana-lower: flow-only (Top Shot wallets are Flow hex addresses; wmc stores them lowercased)
       AND w.wallet_address = lower(p_wallet)
  ), by_ed AS (
    SELECT edition_id, edition_key, player_name, set_name, tier, series, printing, bid_value,
           count(*)::int AS moments, round(coalesce(bid_value, 0) * count(*), 2) AS total
      FROM m GROUP BY edition_id, edition_key, player_name, set_name, tier, series, printing, bid_value
  ), by_tier AS (
    SELECT coalesce(tier, 'UNKNOWN') AS tier, count(*)::int AS moments,
           count(bid_value)::int AS with_value, round(coalesce(sum(bid_value), 0), 2) AS total
      FROM m GROUP BY 1
  )
  SELECT jsonb_build_object(
  -- solana-lower: flow-only (Top Shot wallets are Flow hex addresses; wmc stores them lowercased)
    'wallet', lower(p_wallet),
    'moments', (SELECT count(*) FROM m),
    'moments_with_value', (SELECT count(bid_value) FROM m),
    'moments_not_yet_computed', (SELECT count(*) FROM m WHERE edition_id IS NOT NULL AND computed_at IS NULL),
    'total_bid_value', (SELECT round(coalesce(sum(bid_value), 0), 2) FROM m),
    'oldest_value_at', (SELECT min(computed_at) FROM m),
    'by_tier', coalesce((SELECT jsonb_agg(to_jsonb(b) ORDER BY b.total DESC) FROM by_tier b), '[]'::jsonb),
    'top', coalesce((SELECT jsonb_agg(to_jsonb(x) ORDER BY x.total DESC, x.edition_key)
                       FROM (SELECT * FROM by_ed WHERE bid_value IS NOT NULL ORDER BY total DESC, edition_key
                              LIMIT greatest(1, least(coalesce(p_limit, 50), 200))) x), '[]'::jsonb)
  );
$$;
REVOKE EXECUTE ON FUNCTION public.get_topshot_trade_in_bid_wallet(text, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_topshot_trade_in_bid_wallet(text, integer) TO anon, authenticated, postgres, service_role;
-- anon-exec: granted (get_topshot_trade_in_bid_wallet) — read-only SECURITY INVOKER reader of public tables, same as get_topshot_trade_in_wallet (anon=true, verified 2026-12-11).

-- One-statement command (a `SET …; SELECT …` command can freeze the scheduler; database.md 11-30). As APPLIED this
-- carried a `SET statement_timeout = '90s';` prefix; 20261212005223 re-points job 996 to this exact text.
SELECT cron.schedule('rpc-topshot-trade-in-bid-values', '7-57/10 * * * *',
  $c$SELECT public.log_pipeline_run('topshot-trade-in-bid-values', now(), (x.r->>'computed')::int, (x.r->>'computed')::int, 0, (x.r->>'ok')::boolean, NULL, 'nba_top_shot', NULL, NULL, x.r || jsonb_build_object('via', 'pg_cron')) FROM (SELECT public.refresh_topshot_trade_in_bid_values(400, 45) AS r) x;$c$);
-- Revert: SELECT cron.unschedule('rpc-topshot-trade-in-bid-values'); DROP FUNCTION public.get_topshot_trade_in_bid_wallet(text,integer);
--         DROP VIEW public.v_insights_trade_in_bid; DROP FUNCTION public.refresh_topshot_trade_in_bid_values(integer,integer);
--         DROP FUNCTION public._topshot_trade_in_bid_value(uuid); DROP TABLE public.topshot_trade_in_bid_values;
