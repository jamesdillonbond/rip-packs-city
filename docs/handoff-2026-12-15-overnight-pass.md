# Overnight pass — Tue 2026-12-15 (~1:02–1:10 AM PT)

**AMBER (1 trust breach: `public_board_slow_count` = 3, already filed and re-measured as 4:28 PM PT spell collateral) · 0 shipped · idle: no-work (nothing new is SHIP-eligible; every inbox item re-measured as collateral or already handled) · oldest routed: `get_set_activity` timeouts #266 watch 10 nights (re-dated by Trevor to Wed 12-16)**

Items routed 3+ nights (P3 or watches, none broken): #266 `get_set_activity` watch (10, close decision Wed 12-16 per Trevor), `/nba-top-shot/collection` plain-object rejection (9), Candy Market cold read (7, trigger-only). The board-census ladder rule left the queue (Trevor declined it as a queue item on 12-14 1:51 PM PT).

> ⚠ Environment note, scoped to **this cloud session**: push worked from the attached cloud clone (`git push --dry-run origin HEAD:refs/heads/main` → "Everything up-to-date"). The clone started on a detached HEAD equal to `origin/main` (`5e03cfe`); local `main` was reset to `origin/main` before any work. No laptop folders used. `docs/FREEZE.md` absent. Trevor's machine and Claude Code push normally; commit as usual.

## Mode and clock

- DB `now()` 09:02 UTC = **1:02 AM PT**; the shell clock agrees (PST). Genuine overnight run, not frozen.
- Production `779db08` (`dpl_B1QArJk1TPbqEsRAZ368eMjjHKoU`, READY, ~11:35 PM PT 12-14). Tip `5e03cfe` (docs) CANCELED by `ignoreCommand`, as designed.
- ⏱ Pacing rule 5 tripped: statement-timeout kills 10:02 PM → 1:02 AM PT = **12** (prior three nights 0 / 0 / 0 by the same query). This pass pushed docs only (no build), so nothing had to wait. Breakdown below.

## Health (Section 2)

- `rpc_ops_snapshot()`: security invariants / secdef-anon / RLS-off / anon write holes all `[]`; `stalled_pipelines` `[]`; `when_others_timeout_blind` 0; trust 44 arms, **1 breach** (`public_board_slow_count` 3; `trust_precompute_max_age_hours` 5.3, so the arms are fresh).
- Pipeline alerts: Atlas/Cloudflare 403 and `panic: no nft` rows, all `info`, each with 200s in the window. Plus `apply-fmv-haircut` `running_but_not_succeeding` (medium) — the known 2:35 PM PT 3/9-leg upstream timeout (inbox `2026-12-15T0136Z`, the leg-order watch). The pipeline runs once a day; nothing new tonight.
- **Kills 10:02 PM → 1:02 AM PT (12):** `refresh-insights-cache` 4 (lanes `parallel-premiums`, `market-cap`, `panini_deal_board_all`), `lock-check-batch` 2, one each for `check-alerts`, `daily-portfolio-snapshot`, `pinnacle-metadata-backfill`, `analytics-smoke`, `topshot-parallel-sales-followup`, `candy-listings-indexer`. Most sit 10:08–11:13 PM PT, the window where the evening session applied several migrations and three deploys. `refresh-insights-cache` lane timeouts are not new (12 on 12-13, 7 on 12-14) and every run stayed `ok=true`. **None names the two boards laddered at 10:43 PM PT** (`allday-scarcity`, `set-squeeze`); rows written rose 19 → 21 per tick, as expected with two more boards. Quiet now: 1 session in IO wait at 1:04 AM PT.
- Vercel runtime errors, 6 h: 19 groups, each 1–2 hits, all honest degrades (franchise panels over 10 s, `get_team_squeeze`, `pack_lifecycle`, wallet-summary, one PGRST002 at 7:17 PM PT 12-14, one `/api/fmv-recalc` 300 s timeout at 10:28 PM PT; `fmv-recalc` ran ok every tick since).
- Client-error beacon: not re-counted this run (the 12-14 count was 1 row / 24 h).
- **FMV accuracy (R125), 7 d:**
  - Top Shot: published ALL n 35,184, median_ratio **0.938**, median abs err **24.2 %**, within 25 % **51.7 %**. Naive last-3 n 33,988: 0.933 / 25.0 % / 51.3 %. HIGH 0.941 / 16.0 % / 62.4 %.
  - All Day: published ALL n 3,016, median_ratio **1.000**, abs err 35.9 % / **$0.07**. Naive 1.000.
  - Top Shot moved from 1.000 to 0.938, but the naive estimator moved identically. That makes it the sale mix, not the estimator: 12-14 had **11,644 Top Shot sales**, against 3,000–5,600 on each of the seven days before. Their median price was **$0.49**, spread over 2,567 editions; only 9 sales were on editions created in the last 7 days. Both ratios are inside 0.90–1.10.
