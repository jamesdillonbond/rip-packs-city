# Overnight pass — Sat 2026-12-12 (~1:02–1:25 AM PT)

**GREEN (0 trust breaches) · 0 shipped · idle: no-work (nothing open is SHIP-eligible tonight; the one new item touches a file committed 12-11, so it is queued) · oldest routed: Move a direct-read board to the snapshot ladder when board-census names it (Claude Code, standing rule) 9 nights.**

Items routed 3+ nights (P3 or watches, none broken): board-census ladder rule (9), `get_set_activity` timeouts #266 (7), unsold-tier-comps (7), Candy Sunday prune 12-13 (7), `candy-tier-median-fmv` (7), `/nba-top-shot/collection` plain-object rejection (6), job 886 / 990 (5), Candy census REUSE port (4), Candy Market cold read (4), UFC "Hype" series (4).

> ⚠ Environment note, scoped to **this cloud session**: push worked from the attached cloud clone (`git push --dry-run origin main` → "Everything up-to-date"). No laptop folders were used (the mount lock and stranded sweep are retired). `docs/FREEZE.md` is absent on origin. Trevor's machine and Claude Code push normally. **Commit these files as usual.**

## Mode and clock

- DB `now()` 09:02 UTC = **1:02 AM PT**; newest `sales.ingested_at` 4 min earlier; shell clock agrees. Genuine overnight run, not frozen.
- Production `7457ebf` (`dpl_8YunYEDH2k42LzDqwwkgeKpyBb7H`, READY, ~10:21 PM PT 12-11). The docs-only tip `08b738e` after it was CANCELED by `ignoreCommand`, as designed. CI, Smoke Tests (incl. `board-census`) and E2E DOM Smoke all **green** on `7457ebf`.
- Last commit on `main` 10:43 PM PT 12-11; nothing pushed by another session during this run.

## Health (Section 2)

- `rpc_ops_snapshot()`: security invariants / secdef-anon / RLS-off / anon write holes all `[]`; `stalled_pipelines` `[]`; trust 44 arms, **0 breaches** (last night 1: `public_board_slow_count`, now 0); `trust_precompute_max_age_hours` 5.3 (fresh); sentinel TS UUID 48 h 0; `check_when_others_timeout_blind()` 0; client-error beacon 0 rows/24 h.
- Pipeline alerts: `daily-portfolio-snapshot` failure_rate 2/6 over 3 days (medium; the 11:01 PM PT run succeeded, 66 rows) · `panini-team-walk` 5/8 (medium; upstream "no readable products response", chronic) · three info rows (Atlas 403 challenges 0.2 %, pack-pull hydration "no nft" by design, pack ask book 403 with retries).
- Statement-timeout kills 10:05 PM → 1:05 AM PT: **0 tonight** vs 6 (12-11) and 7 (12-10) — last night's item 14 asked whether 7+ was a level; it was not.
- Vercel runtime errors, 6 h: 7 groups. New: `[candy-printing-premiums/editions] hit maxPages=1; result is partial` ×20 (12 users) since 8:51 PM PT — see Queued item 13. Others are single-count chronic timeouts (`panini_deal_board_all` ×3 in the insights refresh, `pack_lifecycle` ×2, edition `market_bundle` ×1, analytics-smoke saturated ×1, ipfs gateway race ×1) plus the 7:39 PM `allday-version-premiums` 8 s timeout (resolved, below).
- **FMV accuracy (R125), Top Shot 7 d:** published ALL n 25,395, median_ratio **1.000**, median abs err **16.0 %**, within 25 % **63.7 %** (naive last-3 16.7 % / 63.6 %); HIGH within 25 % 77.9 %. Flat against last night (15.8 % / 64.8 %).

### Deltas vs `metrics-latest.json` (12-11 1:05 AM PT)

| metric | 12-11 | 12-12 | Δ |
|---|---|---|---|
| Top Shot HIGH+MED | 7,360 | 7,296 | −64 |
| Panini HIGH+MED | 26,250 | 26,842 | +592 |
| All Day HIGH+MED | 1,583 | 1,602 | +19 |
| Pinnacle HIGH+MED | 681 | 663 | −18 |
| Candy HIGH+MED | 167 | 162 | −5 |
| Golazos HIGH+MED | 4 | 3 | −1 |
| Panini editions | 63,363 | 65,363 | +2,000 (organic: 70–293/hour through the day, read per hour) |
| Candy editions | 21,588 | 21,610 | +22 |
| DB size | 69,079 MB | 69,858 MB | +779 MB (last night +1,766) |
| `net._http_response` | 5,445 MB | 5,319 MB | −126 |
| unmapped_sales open | 1,062 | 1,058 | −4 |

All Day turned upward as focus steer 12-11 item 11 predicted (its sales-ageing window ends today). Top Shot −64 and Pinnacle −18 are within the usual day-to-day swing; not filed.

## Post-ship watch (ships in the last ~24 h)

