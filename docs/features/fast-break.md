# Fast Break (NBA Top Shot) — feature doc

Trevor, 2026-11-27: "How can we continue to build what we've started with Fastbreak for Top Shot?" → "Yes" (in-season QA) → "Yes do it all" / "Go. Connect to the repo".

## The rules, as Top Shot runs them in 2026-27 (researched 2026-11-28 from the help center's 4 Fast Break articles, the 10-19 announcement and the live nbatopshot.com/fastbreak page)

**Modes**
- **Classic** — any Moment in your collection counts.
- **Pro** — each run is themed to upcoming drops; nights are built around the next drop's sets, flagship Rare/Legendary sets (MGLE, Holo Icon incl. Top Shot 50, Cosmic, Holo MMXX), Top Shot Debut Moments and reward-badge Moments (Challenges, Leaderboards, Crafting). Pro targets run lower (11-28: 10 3PM + 20 3PA vs Classic's 32 assists). Pro run prizes (Nov 16–29): 1st an NBA Origins Case, 2–10 a Box each, 11–50 two Collector Packs each.
- **Historic** — free; simulated games between legends (career averages scaled to 36 min, with variance). Night contest: **"Score the most Fast Break Points"**. Five legends under a **350 Roster Points** budget; owning a Moment of a legend cuts his rating — the best tier you own sets it: 5 % (Common/Fandom), 10 % (Rare), 15 % (Legendary), 20 % (Ultimate); any Moment of the player counts, for that player only. Re-read on the live page 11-28 ~3:40 PM PT (it supersedes the help article where they differ):
  - **Scoring:** Point +1 · Rebound +1 · Assist +2 · Steal +3 · Block +3 · Turnover −1 · Three-pointer made +0.5 · Double-double +5 · Triple-double +10. (The card "AVG" is only PTS + REB + 2·AST + 3·STL + 3·BLK.)
  - **Games lock one by one** (11-28: five simulated games, two already Final mid-afternoon, the rest 5:00–5:30 PM PT). A card whose game has started reads **"Game started"** and cannot be picked or swapped out.
  - **Prizes (Nov 16 – 29):** daily 1st $25 … 11–20th $3 credit; run 1st $100 … 51–100th $3 credit. "Tied entrants share the prizes for the places they cover." The help article's older text (top-100 daily, top-240 run, a 5-win pack) no longer matches the page.

