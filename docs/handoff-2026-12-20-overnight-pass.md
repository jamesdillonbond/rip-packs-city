# Overnight pass — Sun 2026-12-20 (~1:01–1:30 AM PT, scheduled, Cowork cloud)

**GREEN (security [] ×4, stalled [], trust 45/45 ok, 0 human client errors) · 0 shipped · idle: routed-to-claude-code (the attended evening session shipped 7 DB changes between 3:21 and 7:32 PM PT; every lever tonight touches its files or its jobs) · oldest routed: `/nba-top-shot/collection` plain-object rejection, 14 nights (watch only)**

Items routed 3+ nights: `/nba-top-shot/collection` plain-object rejection (14, watch only), Candy Market cold read (12, trigger-only), plan usage (4, Trevor), daily wmc prune backlog (4, now a finding: item 3). None is broken for users.

> ⚠ Environment note, scoped to **this cloud session**: push worked directly from the cloud clone on `main` (`git push --dry-run` clean). Trevor's machine and Claude Code push normally. Commit as usual.

## Why nothing shipped

The 12-19 afternoon/evening sessions shipped seven production DB changes (FMV clamp, haircut skip scan, Fast Break ingest, wmc Fast Break cover index, Atlas offer cover index, job 303 sliced procedure, sales covering index). Their watches are the work tonight, and each candidate lever below touches one of those jobs or a hot file. The new finding (item 1) has one sample, so it is a read, not a change.

## Reviewed

- Inbox since the last pass: `2026-12-19T1636Z`, `1745Z` (checkpoint change, applied 10:40 AM PT), `1935Z`, `2026-12-20T0134Z`. `1935Z` item 2 and `0134Z` item 2 (Candy wmc lock timeouts) → the 7:28 PM PT job-303 ship; early read below. `0134Z` item 1 (3:35 PM PT cluster) → investigated, item 1. No inbox file was moved or edited.
- Production: last READY deploy unchanged (code commit `ac96047`); every later commit was migration/docs-only and CANCELED by `ignoreCommand`, as expected.

## Post-ship watch (12-19 ships)

| Ship | Read tonight | Verdict |
|---|---|---|
| Job 303 sliced procedure (7:28 PM) | 33 runs since 7:37 PM PT, all `succeeded` / `CALL`, avg 44 s, max 176 s. `candy-wallet-refresh` lock timeouts since 7:28 PM PT: **0** (15 in the prior 24 h). | Early good. ⚠ The evening is quiet: the 12-18 evening also had none. The real read is the daytime 12-20 busy runs. |
| Atlas offer cover index, job 942 (6:46 PM) | 11 runs since 7:38 PM PT, all succeeded, **avg 4 s, max 7 s** (was 35 s avg, 5/48 failing). | Holding. One more daytime cycle, then close. |
| Sales covering index for `get_team_detail` (7:32 PM) | Franchise-panel bound lines in Vercel: 1, at 5:39 PM PT (before the index). None after. | Holding; evening only. |
| Checkpoint `checkpoint_timeout=15min` (10:40 AM) | Checkpoints with sync > 20 s: **16 in 9.4 h before** (1:10–10:33 AM PT 12-19), **3 in 14.3 h after** (1:03 PM 24 s, 3:33 PM 58 s, 5:03 PM 29 s). Statement-timeout kills in the 9:30–11 PM PT window: **0** tonight vs **10** on 12-18. | Strong early signal. The 3–5:30 AM PT window (today) is the next read. |
| `apply-fmv-haircut` (2:55 PM fix) | The 2:35 PM PT run predates the fix: `ok=false`, 3/9 legs (All Day upstream timeout, UFC leg-start deadline). | Next read 2:35 PM PT 12-20. |
| Job 1046 `panini-deal-board-all-mv` | 22 / 22 succeeded since 7:42 PM PT, max 119 s. | **Closed.** |
| Fast Break ingest + wmc cover | No `/api/fast-break` error group in 8 h of Vercel errors. | No Pro sync in the window, so unproven; read on the next game night. |

## Health (read 1:02–1:25 AM PT)