- DB 69,324 → 71,514 MB (+2,190; `wallet_moments_cache` refill continues and `net._http_response` is at its overnight peak; not split per table this run).

### Deltas vs `metrics-latest.json` (12-14 1:05 AM PT)

| metric | 12-14 | 12-15 | Δ |
|---|---|---|---|
| Top Shot HIGH+MED | 7,231 | 6,691 | **−540** (MEDIUM 5,113 → 4,590) |
| Panini HIGH+MED | 28,504 | 28,693 | +189 |
| All Day HIGH+MED | 1,566 | 1,401 | −165 |
| Pinnacle HIGH+MED | 646 | 630 | −16 |
| Candy HIGH+MED | 132 | 113 | −19 |
| Golazos HIGH+MED | 6 | 9 | +3 |
| UFC HIGH+MED | 0 | 0 | 0 |
| Editions (Panini / Top Shot / Candy) | 68,883 / 15,667 / 21,595 | 69,655 / 15,679 / 21,593 | +772 / +12 / −2 |
| unmapped_sales open | 1,148 | 1,058 | −90 |
| sentinel TS UUID editions 48 h | 0 | 0 | — |

**Top Shot −540 HIGH+MED is not filed as a defect yet — it is a hypothesis to read on the 12-16 pass.** The snapshot is from the 9:35 PM PT 12-14 recompute. It lands on the same day as the 2.5× sub-dollar sale burst above, and `fmv-recalc` ran ok every tick (stale 0.2 h). A defect would look different: MEDIUM → NO_DATA, or a fall that keeps going while daily volume returns to ~4–5k. Read the 12-15 9:35 PM PT recompute: if MEDIUM recovers toward ~5,000 as the burst's volatility leaves the recent-sales window, this was the burst; if it keeps falling, diff the editions that moved MEDIUM → LOW and file it.

## Post-ship watch (changes in the last ~48 h)

| shipped | metric | tonight |
|---|---|---|
| 10:43 PM PT 12-14 — All Day scarcity + Set squeeze on the snapshot ladder | `refresh-insights-cache` errors naming either board; board-census naming them | 0 of 10 ticks since name either board; rows written 19 → 21. ✅ |
| 10:15 PM PT 12-14 — heavy-wallet pack history cache (jobid 1033) | scheduled runs complete | 10:23 PM PT killed at 600 s (evening spell); **12:23 AM PT succeeded in 142 s**. ✅ for now; the 2:23 AM PT run is the second read. |
| 10:30 PM PT 12-14 — Fast Break stat-code fix | errors on the reader | none in Vercel 6 h. ✅ |
| 10:00–10:15 PM PT 12-14 — R118 classification, `rpc-match-reconstructed-rips` cron_heavy, pg_net 4xx arm | `when_others_timeout_blind`, alerts | blind 0; the candy.io card lane does not appear in the alerts. ✅ |
| 5:54 AM PT 12-14 — jobid 1024 daily wmc prune, first run | ok + stopped_early, < ~150 s | ok, `stopped_early` true, 121 s, 186,246 rows deleted, 90 of 530 wallets pruned, 440 not reached. ✅ — the 12-20 read task follows the backlog. |

No regression attributable to a recent ship; nothing reverted.

## Focus-file steers read

