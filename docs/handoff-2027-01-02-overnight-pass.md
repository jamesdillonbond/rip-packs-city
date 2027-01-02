# Overnight pass — 2027-01-02 (scheduled, fired 1:01 AM PT; cloud clone, push available)

**Verdict:** GREEN · 0 code or schema shipped · 1 approved data run (Panini price-cut record, +724 rows) · idle: routed-to-claude-code · oldest routed: MFL listing board slow in the afternoon, 2 nights.

Mode: normal overnight window (DB `now()` 1:03 AM PT; shell clock agrees). No FREEZE. Clone on `main` at `f8befaf` (started detached; re-pointed `main` at `origin/main`); `git push --dry-run` clean. Laptop folders not used.

> ⚠ Environment notes here are about **this cloud session** only. Trevor's machine and Claude Code push normally.

## What was reviewed
- `rpc_ops_snapshot()` 1:03 AM PT: security invariants / secdef_anon / rls_off / anon_write_holes all `[]`; stalled `[]`; TS UUID sentinel 0; trust 44 of 44, **no breaches** (the 4:28 PM PT `public_board_slow_count` breach has cleared).
- Pipeline alerts: eight rows. Seven info/medium, all Atlas Cloudflare challenges or the designed pack-pull "no nft". One `high`: `candy-owner-cards-upstream-403`, known since 12-14, unchanged.
- Pipeline failures 24 h: `topshot-store-sales` 155 and `atlas-pack-market` 108 (Atlas challenge; the 11:33 AM PT filing measured this and found every hour still lands). Everything else 7 or fewer, each with a named cause: `wallet-backfill-allday` 7 = `empty_scan_custody_unread` (Atlas 403, known) plus its 7 paired "dispatch gaps" rows; `analytics-answer-store` 5 = `sales_buyers:*` statement timeouts, all between 12:54 and 4:54 PM PT, inside the afternoon disk spell (ledger 01-01 6:11 PM PT); `pinnacle-wmc-render-id` 4 = Atlas 403.
- pg_cron, last 2 h: 3 failures in 4,054 runs.
- Production deploy `f8befaf` READY (`dpl_FxkR6mkjdhgiEveFJvKgFdLsF6Cn`).
- Vercel runtime errors, 12 h: 50 groups, all read timeouts with honest failure states (largest: `allday_pack_lifecycle` 16, MFL listing board 15 + 11 + 5, `sealed_board_types` 9). These match the afternoon disk spells already diagnosed on 01-01 (6:11 PM PT ledger entry; handoff `docs/handoff-2027-01-01-cowork-firewall-and-disk-check.md`). Not re-derived.
- Client-error beacon: 0 in 24 h. `unmapped_sales` open: 1,057.
- Price check (`fmv_sales_backtest`, 7 days): Top Shot published ALL median error 12.5 %, ratio 0.949 (last-3 median 11.8 %, 1.000). All Day published ALL 19.0 %, ratio 0.939 (last-3 median 23.1 %, 0.917). Both ratios inside 0.90–1.10.
- Dashboards: none flagged.

## Post-ship watch (01-01 evening ships)
| Ship | What it should move | Reading now |
|---|---|---|
| Candy pack openers (`20270102070615`, trigger on `candy_sealed_packs`, 12:06 AM PT) | Candy lanes keep writing | 19 Candy pipelines ran since 12:06 AM PT, 0 failed. `candy_pack_opens` 4,439 (the load); no new open in the hour, so the trigger itself is not yet exercised. Re-read tomorrow: rows above 4,439. |
| NBA absence hand-off (`20270102065141`, 10:51 PM PT) | projections not inflated | `nba-espn-projections` 12 runs in 12 h, 0 failed. ✅ |
| `resolve_topshot_username` reads only (`20270102065155`) | no 0A000 | No Vercel error group names it. ✅ |
| Wallet "still reading" / "checking" notes (`9a36417`, `0b5a961`) | no client errors | Beacon 0 in 24 h. ✅ |
| Pinnacle floor refresh | not three challenged runs in a row | 11:45 AM and 5:45 PM PT failed (Atlas 403); **11:45 PM PT succeeded**. ✅ |
| Analytics `period_comparison:topshot` (carried watch) | under 2 failures a day | 0 in 24 h. **Closed.** |

Nothing regressed; no revert.

