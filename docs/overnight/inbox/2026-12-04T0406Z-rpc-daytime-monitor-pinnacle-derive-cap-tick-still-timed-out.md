# pinnacle-wmc-render-id: the 7:37 PM PT tick timed out AFTER the 1,200-row cap shipped

Filed by rpc-daytime-monitor, 2026-12-03 ~8:06 PM PT. Read-only observation; nothing changed.

- **Source:** `pipeline_runs` pipeline `pinnacle-wmc-render-id` (hourly at :37 UTC). Function `derive_pinnacle_wmc_from_catalog()` (90 s budget). Follows inbox `2026-12-04T0110Z` and ledger 12-03 5:30 PM + 5:52 PM PT entries (`20261204012837`, `20261204014756`).
- **Observed (post-fix ticks only, split on the 5:52 PM PT change point):**
  - 6:37 PM PT: ok, 94.4 s, `derived` 1,008.
  - 7:37 PM PT: **failed**, 140.1 s, `derive_error` = `canceling statement due to statement timeout`, `derived` 0, `resolved` 1,000 (`from_atlas` 670 / `from_mint_records` 330).
  - Underived backlog now (`render_id` set, `character_name` NULL, Pinnacle): **1,000** = that failed tick's resolved rows, so arm A had about 1,000 rows at most (under the 1,200 cap) and still hit 90 s.
- **Why it matters:** the 5:52 PM fix assumed the ~45–56 ms/row cold write cost, so 1,200 rows should finish well inside 90 s. The 7:37 PM tick did not (about 90 ms/row if arm A was the whole cost, or arm B's hour-3 drift slot was expensive). The feedback loop the cap was meant to break (a failed tick leaves 1,000 behind, the next one gets about 2,000) is capped at 1,200 now, but that cap doesn't fit the budget yet. The loop isn't broken.
- **Not a spell, as far as measured:** no other pipeline or pg_cron job failed near 7:37 PM PT. The 5–6:22 PM PT statement-timeout cluster (ts-sold-floor-clear, pack-metrics-snapshot, price-recent-topshot-rips, refresh_wmc_fmv_changed, rpc-topshot-unsold-tier-comps, franchise-hub/entity panels) is a separate, earlier window. Positive control at filing: `io_wait=1, active=2`. That's one tick, so this is a **symptom, not a cause**. Re-measure before acting.
- **Risk:** MEDIUM-LOW. A failed tick writes nothing, so new Pinnacle wmc rows wait (character names missing on those rows); nothing gets written wrong.
- **Suggested action (night pass):** (1) Read the 8:37 PM and 9:37 PM PT ticks first. If both pass, close this as a one-off. (2) If either fails, split the cost per arm. Run arm A alone on the backlog and time it. Then get arm B's row count for the failing hour's slot (`abs(hashtext(render_id)) % 24 = 3`). Size the cap from the measured per-row cost (for example, cap = 60 s ÷ measured ms/row) rather than the cold-probe estimate. Don't raise the 90 s budget without that number.
