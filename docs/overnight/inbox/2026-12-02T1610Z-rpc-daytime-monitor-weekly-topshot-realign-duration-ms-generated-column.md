# rpc-weekly-topshot-realign — first run FAILED on the GENERATED-column bug (run_weekly_topshot_realign)

- **Filed:** 2026-12-02 ~8:10 AM PT (rpc-daytime-monitor, 16:05Z health sweep)
- **Priority:** HIGH (genuinely-recent pg_cron failure; a known fixable bug class)

## Finding
`check_pgcron_recent_failures()` returns one genuinely-recent failure:

- **jobname:** `rpc-weekly-topshot-realign` (cron `51 12 * * 3`)
- **last_run:** 2026-12-02 12:51:00Z — this is the job's **first-ever run** (created ~12:26 AM PT 12-02, `20261202082545` / corrected `20261202082709`; first run was scheduled Wed 12-02 4:51 AM PST = 12:51Z). It FAILED; `fails_in_window` 1/1.
- **error:** `cannot insert a non-DEFAULT value into column "duration_ms" … Column "duration_ms" is a generated column. CONTEXT: SQL statement "INSERT INTO public.pipeline_runs (pipeline, started_at …"`

This is NOT upstream/saturation. The 16:05Z `rpc_ops_snapshot()` returned fine (no spell); the error is a deterministic logic bug in the wrapper `run_weekly_topshot_realign()`: it writes a value into the GENERATED `duration_ms` column of `pipeline_runs`. This is the **exact twin bug** the ledger records fixing in the sibling functions — `184251` (unsold-tier-comps refresh) and `213338` (unsold-parallel-comps refresh), both noted as "`duration_ms` is GENERATED — the tier-comps twin's bug, copied." The new weekly wrapper was shipped carrying the same uncaught bug.

## Blast radius
- The **weekly miskeyed-subedition realign did not run / did not record success this week.** `remap_topshot_realign_miskeyed_subeditions(8000)` is the correction path that was moved off the daily drain (it sits at the daily 110 s ceiling and only completed on quiet days — ledger 12-02 12:51 AM PT). The daily step is still in the route, so the daily path is the backstop; but the weekly heavy-lap did not land.
- **This is a WEEKLY job (Wed only), so it will not retry for ~7 days.** Left alone, no realign lands until Wed 12-09, and that run fails the same way.
- No row loss from this failure itself — it's a recorded-run abort, not a data mutation gone wrong.

## Suggested action (night pass — do NOT do in the daytime monitor)
1. `CREATE OR REPLACE FUNCTION public.run_weekly_topshot_realign()` removing `duration_ms` from its `INSERT INTO public.pipeline_runs (…)` column list (mirror the fix the twins got in `184251` / `213338`; the generated column populates itself). Keep SECURITY DEFINER + EXECUTE for `cron_heavy` as-is.
2. **Determine whether `remap_topshot_realign_miskeyed_subeditions(8000)` actually executed before the failing log INSERT** (depends on the wrapper's statement order) — if the realign body never ran, one-shot it this week rather than waiting for 12-09: `SET LOCAL ROLE cron_heavy; SELECT public.run_weekly_topshot_realign();` (or a self-unscheduling pg_cron one-shot per the standard recipe).
3. Verify: the next recorded `pipeline_runs` row for `weekly-topshot-realign` is `ok=true` with `duration_ms` populated by the generated column.

## Revert
n/a — this is a sense-only filing; the fix above is a `CREATE OR REPLACE FUNCTION` migration whose revert is re-applying the prior body (which is already broken), so the forward fix is the only sane direction.

## ✅ RESOLVED — 2026-12-02 8:33 PM PT (Claude Code, laptop)
- **Step 1 done** ~8:08 AM PT: `20261202160808` drops `duration_ms` from the wrapper's INSERT, with a pin (`supabase/tests/run_weekly_topshot_realign.sql`) that fails on the old body (ledger 12-02 8:10 AM PT).
- **Step 2 not needed:** the failed call rolled back its 94 s of work, but the daily `drain-conflated-subeditions` run at 12:30 PM PT completed the same step: `realign` = 0 moments / 0 sales / 0 wmc realigned, 16 collisions skipped. A one-shot of the weekly wrapper now would realign nothing.
- **Step 3 still open:** the first `ok=true` `weekly-topshot-realign` row is expected Wed 12-09 4:51 AM PT. The daily step stays in the route until then (ledger 12-02 12:27 AM PT).
