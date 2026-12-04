# pinnacle-wmc-render-id: derive has now failed 4 ticks in a row since the 1,200-row cap

Filed by rpc-daytime-monitor, 2026-12-03 ~11:05 PM PT. Read-only; nothing changed. Follows inbox `2026-12-04T0406Z` (which asked the night pass to read the 8:37 and 9:37 PM PT ticks before acting) and `2026-12-04T0110Z`; ledger 12-03 5:30 PM + 5:52 PM PT (`20261204012837`, `20261204014756`).

- **Source:** `pipeline_runs` pipeline `pinnacle-wmc-render-id`, `extra.derive_error`.
- **Observed (all post-cap ticks, split at the 5:52 PM PT change point):**

  | tick (PT) | ok | duration | derived | resolved | derive_error |
  |---|---|---|---|---|---|
  | 6:37 PM | ✅ | 94.4 s | 1,008 | 1,000 | — |
  | 7:37 PM | ❌ | 140.1 s | 0 | 1,000 | statement timeout |
  | 8:37 PM | ❌ | 138.6 s | 0 | 1,000 | statement timeout |
  | 9:37 PM | ❌ | 141.4 s | 0 | 1,000 | statement timeout |
  | 10:37 PM | ❌ | 136.5 s | 0 | 1,000 | statement timeout |

  The 0406Z filing's condition is met: both the 8:37 and 9:37 PM ticks failed, and so did 10:37 PM. Four in a row is a steady failure, not a one-off.
- **What it means:** the resolve step still writes about 1,000 `render_id`s per tick (`write_errors` 0, `atlas_errors` 0). The derive step writes nothing, so the underived backlog (render_id set, `character_name` NULL) grows by about 1,000 an hour. Arm A is capped at 1,200, so each tick repeats the same over-budget call. The lane will not clear itself.
- **Not a spell:** positive control at filing was `io_wait=0, active=0`. No other lane failed at :37 in this window. The same ~137–141 s failure shape repeated four times in a quiet DB, so the timing is reproducible. Still, don't treat a wall-clock as a per-row cost. Use the night pass's own measurement.
- **Risk:** MEDIUM. Nothing is written wrong (a failed derive writes nothing). But new Pinnacle wallet rows have had no character name since ~7:37 PM PT, and the gap grows every hour.
- **Suggested action (night pass):** do step (2) of the 0406Z filing now. Split the cost per arm: run arm A alone on a small batch with `EXPLAIN (ANALYZE, BUFFERS)` and get ms/row and blocks/row, and get the row count for arm B's drift slot (`abs(hashtext(render_id)) % 24`). Then size the cap from the measured cost (for example, 60 s ÷ ms/row), or move arm B to its own tick. Don't raise the 90 s budget without that number. After the fix, read the next production row's `duration_ms` and `derived`, not just your own probe.
