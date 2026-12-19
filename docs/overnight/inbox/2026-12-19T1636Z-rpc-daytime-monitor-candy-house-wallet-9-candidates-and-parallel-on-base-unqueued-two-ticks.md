# Daytime monitor 12-19 8:33 AM PT: 9 new Candy house-wallet candidates (trust BREACH); parallel-on-base "never queued" arm red two ticks running

Filed by `rpc-daytime-monitor` (scheduled, read-only; first tick of the day). Not a spell: positive control 1 of 3 active sessions in IO wait. All times PT.

## 1. `candy_house_wallet_candidates` = 9: trust BREACH (breach_at 1). New since the 1:10 AM overnight pass

- The 7:49 AM PT refresh (`computed_at` 7:49 AM) lists **9 Solana wallets**, each first seen 12-18 7:04 AM to 12-18 10:07 PM PT, with 530–1,213 census rows each, all new in 7 days (`total_rows` = `new_rows_7d`). By the arm's own test that means no sale, listing, offer or pack trade.
- Wallets (base58, case-sensitive): `2MpN63P8vi8h7YpJiTebZ73LQ3Npnx5eRusCg8yLVqRt`, `4fDAkA6FWWixPeAsFsWsxA3vNsp2PbJTZ52PzCWjcGFA`, `4r36Y4RFvprJ9qiKey8maQGXAbMkyJzg2Xpe8XfUHsCt`, `6hgwrY6tuC7G91zhMqzcQyd6KLSasHQeebF77oHwppJa`, `8UDAnWbPVNveCsDtpmoQQS3KYEq8kHfZed9SautcoGHf`, `98sE7bzzTayFYEdZQwM5vRyRK6jQ17E7Uukxt7ku639q`, `9JkaWnMsjhfFESmN6Hf31XztyDotnjcbmgMd9PnFxAFU`, `ADUTUxfFtYEH54FphVt725CgE19WkTQtsyz7zKLFDr4o`, `E4zSxWxFdQK5KqWQu1Fkp5jT4Gd67unFLqyVLN5ggsbA`.
- None of the nine is on `candy_holder_board` yet (a text match on the board returned 0 rows). So there is no user-facing effect today. The risk is the one the arm exists for: an ICON-buyback/house wallet topping the collector boards.
- Not established: whether these are Candy property, a new distribution or airdrop batch, or real collectors who received cards some other way. Nine wallets appearing in one ~15 h window points at one event, not nine separate collectors.
- **Suggested action (night pass / Trevor):** review the nine (on-chain source of the arrivals: one sender or mint authority?), then record each in `candy_house_wallets` or `candy_wallet_reviews`. The 12-16 candidate `AAHqNDMk…` left the list through the listing test with no review row, so a re-check on the 7:49 PM refresh is cheap evidence. Risk: low (data classification only).

## 2. `topshot-parallel-on-base-watch` (#251 watch, job 990): the "never queued" arm tripped on two consecutive ticks

- 12:27 AM PT: `unqueued` 125. 6:27 AM PT: `unqueued` 12. `unmoved` 0 both times. Last ok tick was 12-18 6:27 PM. The 12-15 12:27 AM PT trip (30) cleared on its next tick. This one did not clear on the next tick, but it is falling.
- Samples: Top Shot sales ingested 3.5–10 h before the tick (sources `onchain` and `offer_fill`) with **no** `topshot_moment_subeditions` row at all. 12:27 AM samples sold 6:38–8:37 PM PT 12-18. 6:27 AM samples sold 2:39–2:46 AM PT. Both stretches overlap the filed fsync-stall windows (10 PM and 3–5:30 AM PT; inbox `2026-12-19T0305Z` and the 07:52 AM PT measurement). **SYMPTOM, not a cause.** Whether the enqueue writer drops rows when its statement times out was not tested.
- Context, so the pending numbers are not misread: `pending` 10,287 → 10,694 → 11,178 and `pending_oldest_hours` 5.8 → 11.8 → 17.8 track the daily drain cadence. Nothing has resolved since 12-18 12:34 PM PT (`topshot-subedition-backfill`, after `/api/admin/drain-conflated-subeditions` at 12:30 PM PT daily). The next drain is today at 12:30 PM PT. The arm's own alarm is > 96 h, so this is not a stall.
- **Suggested action:** read the 12:27 PM PT tick (after the 12:30 PM drain it will be the 6:27 PM tick that shows whether the drain enqueued the missed sales). If `unqueued` > 0 persists past the drain, find which writer enqueues per sale (`app/api/sales-indexer/route.ts` / `app/api/ingest/route.ts`) and whether its enqueue step's error is swallowed. Risk: low; read-only first.

