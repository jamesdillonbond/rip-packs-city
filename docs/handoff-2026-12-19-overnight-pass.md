# Overnight pass — Sat 2026-12-19 (~1:02–1:15 AM PT, scheduled, Cowork cloud)

**GREEN (1 trust arm red for one tick: `topshot_sold_floor_asks_found` 58, cleared by the same tick; security [] ×4; stalled []; 0 client errors) · 0 shipped · idle: routed-to-claude-code (an attended Claude Code session was still committing at 1:03 AM PT) · oldest routed: `/nba-top-shot/collection` plain-object rejection, 13 nights (watch only)**

Items routed 3+ nights: `/nba-top-shot/collection` plain-object rejection (13, watch only), Candy Market cold read (11, trigger-only), job 1033 (5 → closed below). None is broken.

> ⚠ Environment note, scoped to **this cloud session**: push worked directly from the cloud clone on `main` (`git push --dry-run` exit 0). Trevor's machine and Claude Code push normally. Commit as usual.

## Why nothing shipped

The evening Claude Code session (`docs/handoff-2026-12-18-evening-autonomous-session.md`, 6:50 PM → ~2:50 AM PT) was still active: `origin/main` moved during this run (`f3ec127`, 1:03 AM PT). It shipped 11 items in the last 6 h, so every file worth touching is hot, and its last production deploy was 12:25 AM PT. Under the collision gate and pacing rule 1 this pass is review + docs only. Nothing found tonight needs a change before that session's queue is read.

## Reviewed

