# Hardcourt.io — what it is and how RPC can support it

Trevor 2026-11-27: research Hardcourt's games and see how RPC can **support** what they built, not compete with it. Read 2026-11-28 in Trevor's Chrome from hardcourt.io (home, /rules, /challenge-tracker). Hardcourt says it is not affiliated with Top Shot, Dapper, the NBA or the WNBA. Contact: X @HardcourtIO (no other contact is listed).

## What Hardcourt is

Daily fantasy basketball (NBA and WNBA) played with your own Top Shot Moments. You verify your account by listing a Moment at a price Hardcourt gives you, then cancel the listing.

**Lineup.** Each game night you pick 5 starters and 1 bench from players with a game, one Moment per player. The bench auto-activates if a starter is ruled OUT, or you can swap it in manually. Each slot locks at its player's tip-off.

**Slot score:** Base + (Boost × Tier) + Serial + Depth. The lineup score is the sum of the 5 active starters.
- **Base:** PTS ×1, REB ×1.2, AST ×1.5, STL ×3, BLK ×3, TO ×−1.
- **Boost:** each Moment's play type maps to a stat. The amount above the player's 10-game average in that stat earns a bonus: PTS ×0.75, REB ×1.5, AST ×2, 3PT ×2, STL ×4.5, BLK ×4.5.
- **Tier:** multiplies the boost only. Common and Fandom ×1, Rare ×1.10, Legendary ×1.25, Ultimate ×1.5.
- **Serial:** only the highest applies. #1 is +5, a jersey-number match is +3, a "perfect serial" (the last serial of a retired edition or parallel) is +1.
- **Collection depth:** holding the same player at the same tier earns a flat bonus. 100+ Common is +1, 20+ Rare +2, 5+ Legendary +3, 2+ Ultimate +4.
- **Tiebreaker:** every Moment you own of your lineup players, weighted Common 1, Fandom 1, Rare 2, Legendary 5, Ultimate 10.

**Other games and features:**
- **Daily Free:** free nightly contest, scored live.
- **Paid contests:** entry in BC, their in-game currency with no cash value, paid out less a fee.
- **Shootaround:** a free 20-player pack for people without a verified collection.
- **Pickup:** over/under calls. Three free featured calls a night; backing a call with BC is optional.
- **Head to Head:** BC stakes, with a 10% rake.
- **The Cage:** their own Hardcourt Cards, which level up and earn Stamps for big nights.
- **Team Building, the Hall, Exchanges and Trade-In:** trading Top Shot Moments for BC or cards.
- **Blacktop and Open Gym:** hosted challenges.
- **Paid tiers:** Season Pass, Pro at $9.99 a month, and Rings bought by card.

**Challenge Tracker:** for each night of Top Shot's weekly "The Wheel" challenge, it shows the top 5 for that night's stat, the player Top Shot named, and a buy link to Top Shot.

## What RPC already has that Hardcourt players need

| Hardcourt input | RPC source |
|---|---|
| Every Moment a collector owns, tier, serial | `wallet_moments_cache`, editions |
| Play type per Moment | `editions.play_category` (Dunk, 3 Pointer, Layup, Assist, Reel, Jump Shot, Block, Steal, Handles, Floater, Hook Shot, Hustle, Redemption) |
| Jersey number (jersey-match +3) | `editions.jersey_number`, `nba_players.jersey_number` |
| #1 serial, last serial of a retired edition | serials + circulation on editions |
| Tonight's projected stat line | `nba_player_projections` (ESPN blend, same as Fast Break) |
| 10-game averages (the boost line) | `nba_player_game_stats` (stored nightly since 11-27) |
| Who plays tonight, who is OUT | `nba_games`, projection injury status |
| Depth counts per player per tier | `wallet_moments_cache` |

## Ways RPC can support it (ranked by value to collectors)

