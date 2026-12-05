# candy-collections-census: last 3 runs failed with Helius DAS "HTTP 429: max usage reached"

**Filed by:** rpc-daytime-monitor, 12-04 ~2:06 PM PT · **Priority:** MEDIUM (new; may be a provider quota, which is Trevor's call)

Not in a saturation spell: 0 sessions in IO wait, 1 active, at sweep time.

## 1. [MED · pipeline · upstream quota] Helius DAS answering 429 "max usage reached"
- **Source:** `pipeline_runs` `candy-collections-census`; `rpc_ops_snapshot().pipeline_alerts` row `running_but_not_succeeding` (info).
- **Observed:** runs at 11:57 AM, 12:57 PM and 1:57 PM PT are `ok=false`, `rows_written=0`, and every collection in each run fails with `DAS getAssetsByGroup HTTP 429: max usage reached`. The 10:57 AM PT run failed on a different error (`wallet_moments_cache: canceling statement due to lock timeout`). The last ok run was 9:57 AM PT. Earlier today was clean (ok, 0–22 rows per run).
- **Why it matters beyond this lane:** `getAssetsByGroup` goes through `lib/chains/solana/das.ts` (the `HELIUS_PROXY_URL` proxy). The same module serves `lib/candy/refresh-wallet.ts` (user Candy wallet refresh, `getAssetsByOwner`), `lib/chains/solana/escrow.ts`, `candy-sets.ts` and `app/api/ingest/candy-editions`. If the message is Helius's credit cap, those lanes fail too while it holds. refresh-wallet records a failed owner walk as `walk_error`, so a Candy wallet should show as not refreshed, not as empty. This was read from code; no live user refresh was checked.
- **Not seen:** no other `pipeline_runs` row in 30 h carries "max usage". Candy trust arms are all ok: candy_fmv_stale_hours 0.2, candy_sales_stale_hours 1, candy_ask_book_drop_pct 1.7.
- **Risk read:** "max usage reached" sounds like a plan or credit limit, not a per-second rate limit. Retrying will not clear it. A per-second limit would clear between hourly runs, and three runs an hour apart all failed. This is a guess from the wording; nobody has checked the Helius account.
- **Suggested action:** (a) Trevor checks the Helius dashboard for credit usage and the reset date. Any plan change is spend, so it is his decision. (b) Night pass reads the next census row. If it is still 429, list which DAS callers ran in the last 24 h and how many calls each made, so the credit burn can be traced to a lane before anyone raises the cap. (c) Do not add retries: they burn more credits against the same cap.

## 2. [LOW · instrument] `wallet-backfill-continuation` stalled watch is the wrong instrument
- **Source:** `detect_stalled_pipelines()` / `rpc_ops_snapshot().stalled_pipelines` (severity info): silent 4,361 min against a 4,326 min threshold. The watch was auto-armed 12-01 by `arm_unwatched_pipelines()` from "181 runs / 181 ok in 14 d".
- **Observed:** `app/api/wallet-backfill/route.ts` (~line 700) writes this pipeline row only when a continuation could not be dispatched directly, and the 11-11 change made such rows ok when the resume queue caught them. The row records exceptions. When it is silent, no continuation needed deferring, which is the healthy state. Only one row is still retained (12-01 1:23 PM PT, ok, 0 rows).
- **Suggested action:** park or remove the auto-armed cadence row for `wallet-backfill-continuation` in `pipeline_cadence_watchlist`, with a note that it is an event-only log. Consider excluding exception-only pipelines from `arm_unwatched_pipelines()` so the next sweep does not re-arm it.

## Status of open filings (no new candidate)
- `pack-index-mints` (filing `2026-12-04T1906Z`): still failing every run with `http 530 error code: 1033`. The last ok run was 8:27 AM PT, so it has been failing about 5.5 h; `pipeline_fails_24h` shows 33, all upstream. Per that filing, check whether the endpoint moved only if it is still failing at about 12 h (around 8:30 PM PT).
- `topshot_container_missing_recipe_count` = 2 (Origins Box 8967 / Case 8968): known and handled 12-02 (cannot be seeded yet; the focus steer owns it). Not re-raised.

## ↪ ROUTED 12-04 ~6:00 PM PT

- Item 1 (Helius 429): the census now uses about half the calls (24 h re-walk floor, `c19024c32`) and stops after two refusals in a row (`c1e96b773`; the 5:57 PM PT run asked 2 collections where the run before asked 393). The refusal continues until the account's allowance returns. (a) is item 5 of the queue in `docs/handoff-2026-12-04-overnight-pass.md`; (b) was done in the follow-up filing `2026-12-05T0055Z` and its addendum; (c) no retries were added.
- Item 2 (`wallet-backfill-continuation` watch): ✅ done 12-04 ~5:00 PM PT, row parked (`is_active=false`, kept so it cannot be re-armed). The `arm_unwatched_pipelines()` exclusion for event-only logs was not built: one parked row is the whole population today.

