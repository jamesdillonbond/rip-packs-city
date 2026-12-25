-- UFC Strike: the edition page's sale chart (1Y / All) leaves out the one-cent wallet transfers, as sales_market does
-- (20261225020157). A month with nine transfers and one sale drew a median of $0.01. The Recent Sales table still lists
-- them, tagged TRANSFER.
-- anon-exec: unchanged (get_edition_sale_history) — CREATE OR REPLACE of an existing fn; ACL preserved.
-- REVERT: the previous definition is in
-- supabase/migrations/20260926042518_audit_20260925_edition_page_refuses_sales_whose_serial_cannot_exist.sql.
SET LOCAL lock_timeout = '3s';

CREATE OR REPLACE FUNCTION public.get_edition_sale_history(p_collection_id uuid, p_route_slug text, p_days integer DEFAULT NULL::integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_pinnacle_uuid CONSTANT uuid := '7dd9dd11-e8b6-45c4-ac99-71331f959714';
  v_all           boolean := (p_days IS NULL OR p_days <= 0);
  v_days          int := LEAST(GREATEST(COALESCE(p_days, 0), 0), 4000);
  v_cutoff        timestamptz := CASE WHEN v_all THEN '-infinity'::timestamptz
                                      ELSE now() - (v_days || ' days')::interval END;
  v_grain         text := CASE
                            WHEN NOT v_all AND v_days <= 120 THEN 'day'
                            WHEN NOT v_all AND v_days <= 800 THEN 'week'
                            ELSE 'month'
                          END;
  result jsonb;
BEGIN
  IF p_collection_id = v_pinnacle_uuid THEN
    WITH r AS (
      SELECT pc.render_id
      FROM pinnacle_catalog pc
      WHERE pc.render_id = p_route_slug
         OR pc.edition_id = p_route_slug
      ORDER BY (pc.render_id = p_route_slug) DESC,
               pc.fmv_sales_count_30d DESC NULLS LAST,
               pc.total_minted ASC NULLS LAST
      LIMIT 1
    ),
    bucketed AS (
      SELECT
        date_trunc(v_grain, ps.sold_at)::date                                   AS bucket,
        percentile_cont(0.5) WITHIN GROUP (ORDER BY ps.sale_price_usd)::numeric AS median_usd,
        min(ps.sale_price_usd)                                                  AS low_usd,
        max(ps.sale_price_usd)                                                  AS high_usd,
        count(*)::int                                                           AS sales_count,
        v_grain                                                                 AS grain
      FROM r
      JOIN pinnacle_sales ps
        ON ps.render_id = r.render_id
      WHERE ps.sold_at >= v_cutoff
        AND ps.sale_price_usd IS NOT NULL
        AND ps.sale_price_usd > 0
      GROUP BY 1
    )
    SELECT COALESCE(jsonb_agg(to_jsonb(bucketed.*) ORDER BY bucketed.bucket), '[]'::jsonb)
    INTO result
    FROM bucketed;
  ELSE
    WITH ed AS (
      SELECT id, external_id, circulation_count FROM editions
      WHERE collection_id = p_collection_id
        AND (external_id = p_route_slug OR id::text = p_route_slug)
      LIMIT 1
    ),
    bucketed AS (
      SELECT
        date_trunc(v_grain, s.sold_at)::date                                AS bucket,
        percentile_cont(0.5) WITHIN GROUP (ORDER BY s.price_usd)::numeric   AS median_usd,
        min(s.price_usd)                                                    AS low_usd,
        max(s.price_usd)                                                    AS high_usd,
        count(*)::int                                                       AS sales_count,
        v_grain                                                             AS grain
      FROM ed
      JOIN sales s ON s.edition_id = ed.id
      WHERE s.sold_at >= v_cutoff
        AND s.price_usd IS NOT NULL
        AND s.price_usd > 0
        -- 2026-12-24: a UFC Strike Flow sale at $0.05 or less is a wallet transfer (public.sales_market)
        AND NOT (p_collection_id = '9b4824a8-736d-4a96-b450-8dcc0c46b023'::uuid AND s.source IS DISTINCT FROM 'aptos_indexer_v1' AND s.price_usd <= 0.05)
        -- 2026-09-25 (#142): the same impossible-serial refusal as
        -- get_edition_recent_sales (base + parallels ceiling, NULL-escaping).
        AND (s.serial_number IS NULL
             OR ed.circulation_count IS NULL OR ed.circulation_count <= 0
             OR s.serial_number <= ed.circulation_count
             OR s.serial_number <= (
                  SELECT sum(e2.circulation_count) FROM editions e2
                  WHERE e2.collection_id = p_collection_id
                    AND e2.circulation_count > 0
                    AND split_part(e2.external_id, '::', 1) = split_part((SELECT external_id FROM ed), '::', 1)))
      GROUP BY 1
    )
    SELECT COALESCE(jsonb_agg(to_jsonb(bucketed.*) ORDER BY bucketed.bucket), '[]'::jsonb)
    INTO result
    FROM bucketed;
  END IF;

  RETURN result;
END
$function$;
