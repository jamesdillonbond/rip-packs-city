-- 2026-12-07 (Claude cloud session; Trevor: "Do it all").
--
-- New Vercel cron /api/cron/topshot-container-recipe-seed (hourly :20, vercel.json) seeds drop-day
-- recipes for new Top Shot boxes and cases from Dapper's description (lib/packs/container-recipe-seed.ts),
-- so refresh_container_pack_ev (:28) can price them the same hour. Armed on day one rather than waiting
-- 14 days for arm_unwatched_pipelines(): a seeder that stops is otherwise silent — the trust arm
-- topshot_container_missing_recipe_count would only fire on the NEXT drop.
--   max_silent_minutes 150: two missed hourly ticks plus margin (the sibling topshot-container-pack-ev
--   row uses the same 150 / 300).
--   max_minutes_without_success 300: a run that keeps failing (a read or write error) for 5 h.
-- Data only. Revert: DELETE FROM public.pipeline_cadence_watchlist WHERE pipeline = 'topshot-container-recipe-seed';

INSERT INTO public.pipeline_cadence_watchlist (pipeline, max_silent_minutes, max_minutes_without_success, severity, notes, is_active)
VALUES (
  'topshot-container-recipe-seed',
  150,
  300,
  'info',
  'Vercel cron /api/cron/topshot-container-recipe-seed (:20 hourly): drop-day pack_container_recipes for new Top Shot boxes/cases from Dapper''s description, seeded only when every pack resolves to one pack of the same drop and pack + Moment totals reconcile; skips carry their reason in extra.skipped. 2026-12-07. Silence: new boxes/cases go unpriced until someone runs docs/runbooks/topshot-box-case-drop-day.md by hand.',
  true
)
ON CONFLICT (pipeline) DO NOTHING;
