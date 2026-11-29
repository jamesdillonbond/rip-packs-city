-- audit_20261128_allday_pull_sales_naming_daily
-- Makes the 2:55 PM PT one-off (20261128225316) a standing step. An All Day pull that Atlas never
-- named can still be named later, when that NFT id is sold and the sale lands in `sales` with its
-- edition; the sales leg of collect_wallet_pack_pulls is Top Shot only, so nothing re-checked. This
-- names NULL rows only, only where every sale of the id agrees on one All Day edition (control
-- 11-28: 15,082 / 15,082 named All Day pulls with a sale agree). Measured 11-28: 2,455 unnamed rows,
-- ~57k buffers, ~4 s cold. Daily at 20:27 UTC (12:27 PM PST), a free daily slot.
-- `ok` is derived from whether the UPDATE ran; `named` counts rows actually written.
-- Revert: SELECT cron.unschedule('rpc-allday-pull-sales-naming');
--         DELETE FROM pipeline_cadence_watchlist WHERE pipeline = 'allday-pull-sales-naming';
--         DROP FUNCTION public.run_allday_pull_sales_naming();
--   (rows it named: resolved_via = 'sales' on All Day; the 20261128225316 revert clears them too)
CREATE OR REPLACE FUNCTION public.run_allday_pull_sales_naming()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $fn$
DECLARE
  v_ad constant uuid := 'dee28451-5d62-409e-a1ad-a83f763ac070';
  v_n integer;
  v_left integer;
  v_err text;
BEGIN
  BEGIN
    WITH named AS (
      SELECT o.pack_nft_id, o.nft_id, s.edition_id
        FROM public.pack_open_pulls o
        JOIN LATERAL (
          SELECT count(DISTINCT x.edition_id) AS n_ed, min(x.edition_id::text)::uuid AS edition_id
            FROM public.sales x
           WHERE x.collection_id = v_ad AND x.nft_id = o.nft_id AND x.edition_id IS NOT NULL
        ) s ON s.n_ed = 1
        JOIN public.editions e ON e.id = s.edition_id AND e.collection_id = v_ad
       WHERE o.collection_id = v_ad AND o.edition_id IS NULL
    )
    UPDATE public.pack_open_pulls o
       SET edition_id = n.edition_id, resolved_via = 'sales', resolved_at = now()
      FROM named n
     WHERE o.collection_id = v_ad AND o.pack_nft_id = n.pack_nft_id AND o.nft_id = n.nft_id
       AND o.edition_id IS NULL;
    GET DIAGNOSTICS v_n = ROW_COUNT;
    SELECT count(*) INTO v_left FROM public.pack_open_pulls
     WHERE collection_id = v_ad AND edition_id IS NULL;
  EXCEPTION WHEN query_canceled OR OTHERS THEN
    v_err := left(SQLERRM, 300);
    v_n := NULL;
  END;
  PERFORM public.log_pipeline_run('allday-pull-sales-naming', v_err IS NULL,
    jsonb_build_object('named', v_n, 'unnamed_left', v_left, 'error', v_err, 'via', 'pg_cron'));
  RETURN jsonb_build_object('named', v_n, 'unnamed_left', v_left, 'error', v_err);
END
$fn$;
REVOKE ALL ON FUNCTION public.run_allday_pull_sales_naming() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.run_allday_pull_sales_naming() TO service_role;
COMMENT ON FUNCTION public.run_allday_pull_sales_naming() IS
  'Names unnamed All Day pack_open_pulls from recorded sales of the same NFT id (one agreeing edition only). pg_cron rpc-allday-pull-sales-naming, daily (audit_20261128_allday_pull_sales_naming_daily).';

SELECT cron.schedule('rpc-allday-pull-sales-naming', '27 20 * * *', 'SELECT public.run_allday_pull_sales_naming()');

INSERT INTO public.pipeline_cadence_watchlist (pipeline, max_silent_minutes, max_minutes_without_success, severity, notes, is_active)
VALUES ('allday-pull-sales-naming', 1800, 4320, 'info',
        'Added 2026-11-28: run_allday_pull_sales_naming() (pg_cron daily 20:27 UTC) names All Day pack pulls Atlas never named, from later recorded sales. If silent, those pulls stay unnamed on the binder Sold tab; nothing else depends on it.',
        true)
ON CONFLICT (pipeline) DO NOTHING;
