# Overnight pass — Sun 2026-12-13 (~1:02–1:10 AM PT)

**GREEN (1 trust breach, evening-sample only) · 0 shipped · idle: no-work (every carried item was closed by the 12-12 evening sessions, and nothing new is SHIP-eligible) · oldest routed: Move a direct-read board to the snapshot ladder when board-census names it (P3, Claude Code) 10 nights**

Items routed 3+ nights (P3 or watches, none broken): board-census ladder rule (10), `get_set_activity` timeouts #266 (8, improving per the 11 PM PT 12-12 catch-up), Candy Sunday prune 12-13 2:20 AM PT (8; fires after this pass), `/nba-top-shot/collection` plain-object rejection (7), Candy Market cold read (5, trigger-only).

> ⚠ Environment note, scoped to **this cloud session**: push worked from the attached cloud clone (`git push --dry-run origin main` → "Everything up-to-date"). No laptop folders were used. `docs/FREEZE.md` absent. Trevor's machine and Claude Code push normally; commit as usual.

## Mode and clock

- DB `now()` 09:02 UTC = **1:02 AM PT**; shell clock agrees. Genuine overnight run, not frozen.
- Production `0f123de` (`dpl_WMxRhCfhjKUuAcFqLFXYpFVyRLZ8`, READY, ~11:41 PM PT 12-12). The two later tips (`d6d80ce` migration file, `4147d57` docs) were CANCELED by `ignoreCommand`, as designed. CI on `0f123de` green (all shards, smoke, dom-smoke, board-census); docs-only tip `4147d57` green on its docs gates.
- `main` moved 40+ commits on 12-12 evening (3J launch, listings feeder, email opt-outs). Nearly every recently touched file is hot (< 48 h), so nothing in them was eligible tonight anyway.

## Health (Section 2)

- `rpc_ops_snapshot()`: security invariants / secdef-anon / RLS-off / anon write holes all `[]`; `stalled_pipelines` `[]`; `when_others_timeout_blind` 0; trust 44 arms, **1 breach**: `public_board_slow_count` = 1 (`candy_offer_spread_board` 3,490 ms vs 3,000 at the 10:28 PM PT sweep). The monitor's 8:30 PM PT filing names it and the parallel-premiums board as evening-load symptoms; per its advice, nothing is changed off an evening sample. **Read the ~3:28 AM PT quiet sweep** before acting.
- Pipeline alerts: `daily-portfolio-snapshot` failure_rate 2/6 over 3 days (medium; 3 runs in the last 24 h, all ok) · Atlas/Cloudflare 403 info rows (attributed, nothing lost) · `wmc-fmv-stuck-resync` running-but-not-succeeding (focus item 17; the 12-12 12:54 PM PT chunked rewrite is its fix, first nightly run 4:33 AM PT).
- `pipeline_runs` failures 24 h: `panini-collector-walk` 6/169 ("short in N collections" / "no collection list"; same family as 12-10 and 12-11, 2–6 a day), Atlas-no-response wallet backfills 5/475, `atlas-pack-market` 4/1,422. No new family.
- Statement-timeout kills 10:05 PM → 1:05 AM PT: **0** (0 the same window last night).
- Vercel runtime errors, 6 h: 8 groups, all chronic singletons or the ipfs gateway race (×20). The 12-12 Candy Printing Premiums group is gone (shipped 12-12 morning).
- Client-error beacon: 1 row in 24 h.
- **FMV accuracy (R125), Top Shot 7 d:** published ALL n 24,419, median_ratio **1.000**, median abs err **16.7 %**, within 25 % **63.4 %** (naive last-3 16.7 % / 63.1 %); HIGH within 25 % 77.8 %. Flat (last night 16.0 % / 63.7 %).
- **DB size 69,858 → 67,283 MB (−2,575).** Explained: `wallet_moments_cache` 10,924 → 7,842 MB after the Saturday `rpc-weekly-wmc-reindex-1…6` + verify jobs (6:03–8:03 PM PT 12-12, all succeeded); rows intact (6.997 M). `net._http_response` 5,352 MB at 1 AM, as usual.

### Deltas vs `metrics-latest.json` (12-12 1:05 AM PT)

| metric | 12-12 | 12-13 | Δ |
|---|---|---|---|
| Top Shot HIGH+MED | 7,296 | 7,211 | −85 |
| Panini HIGH+MED | 26,842 | 28,089 | +1,247 |
| All Day HIGH+MED | 1,602 | 1,583 | −19 |
| Pinnacle HIGH+MED | 663 | 664 | +1 |
| Candy HIGH+MED | 162 | 166 | +4 |
| Golazos / UFC | 3 / 0 | 3 / 0 | 0 |
| Panini editions | 65,363 | 68,019 | +2,656 |
| Candy editions | 21,610 | 21,593 | −17 (alias dedupe pattern, focus 12-11 item 11) |
| DB MB | 69,858 | 67,283 | −2,575 (weekly wmc reindex) |
| unmapped_sales open | 1,058 | 1,058 | 0 |
| sentinel TS UUID 48 h | 0 | 0 | 0 |

## Post-ship watch (ships of the last 24–48 h)