**A night (Classic / Pro)**
- Pick five players; each night names stat targets ("Combine for 32 Assists", "… 18 3PM + 40 3PA") the lineup's combined line must beat to WIN the night.
- **No Captain** in the 2026-27 regular season (Trevor 11-28; the live page shows five plain slots — "Empty" ×5 — and a BENCH that "subs in after the last game" if a starter sits). An earlier version of this doc listed a 1.5× Captain carried over from the playoff format; that was wrong. `runHasCaptain()` returns false for every `thresholds` run whatever `fast_break_runs.has_captain` says.
- One **bench** player subs in after the last game if a starter sits; a "Ruled Out" player can be swapped after his tip-off if he did not play. Injury tags appear only on game day.
- A player is locked once his game starts. **RPC (11-28 evening):** `/api/fast-break/tonight` leaves out players whose game has started (status not `scheduled`, or tip-off passed), from both the lineup and the whole-slate comparison, and says how many (`startedGames`, `startedLeftOut`) — a lineup that includes them is one Top Shot will not let you set. **Saved lineup (11-28 late evening):** the Classic/Pro reader now also sends the collector's saved lineup from its aria-labels (`Remove <name> from Slot N` open · `<name> locked in - game started` · `Remove <name> from bench` · `<name> locked on the bench`), stored by `fast_break_ingest_saved_lineup` in `fast_break_saved_lineup` (per user, run, night; delete-then-insert; service_role only). `/tonight` treats a saved starter as locked once he is marked locked or his game has started, and the bench as locked once any game has started; locked players are passed as `fixed` / `fixedBench` to the optimizer, which fills only the open slots (cost counts free players only; the look-ahead's tomorrow is not forced). Response: `lockedInLineup`, `lockedWithoutProjection`, `savedLineupFailed` (a failed read says so on the page instead of implying nothing is locked). Tests: `__tests__/fast-break-classic-lineup-reader.test.ts` (real reader, planted-defect checked), the tonight route, the optimizer and the component. **First live run (5:51 PM PT) read an EMPTY lineup:** at narrower windows Top Shot collapses the panel behind `Expand lineup` and the slots are not in the DOM; the reader now clicks it first, and omits `lineup` when it reads no slot (unknown ≠ "nothing saved", so a stored lineup is not wiped). Re-run 5:56 PM PT stored all six (Trae, Nembhard, Şengün, VanVleet locked; Giddey slot 1 open; SGA locked bench) and the page showed them kept. **Ruled-out swap:** Giddey was OUT and Top Shot still offered `Remove Josh Giddey from Slot 1` after his game started (the rule: a ruled-out player who did not play can be swapped). So `/tonight` trusts Top Shot's own open/locked label when it was captured AFTER the relevant tip-off; only a pre-tip-off capture falls back to "his game started → locked". **Bench sub (Trevor, 6:16 PM PT: "I didn't swap out Giddey since I had someone in the bench spot"):** a ruled-out starter left in his slot sits and the locked bench subs in. `/tonight` now scores that "keep him" lineup with the bench counted in his slot (`subFor`, bench shown as spent) and takes it when it clears the targets at least as often as any swap — with every game tipped it is the only lineup Top Shot allows (the 6:07 PM ship returned NO lineup there: one open slot, nobody addable). Response `benchSub {out, sub}`; the page says so.

**Runs, leaderboards, prizes**
- A run is 11–13 game nights. **Run leaderboard = total nights won**; tiebreak = average daily-leaderboard finish across the run. **Daily leaderboard = total accumulated score for that night's stat(s)**; ties split the combined prizes for the places covered (serial tiebreakers are NOT used for prizes).
- Classic run prizes (Nov 16–29): 1st $500 … 51–100th $10 credit; daily 1st $100 … 11–25th $5; milestones 7 wins $5, 12 wins $50 credit. **Top 50 of any Classic or Pro run → Fast Break Finals** (invite-only, Mar 30 – Apr 11, 2027); Classic Final top 10 win an NBA Finals suite seat; the Pro Final plays for cash. An open Classic run continues alongside the Finals.
- The Rewards article still describes a lowest-serial-sum tiebreaker for the Daily Leader reward and milestone packs; the main article (newer) says serial tiebreakers are not used for prizes.

