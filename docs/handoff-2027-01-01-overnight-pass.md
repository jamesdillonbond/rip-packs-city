# Overnight pass — 2027-01-01 (scheduled, fired 1:01 AM PT; cloud clone, push available)

**Verdict:** GREEN · 0 code or schema shipped · 1 approved data run (Panini price-cut record, +1,590 rows) · 1 new queue item (MFL listing board slow again in the evening).

Mode: normal overnight window (DB `now()` 1:03 AM PT; shell clock agrees). No FREEZE. Clone on `main` at `e56bbcc` (started detached; re-pointed `main` at `origin/main`); `git push --dry-run` clean. Laptop folders not used.

## What was reviewed
- `rpc_ops_snapshot()` 1:03 AM PT: security invariants / secdef_anon / rls_off / anon_write_holes all `[]`; stalled `[]`; TS UUID sentinel 0; trust 43 of 44 ok.
- **One trust breach: `public_board_slow_count` 1** — `v_topshot_parallel_premiums` at 9.9 s on the 10:28 PM PT sweep (12-31). The same view and the same evening sweep as the 12-15 and 12-21 breaches; snapshot-backed, no visitor effect. The 6:28 AM PT sweep re-reads it. Not filed again.
- Pipeline alerts: seven rows, six info (Atlas 403 base rates; pack-pull "no nft" the designed outcome). One `high`: `candy-owner-cards-upstream-403` (candy.io challenging every read since 12-14, 32 Solana big spenders unnamed). Known since 12-15; unchanged.
- Pipeline failures 24 h: `atlas-pack-market` 93 and `topshot-store-sales` 87 (Atlas challenge base rate on every-minute lanes, as on every night this week); everything else 6 or fewer, each with a named upstream cause (Atlas 403, Panini walk cap, one `pinnacle-first-read` "walk did not finish" at 8:31 PM PT, before the 9:05 PM PT fix).
- Production deploy `e56bbcc` READY (`dpl_9nFSt1uEGHMj1WCNysAZCPPpRhnd`); CI, Smoke Tests, E2E DOM Smoke and Site Availability green on it.
- Vercel runtime errors, 12 h: 31 groups, 1 to 8 each, all read timeouts of known classes except the MFL cluster below.
- Client-error beacon: 0 in 24 h. `unmapped_sales` open: 1,057.
- Dashboards: none flagged.

## Post-ship watch (12-31 evening ships)
| Ship | What it should move | Reading now |
|---|---|---|
| `_wallet_recent_buys` (`20270101062949`, 10:29 PM PT) | `get_wallet_tc_report` under 10 s | 1 call after the ship, 196 ms. The 21.6 s call at 8:38 PM PT was before it. ✅ (thin sample) |
| All Day trade-in sections (`20270101060407`, 10:04 PM PT) | no 8 s timeouts | 2 calls in the window, max 1.4 s. ✅ |
| Pinnacle refresh by id (`4780cba`, 10:51 PM PT) | fewer minutes, no lost pins | 2 runs since, both `pinnacle_by_id`, 0 fails, 9.0 s median / 11.1 s max on >2,000-pin wallets (59.5 s average before). Pinnacle `edition_key IS NULL` rows: 0. Watched wallets cached 10,235 / 9,537 / 25,571 against 12-31 chain counts 10,236 / 9,538 / 25,590. The full read is focus item "from the first pass after 6:30 AM PT". ✅ so far |
| Analytics answer store | `still_due` below ~20 | 13 at 12:54 AM PT; 0 to 13 all evening. One `period_comparison:topshot|ytd` statement timeout at 6:54 PM PT, after the 10:58 AM PT fix — see queue item 2. |
| Pinnacle burns retry stop (7:25 PM PT) | no failed retries | 22 runs since 8 PM PT, 0 fails. ✅ |
| Big-wallet new Moments | `wallet-changes` healthy | 307 runs since 8 PM PT, 0 fails. ✅ |
| Pack page history | no `get_pack_lifecycle_page` over 5 s | 5,445 calls 10:30 AM PT 12-31 to 1:10 AM PT, max 4.6 s, 0 errors. ✅ |

Nothing regressed; no revert.

## Inbox dispositions (the inbox was not edited)
- `2026-12-31T1645Z` (MFL Market past 8 s): already resolved in the filing itself (10:31 AM PT, player-list index). The player list is now healthy: 3,531 calls, max 3.2 s. **The listing board half is reopened as queue item 1.**
- `2026-12-31T1935Z` (CI red on HEAD, one vitest in shard 2): CI is green on the current HEAD `e56bbcc`. Closed.
- `2026-12-31T2235Z` (2:22 PM PT read-timeout cluster; sold-floor breach 55): sold floor asks found reads 1 now, so the breach cleared as the filing predicted. No second all-at-once cluster in the 12 h Vercel window. Closed.

## Data run (approved, focus 12-29 item 1)
- Ran `docs/pending-sql/20261229-fmv-restatements-panini-medium-trim.sql` as written (INSERT body md5 `004e238b…`). Dry run first: 1,590 new of 1,832 eligible. After: `audit_20261229_panini_medium_trim` 242 → **1,832** rows, net −$39,072.36. The 12-31 pass did not run it, so this is two days' worth.
- All Day (592) and Golazos (30) were already complete on 12-30; not re-run.
- **Revert:** `DELETE FROM public.fmv_restatements WHERE source = 'audit_20261229_panini_medium_trim';` (removes all 1,832; re-running the file restores them).
- **Tomorrow:** run it again; expect roughly 1,000. The focus item stays until a run adds 0 (about 01-04, before the 8:35 AM PT weekly email on Monday).

## Queued
1. **MFL listing board slow again in the evening (P3, Claude Code).** Supabase gateway, `get_mfl_listing_board_v2`, 10:30 AM PT 12-31 to 1:10 AM PT 01-01: 62 calls, **6 over 8 s**, one at 30.0 s that returned 500 (4:59 PM PT). All six between 2:23 PM and 6:00 PM PT (8.9, 9.5, 30.0, 11.3, 8.5, 10.6 s); quiet since 6 PM PT (max 7.0 s). Vercel: `[flow-items/listing-board] read exceeded 8000ms` 6 times, 5 users; the kept read served the stored copy. This is the 12-30 5:05 PM fix holding off-peak and failing under afternoon load, the pattern the 12-31 1:10 AM pass closed on a quiet-window read. Next step: read its buffers per call at a busy hour (not a timing), and decide between a stored answer (the Panini property-totals pattern) and the index. Not auto-shipped: route/function logic, and an MFL index is Trevor's call.
2. **Analytics `period_comparison:topshot` still times out occasionally (watch).** 2 failures in 24 h (5:54 AM PT and 6:54 PM PT 12-31), the second after the 10:58 AM PT rewrite. `still_due` stays low, so the store keeps up. Re-read tomorrow; two or more after-fix failures a day makes it a finding for whoever shipped the rewrite.
- Still carried from the 12-31 pass: `get_candy_collection_index()` ~60k blocks a call (one 8 s line at 11:43 PM PT tonight).

## Failed / reverted
None.