- Inbox since the last pass: `2026-12-19T0135Z`, `0153Z` (resolved by the evening session), `0204Z` (resolved), `0305Z` and `0735Z` (fsync stalls → Trevor's Supabase Support question, queued below). No new filings after `0735Z`.
- Post-ship watch on the evening session's ships (re-measured here, independently of its 1:03 AM read):
  - Job 1033 (budget 240 s): 10:23 PM PT 183 s, 12:23 AM PT 314 s, both `succeeded`. No 600 s kill. **Closed as a watch.**
  - Job 1046 `panini-deal-board-all-mv`: 10 runs since 10:42 PM PT, all succeeded, 20–176 s (only the first over 75 s). No `panini_deal_board_all` Vercel error after 8:07 PM PT.
  - Job 984 at :02: 544 s (10:02 PM) → 126 s (11:02 PM) → **37 s (12:02 AM) → 57 s (1:02 AM)**. Back with its :32 runs once the fsync window passed, which fits the storage reading in item 1.
  - Player-slug fix: deploy `dpl_AVjmdWX7…` READY, no runtime group attributable to it.
  - `apply-fmv-haircut`: its watch is the 2:35 PM PT run, not yet due.
- Production: `346b37b` READY (`dpl_AVjmdWX7TLyjteph7PdCPK1vjdDV`). The later docs-only commits were CANCELED by `ignoreCommand`, which is expected.

## Health (read 1:02–1:10 AM PT)

- `rpc_ops_snapshot()`: security invariants / secdef_anon / rls_off / anon_write_holes all `[]`; `stalled_pipelines` `[]`; R118 check 0; `function_search_path_drift` `[]`; sentinel TS UUID editions 48 h = 0.
- **Trust breach `topshot_sold_floor_asks_found` = 58** (breach 50). Single tick: the 1:00 AM PT `ts-sold-floor-clear` run was a `full` pass that found 58 and cleared 58. The ten ticks before it found 1–20. This is the known sales-burst class (ledger 12-02: 120 → 103 → 160 → 5). It is a finding only if ≥ 50 holds for 3+ ticks.
- Pipeline failures 24 h are the known upstream classes, and each pipeline's last run is ok: `pack-nft-identity` 44 / 288 (pg_net DNS timeout, last fail 8:58 PM PT), `atlas-pack-sales-ingest` 34 / 1,440 and `atlas-pack-market` 28 / 1,432 (Cloudflare 403), `wallet-backfill-*` ~24 / 490 (`atlas no response`, last fail 4:46 PM PT).
- **`lock-check-batch`: 5 failures / 48 in 24 h**, each `get_lock_check_batch: nba_top_shot: statement timeout` at 125–134 s. Three sit in the 10 PM PT fsync window (10:08 and 10:38 PM PT) or the 4 PM one. The 12:38 AM PT run is outside both windows and still wrote 482 rows (partial run, `ok=false`, honest). New watch, item 5.
- Vercel runtime errors 6 h: 29 groups, almost all 10:02–10:50 PM PT (the fsync window, already filed in `0735Z`). After it: one `trophy-challenges/probe` 3 s read (12:38 AM PT), one Golazos market-cap tile 8 s read (12:08 AM PT), one franchise panel 10 s read (1:02 AM PT), one `wallet-backfill` lock timeout (12:37 AM PT). All are single occurrences.
- Client-error beacon: 0 in 24 h. Statement-timeout `pipeline_runs` rows 24 h: 27 (31 last pass).
- FMV HIGH+MEDIUM vs the 12-18 6:34 AM PT pass (9:35 PM PT recompute): Top Shot 7,241 → **6,974 (−267)**, All Day 1,568 → 1,451 (−117), Panini 29,245 → 29,909, Pinnacle 650 → 756, Candy 169 → 137, Golazos 9 → 9. Top Shot daily sales are normal (12-15..12-18: 3.4k–4.4k a day; 11-12..11-23, the days leaving the 30-day window: 3.0k–5.8k), so ingestion is not short. That is the second Top Shot drop in a row (−145 the night before). Watch, item 6. **Not filed as a defect:** the 12-11 steer shows what a defect looks like here (MEDIUM → NO_DATA, or a drop on a day whose 30-days-ago had ordinary sales), and I did not read the transitions.
- R125 backtest not re-run. The evening session measured it at ~100 s during the fsync stall and asked that it not be run at night. The Monday read covers it.
- DB 73,613 MB (69,332 at the last pass; `net._http_response` swings ~3 GB a day). Editions: Panini 71,280 → 72,898, Candy 21,720 → 21,733. Unmapped sales open 1,077 → 1,058.

## Queued for Trevor / Claude Code

1. **[P2, Trevor, 2 nights] Supabase Support question: the 4 PM and 10 PM PT windows are storage fsync stalls.** Exact text in inbox `2026-12-19T0305Z`, with the 10 PM numbers in `0735Z` (checkpoint syncs 90 s / 111 s). Tonight's job 984 numbers support it: back to 37–57 s once the window passed.
2. **[P2, Trevor, 3 nights] Plan usage.** The fleet was dark 12-17 on `USAGE_LIMIT_REACHED`. This run fired on time.
3. **[watch, next pass, 2 nights] `apply-fmv-haircut` 2:35 PM PT 12-19.** Expect `ok=true` with Panini `not_applicable`.
4. **[watch, 2 nights] `panini-deal-board-all-mv` job 1046.** 10 / 10 ok. Close after one daytime cycle.
5. **[watch, 1 night — NEW] `lock-check-batch` Top Shot picker timeouts.** 5 of 48 runs in 24 h failed at ~130 s. The 11-28 note recorded 0 `batch_read_errors` in 24 runs. Most fall in the fsync windows. The 12:38 AM PT one does not. Next read: count `batch_read_errors` runs across a full day. 2+ outside the stall windows → read the picker's buffers per call for the Top Shot group only (pgss queryid `696026922022888777` is cumulative since the last reset, so diff it across one run).
6. **[watch, 1 night — NEW] Top Shot FMV HIGH+MEDIUM −267 at the 9:35 PM PT recompute** (−145 the night before). All Day −117. Next pass: split the change by transition (MEDIUM→LOW vs →NO_DATA/STALE) before calling it the market.
7. **[watch, Mon 12-21 3:37 AM PT, 2 nights] Top Shot MEDIUM in the $2–10 band** (naive led published in wk 12-07).
8. **[watch, ~12-25, 2 nights] All Day ≥ $1 MEDIUM paired −5.3 pts vs naive.**
9. **[P3, any session, 2 nights] Job 984 at :02.** 37 / 57 s tonight after the window, so this is the storage question (item 1), not a schedule lever.
10. **[watch, 12-20 read, 3 nights] Daily wmc prune backlog** (~430–520 candidates).
11. **[watch, 13 nights] `/nba-top-shot/collection` plain-object rejection.** No `[object Object]` row since 12-07.
12. **[P3, any session, 11 nights] Candy Market cold read.** Trigger-only: a visitor's `candy fetch err`. None in 24 h.

### Closed tonight

- Job 1033 (5 nights): two runs under the 240 s budget, no 600 s kill.

## Inbox dispositions

`0135Z` → item 1 (same window, root cause in `0305Z`). `0153Z`, `0204Z` → resolved by the evening session. `0305Z`, `0735Z` → item 1. No inbox file was moved or edited.