- **Migration `20261212061946` (rwfc step cap route-only, 10:19 PM PT):** jobid 303, 17 runs since 10:17 PM PT: avg **29 s**, max 86 s (it was 206–316 s 4–8 PM PT under the previous version). `refresh_wmc_fmv_changed` 37 runs since 10:03 PM PT, all ok, 0–3,151 rows each. The stated watch (12-12 4–8 PM PT under ~160 s) still stands; the first night reads healthy. No revert.
- **`allday-version-premiums` (inbox `2026-12-12T0445Z` item 1):** `board-census` on `7457ebf` (after the ISR window) is green; the board renders clean. Self-cleared after one cache cycle. Part (b) of the filing (put the board on the snapshot ladder) folds into the standing ladder rule (item 1); not done tonight because the cause of the 7:39 PM timeout was the evening load window, not this board.
- **Inbox `0445Z` item 2:** `rpc-allday-ev-corrected-refresh` ran clean at 10:47 PM PT (91 s); `rpc-topshot-unsold-parallel-comps` next tick 6:53 AM PT. One failure each, not a finding.
- **Job 994 (Candy market board):** 3 runs since 10:31 PM PT, 16–18 s, 0 failures.
- **Code ships 12-11 evening (Candy Printing Premiums, Ballerz H-O-R-S-E, MFL, Panini fixes):** no regressions in CI or runtime errors except the log noise in item 15, which is the designed "skip large set" path logging at error level, not a wrong render.

## Inbox drained

- `2026-12-12T0445Z` (allday-version-premiums ISR failed read; two evening single failures): both items resolved by re-measurement above. No action needed.
- `2026-12-11T0106Z`: already answered by the 12-11 5:01 PM PT scheduled read (session log).
- Inbox left untouched (append-only).

## Queued for Trevor / Claude Code

1. **[P3, Claude Code, 9 nights] Move a direct-read board to the snapshot ladder when board-census names it.** Standing rule; `allday-version-premiums` was named once at 8:30 PM PT 12-11 and cleared on its own by `7457ebf`. Not named now.
2. **[watch, 7 nights] `get_set_activity` / entity-section timeouts (#266).** The 72 h read is PART 2 of the 12-12 1:17 PM PT scheduled task.
3. **[watch, 7 nights] `rpc-topshot-unsold-tier-comps`.** Act only on 3+ failures in 7 evenings.
4. **[watch, Cowork, 7 nights] First Sunday prune under the Candy proof rule: Sun 12-13 2:20 AM PT.**
5. **[watch, Cowork, 7 nights] `candy-tier-median-fmv` (job 977).** A filing only after two failures in a row.
6. **[P3, Claude Code, 6 nights] What rejects with a plain object on `/nba-top-shot/collection`?** Beacon 0 rows in 24 h.
7. **[P3, Claude Code, 4 nights] Port the census REUSE path to `candy-editions-ingest`.**
8. **[P3, any session, 4 nights] Candy Market cold read** — only on a visitor's `[/api/market] candy fetch err`.
9. **[watch, 5 nights] Job 886 close condition and job 990 parallel-on-base.** Job 886 (`rpc-saved-wallet-acquisition-fill`): 89 ok / 3 failed since 12-08; the last failure was 2:41 AM PT 12-10 (statement timeout on a CREATE), inside the 72-clean-run window that was to end 8:41 PM PT 12-11, so the window did not close clean — the clean count restarts from 2:41 AM PT 12-10. Job 990: 17 ok / 0 failed since 12-08.
10. **[P3, Claude Code + Trevor's call, 4 nights] UFC "Hype" editions have no series the site can show.**
11. **[watch, 1 night] `rpc-topshot-unsold-parallel-comps` 6:53 AM PT tick** after the 6:53 PM PT 12-11 statement timeout. Two in a row is the finding.
12. **[watch, 1 night] jobid 303 durations 12-12 4–8 PM PT under ~160 s** (the 10:19 PM PT migration's stated watch; first night avg 29 s).
13. **[P3, Claude Code, 1 night — NEW] Candy Printing Premiums logs its designed skip as an error.** `lib/candy/printing-premiums-server.ts` reads Candy set editions with `fetchAllPaged(..., { maxPages: 1, label: "candy-printing-premiums/editions" })`; for a set with ≥ 1,000 editions the label makes `lib/supabase-paginate.ts` `console.error("hit maxPages=1; result is partial")`, and the function then (correctly) shows no section — the header says sets over 600 editions are skipped. 20 error lines from 12 users on `/[collection]/set/[slug]` since 8:51 PM PT 12-11, which is now the top Vercel error group and will bury real ones. The render is honest; only the instrument is polluted. Suggested fix: count first (`select('id', { count: 'exact', head: true })` with the same filters) and skip above `MAX_EDITIONS` before the paged read, or drop the `label` on that one read and log a `console.info` skip line. **Why not shipped:** the file was committed 12-11 (hot-file rule) and the change touches a page read on production.

### Closed / dropped from last night's queue

- Item 2 (UFC price-withdrawal rule after the weekly re-price) — **closed**: PASS, read 12-11 10:00 AM PT (focus steer 12-11 item 16).
- Item 12 (Top Shot active-listings Task Scheduler feeder) — **closed**: the feeder ran again (last `topshot-active-listings-ingest` row 11:13 PM PT 12-11) and `detect_stalled_pipelines` is `[]`. If it goes silent again, the "Last Run Result" check still applies.
- Item 13 (DB growth; Candy −18 and All Day −120) — **closed**: DB +779 MB (half last night's), `net._http_response` shrank; Candy +22; All Day +19, as the steer predicted.
- Item 14 (kills 10:05 PM → 1:05 AM PT) — **closed**: 0 tonight; it was two spike nights, not a level.

## Shipped

Nothing. No item open tonight was both low-risk and outside a file committed in the last 48 h.
