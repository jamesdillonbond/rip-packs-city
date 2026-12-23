# `rpc-topshot-map-atlas-reconcile` (job 818): a daily full scan of 2.45M Atlas events that finds 0–2 rows, now at its 300 s wall

**Filed:** 2026-12-07 7:10 PM PT, Claude Code (local, attended). Source: RPC Sentinel 6:04 PM PT CRITICAL "Pipeline Success Coverage" (`topshot-map-atlas-reconcile` 0/1 ok, statement timeout).

## Measured

- Job 818 runs `SET statement_timeout = '300s'; SELECT public.reconcile_topshot_map_with_atlas(500)` daily at 4:47 AM PT, as postgres.
- Durations 11-29 → 12-07: 86, 82, 93, 102, 114, 112, 96, **176**, **300 (timeout)**. The trend rose before 12-07's overnight IO spell, so this is not only the spell.
- The candidate step aggregates **every** Top Shot row of `topshot_atlas_market_events` (`GROUP BY nft_id … HAVING count(DISTINCT (set_id_onchain, play_id_onchain)) = 1`) and then joins `topshot_moment_subeditions`. The table holds ~2.45M rows and 1.6 GB, and grows every day.
- Yield: 12-05 found 2 and repointed 2; 12-06 found 0; 12-07 timed out. The pass is a whole-table scan to find almost nothing.
- Failure is harmless as written. The candidate insert and apply run inside one `BEGIN … EXCEPTION` block, so a timeout writes nothing and logs `ok=false`. There is no cursor to strand.

## Not done tonight (and why)

- **No `cron_heavy` move.** That would buy time but keep a full daily scan that grows without bound, the class CLAUDE.md calls "size the MARGINAL set".
- **No body change.** The candidate rule depends on an nft's whole event history (exactly one distinct set/play) and on `topshot_moment_subeditions`, which changes independently. Making it incremental needs a decision about which side triggers a re-check.

## Suggested (night pass or an attended session)

1. Make the candidate set incremental. Re-check only nft_ids whose Atlas events arrived since the last clean run (`last_seen_at`/`first_seen_at`, with a stored cursor), plus nft_ids whose `topshot_moment_subeditions` row changed since then. Run a full sweep weekly, not daily.
2. If (1) waits, move job 818 to `cron_heavy` (600 s), as was done for jobs 828→986 and 810→987 today. Both need only EXECUTE if the function is SECURITY DEFINER; check `prosecdef` first. 810 was not, and 20261208030324 shows the ALTER.
3. The next run is 12-08 4:47 AM PT. A second timeout makes this a standing CRITICAL on the sentinel until fixed.

## ↳ 2026-12-07 7:31 PM PT — Claude Code: correction, it fits outside the overnight spell

- A one-shot pg_cron job as postgres (the production caller, `SET statement_timeout = '600s'`, same call) ran at **7:25 PM PT: 58 s, ok, 12 candidates, 12 map rows repointed.** That probe (job 989) has been unscheduled.
- So "outgrows its budget" above is **too strong**. The 176 s (12-06) and 300 s (12-07) readings come from the **4:47 AM slot, which sits in the overnight IO spell**; the same scan takes 58 s on a quiet evening. The full-scan design point still stands: it reads all events every day, and its yield was 12 rows tonight and 0–2 on recent days.
- **Revised suggestion:** move the slot out of the spell, or give it `cron_heavy`, before redesigning anything. If 12-08 4:47 AM succeeds, close this. If it times out again, the slot is the cause and the fix is a schedule change (read `cron.job_run_details` for the spell's edges first).

## ✅ RESOLVED (the slot) — 2026-12-10 6:05 PM PT (Cowork cloud)

- The spell's edges are measured now. The 4:47 AM PT slot sat two minutes after the first cohort of the morning `seed-wallet-refresh` pass (cohorts at 4:45, 4:59, 5:13, 5:27 AM PT; inbox `2026-12-11T0106Z`, answer section; `docs/reference/cron-and-schedulers.md`, last section).
- Job 818 now runs at **6:48 AM PT** (`48 14 * * *`, migration `20261211020530`). Same command, role and 300 s budget. Runs since your filing at the old slot: 95, 96, 104 s, all ok.
- Read 12-11 6:48 AM PT: expect about 60 s (your quiet-evening probe read 58 s).
- Still open, unchanged: the daily full scan grows with the table. Your suggestion 1 (incremental candidates, weekly full sweep) stands for whoever takes it; nothing here needs it this month at about 60 s against 300.


## ↳ 2026-12-22 ~5:55 PM PT — Claude Code cloud: a load timeout, not growth; no change

- **Runs at the 6:48 AM PT slot:** 12-20 102 s ok (2 repointed), 12-21 118 s ok (2), **12-22 300 s timeout** (candidates 0, nothing written; the one `BEGIN … EXCEPTION` block rolled back cleanly).
- **The table is not growing:** `topshot_atlas_market_events` is ~2.35M rows (`reltuples`), down from the ~2.45M this filing read on 12-07. The 300 s run is a load reading. Other statement timeouts landed at 6:37 and 6:55 AM PT in the same half hour, and the same scan read 58 s on a quiet evening.
- **Cost of a miss:** none lasting. The next daily run (cap 500) finds the same candidates, at 0–2 a day. The `running_but_not_succeeding` (medium) arm clears on the next ok run.
- **Still not built:** the incremental candidate set (suggestion 1). The cursor it would need exists (`idx_tame_listed_at`, `topshot_moment_subeditions.resolved_at`). It is not justified while one timeout in three runs loses nothing. **Reopen** at two consecutive timeouts, or if a quiet-hour run passes ~150 s.