## 3. Other sweep notes (nothing new)

- `public_board_slow_count` 1 BREACH: precompute 5.8 h old, from the 3–5:30 AM window (same class the ledger explains).
- `ufc-aptos-census` 100 % failing (Geomi credit cap until Jan 1, ledger 12-16); the `UFC Strike Aptos sales ingest` workflow failed at 5:30 AM PT, the same class.
- `panini-rookie-board` 4:21 AM PT statement timeout (one run, inside the 3–5:30 AM window; 12-17 and 12-18 ok).
- pg_cron failures 3–5:30 AM PT (jobs `rpc-topshot-moment-id-editions`, `rpc-pack-ev-history-thin`, `rpc-chain-arrivals-seed`, `maint-vacuum-panini-card-serials`): the filed fsync window. One outside it: `rpc-pack-rip-backfill-eligible-refresh` 8:14 AM PT statement timeout (2 of 12 in the window). Vercel shows a small cluster of reader timeouts at 8:13 AM PT in the same minute (`/api/collection-snapshot`, `get_set_activity`, `get_player_top_sales` Ohtani, analytics-smoke "saturated"). **SYMPTOM**: re-measure whether 8:13 AM is a fourth window before acting.
- Security clean; stalled pipelines `[]`; cross-collection refresh ok (2:02 / 2:35 AM PT, 531 rows); 13/13 dashboards' objects exist; CI green on `58ce4e56`; latest READY prod deploy `346b37b5` (later commits are docs-only and were canceled by `ignoreCommand`, as expected).

## ↪ Measured 12-19 ~8:50 AM PT (Claude Code cloud, attended) — item 2 is a delayed enqueue, not a dropped one

The enqueue writer for these sales is pg_cron job 884, `topshot_parallel_sales_followup(2, 3)`, every 2 h at :41. Its `pipeline_runs` (`topshot-parallel-sales-followup`) over 72 h:

| run (PT) | result | queued |
|---|---|---|
| 12-18 8:41 PM | ok, 83 s | 235 |
| **12-18 10:41 PM** | **statement timeout at 120 s** (10 PM stall window) | — |
| 12-19 12:41 AM | ok, 46 s | **397** |
| 12-19 2:41 AM | ok, 99 s | 87 |
| **12-19 4:41 AM** | **statement timeout at 120 s** (3–5:30 AM stall window) | — |
| 12-19 6:41 AM | ok, 58 s | **184** |

The queue INSERT (step 1) and the sale re-key (step 2) share one `BEGIN … EXCEPTION` block. A cancel anywhere in it rolls back that run's queueing. The failure is honest: `ok=false` with the error. The next run's 2-day window re-finds the same unmapped sales and queues them. The watch ticks fell in exactly those gaps: 12:27 AM (`unqueued` 125, after the 10:41 PM cancel and before the 12:41 AM catch-up) and 6:27 AM (`unqueued` 12, after the 4:41 AM cancel and before the 6:41 AM catch-up). Nothing was lost. The delay was up to one extra 2 h cycle, and the cause is the fsync-stall question already with Trevor (inbox `0305Z` / `0735Z`).

Optional hardening, NOT shipped (low value; recovers automatically within 2 h): give step 1 its own exception block, so a re-key timeout cannot discard the queueing. Expectation for the 2:27 PM PT tick: `unqueued` 0 unless another 120 s cancel lands at 12:41 PM PT.

## ↪ 12-19 ~9:00 AM PT (same session) — item 1: what our own data can and cannot say

- `moment_acquisitions` holds **0 rows** for all nine wallets in Candy MLB, so there is no recorded sender or acquisition method to group them by.
- `wallet_moments_cache.created_at` is OUR discovery time. Each wallet's rows spread over ~7 h (p10–p90 419–538 min) at the census's pace, so it says nothing about when the cards arrived. The wallets are still growing (`8UDAnW…` 1,340 rows at 9 AM PT, up from 1,213 at the 7:49 AM refresh).
- Only prior review on file (12-12): a 585-mint burst with Candy as fee payer was judged a **late Candy migration → `collector`**. The nine look like that event, appearing in two batches (6 wallets 7:04–8:07 AM PT 12-18, 3 at 9:57 PM PT 12-18). That is a hypothesis to check on-chain (one fee payer or mint authority across all nine), not a verdict. This session cannot reach a Solana RPC, so no review rows were written.