**Uses per run ("fatigue") — VERIFIED 116/116 against one wallet's live "N of M plays left" cards, 11-28**
- Per Moment: max(price band of Top Shot's **own average sale price** — none/$0 → unlimited "Hall of Fame", $0.01–10 → 1 "Draft Pick", $10.01–50 → 2 "Starter", $50.01–300 → 3 "All-Star", $300.01–1,000 → 4 "MVP", $1,000.01+ → unlimited; tier floor — Common/Fandom 1, Rare 2, **Legendary 4**, Ultimate unlimited).
- Per player: the Moment with the most uses ("Fast Break will prioritize the Moment that has the most usages").
- RPC reads the ASP from `badge_editions.avg_sale_price` (`get_fb_eligible_players_v3`). Models that did NOT match: RPC FMV 106/115, ASP without tier floors 60/116, Legendary unlimited 91/116.
- Last spring's playoff format ("score the most points", 2–3 players + Captain) is the `max_points` objective and keeps `/api/fast-break/optimize` + `FastBreakClient`.

## Data (all live 2026-11-27)

| object | what |
|---|---|
| `fast_break_runs` | one row per run. `objective = 'thresholds'` for regular-season runs. **No writer — runs are added by hand.** |
| `fast_break_nights` | each night's targets for a run (`targets` jsonb, keys = `nba_player_game_stats` columns). **Recorded by hand** from the Fast Break page; Atlas `GameEngineService/GetContest` needs a user JWT. Contest id pattern: `contest-run-nba-classic-YYYY-MM-DD-YYYY-MM-DD`. |
| `nba_player_game_stats` | ESPN box scores, one row per player per final game; `fp_dk` generated. Written by the `nba-espn-projections` lane (kind `boxscore`, last 3 days, ≤ 12 games a tick). Season backfilled 11-27 (288 games; 3 May playoff games 404 at ESPN). |
| `nba_player_projections` | now also `proj_three_attempts`, `proj_fgm/fga/ftm/fta`. Every stat = (3 × ESPN season number + n × season-to-date actual) / (3 + n); method gets `+form-k3`. Players ESPN does not project fall back to their actual season averages (`espn-season-actual-v1`). |
| `get_fb_eligible_players_v3(wallet, run, user)` | per player: best Moment, Top Shot ASP, uses (NULL = unlimited), THIS user's times used, remaining. v2 (FMV-priced, run-wide uses) is superseded. |

## Why the blend (walk-forward backtest, 11-01..11-26, 3,221 player-games, each game predicted only from games before it)

ESPN's "season projection" never moved (all 277 players checked were identical every night of a week). DK-FP MAE: ESPN 8.78 · season-to-date average 7.72 · blend k=3 7.72. Stars (ESPN ≥ 30 FP): 9.44 → 8.68. Nightly top-10 overlap with the actual top 10: 5.12 → 5.48.

## Optimizer — `lib/fast-break/threshold-optimizer.ts`

Maximises P(every target cleared). Each stat total ~ Normal(Σ projected, k_stat × Σ projected × 1.3), k from this season's box scores (pts 3.02, reb 1.39, ast 1.22, stl 1.09, blk 1.08, 3PM 1.15, 3PA 1.06, FGM 1.20, FGA 1.33); (a Captain would count 1.5×, but thresholds runs have none); targets are joined with their measured correlation (11-28): two targets use the exact bivariate normal — 3PM↔3PA 0.67, FGM↔FGA 0.76, PTS↔FGM 0.93, FTM↔FTA 0.94; pairs under 0.1 stay independent (`STAT_CORRELATION`, from 4,747 player-games of 10+ minutes, each game minus the player's own average). Multiplying the two chances had understated nights like "10 3PM + 20 3PA". Pool = top 20 by coverage, all 5-combinations (× each Captain when a run has one). Within 1 point of the best odds it prefers the lineup that spends the fewest scarce plays (unlimited Moments are free).

Backtest on the 10 completed nights of the Nov 16–29 run, whole slate, no ownership limit: **9 of 10 nights won**, stated odds averaged 0.89 vs 0.90 realised (calibrated). The real constraint is the collector's own Moments and uses.

## Looking one night ahead (11-28)

A run is won on nights won and a play spent tonight is gone tomorrow. On Classic nights, when the run's next night has targets and projections, `planTwoNights()` picks tonight's lineup for both nights. The candidates are tonight's 12 most likely lineups, plus the best lineup without each limited-play player of tonight's best, and without each pair of them. It keeps the one with the highest P(tonight) + P(best tomorrow with the plays it leaves). It moves off tonight's best only for at least +0.02 expected nights. The page names who is held and both expected-night figures. Pro runs it too, over the next night's own Moment list (below). ~0.3 s on a 120-player slate.

## Pro look-ahead (11-28)

Pro restricts each night to its own Moment list, so the look-ahead could not reuse tonight's Pro pool. The sync reader now also opens the NEXT night's chip and records that night's cards (`fast_break_topshot_cards`, `next_night_cards` in the ingest result). `/api/fast-break/tonight` on Pro plans tomorrow from every eligible Moment restricted to tomorrow's cards, with tomorrow's plays-left. No cards synced for tomorrow → no look-ahead (never a plan over the wrong pool).

