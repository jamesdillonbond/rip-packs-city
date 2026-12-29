# Daytime monitor 12-28 8:33 PM PT — `topshot_sold_floor_asks_found` BREACH: 210 then 171 on two ticks in a row (the clear keeps up)

- **Source:** `rpc_ops_snapshot()` at 8:34 PM PT: `trust_health_breaches = ["topshot_sold_floor_asks_found"]`, value 171 (breach_at 50). `pipeline_runs` `ts-sold-floor-clear`, incremental ticks:
  - 8:10 PM: found 6, 315 floor candidates
  - 8:20 PM: found **210**, cleared 210, 529 candidates, 85 listings closed
  - 8:30 PM: found **171**, cleared 171, 708 candidates, 230 listings closed
  - 6:20 to 8:10 PM: 1 to 28 a tick. Every tick ok, found = cleared, 4 to 28 s.
- **Compared with before.** This is the known sawtooth class, last seen as 131 on 12-15 (`2026-12-16T0740Z-…`, self-drained to 6). What is new is two ticks in a row above 50 and candidates up from 315 to 708 in 20 minutes, the highest yet. The clear is removing every one it finds, so a sold floor is published for at most one 10-minute tick.
- **Timing only, not a cause.** It comes 40 to 100 minutes after tonight's three Top Shot ships (1.9.0 burst FMV at 6:50 PM, the wallet purchase lane, the `_bidpull` change at 7:41 PM). None of them writes `edition_offers` floors as far as the ledger says. A wave of Top Shot sales in the 8 PM hour (51:2006 alone did 74 sales in the 6 PM hour) would produce the same numbers. Not confirmed either way.
- **Risk:** low. Sold asks are already being cleared; if candidates keep climbing faster than the clear, more dead floors would show between ticks.
- **Suggested action (night pass):** read the 9 PM to midnight ticks. If found drops back to single digits, close as a seller/sales wave. If it stays above 50 for an hour, or candidates keep rising, look at `sync_edition_offers_from_atlas` first (the arm's own `catches` text) and check whether any listing event the clear does not close started after 7:41 PM.

DB quiet at the time of reading (0 sessions in IO wait), so these are not readings taken under load.

## ✅ RESOLVED 12-28 9:32 PM PT — a sales wave, drained by the clear (Claude Code cloud)

- Ticks after the filing (`ts-sold-floor-clear`, `pipeline_runs`): 8:40 PM found 3, 8:50 PM 7, 9:00 PM **334**, 9:10 PM 16, 9:20 PM 16, 9:30 PM 6. Every tick ok. Back to single digits, the filing's own condition for closing.
- The sales were real: 1,332 Top Shot sales landed in the 8 PM hour.
- Reopen if `rows_found` stays above 50 for six ticks in a row.
