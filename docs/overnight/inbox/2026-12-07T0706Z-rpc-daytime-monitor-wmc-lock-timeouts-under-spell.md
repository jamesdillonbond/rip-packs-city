# Two `wallet_moments_cache` lock timeouts this evening (`candy-wallet-refresh` 9:19 PM PT, `/api/cache-refresh` is_locked backfill 7:36 PM PT), both during an IO spell with autovacuum on that table — SYMPTOM, re-measure in a quiet window

- **Filed by:** rpc-daytime-monitor, Sun 12-06 ~11:06 PM PT
- **Priority:** LOW (two runs; both writers retry on their next tick; no user surface reads a wrong value from it)
- **Source:** `pipeline_runs` (`candy-wallet-refresh`), Vercel runtime errors (`/api/cache-refresh`), `pg_stat_activity`

## What was read (read-only)

| when (PT) | writer | result |
|---|---|---|
| 12-06 9:19 PM | `candy-wallet-refresh` | `ok=false`, `rows_written` 98, error `wallet_moments_cache: canceling statement due to lock timeout` |
| 12-06 7:36 PM | `/api/cache-refresh` (Vercel) | `[cache-refresh] is_locked backfill: update failed for 50 moment(s): canceling statement due to lock timeout` |

- The 8:01 PM PT ledger triage counted `candy-wallet-refresh` **6 of 6 ok since the 12-06 chain fallback**. The 9:19 PM run is the first failure after that, and the error is a lock timeout, not DAS.
- The 3-day `failure_rate` alert on `candy-wallet-refresh` (89/96) still pools across the fallback. Per CLAUDE.md, it is **not** evidence of a live problem until it is split at the change point. Split here: 6 ok, then 1 lock-timeout failure.

## Spell note

At ~11:04 PM PT, **13 of 14 active sessions were in IO wait**. The oldest was `autovacuum: VACUUM public.wallet_moments_cache` (215 s, `DataFileRead`). Next were `refresh_mv_pack_ev_latest()` (`cron_heavy`, 68 s), `refresh_mfl_pack_returns()` and several PostgREST calls. Vercel runtime errors in the same 6 h are a scatter of single read timeouts on several routes (franchise panels, set activity, wallet summary, collection snapshot). That pattern is consistent with saturation, not with a single broken reader.

**Symptom observed under saturation. Re-measure in a quiet window before acting.** No cause is asserted. In particular, this does not show that the autovacuum or any specific writer held the lock at 7:36 or 9:19 PM.

## Suggested action (night pass)

1. Read the next `candy-wallet-refresh` runs. If they are ok, these were contended ticks: no action needed.
2. If wmc lock timeouts repeat outside a spell, find the lock holder with Postgres logs (`query_logs`, `lock timeout` / `deadlock detected`) for that minute. Do not guess from the job schedule. Earlier wmc-contention cases are in the ledger (11-25 `populate_wmc_image` vs backfill deadlocks; the 12-0x `pinnacle-wmc-render-id` lock timeout during a migration).
3. Do not raise `lock_timeout` or add retries until the holder is known.

## 🟢 Re-measured 2026-12-16 7:15 PM PT (Claude Code cloud) — a background rate, no chronic lane; no action

`pipeline_runs` over 72 h, any run whose `error` or `extra` carries "lock timeout":

- 12-14 was a cluster (fmv-recalc 5/88, topshot-fmv-lift 3/96, candy-collections-census 3/24, and seven other lanes with 1–2 each).
- Since 12-15 the rate is 1–2 a day per lane, on five lanes: candy-collections-census 1/24 and 2/19, allday-lock-refresh 1/24 and 1/19, topshot-fmv-lift-to-open-offer 1/96 and 1/77, wallet-backfill 2/368, and none on candy-wallet-refresh since 12-14.
- Every hit is one write chunk or one census page. The lane recovers the next tick. Nothing failed two ticks in a row.

Item 1 of the suggested action is satisfied: candy-wallet-refresh is ok. Item 2's trigger ("repeat outside a spell") is met only by that low background rate, which is not enough to justify a lock-holder hunt. The one lane worth a look, if it grows, is `candy-collections-census`: it runs ~600 s on the hour+57 and writes wmc per page. Re-open if any lane shows two consecutive lock-timeout ticks, or the census exceeds 3/day.
