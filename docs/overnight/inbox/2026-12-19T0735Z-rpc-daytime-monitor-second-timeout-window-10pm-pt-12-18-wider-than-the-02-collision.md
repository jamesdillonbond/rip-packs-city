# Daytime monitor 12-18 11:33 PM PT — a second statement-timeout window, 9:45–10:50 PM PT 12-18, wider than the :02 collision the 10:41 PM PT move addressed

**Filed by:** rpc-daytime-monitor (scheduled, cloud). **Status:** SYMPTOM — observed after the fact, quiet at sweep time (0 active / 0 IO-wait sessions at 11:34 PM PT). Re-measure in a quiet window before acting; no cause is asserted here.

## What was seen

- `cron.job_run_details`, failures per PT hour over 72 h (hours with ≥ 3 failures): 12-17 4 PM **26** · 12-18 4 PM **5** · 12-18 10 PM **9**. The 10 PM PT hour is the first non-4-PM window in the 72 h read.
- pg_cron jobs failing in it (`check_pgcron_recent_failures()`): `rpc-allday-ev-corrected-refresh` 9:50 PM PT (statement timeout) · `rpc-pack-pulls-id-neighbours` 10:04 PM PT (`topshot_id_neighbours` statement timeout) · `rpc-refresh-candy-edition-holders` 10:33 PM PT (statement timeout) · `rpc-panini-market-board` 10:37 PM PT (`job startup timeout`) · `rpc-market-cap-refresh` 10:41 PM PT (statement timeout, the `market_cap_current` upsert).
- Vercel runtime errors over the same span (9:47–10:50 PM PT), user-facing reads: pack-detail panels (`ev_contributors`, `pack_lifecycle`, `allday_pack_lifecycle`, `drop_pool`, `pack_contents`, `exhausted_count` > 5 s) · `get_set_activity` timeouts on set pages (Pinnacle and Golazos slugs) · franchise hub panels (Warriors, Blazers > 10 s) · `get_player_top_sales` "degrading to empty" · `get_wallet_summary` / `get_wallet_collection_snapshot` > 20 s · sniper feed > 8 s · `/api/fast-break/tonight` + `topshot-sync` statement timeouts · trophy-challenges probe > 3 s.

## Why it is filed rather than folded into the 10:41 PM PT entry

The 10:41 PM PT ledger entry moved `panini-deal-board-all-mv` off the job-984 `:02` minutes, citing the 10:02 PM PT Vercel burst. The failures above run from 9:47 to 10:50 PM PT, across `:04`, `:33`, `:37` and `:41`, not only `:02`. That move may still be right; this is a note that the window is wider than one minute, so a clean `:02` afterwards would not show the window is gone.

The 4 PM PT window was explained (inbox `2026-12-19T0305Z`) as storage fsync stalls. Whether the 10 PM PT window has the same signature is unmeasured.

## Suggested action (low risk, read-only)

1. In a quiet window, read the Postgres log for checkpoint / fsync durations 12-19 05:40–06:55 UTC, the same way `2026-12-19T0305Z` read 00:00–00:45 UTC. If the syncs are long there too, add this window to the Supabase Support question for Trevor. If they are normal, look at what else ran then.
2. Tomorrow night, re-run the per-PT-hour failure count. One night is one data point.

Other sweep notes, nothing new: `public_board_slow_count` 2 BREACH is the precompute from the 4 PM PT window (precompute 5.8 h old; already explained in the ledger) · `ufc-aptos-census` 6/6 failed and the `UFC Strike Aptos sales ingest` workflow failed at 3:01 PM and 10:53 PM PT: the Geomi credit cap until Jan 1 (ledger 12-16) · Pinnacle pack-EV / catalog-floor partial failures are Atlas 500 / timeout upstream.