- `rpc_ops_snapshot()`: all four security arrays `[]`; `stalled_pipelines` `[]`; trust 45/45 ok (`topshot_sold_floor_asks_found` 4); R118 0; search-path drift `[]`; sentinel TS UUID 48 h 0.
- Alerts: `ufc-aptos-census` 7/7 (Geomi credit cap, known 12-16); `pinnacle-catalog-floor-refresh` 3/9 (Cloudflare 403, base rate); `topshot-parallel-on-base-watch` 3/9 (known-issue #251 watch, firing as designed); `panini-rookie-board` 1 run not succeeding (info).
- Statement-timeout kills in `pipeline_runs`: 77 in 24 h vs 27 the 24 h before. By PT hour: 2–9 AM 51 (the morning window, before the checkpoint change), 3 PM 13 (item 1), every other hour ≤ 4. Pooled across the 10:40 AM change, so not a regression reading.
- Vercel runtime errors (8 h): 14 groups, all count ≤ 3 except `ipfs-media: another gateway answered first` (55, known benign race). ISR revalidations timing out: `get_set_activity` ×3, `get_player_top_sales` (Brunson), `get_team_squeeze` (Broncos). `/api/fmv-recalc` hit its 300 s limit once at 5:27 PM PT.
- Client-error beacon: 2 in 24 h, both automated; 0 human.

## Finding — the 3:35 PM PT cluster (inbox `0134Z` item 1)

1. **Job 70 `rpc-refresh-misattrib-candidates` (`35 23 * * *` UTC = 3:35 PM PT) ran 558 s on 12-19, against 50–77 s on each of the 7 days before** (130 s on 12-12). Its window, 3:35:03 → 3:44:21 PM PT, is exactly the cluster (3:35–3:45). Its function `refresh_topshot_misattrib_candidates()` does a **non-concurrent** `REFRESH MATERIALIZED VIEW mv_topshot_misattrib_candidates`; the Postgres log shows readers waiting on an `AccessShareLock` on that MV at 3:37 and 3:42 PM PT, the two `topshot-misattrib-atlas-resolver` (job 720) failures.
2. The checkpoint ending 3:33:36 PM PT synced for **57.7 s** (longest file 19.7 s), the largest after the 10:40 AM change, and finished just before job 70 started. So the order is: a storage fsync stall, then a 10× slower job 70. Whether job 70 caused the other ten lanes' timeouts or suffered the same IO is not separable from one sample. ⛔ Do not attribute the cluster to job 70 on this.
3. **Next read:** job 70's 3:35 PM PT run today (12-20), its duration and the checkpoint sync just before it. If it is ~55 s and nothing clusters, 12-19 was the fsync stall. If it is slow again on a clean checkpoint, the refresh is the lever: `REFRESH … CONCURRENTLY` (needs a unique index on the MV) or move it off 3:35 PM.

## Finding — daily wmc prune is not draining (watch due 12-20)

The 5:54 AM PT prune (job 1024, 120 s budget) has `stopped_early=true` every day with **candidates 492 → 520 → 483** (12-17 → 12-19), pruning 40 / 89 / 16 wallets a day. The backlog is flat, not falling to 0. Today's 5:54 AM run and the 7:45 AM PT standalone task (`trig_01UsyhfGhqJSKQYjwrVDtt7e`, no Supabase connector) are due after this pass. If today's run also leaves > 400 candidates, the 120 s budget cannot drain it: compute rows/s across the three runs and decide between a second daily slot and a larger budget (an attended decision; the 12-13 prune ran inside the Sunday 2:20 AM kills).

## Queued for Trevor / Claude Code

1. **[P2, Trevor, 3 nights] Supabase Support question: the storage fsync stalls.** The checkpoint change cut stalls > 20 s from 16 in 9.4 h to 3 in 14.3 h, but one 58 s stall remained at 3:33 PM PT. Still worth asking whether the volume's fsync latency is expected. Text in inbox `2026-12-19T0305Z`.
2. **[P2, Trevor, 4 nights] Plan usage.** The fleet was dark 12-17 on `USAGE_LIMIT_REACHED`. This run fired on time.
3. **[watch, 12-20 3:35 PM PT, 1 night — NEW] Job 70 duration** (finding above).
4. **[watch, 12-20 5:54 AM PT, 4 nights] Daily wmc prune backlog** (finding above).
5. **[watch, 12-20 daytime, 1 night — NEW] Job 303 sliced + Candy lock timeouts.** 0 since the ship, evening-only sample.
6. **[watch, 12-20 3–5:30 AM PT, 1 night — NEW] Checkpoint change, morning window.** 12-19's 3–5 AM PT hours had 8 / 12 / 10 statement-timeout kills.
7. **[watch, 12-20 2:35 PM PT, 3 nights] `apply-fmv-haircut`** after the skip-scan fix. Expect `ok=true`.
8. **[watch, 1 night — NEW] Job 942 + `get_team_detail` cover indexes.** Close after one daytime cycle.
9. **[watch, Mon 12-21 3:37 AM PT, 3 nights] Top Shot MEDIUM in the $2–10 band.**
10. **[watch, ~12-25, 3 nights] All Day ≥ $1 MEDIUM paired −5.3 pts vs naive.**
11. **[P3, any session, 3 nights] Job 984 at :02.** Storage question (item 1), not a schedule lever.
12. **[watch, 14 nights] `/nba-top-shot/collection` plain-object rejection.** No `[object Object]` row since 12-07.
13. **[P3, any session, 12 nights] Candy Market cold read.** Trigger-only: a visitor's `candy fetch err`. None in 24 h.

### Closed tonight

- `panini-deal-board-all-mv` job 1046: 22/22 since 7:42 PM PT.
- `lock-check-batch` Top Shot picker timeouts and the Top Shot HIGH+MEDIUM −267: closed by the 12-19 4:59 PM PT ledger entry (0 picker errors in 20 runs; the drop was read before the day's recompute). Tonight Top Shot HIGH+MEDIUM is 7,544.
- Job 1033: closed 12-19.

## Metrics (vs 12-19 1:10 AM PT)

FMV HIGH+MEDIUM: Top Shot 6,974 → 7,544 (+570), Panini 29,909 → 30,757 (+848), All Day 1,451 → 1,667 (+216), Pinnacle 756 → 904 (+148), Candy 137 → 192 (+55), Golazos 9 → 9. Editions: Panini 72,898 → 74,794, Candy 21,733 → 21,902. DB 73,613 → 72,450 MB. Unmapped open 1,058 (flat). Sentinel 0.