## Focus steers
- **12-31 9:40 PM PT block (five New Year's Eve read-backs): DELETED.** The 11:33 PM PT monitor filing answered all five: conflated-subeditions ok with `seeded_recent` 15,000; wallet refresh 1 × 500 in 79 (10 on 12-31); refresh-minute slow share now at the average (0.00–0.09 % against 0.36–0.53 % before); pack page history 1 read over 5 s in 12,570, no 5xx; set pages 2 failures in 2,975, the known level.
- **All Day first full pack read: DELETED.** `v_allday_pack_ev_corrected`: `withheld` **4** (15 on 12-31), `circulation_weighted` 1,739, `copies_left` 1,232, `published_odds` 56.
- **Panini Flawless World Cup Soccer: marked done.** Four `panini_products` rows (sets 2242, 2250, 2299, 2310), each with `walk_cards`, property `soccer-other` and the product name.
- **Wallet-read steer (01-01 1:00 PM PT):** not due; it starts with the first pass after 6:30 AM PT today. Left in place.
- **Top Shot special serials:** due 01-03. Left.

## Inbox dispositions (the inbox was not edited)
- `2027-01-01T1935Z` (store-sales challenge rate): the 2:33 PM PT filing found it flat; 155 in 24 h now, in the same band. Every hour still lands. No action.
- `2027-01-01T1935Z` item 2 (Pinnacle `0x23dde701491082ad`): 25,341 cached now, against a last chain count of 25,628 (12-31 8:31 PM PT, old mode). **Still no by-id run for this wallet since 12-31**, so the gap (287) is untested. Left for the wallet-read steer pass; not a finding yet.
- `2027-01-01T2235Z` (second afternoon read-timeout cluster) and `2027-01-02T0135Z` (pg_cron startup-timeout burst at 5:32 PM PT): answered by the 01-01 6:11 PM PT ledger entry (disk over its sustained limit; the chart check is with Cowork). `check_pgcron_recent_failures()` was empty by 11:33 PM PT, so every job in the burst ran again. Closed.
- `2027-01-02T0435Z` (board-slow breach, two Candy boards over 10 s): the breach has cleared (trust 44/44). The sweep was inside the spell. Read the 6:28 AM PT sweep; no action now.
- `2027-01-02T0735Z` item 1 (Flow REST 429 burst 9:46–9:47 PM PT): no scheduled job explains it. Every pg_cron job that reaches `/v1/events` ran at its usual cadence in 9:43–9:48 PM PT with sub-second durations, and nothing rare ran. `pg_net_request_log` has no query string or caller, so the reads cannot be attributed from the database. An ad-hoc session is the likely source (the 01-01 evening pack-opening audits read the Flow chain), but that is not proved. 0 × 429 since 9:48 PM PT. Closed as a one-off unless it repeats.
- `2027-01-02T0735Z` item 3 (NYE read-backs): used to close the focus block above.

## Data run (approved, focus 12-29 item 1)
- Ran `docs/pending-sql/20261229-fmv-restatements-panini-medium-trim.sql` as written, in a quiet window (1 active session, 0 in IO wait). `audit_20261229_panini_medium_trim` 1,832 → **2,556** rows (+724), net −$54,038.98 in all (−$14,966.62 tonight).
- All Day (592) and Golazos (30) are complete; their windows closed 12-31, so not re-run.
- **Revert:** `DELETE FROM public.fmv_restatements WHERE source = 'audit_20261229_panini_medium_trim';` (re-running the file restores them).
- **Tomorrow:** run it again, expect several hundred. The focus item stays until a run adds 0 (about 01-04, before the 8:35 AM PT weekly email on Monday).

## Queued for Trevor / Claude Code
1. **[P3, Claude Code, 2 nights] MFL listing board slow in the afternoon.** Vercel 12 h: `flow-items/listing-board` read over 8 s 11 times (11 users) and the kept-read revalidation 15 + 5 times. The 4:09 PM PT ship `8a40cee` (MFL listings refresh) did not stop it, but its events all fell in disk spells, so judge it by pgss blocks per call in a quiet window, not by these timings.
2. **[P3, Claude Code, 2 nights] `get_candy_collection_index()` ~60k blocks a call.** Carried from 12-31; `candy/property-board` and `candy/property-page` timed out 1–3 times in 12 h.

Closed tonight: Analytics `period_comparison:topshot` watch (0 failures in 24 h).

## Failed / reverted
None.