1. **A Hardcourt lineup helper on RPC.** For a signed-in collector, score every eligible Moment under Hardcourt's five layers from tonight's projection. Pick the best Moment per player, which is exactly Hardcourt's "choose the one with the best bonuses". Then show the best 5 + bench and a "Set it on Hardcourt" link. This is the same machinery as the Fast Break optimizer.
   - **One gap:** Hardcourt does not publish which stat each play type maps to. 3 Pointer → 3PT, Assist → AST, Block → BLK and Steal → STL are obvious, but Dunk, Layup, Jump Shot, Reel, Handles, Floater and Hook Shot are not.
   - **To fill it:** read the "Beat X.X for boost" line on a few cards in a verified Hardcourt account, or ask @HardcourtIO.
2. **Hardcourt bonuses on RPC Moment and player pages.** Mark a Moment's Hardcourt serial bonus (#1, jersey match, perfect serial). Show a player's depth toward Hardcourt's thresholds, for example "14 of 20 Rares for +2". That lets a collector see what to buy for Hardcourt, linking to Hardcourt for the game.
3. **The Wheel, side by side.** RPC's /challenges already tracks Top Shot challenges. Link Hardcourt's nightly leader view from the Wheel challenge page; RPC adds which of your Moments qualify (Top Shot Debut, Rare, Legendary, Ultimate) and their cost.
4. **A data hand-off.** RPC's FMV and box-score tables could price Hardcourt's Trade-In and its packs of real Moments, or feed their boost lines. That is a partnership conversation with @HardcourtIO, not a build.

**Two cautions:**
- **Paid games:** link only to Hardcourt's free games (Daily Free, Shootaround, free Pickup calls). Do not promote BC stakes, backing, or the paid passes.
- **Verification:** Hardcourt verifies an account by having the collector list a real Moment, which anyone can buy until the listing is cancelled. Any RPC copy that points there should say so.

## Daily lineups in Trevor's own account (12-05)

Trevor 2026-12-05: "set all my Fastbreak and hardcourt + cage lineups every day". A daily scheduled task runs in his Chrome (signed in to Top Shot, Hardcourt and RPC). Only free entries are made: a saved Hardcourt lineup enters the Daily Free by itself, and the Cage is free. Paid contests (BC), Head to Head, Card Duels and Pickup backing are never touched. A lineup already set for the night is left alone.
- **Hardcourt lineup:** `lib/hardcourt/lineup-picker.ts`. `HARDCOURT_PICKER_SOURCE` runs on hardcourt.io/lineup and reads every Moment Hardcourt lists for tonight from its `Add <name>, <Tier> <Play type>, serial <n>` buttons, plus each Moment's "Beat X" line, OUT flag and JERSEY tag. It scores each Moment with `HC_SCORE_JS`, which is pinned to `lib/hardcourt/scoring.ts` by `__tests__/hardcourt-lineup-picker.test.ts`. The projections come from RPC (`window.__rpcProj`). Each name may carry RPC's aliases from `nba_player_aliases` (`Alex Sarr|alexandresarr`), so a player Hardcourt spells differently still scores (12-06: Hardcourt's "Alexandre Sarr" and "Carlton Carrington"); a player listed under two spellings counts once. It then picks the 5 starters and the bench and clicks SAVE LINEUP. Hardcourt's own page names each play type by its stat (Points, 3 Pointer, Assist, Rebound, Block, Steal), so the play-type gap above does not apply here.
- **The Cage:** play every card with a game tonight whose player is not OUT, up to five (12-05: 3 of 24 could play; Onyenso OUT, so Taylor Hendricks + the Trail Blazers team card), then SAVE ENTRY.
- **First run, by hand, 12-05 ~1:30 PM PT:** Tatum (Rare Points), Avdija (#1 Ultimate Rebound), Clingan (#1 Legendary Block), Ty Jerome, Paul George; Ausar Thompson on the bench. Entered in the Daily Free.

## Decision for Trevor

Which of 1–4 to build first. 1 and 2 need the play-type → stat map. 3 is a link and a qualifying-Moments list. 4 is outreach.
