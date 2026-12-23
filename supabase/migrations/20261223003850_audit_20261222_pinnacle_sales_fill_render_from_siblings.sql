-- 2026-12-22 ~4:38 PM PT (Claude Code cloud; Trevor: "Keep going").
-- Pinnacle sales without a pin, handoff 2026-12-22 data-quality item 1: name a sale from OUR OWN earlier sale of the
-- same NFT before asking Atlas. A Pin's NFT cannot change which pin it is, so another pinnacle_sales row for the same
-- nft_id that already carries a render_id names this one too.
-- MEASURED 12-22 ~4:35 PM PT: 603 sales with render_id NULL; 108 have a sibling row with a render_id, and all 108 agree
-- on one value (0 disagree). The fill requires that agreement: an NFT whose siblings disagree is left for the chain.
-- Cost: the whole set reads in 3.3k buffers / 27 ms (idx_pinnacle_sales_render_id + idx_pinnacle_sales_nft_id).
-- (The applied text said ~4:46 / ~4:45 PM PT; the clock read 4:38 PM PT. The times above are corrected.)
-- Caller: app/api/cron/pinnacle-wmc-render-id/route.ts, before its mint-index / Atlas lookup. Same security settings
-- as pinnacle_sales_set_render_ids (SECURITY DEFINER, search_path public, pg_temp; service_role only).
-- Fill-only: it never overwrites a render_id, and it stamps last_resolution_attempt_at like the setter does.
-- REVERT: DROP FUNCTION public.pinnacle_sales_fill_render_from_siblings(); (and revert the route commit first).
CREATE FUNCTION public.pinnacle_sales_fill_render_from_siblings()
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE v_count integer;
BEGIN
  WITH u AS (
    SELECT DISTINCT nft_id FROM public.pinnacle_sales
     WHERE render_id IS NULL AND nft_id IS NOT NULL
  ), named AS (
    SELECT s.nft_id, min(s.render_id) AS render_id
      FROM public.pinnacle_sales s
      JOIN u ON u.nft_id = s.nft_id
     WHERE s.render_id IS NOT NULL AND s.render_id <> ''
     GROUP BY s.nft_id
    HAVING count(DISTINCT s.render_id) = 1
  ), upd AS (
    UPDATE public.pinnacle_sales s
       SET render_id = n.render_id,
           last_resolution_attempt_at = now()
      FROM named n
     WHERE s.nft_id = n.nft_id
       AND s.render_id IS NULL
    RETURNING 1
  )
  SELECT count(*) INTO v_count FROM upd;
  RETURN v_count;
END;
$function$;
REVOKE EXECUTE ON FUNCTION public.pinnacle_sales_fill_render_from_siblings() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.pinnacle_sales_fill_render_from_siblings() TO service_role;
