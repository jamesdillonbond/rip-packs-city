# Overnight pass — Tue 2026-12-08 (~1:00–1:45 AM PT)

**GREEN · 1 shipped (client-error beacon names non-Error rejections) · oldest routed: Helius dashboard read (Trevor, P2) 4 nights.**

⚠ 4 nights: **[P2, Trevor] Read the Helius dashboard** (#267) — Candy `candy-editions-ingest` still answers `DAS … HTTP 429: max usage reached` (2/5 failed over 3 days). Nothing in the repo can end it.

> ⚠ Environment note, scoped to **this cloud session**: no laptop folders were connected (`get_device_info.connectedFolders` = []), so the mount lock (`docs/overnight/.lock`), the mount FREEZE check and the stranded-output sweep were **skipped**. `docs/FREEZE.md` is absent on origin. Push worked from the cloud clone (dry-run exit 0). Trevor's machine and Claude Code push normally — nothing here is a fact about the repo.

## Mode and clock

- Real time from the DB: `now()` 09:02 UTC = **1:02 AM PT**; newest `sales.ingested_at` 4 min earlier. Shell clock agrees (no skew). Genuine overnight run → normal shipping allowed.
- Pacing: last production deploy 11:12 PM PT 12-07 (`69423a7`, READY), > 2 h before this pass. Statement-timeout kills in `pipeline_runs` in the 2 h to 1:05 AM PT: **0**.

## Health (Section 2)

- `rpc_ops_snapshot()` (1:02 AM PT): security invariants / secdef-anon / RLS-off base tables / anon write holes all `[]`. `stalled_pipelines` `[]`. **Trust breaches 0** (12-07 carried one: `topshot_container_missing_recipe_count` 2 → now 0). `trust_precompute_max_age_hours` 5.25 (breach 13).
- `pipeline_alerts`: `candy-editions-ingest` failure_rate medium (Helius 429, item 1 below); `candy-collections-census` info (cleared by the streak split, 39 ok since); two Atlas Cloudflare 403 info rows (normal base rate, both lanes answering 200).
- `pipeline_fails_24h` top: `atlas-pack-sales-ingest` 12/1,438, `refresh_wmc_fmv_changed` 11/289 (statement timeout, last 10:08 PM PT, ok since), `panini-collector-walk` 9/99 (short collections), `lock-check-batch` 4/48 (5:08 PM spell). Nothing silent; every lane above had an ok run after its last failure.
- **Vercel runtime errors (12 h):** 30 groups; almost all timestamps sit in the 5:10–5:40 PM PT spell or 10:00–10:25 PM PT (the hour after the #266 deploy, while the new section cache was cold). One new group is the #266 cache itself: `revalidating cache with key … get_set_activity … statement timeout` (×1, 12:20 AM PT). That is Next logging a failed **background** refresh; the reader got the cached copy, which is the design. Not a regression; noted for the #266 watch.
- **Client-error beacon (24 h): 6 rows.** 5 are `unhandledrejection` on `/nba-top-shot/collection` (one tab, `sid` 6248db1d…, 5:28–9:33 PM PT) whose message is the literal **`[object Object]`** with no stack. The beacon turned a non-Error rejection reason into `String(v)`, so the only client-side instrument recorded the path and nothing else. → **Shipped tonight** (below). The sixth is a Web Locks `Lock broken by another request with the 'steal' option.` on `/nba-top-shot/packs` (12:33 AM PT, one row; supabase-js auth lock, no action).
- **FMV accuracy (R125), Top Shot 7 d:** published ALL n 20,707, median abs err **15.0 %**, within ±25 % **65.5 %**, median_ratio **1.000** (naive last-3 median: 16.0 % / 63.7 %). HIGH within ±25 % 74.4 %. All Day not re-run.
- **Deltas vs 12-07 metrics:** HIGH+MED Top Shot 7,019 → **7,228** (+209), All Day 1,653 → **1,711**, Panini 25,932 → 25,945, Pinnacle 707 → 681, Candy 133 → 148. Editions Panini 62,275 → 62,576, Top Shot 15,648 → 15,655. DB 65,056 → 66,147 MB. `unmapped_sales` open 1,059 → 1,060. Sentinel TS-UUID 48 h 0.

## Post-ship watch (12-07 changes)

| change | read now | verdict |
|---|---|---|
| #266 entity-section last-good cache (`f31a58a`, 9:32 PM PT) | `get_set_activity` "degrading to empty" ×1 after the deploy (10:20 PM, cache cold), one failed background refresh at 12:20 AM served from cache | healthy; keep watching the empty-degrade count fall as the cache warms |
| parallel-on-base watch moved to `27 2,8,14,20` UTC (jobid 990) | first moved tick 6:27 PM PT 12-08 | not due |
| reprice-drifted-rips as `cron_heavy` (jobid 987) | 2 fails in 24 h both before the move | not due for a verdict |
| apply-fmv-haircut | 9/9 legs at 2:35 PM PT (ledger 9:45 PM) | closed |

No auto-revert needed.

## Inbox drained

- `2026-12-08T0106Z` (job 834 `rpc-wmc-player-names-follow-catalog-daily` timeouts climbing) — **partial read toward its close condition** (Claude Code shipped `20261208012657` at 5:27 PM PT 12-07; close = zero job 834 failures 6 PM 12-07 → 6 PM 12-08). Hourly `cron.job_run_details`, 30 h: all 8 failures sit in three hours before the fix (1 AM, 3 AM, 4–5 PM PT 12-07). **6 PM → 1:05 AM PT: 85 runs, 0 failed, p50 13–22 s per hour, max 68.5 s (10 PM).** The 6 AM–3 PM PT runs on 12-07 took 0.3–1.2 s (nothing to do: the filing's unexplained "p50 0 s"). Not closed until 6 PM PT 12-08 — the daytime monitor reads the rest.
- `2026-12-08T0410Z` (parallel-on-base 5:27 PM second timeout) — already acted on by Claude Code 9:05 PM PT 12-07 (moved off 01 UTC). Nothing more.
- `2026-12-08T0310Z` (map reconcile full scan outgrows budget) — corrected by its own author 7:30 PM PT (spell, not growth). Nothing more.
- No filing archived or edited (append-only).

## Shipped

1. **Client-error beacon: a non-Error rejection reason is described, not stringified to `[object Object]`.**
   - `components/telemetry/ClientErrorBeacon.tsx`: new exported `rejectionMessage(reason)` — an object's string `message` if it has one; otherwise its constructor name (when not a bare `Object`) plus a bounded `JSON.stringify` of its own fields; a cycle or `{}` falls back to a fixed sentence. Errors and primitives are unchanged. The page's behaviour is unchanged (the beacon only POSTs to `/api/telemetry`).
   - Tests: two added to `__tests__/component-ClientErrorBeacon.test.tsx` (a plain `{ code: "57014" }` reason must not record `[object Object]` and must carry `57014`; helper cases incl. a cycle and a DOM `Event`). **Planted defect:** restoring the old `onRejection` body fails the first test (1 failed / 11 passed); restored → 12/12.
   - `npm run preflight`: 6 steps, 0 failed (tsc, ci:guards, lint:ratchet 150/150, vitest related, 265 tree-walking guards 3,171 tests, component coverage gate). CI on the previous tip `69423a7` green (33 check runs).
   - **Verified (fresh subagent, PASS):** commit `1f9f8b2`, deploy `dpl_8hgqxAXb571dt6JgNrJFHU7DhnuS` READY and aliased to www; CI 26 passed / 0 failed / 3 skipped (docs-only + a11y, expected). Homepage and `/nba-top-shot/packs` render real DOM, no console errors. A planted `Promise.reject({code:"57014",details:null})` on prod sent one beacon with `metadata.message` = `{"code":"57014","details":null}`. No new Vercel runtime errors in the 30 min after. ⚠ The smoke wrote **2 test `client_error` rows** (path `/nba-top-shot/packs`, HeadlessChrome UA, ~2:00 AM PT 12-08) — not a user failure.
   - **Revert:** `git revert` the commit "telemetry: client-error beacon describes non-Error rejection reasons".
   - **Metric to re-check tomorrow:** `select count(*) from usage_events where feature_name='client_error' and occurred_at > now()-interval '24 hours' and metadata->>'message' = '[object Object]'` → 0 for rows written after the deploy; and the `/nba-top-shot/collection` rejection, if it recurs, now names its object.

## Queued for Trevor / Claude Code

1. **[P2, Trevor, 4 nights] Read the Helius dashboard** — monthly allowance, usage, reset day (#267). `candy-editions-ingest` still 429. Do not add retries or raise budgets.
2. **[watch, 4 nights] From Fri 12-11: the UFC price-withdrawal rule after a full weekly re-price.** Criteria in focus steer 12-04 ~11:00 AM PT. Not due.
3. **[P3, Claude Code, 4 nights] Move a direct-read board to the snapshot ladder when board-census names it.** Standing rule; none named.
4. **[watch, 2 nights] `get_set_activity` timeouts** (#266): now behind the last-good cache; count the "degrading to empty" lines after the cache warms (9 in 12 h, most in the 5 PM spell and the cold hour after the deploy).
5. **[watch, 2 nights] `rpc-topshot-unsold-tier-comps` 5:41 PM PT tick** — act only on 3+ failures in 7 evenings.
6. **[watch, Cowork, 2 nights] First Sunday prune under the Candy proof rule — Sun 12-13 2:20 AM PT.** Not due.
7. **[watch, Cowork, 2 nights] `candy-tier-median-fmv` (job 977).** Two failures in a row worth a filing.
8. **[P3, Claude Code, 1 night] What rejects with a plain object on `/nba-top-shot/collection`?** 5 rows from one tab 12-07 (5:28–9:33 PM PT, inside and after the spell). Tonight's beacon fix makes the next occurrence name it; read it from `usage_events` before guessing.
9. **[watch, 1 night] `topshot-parallel-on-base-watch` at its new 6:27 PM PT tick 12-08..12-10** (exit criteria in the ledger 9:05 PM PT 12-07).
10. **[watch, 2 nights] Night-time IO spells with long `cron_heavy` refreshes** — measure pgss blocks/call for `refresh_panini_sales_analytics` (984) and `refresh_mv_pack_ev_latest` (73) in a quiet window, and whether the 600 s ceiling lets 983/984/985 overlap the hourly wmc autovacuum. Tonight at 1:05 AM PT: 3 active sessions, 2 in IO wait, 0 kills in 2 h — not a spell night so far. The ready-queue's "acted on" hint for this item points at an unrelated 12-07 entry (job 810); it is still open.
11. **[P3, fmv-recalc owner, 2 nights] Candy published price held below the edition's own recent sales** (inbox `2026-12-06T1845Z`): 75 of 227 scored sales, 26.7 % within ±25 % vs 50.7 % for a plain last-7 median. Pricing route logic: not for an unattended pass. (The ready-queue hint pointed at the unsold-tier-comps entry; it is still open.)
12. **[watch, 0 nights] Job 834 close condition** (inbox `2026-12-08T0106Z`): zero failures 6 PM 12-07 → 6 PM 12-08. 85/85 ok to 1:05 AM PT. A timeout in `UPDATE … FROM cand` (not `SELECT array_agg`) means the lever is the budget.

**Closed since the 12-07 handoff (not carried):** pack-index-mints re-check (lane retired, ledger 12-07 8:11 AM PT), apply-fmv-haircut (9/9 legs), Top Shot / All Day HIGH+MED drop (reversed: 7,228 / 1,711).

## Failed / blocked / reverted

None.