- Job 633 at :04 (revert rule to 12-18): 4:04 AM PT runs 12-11..12-14 = 57 / 27 / 34 / 40 s, all under 90 s. The 1:04 AM PT run tonight: 33 s, succeeded. No revert.
- `job startup timeout` at :07 since 12-11 (to 12-24): **0**.
- Job 994 (Candy market board): 24 runs / 24 h, 0 failures, max 54 s.

## Inbox dispositions (filings since the last pass)

- `2026-12-15T0136Z` (5:30 PM PT): item 1 done by the 10:43 PM PT ladder ship (re-checked above); item 2 is spell collateral (no repeat in a quiet window: 1 IO-wait session at 1:04 AM PT); item 3, the Atlas 403 share — read below, **not** an upstream-access item.
- `2026-12-15T0435Z` (8:30 PM PT): item 1 was re-measured at 10:10 PM PT as 4:28 PM PT spell collateral — the 3:28 AM PT probe is the next read. Item 2: honest degrades, same singletons tonight. The stale `v_insights_trophies` state row is still a held data DELETE for an attended session.
- `2026-12-15T0735Z` (11:30 PM PT): item 1 — jobid 1033's 12:23 AM PT run succeeded (142 s); retire it if 2:23 AM PT also succeeds. Item 2 — job 633's 1:04 AM PT run succeeded (33 s); job 920's 1:33 AM PT run falls after this pass (its last run, 10:33 PM PT, was killed at 300 s; the two before took 43 s and 60 s) — left to the 4:30 AM PT daytime-monitor tick (queued item 6).
- No filing moved or edited (inbox is append-only).

### Atlas 403 share (asked by `2026-12-15T0136Z` item 3)

`atlas-pack-market`: 16 failures in 1,419 runs and 7 in 1,415 over the two 24 h windows (≈1 % and 0.5 %); none of the failure rows carry `403` in `error` (they read "N page(s) failed"; the 403s show in the attributed `atlas-pack-book-upstream-403` arm: 3 of 679 pages in 2 h, last 200 at 1:02 AM PT). `member-wallet-usernames-atlas`: 6 of 143 runs failed with 403 in one window, 0 of 144 in the other. Inside the documented 5–15 % Cloudflare base rate per page; every lane had a 200 in the last hour. Not rising enough to file.

## Queued for Trevor / Claude Code

1. **[watch, Trevor, 10 nights] `get_set_activity` / entity-section timeouts (#266).** Trevor re-dated it to **Wed 12-16**: close then only if Vercel shows 0 `get_set_activity` groups over the 48 h after the fix (`20261214042127`, live 8:20 PM PT 12-13). Tonight's 6 h list had 0 `get_set_activity` groups.
2. **[P3, Claude Code, 9 nights] What rejects with a plain object on `/nba-top-shot/collection`?** Beacon ~1 row / 24 h.
3. **[P3, any session, 7 nights] Candy Market cold read** — only on a visitor's `[/api/market] candy fetch err`.
4. **[watch, 1 night — NEW] Top Shot HIGH+MED −540** (MEDIUM 5,113 → 4,590) on the day of the 11,644-sale sub-dollar burst. The 12-16 pass reads the 12-15 9:35 PM PT recompute (see Deltas).
5. **[watch, 1 night — NEW] jobid 1033 at 2:23 AM PT** — a second clean run retires `2026-12-15T0735Z` item 1. A kill in a quiet window means the refresh does not fit 600 s for every heavy wallet: one wallet per tick, not a higher timeout.

6. **[watch, 1 night — NEW] job 920 (`rpc-refresh-candy-edition-holders`) at 1:33 AM PT** — its 10:33 PM PT run was killed at 300 s in the evening window. A clean 1:33 or 4:33 AM PT run retires `2026-12-15T0735Z` item 2; a second kill in a quiet window is a finding.

### Closed since the last handoff

- Board-census ladder rule: **closed** as a queue item (Trevor declined 12-14 1:51 PM PT; it re-enters only when the census names a board).
- jobid 1024 first-run watch: **closed** (ok, stopped_early, 121 s; see post-ship table).
