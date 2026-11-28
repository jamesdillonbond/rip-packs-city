# panini-sale-feed-status-refresh — statement timeout recurrence (symptom, observed under afternoon-peak IO)

- **Filed:** 2026-11-28 ~2:11 PM PT (rpc-daytime-monitor, Cowork cloud)
- **Severity:** LOW / re-measure
- **Source:** `check_pgcron_recent_failures()` — jobname `rpc-panini-sale-feed-status-refresh`, latest_status `failed`, last_run 2026-11-28 21:53Z (1:53 PM PT), `fails_in_window` 2 / `runs_in_window` 24. `last_fail_message`: `canceling statement due to statement timeout` on `SELECT true, max(s.last_sale_at), count(*), count(*) FILTER (WHERE s.last_sale_usd IS NOT NULL) …` (the `refresh_panini_sale_feed_status()` aggregate). This job is the one that known-issues **#253 closed 2026-11-18** (heap-fetch slowness; the `14 * * * *` → `53 * * * *` move to the quietest minute, ledger). The timeout lands at :53 — i.e. at the already-optimized slot.

- **Positive control / spell read:** `pg_stat_activity` at 22:05Z showed io_wait 22 of 49 active (~45%) — elevated but NOT a majority; `rpc_ops_snapshot()` returned fine and trust 42/42 ok, so this is afternoon-peak load, not a full saturation spell. Both failing runs sit in the noon–evening peak band. **Treat every duration/cost read here as a symptom under load — re-measure in a quiet window before concluding anything (Section 1c).**

- **Risk read:** low and self-healing. The refresh is a status-aggregate over panini sales; a timed-out run keeps the prior `panini_sale_feed_status` and the next tick retries. No trust-health breach (`panini_fmv_stale_hours` 0, `panini_coverage_pct_drop` 5.9 ok). 2/24 only. Blast radius: at worst a one-tick-stale panini sale-feed status; no user-facing gap observed.

- **Possible (weak) correlation to watch, not asserted:** the **panini FULL-every-8h** cadence change shipped today (ledger 11-28 11:36 AM PT) raises panini pricing throughput ~14%. The refresh aggregates panini *sale* rows (not pricing cadence), so the mechanical link is thin — but the night pass should rule it out rather than assume.

- **Suggested action (night pass, quiet window):** re-measure `refresh_panini_sale_feed_status()` runtime + buffers through a function-call copy in a low-IO window (early AM PT). If it still times out uncontended → reopen #253 and apply the next heap-fetch lever (the #253 follow-up named a per-row heap-fetch cause the :53 move did not remove). If it only times out at peak → raise this job's `statement_timeout` cap or move the aggregate behind an incremental/precomputed status rather than a full re-scan. Sense-only this run; no change made.
