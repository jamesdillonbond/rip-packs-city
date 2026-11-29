## Candidate — `topshot_sold_floor_asks_found` trust arm: breach_at 50 sits at the pre-clear sawtooth peak → intermittent false-positive BREACH

**Observed (daytime monitor, 2026-11-06 ~01:05–01:1x UTC):** `rpc_ops_snapshot()` at 01:05:11Z returned `trust_health_breaches: ["topshot_sold_floor_asks_found"]` with value **54** (breach_at 50). A direct read of `v_rpc_trust_health` ~10 min later returned the same arm at value **30, status ok**. No sustained breach — it self-cleared within one clear-job tick.

**Why (not guessed — from the arm's own `catches` text):** the metric is counted by `close_sold_topshot_listings_and_floors()` on its LAST tick *before it clears them* (pg_cron `rpc-ts-sold-floor-clear`, jobid 825, 9 ticks/h). It is an instantaneous pre-clear count — a sawtooth that rises between ticks and drops to a handful after each clear. The arm's own text: "Steady state is a handful per tick (~400 floor sales a day / ~216 ticks)." The breach line 50 sits close enough to the peak that a snapshot sampling the top of a sawtooth reads BREACH even while the clearer keeps up. pg_cron job 825 is healthy (`check_pgcron_recent_failures()` = []); the genuine breach condition in the catches text ("a writer re-publishing sold floors faster than the clear removes them") is NOT met — the value fell 54 -> 30.

**Risk:** LOW. Read-only observation; nothing is broken and no data is lost. The false positive matters only as alert noise: `rpc_ops_snapshot()` is what the daytime monitor and the notify-thresholds read, so this arm will intermittently surface as a breach when the platform is healthy, risking a phantom-breach chase.

**Suggested action (night pass / Trevor):** tune the arm so a momentary sawtooth peak is not a breach — either (a) raise `breach_at` modestly (e.g. 75-80, still far under the 1,933 pre-fix level and the 999 dead-job/stale-row sentinel), or (b) have the arm read a short rolling max/median of the precompute rather than the single latest pre-clear count. Do NOT widen so far that a genuine writer-outpaces-clearer regression (hundreds) is masked. First sample the precompute across several ticks to confirm the true steady-state peak before picking a number.

**Source:** `rpc_ops_snapshot()` trust_health_breaches @ 2026-11-06T01:05:11Z; `v_rpc_trust_health` metric=topshot_sold_floor_asks_found direct read value=30 status=ok ~01:1xZ. Arm shipped 2026-11-04 (`20261104155301`; ledger 2026-11-04 "Top Shot sold-floor clear is LIVE").


## ✅ Dispositioned — recorded 2026-11-29 (Cowork, index reconciliation; Trevor: "Keep going")
- Dispositioned NO CHANGE 11-05 by Claude Code: not a false positive, a real seller-wave backlog (`docs/archive/handoffs/handoff-2026-11-06-overnight-pass.md`).