- **jobid 303 (rwfc route-only fix, `20261212061946`):** read and closed PASS by the 8:45 PM PT 12-12 session (4–8 PM PT avg 89 s vs 254 s on 12-11). Two `deadlock detected` failures (3:57 and 4:17 PM PT) sit in that window; the evening read logged the 4:17 one beside a `refresh_wmc_fmv_changed` lock timeout in the same minute. 0 failures since 4:17 PM PT across ~50 runs. Not a regression of the fix; no revert.
- **`rpc-topshot-unsold-parallel-comps`:** 6:53 AM and 6:53 PM PT 12-12 both succeeded → closed.
- **`topshot_serial_board_targets` 55 s ceiling (11:50 PM PT 12-12) and the feeder retry (`0f123de`):** watch lives on the laptop log; first sweeps after the change are 12-13. Not measurable from here (no laptop folder); the `targets_unavailable` `ok=false` row is the DB-visible residual — 0 so far.
- 3J funnel, wallet-first and email opt-out ships: carry their own watches (`usage_events` `trophy-share-cta-click` surface `challenge-case-top`, through the 3J close Mon 12-14 6 PM PT). No runtime error groups trace to them.

## Inbox dispositions

- `2026-12-13T0135Z` (component coverage red on `main`): **self-cleared** — CI green on every commit since `ca117530` (catch-up 11 PM PT 12-12). Its item 2 (one board-census failure) and item 3 (startup-timeout cluster at 5:16 PM PT): no repeat seen.
- `2026-12-13T0435Z` (public_board_slow breach, two boards; DNS blip): symptoms under an IO spell. Still 1 board over at 10:28 PM PT; re-read on the quiet sweep. DNS timeouts: not re-read (back to 0 by 8 PM PT per the filing).
- `2026-12-12T1640Z` (Candy Printing Premiums count-first ledgered, not on main): closed — shipped `0fb3ad2bd` 12-12.
- `2026-12-12T0445Z` (All Day version premiums ISR-cached failed read): rolls into the standing board-census ladder rule (queued item 1).

## Shipped

Nothing. Every item the 12-12 overnight handoff queued was closed by the evening sessions (items 7, 10, 11, 13, the listings feeder, the jobid 303 watch) or is a trigger-only watch; the one new signal (an evening-slow board) must not be acted on from an evening sample.

## Queued for Trevor / Claude Code

1. **[P3, Claude Code, 10 nights] Move a direct-read board to the snapshot ladder when board-census names it.** Standing rule; no board named on the last 3 smokes.
2. **[watch, 8 nights] `get_set_activity` / entity-section timeouts (#266).** 2 groups in 6 h (both 8:14–8:27 PM PT 12-12); "improving" per the 11 PM PT catch-up.
3. **[watch, Cowork, 8 nights] First Sunday prune under the Candy proof rule: Sun 12-13 2:20 AM PT.** Fires after this pass; its own scheduled read covers it.
   ↳ **Read 12-13 ~10:45 AM PT:** the run was killed at 600 s and deleted nothing (Candy 1,380,038, none deleted); contained 7:08 AM PT by `20261213150628`. Detail under item 9 of `docs/handoff-2026-12-06-overnight-pass.md`. Next read: Sun 12-20 2:20 AM PT.
   ↳ **[P3, Claude Code (attended), new 12-13 ~10:51 AM PT] The wmc prune backlog (963,337 rows / 526 wallets) will not clear in one 450 s run, and the run slows its neighbours.** Measured: the per-wallet delete is bound by cold heap reads (~1 block per row, ~1.15 ms a read), not by the Candy proof join. Proposal to size before shipping: a smaller budget (~120 s) on a daily slot with no 200 s neighbour, so the backlog drains in slices and no run holds the disk for 7 min; it changes the function, its pin, and the 8-day expectation for `weekly-wmc-prune` in `app/api/admin/pipeline-health/route.ts`. Until then expect `ok=false` + `stopped_early` on Sun 12-20 and possibly a job 968 failure beside it. Measurement under item 9 of `docs/handoff-2026-12-06-overnight-pass.md`.
4. **[P3, Claude Code, 7 nights] What rejects with a plain object on `/nba-top-shot/collection`?** Beacon 1 row in 24 h.
5. **[P3, any session, 5 nights] Candy Market cold read** — only on a visitor's `[/api/market] candy fetch err`.
6. **[watch, 1 night — NEW] `candy_offer_spread_board` over budget on the ~3:28 AM PT quiet sweep?** Evening read 3,490 ms vs 3,000. If it is still over on a quiet sweep, re-baseline from a warm EXPLAIN (BUFFERS) or give it a stored copy; never raise `max_ms` off an evening sample.

### Closed since the last handoff
- Items 3, 5, 9 (unsold-tier-comps, `candy-tier-median-fmv`, job 886/990): **closed** — no failures in 40 h (7b5dde9).
- Items 7, 10, 11, 13 and the jobid 303 watch: **closed** (0e0b815, 7b5dde9, 33e6edd).

## Closed by the 12-13 daytime session (Claude Code cloud; note added 6:40 PM PT)

- **Item 3 (first Sunday prune), closed:** job 199 was killed at 600 s at 2:20 AM PT and rolled back. Candy's proof rule held (0 Candy candidates). The prune is now budget-stopped at 450 s (`20261213150628`). The Sun 12-20 run is read by standalone task `trig_01UsyhfGhqJSKQYjwrVDtt7e`.
- **Item 6 (`candy_offer_spread_board` on the quiet sweep), closed:** 1,988 ms at 3:28 AM PT, under the 3,000 ms budget. No change.
- **New queue from that session:** `docs/handoff-2026-12-12-morning-candy-premiums-count-first.md`, last section (`## Queued for Trevor / Claude Code`), plus the `focus.md` steer of 12-13 ~6:40 PM PT.
