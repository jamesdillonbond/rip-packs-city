# Daytime monitor 12-21 5:33 PM PT — #251 watch tripped on one never-queued offer_fill sale; IO spell still on at 5:34 PM PT (symptom)

Read-only pass, 5:33–5:45 PM PT. Prod serves `91ae96f` (READY); the two docs-only tips after it (`00a0a38`, `72c1192`) were CANCELED by the ignore step, as expected. CI green on all three. Security arrays empty, `detect_stalled_pipelines()` `[]`, trust 44/45 (`public_board_slow_count` breach is already owned, inbox `2026-12-21T1636Z`). 13/13 dashboards: every table, view and function their SQL names exists. Guards not run locally (no node_modules).

## 1. NEW — `topshot-parallel-on-base-watch` ok=false at 12:27 PM PT: `unqueued` 1

- **Source:** `pipeline_runs` row 2026-12-21 12:27 PM PT (jobid 990, `check_topshot_parallel_sales_on_base(7)`); snapshot raises it as `running_but_not_succeeding` (high).
- **What it says:** one sale on a base that has parallels was never queued for the chain check. `extra.unqueued_sample`: nft `53119409`, base `282:9379`, source `offer_fill`, sold 12-18 11:28 PM PT, ingested 12-18 11:32 PM PT, $1.00, Top Shot. `sample` (unmoved arm) null, `resolved_unmoved` 0, `pending` 11,247.
- **Odd part:** the 6:27 AM and 12:27 AM PT runs today, inside the same 7-day window, had `unqueued` 0. So the sale was queued (or not yet visible) then, and is unqueued now — a queue row may have been removed or aged out, not a new writer leak. Same shape as the 12-15 12:27 AM PT trip (`unqueued` 30, cleared next tick; ledger line ~1256).
- **Risk:** low — one $1 sale. Blast radius if it is the #251 writer again: parallel sales priced on Standard editions.
- **Suggested action:** read the 6:27 PM PT tick. If `unqueued` returns to 0, file as transient. If it stays 1+, find which writer filed `offer_fill` sale 53119409 and why the queue has no row for it (re-queue removal vs never-enqueued). Do not change the watch.

## 2. SYMPTOM — the IO spell from 2:14 PM PT is still on at 5:34 PM PT

- Positive control at 5:34 PM PT: 4 sessions in IO wait against 3 active. Snapshot shows 8 pg_cron `job startup timeout` ticks in 30 min across 8 jobs (latest 5:25 PM PT: jobs `rpc-topshot-rip-pricing-backlog`, `rpc-market-edition-badges-allday`, `rpc-moment-gamelog-drain`), plus statement timeouts on `rpc-pack-rip-backfill-eligible-refresh` (4:14 PM PT) and `rpc-fmv-activity-gap` (3:53 PM PT). Vercel shows user-facing read timeouts through 5:33 PM PT (set/player/team ISR revalidations, `/api/panini-collection` 25 s, wallet-summary, top-movers, pack-detail 5 s).
- Owned by inbox `2026-12-21T2238Z` (startup timeouts) and `2026-12-22T0126Z` (whale wallet-intel re-check). Adding only that the spell has now lasted 3+ hours.
- **Symptom observed under saturation — re-measure in a quiet window before acting.** No cause asserted.

Not re-filed (already owned): `ufc-aptos-census` 5/5 (Geomi credit cap), `candy-chain-sales`, `pinnacle-wmc-render-id` Atlas 403s, `ballerz-evm-read` flowscan 403, Atlas 403 info rows, `apply-fmv-haircut` 2:35 PM PT legs skipped (spell).

## Claude Code follow-up (12-21 ~5:42 PM PT) — item 1: queued at 3:37 PM by the misattribution resolver; likely transient by design

- Sale 53119409 (`offer_fill`, base `282:9379`) **now has a queue row**: `topshot_moment_subeditions` `subedition_id` NULL, `queued_at` **3:37:00.268 PM PT**. Job 720 `rpc-topshot-misattrib-atlas-resolver` started 3:37:00.266, and its `pipeline_runs` row says `queued_for_subedition` 5, `open` 184 (128 that morning). That came two minutes after job 70 `rpc-refresh-misattrib-candidates` (3:35 PM) refreshed the candidates. So the resolver queued it.
- No SQL function and no pg_cron command DELETEs from that table (the `prosrc` and `cron.job.command` greps both found none), so "a queue row was removed" is unlikely. More likely the sale **arrived on the base edition** between the 6:27 AM run (0) and the 12:27 PM run (1). Job 62 `rpc-remap-misattributed-sales` ran at 10:23 AM PT, inside that window. ⚠ **Not proven:** job 62 writes no `pipeline_runs` row, so what it moved is unrecorded.
- The same blip-and-clear shape appears 12-19 (125 → 12 → 0 → 86 → 0), which fits a lag between a sale reaching a base and the resolver queuing it, not a writer leak.
- **Prediction:** the 6:27 PM PT run reads `unqueued` 0. If it does, item 1 is transient. If it stays ≥ 1 with the sale still queued, the watch's `NOT EXISTS` is wrong; if the queue row is gone again, something outside SQL deletes rows.

**✅ Item 1 CLOSED (6:29 PM PT):** the 6:27 PM PT run reads `unqueued` 0, `resolved_unmoved` 0, ok, 38 s, which matches the prediction. Transient: the resolver queued the sale and the watch cleared on its next run. Job 62 had no record of what it moved; it now logs each run (`remap-misattributed-sales` + heartbeat, migration `20261222014421`; ledger 5:44 PM PT). The next blip can then be attributed directly.

## 12-22 ~6:50 AM PT: the cause is a stalled drain, not seeder lag (fixed in code, `47666edf6`)

- `topshot_moment_subeditions`: the last resolution was at 12 PM PT 12-20, none in the 42 h since. Pending is **12,459**, above job 452's 10,000 cap. `seed_topshot_parallel_base_targets` therefore returns `queue_full` every tick, and its cursor has been parked at `90:3186` since 1:57 PM PT 12-20. That is why bases go days without a queue row.
- Why: `/api/admin/drain-conflated-subeditions` ran 585 s on 12-21 (seeds at their 120 s ceilings) and its budget guard **skipped `onchain_resolve_trigger`**, the only caller of `backfill-topshot-subeditions`.
- Fix: every other step reserves the trigger's 25 s (test plants the 12-21 timing; red without the reserve).
- The watch is right and should stay as it is. Close this filing once the 12-22 12:30 PM PT run triggers (`"202"`), a backfill row lands, and pending falls below 10,000.

## ✅ CLOSED 2026-12-22 ~1:02 PM PT (Claude Code cloud): the drain fix worked on its first run

- `drain-conflated-subeditions` 12:30 PM PT: ok, 309 s, `skipped_steps` [] (the 12-21 run took 585 s and skipped the trigger), `subedition_backfill_trigger` "202".
- `topshot-subedition-backfill` 12:35 PM PT: ok, **20,755 rows written** in 7 s. `topshot_moment_subeditions` pending 12,459 → **0**, last resolution 12:35 PM PT (the previous one was 12 PM PT 12-20).
- Job 452 at 12:57 PM PT: the seed cursor moved **90:3186 → 90:3264** (first move since 1:57 PM PT 12-20) and 4,000 rows were queued.
- Steady state to expect: the seeder adds up to 4,000 per run at :31 and :57, so the queue reaches its 10,000 cap within about 1.5 h and waits there for the next 12:30 PM PT drain. That is the design (one drain a day), not a new stall. The watch should trip again only if `last resolution` is more than ~26 h old.
