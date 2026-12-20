-- audit_20261220_fill_topshot_pack_slots_from_atlas
--
-- 2026-12-20 ~8:25 AM PT (claude.ai chat, Trevor: "Keep going and working through anything unresolved
-- from this thread"; Forge / Trade Ticket thread of 12-18).
--
-- FOUND: refresh_atlas_pack_ev multiplies per-Moment EV by
-- GREATEST(COALESCE(pack_distributions.metadata->>'number_of_pack_slots', 1), 1). A Top Shot dist that
-- Dapper's distribution index never described has no slots key, so it is priced as a ONE-Moment pack.
--   12-20 8:20 AM PT: of 1,923 Atlas-pool Top Shot dists, 254 have no slots key; for 57 of them Atlas's
--   own counts (sum originalCountsByTier / totalPackCount) say 2-7 Moments per pack -- e.g. Standard
--   Forge 9055 (3; published gross EV $0.43 vs $1.27 from its pool, and $1.35 average over 1,280 opens),
--   Carbon Forge 9051 (3), 2026 NBA Finals Standard 8548 (6), WNBA Rookie Debut Premium 8521 (6.93),
--   Players of the Week 9014 (2), the 2026 Playoffs / Finals / WNBA Trade Ticket packs (3). Their EV and
--   value_ratio were understated by that factor; none could show +EV that it should.
--
-- FIX, without touching the pinned EV function (its body is copied in supabase/tests/refresh_atlas_pack_ev.sql):
-- fill_topshot_pack_slots_from_atlas() writes number_of_pack_slots into pack_distributions.metadata ONLY
-- where the key is missing, from round(sum(original_by_tier) / total_pack_count) of a summary Atlas has
-- read (total_pack_count > 0, ratio >= 1). It never overwrites a key (21 dists whose key disagrees with
-- Atlas are left alone: boxes/cases and parallel-heavy drops need a person). The seeder merges metadata
-- with jsonb_strip_nulls, so a later seed without slots keeps the filled value. Hourly at :23, before the
-- EV job at :25; also called once below.
--
-- WATCH: pipeline_runs 'topshot-pack-slots-from-atlas' extra.filled (57 on the first run, then 0-2 per
-- new drop); pack_table_rows.gross_ev for 9055 ~ $1.27 after the 9:25 AM PT EV tick. FALSIFIER: a filled
-- dist whose new gross EV is far above its observed average pull (pack_observed_values.avg_value_usd).
--
-- anon-exec: revoked (fill_topshot_pack_slots_from_atlas) — new fn; pg_cron (postgres) only.
--
-- Revert: SELECT cron.unschedule('rpc-topshot-pack-slots-from-atlas');
--         UPDATE public.pack_distributions SET metadata = metadata - 'number_of_pack_slots' - 'slots_source'
--          WHERE metadata->>'slots_source' = 'atlas_counts';
--         DROP FUNCTION public.fill_topshot_pack_slots_from_atlas();
--         UPDATE public.pipeline_cadence_watchlist SET is_active = false WHERE pipeline = 'topshot-pack-slots-from-atlas';

CREATE OR REPLACE FUNCTION public.fill_topshot_pack_slots_from_atlas()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
SET statement_timeout TO '30s'
AS $function$
DECLARE
  v_ids   text[];
  v_extra jsonb;
BEGIN
  WITH src AS (
    SELECT a.dist_id,
           round((SELECT sum(v::numeric) FROM jsonb_each_text(a.original_by_tier) t(k, v))
                 / a.total_pack_count)::int AS slots
      FROM public.topshot_atlas_dists a
     WHERE a.summary_fetched_at IS NOT NULL
       AND a.total_pack_count > 0
       AND a.original_by_tier IS NOT NULL
  ), upd AS (
    UPDATE public.pack_distributions pd
       SET metadata = COALESCE(pd.metadata, '{}'::jsonb)
                      || jsonb_build_object('number_of_pack_slots', s.slots, 'slots_source', 'atlas_counts'),
           updated_at = now()
      FROM src s
     WHERE pd.collection_id = '95f28a17-224a-4025-96ad-adf8a4c63bfd'
       AND pd.dist_id = s.dist_id
       AND s.slots >= 1
       AND (pd.metadata IS NULL OR NOT (pd.metadata ? 'number_of_pack_slots'))
    RETURNING pd.dist_id
  )
  SELECT array_agg(u.dist_id ORDER BY u.dist_id) INTO v_ids FROM upd u;

  v_extra := jsonb_build_object('filled', coalesce(cardinality(v_ids), 0),
                                'dist_ids', coalesce(to_jsonb(v_ids), '[]'::jsonb));
  PERFORM public.log_pipeline_run('topshot-pack-slots-from-atlas', true, v_extra);
  RETURN jsonb_build_object('ok', true) || v_extra;
END
$function$;

REVOKE EXECUTE ON FUNCTION public.fill_topshot_pack_slots_from_atlas() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fill_topshot_pack_slots_from_atlas() TO postgres, service_role;

SELECT cron.schedule('rpc-topshot-pack-slots-from-atlas', '23 * * * *',
  $cron$SELECT public.fill_topshot_pack_slots_from_atlas()$cron$);

INSERT INTO public.pipeline_cadence_watchlist (pipeline, max_silent_minutes, severity, notes, is_active, max_minutes_without_success)
VALUES ('topshot-pack-slots-from-atlas', 180, 'info',
        'pg_cron rpc-topshot-pack-slots-from-atlas (23 * * * *) since 2026-12-20. Fills a missing Top Shot pack_distributions.metadata number_of_pack_slots from Atlas counts so refresh_atlas_pack_ev (:25) does not price a multi-Moment pack as one Moment; logs every run. Silence = 3 missed runs.',
        true, 360)
ON CONFLICT (pipeline) DO NOTHING;

SELECT public.fill_topshot_pack_slots_from_atlas();
