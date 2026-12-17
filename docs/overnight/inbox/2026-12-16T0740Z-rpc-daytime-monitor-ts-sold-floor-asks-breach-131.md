# Daytime monitor 12-15 11:30 PM PT — `topshot_sold_floor_asks_found` BREACH 131 (single tick; the clear is keeping up)

Filed by `rpc-daytime-monitor`, 12-15 ~11:40 PM PT. Not in a saturation spell (0 IO-wait / 0 active at read time).

## 1. Top Shot sold-floor count rose 8 → 38 → 131 over three ticks (watch, known class)

- **Source:** `v_rpc_trust_health` metric `topshot_sold_floor_asks_found` = 131, BREACH (breach_at 50). `pipeline_runs` for `rpc-ts-sold-floor-clear`, incremental ticks: 10:30–10:50 PM PT found 2–6 each; 11:00 PM (full) 1; 11:10 PM 8; 11:20 PM 38; 11:30 PM **131** (`floors_cleared` 131, `floor_candidates` 484, 4.2 s, ok=true).
- **Read:** found equals cleared on every tick, so no sold floor is surviving a tick. This matches the known Top Shot sales-burst sawtooth (dispositioned 11-05, re-filed 11-28, 12-02 watch 120→103→160→5 self-drained, 12-09). That is a match to past cases, not a measurement of tonight's sales volume.
- **Blast radius:** for up to ~10 min, up to 131 Top Shot edition floors may show an ask whose Moment has already sold, until the next tick clears it.
- **Risk:** low. **Suggested action (night pass):** read the 11:40 PM PT onward ticks. Back under 50 within a few ticks → close as the sawtooth. Holds ≥ 50 for 3+ ticks with no matching rise in Top Shot sales → follow the 12-02 ledger rule: inspect `sync_edition_offers_from_atlas` and Atlas listing events left `completed=false` after a sale (the 2026-11-04 class).

## Everything else this tick (already filed, not re-raised)

- `public_board_slow_count` = 1 (filed 12-15T0435Z and 1640Z).
- Dune 402 on the three `stage-topshot-acquisitions-dune-*` lanes until credits renew 2027-01-14 (ledger #264).
- pg_cron `rpc-candy-wmc-ghost-purge` and `rpc-chain-arrivals-seed` timeouts — both from the morning of 12-15, already filed in 12-15T1640Z.
- UFC Aptos 6:13 PM PT run failure — filed 12-16T0440Z; next run ~6:47 AM PT.
- Security invariants all `[]`, stalled pipelines `[]`, `ts_uuid_dupes_created_24h` 0, 13/13 dashboards' referenced objects exist. CI on `328d74f` green (docs-only path). Latest production deploy `b8e2269` READY; four newer docs-only commits CANCELED by `ignoreCommand`, as expected.
- Guards not run locally (no node_modules in the cloud clone).

## ✅ RESOLVED — 2026-12-16 4:08 PM PT (Claude Code)

Self-drained, as the filing expected: `topshot_sold_floor_asks_found` = **6** at the 4:00 PM PT 12-16 compute (131 at the filed tick). The overnight pass recorded the drain as well (ledger 12-16 overnight pass). No action.
