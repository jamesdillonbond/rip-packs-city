# Overnight pass — Fri 2026-12-18 (~6:01–6:25 AM PT, OFF-HOURS)

**AMBER (0 trust breaches; Top Shot FMV `median_ratio` 0.882 crossed the 0.90 flag; #266 closure retracted; the scheduled fleet was dark 12-17 on a usage limit — one signup fell outside the next watch's window) · 0 shipped · idle: blocked (OFF-HOURS — fired 6:01 AM PT, one minute past the 00:00–06:00 window, so everything is queued) · oldest routed: `/nba-top-shot/collection` plain-object rejection, 11 nights (watch only)**

Items routed 3+ nights: `/nba-top-shot/collection` plain-object rejection (11, watch only, no row since 12-07), Candy Market cold read (9, trigger-only, 0 visitor errors). Neither is broken.

> ⚠ Environment note, scoped to **this cloud session**: push worked from the attached cloud clone (`git push --dry-run origin main` → "Everything up-to-date"; the clone started detached and was switched to `main`). No laptop folders used. `docs/FREEZE.md` absent. Trevor's machine and Claude Code push normally; commit as usual.

## Mode and clock

- DB `now()` 14:01 UTC = **6:01 AM PT**; the shell clock agrees (PST). This is **outside** the 00:00–06:00 window, so the run is MONITOR-MODE: review, triage and post-ship watch; docs only.
- ⚠ **There is no 12-17 overnight handoff.** Cause, per the daytime monitor's 6:05 AM PT filing (`2026-12-18T1405Z-rpc-daytime-monitor-scheduled-fleet-dark-12-17-usage-limit-mfl-census-lapsed.md`, landed mid-run): scheduled tasks failed all of 12-17 with `USAGE_LIMIT_REACHED`; runs from 1:28 AM PT 12-18 succeed. 12-17 was an unwatched day.
- Production `21cdd77` (`dpl_HpqVriYr9aW9WA74zddtaWpcQeet`, READY, 12-16 ~8:45 PM PT). No deploy since.
- ⏱ Pacing rule 5: `pipeline_runs` statement-timeout errors 31 in the last 24 h against 21 in the 24 h before. Nothing was pushed or swept, so the rule did not gate anything; recorded for the next pass.

## Health (Section 2)

- `rpc_ops_snapshot()` (6:01 AM PT): security invariants / secdef-anon / RLS-off / anon write holes all `[]`; `trust_health_breaches` `[]` (`public_board_slow_count` back to 0); `when_others_timeout_blind` 0; `sentinel_ts_uuid_editions_48h` 0; `trust_precompute_max_age_hours` 10.33 (breach 13).
- `stalled_pipelines` (2):
  - **`mfl-api-sync` silent 2,263 min (37.7 h)** at 6:01 AM PT, last run 4:18 PM PT 12-16 (the three runs in between never started — the usage limit). ✅ **Recovered on its own:** a run started 6:01 AM PT 12-18 and finished ok at 6:04 AM PT (1,557 listings written), so `/mfl/market` shows listings again. Nothing owed.
  - `panini-ingest` (residential runner) silent 564 min, severity info, `not_invoked` — the home box's known sleep mode. Not re-filed.
- Pipeline alerts: `ufc-aptos-census` 7/7 failed (Trevor declined Geomi spend 12-16, recorded under Declined; keyless restores 2 lanes) — known. `compute-pinnacle-pack-ev` 4/10, `pinnacle-catalog-*` atlas timeouts 2–3/10 — Atlas spells, retried. `candy-owner-cards-upstream-403 · high` (candy.io challenging every read since 12-13; 27 Solana big spenders unnamed) — built to fire this way, filed 12-15. Everything else info by design.
- Vercel runtime errors 24 h: 50 groups (the tool's CAP — see the instrument note below). Largest: ipfs-media gateway race 11 (by design), `pinnacle-image` `MODULE_NOT_FOUND` ~20 across groups (known since 10-19), trophy-challenges probe 9, All Day `get_team_squeeze` (below), the rest 1–7 hits of honest degrades. `panini_deal_board_all` 2 (was 7/24 h before the 12-16 7:09 PM PT fix).
- Client-error beacon: 0 rows in 24 h. Sentry dark (#34), not a reporter.
- `unmapped_sales` open 1,077 (1,058 on 12-16).

### Accuracy (R125, 7-day backtest)

- **Top Shot: published ALL n 32,989, `median_ratio` 0.882** (12-16: 0.917), abs err 21.1 %, within 25 % 54.8 %. Naive last3: 0.889 / 21.9 % / 54.0 %. HIGH 0.895 / 15.0 % / 63.7 %. **Crossed 0.90.** Both estimators fell together (published − naive −0.007, was −0.012), snapshots are fresh (`topshot_fmv_stale_hours` 0.2) and ingestion is current, so this reads as sales running ~12 % above a 30-day-anchored price — the market moving up, or a sale mix shift — not a pipeline fault. Error got *better* (24.0 % → 21.1 %). Watch: if published falls further while naive holds, it is the estimator.
- **All Day:** published ALL n 2,553, `median_ratio` 1.000, abs err $0.07 (naive 1.000).

### Deltas vs `metrics-latest.json` (12-16 1:10 AM PT)

- FMV HIGH+MED: Top Shot 7,386 → 7,241 (−145), Panini 28,917 → 29,245, All Day 1,672 → 1,568 (−104), Pinnacle 599 → 650, Candy 174 → 169, Golazos 9 → 9, UFC 0.
- Editions: Panini 70,184 → 71,280, Candy 21,743 → 21,720 (alias dedupe), others flat.
- DB 72,105 → 69,250 MB (daily wmc prune + `net._http_response` give-back).

## Post-ship watch (12-16 evening ships) — all healthy, nothing to revert

- `fmv-recalc` NO_DATA (deep-audit C-3): **0** snapshots with NULL price and a HIGH/MEDIUM/LOW label computed in the last 20 h. Holds.
- `topshot-market-summary-check`: 3:23 AM PT 12-18 row — Top Shot's 24 h 3,831 purchases / $22,850.76 against RPC's 3,831 / $22,850.76, gap 0.00 %. Two rows, both in band.
- `atlas-rearm-behind-opens`: 70 runs, 0 failed; `extra.behind` 48 → 14. On track for single digits.
- `topshot-atlas-auctions`: 37 runs, 1 failed; 20 listed, `awaiting_prices` 0.
- `fast-break-atlas`: 79 runs, 1 failed; latest tick `http_failed` 0.
- Job 65 (`rpc-allday-ev-corrected-refresh`, moved 5:45 PM PT 12-16): 6 of 6 clean since the move, 82–98 s. **Inbox `2026-12-17T0136Z` resolved by that move.**
- Job 1033 (`rpc-heavy-wallet-pack-history-cache`, every 2 h at :23): 20 runs in 40 h, **1 killed at 600 s (12:23 PM PT 12-17)**, three at 489–530 s. The margin is thin in the daytime too, not only at 2:23 AM. Watch carried.
- `panini_deal_board_all` warm: 2 timeout groups in 24 h (7 before the fix). Improved, not zero.
- Daily wmc prune (focus steer 3): ok every day, but **the backlog is not draining** — candidate wallets 501 / 428 / 492 / 520 (12-15 → 12-18), not reached 407 / 344 / 452 / 431, deleted 100k–225k rows a run. At ~89 wallets a run the candidate pool refills as fast as it is cleared. The 12-20 read should expect "not 0" and decide on budget or a second slot from these numbers.

## ⚠ Correction — #266 was not closed (the 12-16 handoff's closure rested on a capped instrument)

The 12-16 pass closed #266 on "0 `get_set_activity` groups in ~53 h" read from an **unfiltered** `get_runtime_errors` call. That call returns at most **50 groups**, most frequent first, so a 1-hit group falls off the list on a busy day. The same window read **route-filtered** (`/[collection]/set/[slug]`) shows two revalidation timeouts inside the 48 h criterion (`metallic-gold-le` 3:27 AM PT and `holo-icon` 5:23 AM PT 12-14 — already noted in known-issues #266 on 12-14 as wide sets, readers served the last-good copy). Since then: 4 reader-facing "degrading to empty" (`get_set_activity failed after retries`, last 1:19 PM PT 12-17) and revalidation timeouts on `holo-icon` (again 12:07 PM PT 12-17), `fit-check`, `run-it-back-for-the-win`, `run-it-back-origins` — all Top Shot. That is ~1 reader-facing failure a day against the ~12/day baseline, so the fix helped; the criterion was not met. Known-issues #266 still says 🟠 FIXED, verifying, which stands. The "lever if it grows" (index-only first pass for wide Top Shot sets, inbox `2026-12-14T1640Z`) is unchanged.

⭐ **Instrument lesson:** an absence claim from `get_runtime_errors` needs the `routes` filter. Unfiltered, a "0 groups naming X" on a day with 50 groups is the cap talking.

## New finding — All Day `get_team_squeeze` is the largest single reader-facing degrade on the site

- 7 days, `/[collection]/team/[slug]`: **11 reader-facing "team squeeze … degrading to empty"**, ~25 background revalidation timeouts across 15 All Day teams, 4 `[team] detail error` timeouts. **Every one is All Day** (`dee28451…`); no Top Shot team appears.
- The function is cheap at rest: Chiefs 160 ms, Titans 190 ms at 6:02 AM PT. Its 8 s `statement_timeout` is what kills it, so this is contention, not the steady-state plan.
- Its All Day arm LEFT JOINs `allday_edition_floor_ask` — a plain **view**, evaluated for every edition of the franchise before the `ORDER BY squeeze_pct … LIMIT 12` — and `edition_fmv_current` (a 37 MB table). Hypothesis only: under load the view's evaluation is the cost. Failures land at :03–:04, :08–:11, :26–:29, :39–:42 past the hour, no single job owns them.
- Not changed tonight (OFF-HOURS, and it is a read-path change on a live user surface). See queue item 2.

## Inbox dispositions

- `2026-12-17T0136Z` (All Day EV refresh 4:47 PM third timeout): ✅ resolved by the 12-16 5:45 PM PT schedule move (6/6 clean).
- `2026-12-17T0345Z` (pg_net DNS timeouts hold batches): informational filing; nothing actionable here, carried as context.
- `2026-12-18` monitor filing (fleet dark 12-17; MFL census lapsed): item 2 ✅ resolved (MFL run ok 6:04 AM PT); item 1 carried as queue item 1, with the 54 h sign-up read it asked for done above. (Inbox is append-only; dispositions are recorded here.)

## Queued for Trevor / Claude Code

1. **[P2, Trevor, 1 night — NEW] The scheduled fleet was dark 12-17 (`USAGE_LIMIT_REACHED`).** Check plan usage; if it repeats, thin the fleet (monitor filing `2026-12-18T1405Z-…`). Consequence read tonight over 54 h: **2 new sign-ups** (10:04 PM PT 12-16 and 8:52 PM PT 12-17). The 12-17 8:45 AM PT pending-signups watch failed, so the 12-16 one is outside the next run's 30 h window and was never reported — look at it by hand. (MFL census lapse: recovered 6:04 AM PT, closed.)
2. **[P3, Claude Code (attended), 1 night — NEW] All Day `get_team_squeeze` timeouts** — 11 reader-facing degrades + ~25 revalidation timeouts / 7 d, all All Day. First step: `EXPLAIN (ANALYZE, BUFFERS)` of the All Day arm for a big franchise (Chiefs, 49ers) in a busy minute (:26–:29), and compare against a variant that sorts and limits on `badge_editions` + `editions` first and joins `allday_edition_floor_ask` / `edition_fmv_current` to only the 12 survivors (the `squeeze_pct` order key does not depend on either). Ship only if buffers fall, not timings (CLAUDE.md, "a LIMIT bounds OUTPUT not COST").
3. **[P3, any session, 1 night — NEW] Top Shot FMV `median_ratio` 0.882 (< 0.90).** Re-read `fmv_sales_backtest('nba_top_shot', 7)` next pass. Escalate only if published falls further while naive holds (then the estimator, not the market).
4. **[watch, daytime monitor, 3 nights] Job 1033 `rpc-heavy-wallet-pack-history-cache`.** 1 kill (12:23 PM PT 12-17) + three runs ≥ 489 s in 20. A second kill in a week → split the cache refresh or raise its budget.
5. **[watch, 12-20 read, 1 night] Daily wmc prune backlog is flat (~430–520 candidate wallets), not draining.** Numbers above for the 12-20 decision.
6. **[watch, 11 nights] `/nba-top-shot/collection` plain-object rejection** — no `[object Object]` row since 12-07; stays a watch until a described row arrives.
7. **[P3, any session, 9 nights] Candy Market cold read** — only on a visitor's `[/api/market] candy fetch err`. 0 in the 24 h window.
8. **[P3, Claude Code, 2 nights] `panini_deal_board_all` hourly warm** — 2 groups / 24 h after the 12-16 7:09 PM PT one-pass fix (was 7). Improved; close at 0 for 48 h by a **route-filtered** read.

## Shipped

Nothing. OFF-HOURS run; no production change was made, nothing to revert.

## Addendum — 6:34 AM PT re-fire of the scheduled pass (monitor-mode, docs only)

> ⚠ Any limitation noted here is specific to **this cloud session**. Trevor's machine and Claude Code push normally. **Commit these files as usual.**

The nightly task fired a second time at 6:33 AM PT (it was scheduled for 1:01 AM PT). That is outside 00:00–06:00, so this run shipped nothing. It did not repeat the 6:01 AM pass above. It re-baselined and watched the four changes that landed after that pass.

**OFF-HOURS · GREEN · 0 shipped · idle: blocked (off-hours) · oldest routed: /nba-top-shot/collection plain-object rejection watch 11 nights** (unchanged from the 6:01 pass; this run did not re-read the queue).

- **Health (6:34 AM PT):** security `[]` ×4, `stalled_pipelines` `[]` (mfl-api-sync recovered), trust breaches `[]`, DB 69,332 MB. Prod `aa64954` READY (`dpl_BCYJxDiGCfyAmKU3x6V2A2WHF2Jd`). The three before it were CANCELED because a newer commit superseded each one. None errored.
- **24 h failures — the known class, not new:** `pack-nft-identity` 69/287 (pg_net `DNS time: 20003 ms`), `atlas-pack-sales-ingest` 89/1,440, `atlas-pack-market` 50/1,420, `wallet-backfill-allday` 25/444 (`atlas no response`). These are the pg_net DNS stalls from inbox `2026-12-17T0345Z`. `pg_net_dns_hourly` (6:05 AM ship) has rows and now records the rate hourly. Read its trend before changing anything.
- **Post-ship watch (6:05 → 6:26 AM PT ships):**
  - `get_topshot_open_trade_in_auctions`: anon exec false. `/insights/trade-in-auctions` returns 200, and the HTML contains the open Tatum auction ("NBA Cup MVP Moment"), so the panel renders. This was a fetch of the served HTML, not a browser DOM check.
  - `get_team_squeeze`: anon exec false. `idx_cl_v2_edition_active_price` `indisvalid=true`. Only ~20 min of data since the change, too short to judge. The 48 h runtime-log watch on "team squeeze get_team_squeeze failed" stays with the next pass.
  - `pg_net_dns_hourly`: populated.
  - Panini Squeeze footer republish: no DB part to check.
- **Shipped:** nothing. **Reverted:** nothing.