## Historic (11-28) — `?mode=historic`

Top Shot's Historic mode (`nbatopshot.com/fastbreak?league=simulation`, contests `run-fb-historic-*`): pick 5 legends with Roster Points ≤ 350 (rules above). The pool is the legends of tonight's simulated games, and each legend's Roster Points carry the collector's own discount, so the pool is per-collector and comes only from the sync reader.

- Writer: reader on the Historic page → `POST /api/fast-break/topshot-sync` with `kind:"historic"` → `fast_break_ingest_historic` → `fast_break_historic_pool` (per user × night, delete-then-insert). Service role only.
- Optimizer: `lib/fast-break/historic.ts` `bestHistoricLineup` — exact DP over count × Roster Points (checked against brute force). **Projection = card AVG + expected double-/triple-double bonus** (each stat Poisson around its average; a 21.8/11.1 big gains ~+3.4). Turnovers and threes are not on the cards, so they stay out. ⚠ Whether a triple-double also earns the +5 is not stated; RPC assumes it stacks (well under a point at these averages).
- **Started games (11-28 evening):** the reader records "Game started" per card; the optimizer drops a started legend unless he is already in the saved lineup, in which case he is **kept** (locked) and the other slots are filled with what is left. The 2:20 PM ship missed this — it recommended Elvin Hayes after his game had started.
- **Collector discount (11-28 evening):** the reader keeps each card's undiscounted RP and rate (`base_rp`, `discount_pct`; Top Shot's discounted RP = base − round(base × rate), true on every card read). `discountUpgrades()` re-runs the optimizer with each better tier for every pickable legend and names the cheapest tier that most improves tonight's lineup ("Own a Rare X Moment (−10 %): 76 → 72 RP, +4 points").
- **Saved lineup (fixed 11-28 ~4:20 PM PT, Trevor's screenshot):** legends in the collector's saved lineup LEAVE the card list — 11-28 was 45 cards + 5 lineup = the night's 50 (10 teams × 5). The reader had parsed the lineup panel's text, which `main.innerText` includes only at some window widths, so it missed all five (Gilmore, Malone, Cheeks, Iverson, Payton) and RPC optimised over 45. It now reads each lineup legend from its slot row, keyed by the `Remove <name> from Slot N` button. A slot row shows only RP/PTS/REB/AST; `/api/fast-break/historic` fills STL/BLK from the newest earlier sync that read the same legend as a card (career averages don't change), else he stays a lower bound ("at least"). Test: `__tests__/fast-break-historic-reader.test.ts` runs the real reader on a page of that shape. **Locked slots (5:01 PM PT):** once a lineup legend's game starts, his Remove button is replaced by an `<svg aria-label="<name> locked in - game started">`; the reader reads both, so a started lineup legend stays in the lineup as locked (the 4:20 PM reader would have dropped him).
- **Keep checks:** RPC counts a lineup legend's hidden steals/blocks as 0, so its pick can wrongly drop him. For every open lineup legend it would drop, `keepChecks()` re-runs the optimizer with him kept and shows the gap and the steals + blocks per game he needs to close it (gap ÷ 3) — e.g. 11-28: Malone 0.9, Cheeks 2.0, Iverson 4.1.
- ⚠ Legends already in the collector's saved lineup show only PTS/REB/AST on Top Shot (no STL/BLK), so their score is a LOWER BOUND; the route and page say "at least".
- Read: `GET /api/fast-break/historic` (signed in) — failed read = 500, nothing synced = `not_synced`.
- The Atlas GameEngineService needs a Top Shot JWT; RPC does not use it.

## Surfaces

- `/nba-top-shot/fast-break` (un-parked 11-27) → `ThresholdLineupClient` when the active run's objective is `thresholds`. **Classic / Pro tabs** (`?mode=pro`, 11-28) — each mode has its own active run (`fast_break_runs.mode`, `fetchActiveRun(db, mode)`).
- `POST /api/fast-break/tonight` → targets, lineup + bench, odds per target, the whole-slate best and who the wallet lacks. When synced Top Shot cards exist for (user, run, night) their plays left override RPC's count. **Pro night:** picks only from the synced card list (Pro restricts Moments; RPC cannot derive which); no synced list → `pro_eligibility_unknown`, never "no eligible players"; the whole-slate comparison is omitted (it would ignore the restriction).
- `POST /api/fast-break/lineup` → saving counts plays against `get_fb_eligible_players_v3` uses (this user only) on a `thresholds` run (unlimited stored as 99).

## Sync from Top Shot (11-28) — the run/night/plays-left writer

- **Reader:** `TOPSHOT_READER_SOURCE` in `lib/fast-break/topshot-sync.ts` (one copy; offered as a bookmarklet by `TopShotSyncCard`). Runs on the collector's own signed-in `nbatopshot.com/fastbreak?mode=classic|pro`: clicks each date chip to read its objective and contest id, reads every player card's `title` ("N of M plays left" / "Unlimited plays"), then sends the tab to `rippackscity.com/nba-top-shot/fast-break?mode=…#topshot-sync=<payload>`. The payload rides in the URL **fragment** — never sent to a server by the browser.
- **Receiver:** `TopShotSyncReceiver` (page) POSTs it to `POST /api/fast-break/topshot-sync` (session user + pinned wallet, never the body's) → `fast_break_ingest_topshot(jsonb)`: run keyed by the contest-id prefix (`contest-run-nba-<mode>-<runStart>`; the suffix is the NIGHT date), end = last night, one active run per mode, nights + `fast_break_parse_targets()` targets, `fast_break_topshot_cards`, and `fast_break_player_uses` synced to Top Shot's count.
- **Schedule:** a twice-daily scheduled task in Trevor's Chrome runs the reader on Classic then Pro (see the ledger entry of 11-28 for its name). Other collectors run the bookmarklet themselves.
- **Your run record (11-28):** each date chip's status (WON / LOST / OPEN / UPCOMING …) rides along in the sync into `fast_break_user_nights`; the page shows "Your run on Top Shot: won X of Y nights · N to play". Top Shot ranks a run on nights won. No synced rows → nothing shown, never a zero record; fewer synced results than the run's nights → "only partly synced", never a short record. The reader records every chip from its own label (date + result) and retries the click 3× for the objective — one 11-28 run had dropped 5 of 13 nights when a click didn't register.
- An unmapped objective clause parses to `{}` → the night reads `targets_unknown`, never a guessed target. Add the phrase to `fast_break_parse_targets`.

## Track record (11-28) — is the model right?

- `/api/cron/fast-break-predictions` (vercel.json, hourly at :41) writes `fast_break_predictions` for each active `thresholds` run: the best 5 + bench from the WHOLE slate (no ownership) and the chance it gave of clearing every target. Re-written each hour until the night's first tipoff, never after — the projection blend folds finished games into the season line, so a later write would know the answer. No known tipoff → written once.
- The same route scores past nights from `nba_player_game_stats` (`lib/fast-break/track-record.ts`): the bench replaces the first starter who sat (a Captain, on a run that had one, would count 1.5×), a pick with no row in a final, box-scored game did not play. `cleared` stays NULL until every pick's game is final **and** has box rows.
- Shown on the page as "This run, the best lineup RPC picked from the whole slate cleared X of Y nights; it had given those nights a Z% chance on average" — the gap between the two numbers is the calibration read. Telemetry: `pipeline_runs` 'fast-break-predictions' (`extra.scored / predicted / locked / still_pending`).

## Owed / next

1. Re-measure `STAT_CORRELATION` and `STAT_DISPERSION` mid-season; read the track record's predicted-vs-cleared gap before changing either.
2. Historic mode (350 roster points, ownership discounts) is not modelled.
3. Hardcourt.io support and an X "tonight's targets" post are open ideas (areas/hardcourt-io-support).
