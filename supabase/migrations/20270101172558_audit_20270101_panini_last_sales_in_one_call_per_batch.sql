-- Panini: a card's newest sale is written in one call per batch (2027-01-01).
--
-- /api/cron/panini-ingest sent one UPDATE request per card: 158,584 in 24 hours, the largest caller of this database,
-- about 20 in each of 8,113 runs. 146,250 rewrote a panini_card_serials row; only 9,764 sales were new.
-- panini_apply_last_sales takes the batch in one call and leaves alone a row that already holds the sale. Same rows
-- after: compared in supabase/tests/panini_apply_last_sales.sql with the per-card statement over 400 random cards.
-- The certain saving is the requests. Row writes fall by less than the figures above suggest: the same run has just
-- re-saved the edition's cards, which sets last_sale_preserved_at on a card whose payload has no sale, and that row
-- still needs the write that clears it. `unchanged` in pipeline_runs.extra (sales_unchanged) measures the rest.
-- Revert: revert the route commit FIRST, then DROP FUNCTION public.panini_apply_last_sales(jsonb);
CREATE OR REPLACE FUNCTION public.panini_apply_last_sales(p_sales jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v jsonb;
BEGIN
  -- One batch of a card's newest sale onto its serial row: [{sku, amount_usd, sold_at, guard}]. It UPDATES only: a sale
  -- carries no edition, so a card not read yet is `missed`, never created.
  --   guard = true  the stamp is strict ISO-UTC: never replace a stored sale with an older one (`stale`).
  --   sold_at null  an undated sale: the price is written, the stored date is left.
  -- A row that already holds the sale is left alone (`unchanged`). It still counts as needing the write while
  -- last_sale_preserved_at is set: trg_panini_preserve_sale_fields clears that mark when a real sale is written.
  WITH raw AS (
    SELECT DISTINCT ON (x.sku) x.sku, x.amount_usd, x.sold_at, COALESCE(x.guard, false) AS guard,
           (x.sold_at IS NULL OR pg_input_is_valid(x.sold_at, 'timestamptz')) AS stamp_ok
    FROM jsonb_to_recordset(p_sales) AS x(sku text, amount_usd numeric, sold_at text, guard boolean)
    WHERE x.sku IS NOT NULL AND x.amount_usd IS NOT NULL
    ORDER BY x.sku
  ), i AS MATERIALIZED (
    -- One unreadable stamp must not cost the batch its other sales.
    SELECT r.sku, r.amount_usd, r.guard, CASE WHEN r.stamp_ok THEN r.sold_at::timestamptz END AS sold_at
    FROM raw r WHERE r.stamp_ok
  ), hit AS MATERIALIZED (
    SELECT s.id, i.sku, i.amount_usd, i.sold_at, i.guard,
           (i.guard AND s.last_sale_at > i.sold_at) IS TRUE AS stale,
           (s.last_sale_usd IS DISTINCT FROM i.amount_usd
            OR (i.sold_at IS NOT NULL AND s.last_sale_at IS DISTINCT FROM i.sold_at)
            OR s.last_sale_preserved_at IS NOT NULL) AS differs
    FROM i JOIN panini_card_serials s ON s.sku = i.sku
  ), locked AS MATERIALIZED (
    -- In one order, so two batches holding the same cards wait for each other instead of deadlocking.
    SELECT s.id, h.amount_usd, h.sold_at, h.guard
    FROM hit h JOIN panini_card_serials s ON s.id = h.id
    WHERE h.differs AND NOT h.stale
    ORDER BY s.id
    FOR UPDATE OF s
  ), upd AS (
    UPDATE panini_card_serials s
       SET last_sale_usd = l.amount_usd, last_sale_at = COALESCE(l.sold_at, s.last_sale_at)
      FROM locked l
     WHERE s.id = l.id AND (NOT l.guard OR s.last_sale_at IS NULL OR s.last_sale_at <= l.sold_at)
    RETURNING 1
  )
  SELECT jsonb_build_object(
    'offered',   (SELECT count(*) FROM raw),
    'written',   (SELECT count(*) FROM upd),
    'unchanged', (SELECT count(*) FROM hit WHERE NOT stale AND NOT differs),
    'stale',     (SELECT count(*) FROM hit WHERE stale),
    'missed',    (SELECT count(*) FROM i) - (SELECT count(*) FROM hit),
    'bad_stamp', (SELECT count(*) FROM raw WHERE NOT stamp_ok)
  ) INTO v;
  RETURN v;
END;
$function$;

REVOKE ALL ON FUNCTION public.panini_apply_last_sales(jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.panini_apply_last_sales(jsonb) TO postgres, service_role;
