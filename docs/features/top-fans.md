# Top Collector Leaderboard — top collectors of every team and player (code name: Top Fans)

Shipped 2026-11-27 (Claude Code cloud). Trevor: "Each team and player should have top fans on their hubs. This should reflect on their collection-specific hubs, along with a similar table on their aggregated hubs, with those tables showing filters/toggle-able for each of the supported collections. These tables should show top collectors by Moment/Pin/Card count, FMV, and special serial count owned (only count each Moment/pin/card once, if they have multiple special serials on it like a 1/1 that is both #1 and perfect)."

## Where it shows

| surface | read |
|---|---|
| `/<collection>/team/<slug>` (incl. Pinnacle franchises) | `team`, key = the page slug |
| `/<collection>/player/<slug>` and `/disney-pinnacle/character/<slug>` | `player`, key = that collection's `players.id` + name (Pinnacle keys on the character name) |
| `/teams/<league>/<slug>` (franchise hub) | one `team` read per collection panel that answered + Panini `franchise` (`NBA:blazers`); chips switch collection |
| `/players/<slug>` (player hub) | one `player` read per ok panel, **one table per sport group** (a name is not a person) |

Rank toggle: Moments / Pins / Cards (by collection) · FMV (default) · Special serials (disabled on Pinnacle: serials not tracked).
Components: `components/entity/TopFansSection.tsx` (server, fetch) → `components/entity/TopFansTable.tsx` (client). Pure helpers: `lib/entity/top-fans-format.ts`, `lib/entity/top-fans-targets.ts`. Tests: `__tests__/top-fans.test.ts`.

## Data

Migration `20261128000240_audit_20261127_entity_top_fans.sql`.

- `refresh_entity_top_fans(collection_id)` rebuilds one collection in one transaction (readers see the old set until COMMIT), logs pipeline `entity-top-fans` (`ok=false` + error on failure; previous set stands).
- `entity_top_fans` keeps only owners ranked ≤ 25 by ANY metric per entity (the Panini player grain alone is 2.2 M owner rows). `entity_top_fans_totals` = holders / items per entity. `entity_top_fans_runs` = last refresh per collection.
- `get_entity_top_fans(collection_id, kind, key, name, limit)` (service_role only) returns NULL when the collection was never refreshed (rendered "couldn't load", never "no fans"), else the union of the top `limit` by each metric. `holders` is NULL when a team spans several labels (an owner could be under each).

Owner sources (the copy under each table says which):

| collection | source | note |
|---|---|---|
| Top Shot | `wallet_moments_cache` ∪ `topshot_ownership` (`walk_missed_at IS NULL`), one row per Moment id, newer observation wins | partial: wallets RPC walked + the index's sets |
| All Day, Golazos | `wallet_moments_cache` | wallets RPC has looked up only |
| UFC Strike | `ufc_aptos_census` (source `aptos_census`, **full census**, 2026-12-06) when `ufc_aptos_census_is_complete()`; else `wallet_moments_cache` (never complete, never ranked) | every Moment on Aptos by holder; listed Moments count for the seller; UFC Strike's own (issuer) account excluded; the dealer once taken for its store counts since 2026-12-24; Flow Moments not counted; owners are Aptos addresses with no username |
| Candy | `wallet_moments_cache` (daily full census); treasury + ME escrow excluded | ⛔ never lower() a Solana key |
| Panini | `panini_card_serials` by owner username; blank owner and BURNT excluded | special = `is_special` |
| Pinnacle | `mv_pinnacle_render_owners`, `NOT is_system` | no serials → special NULL |

Special serial = #1, perfect (serial = edition circulation) or jersey (serial = `editions.jersey_number`), in ONE `count(*) FILTER (… OR … OR …)` — a 1/1 counts once. FMV = edition FMV (`edition_fmv_current`; `candy_fmv_current`; `pinnacle_catalog.fmv_usd`) × items; `fmv_items` < items shows an asterisk.

First fill 2026-11-27 ~4:00–4:12 PM PT (run times, as `postgres`): Top Shot 78 s (2.80 M Moments, 12,063 owners) · Candy 47 s · All Day 28 s · Pinnacle 7 s · Golazos 3 s · UFC 2 s · **Panini 216 s** (a full scan of `panini_card_serials`, ~1.1 M buffers; it dies at the 120 s `postgres` default, so it needs `cron_heavy`'s 600 s).

## Schedule — live since 2026-11-27 ~6:20 PM PT

Three `cron_heavy` pg_cron jobs, applied through the Supabase dashboard SQL editor because the MCP approval check refused `cron.schedule` twice. File: `supabase/migrations/20261128021500_audit_20261127_entity_top_fans_cron.sql` (a record only; that version is not in `schema_migrations`).

| jobid | job | PT | collections |
|---|---|---|---|
| 955 | `rpc-entity-top-fans-panini` | 2:15 AM | Panini |
| 956 | `rpc-entity-top-fans-topshot-candy` | 2:45 AM | Top Shot, Candy |
| 957 | `rpc-entity-top-fans-rest` | 2:56 AM | All Day, Golazos, UFC, Pinnacle |

Once a collection’s Dune census lands, `refresh_entity_top_fans` skips it (logs `skipped: dune_census_owns_this_collection`), so these jobs only keep Panini, Candy and not-yet-censused collections fresh.

Revert: `SET LOCAL ROLE cron_heavy; SELECT cron.unschedule('rpc-entity-top-fans-panini'); SELECT cron.unschedule('rpc-entity-top-fans-topshot-candy'); SELECT cron.unschedule('rpc-entity-top-fans-rest'); RESET ROLE;`

## 2026-11-27 evening — leaderboard only from a FULL census; renamed

Trevor (4:51 PM PT): "We need to have this for every possible wallet, not just the ones we've captured. I don't think I should be the top collector for blazers." Then: "Call it top collector leaderboard, not top fan leaderboard."

- **Renamed** to "Top Collector Leaderboard" (section title, column "Collector").
- **Ranked only where the owner source is a full census** — `TOP_COLLECTORS_FULL_CENSUS` in `lib/entity/top-fans-format.ts`: Panini (every serial) and Candy (daily wallet census). Every other collection renders "waiting on a full on-chain count of every wallet". Since 11-27 ~5:30 PM PT its partial ranking IS read and then dropped server-side (`rankingIsCensus` on the reader's `census_complete`), so it never reaches the client. Why, measured 11-27: Top Shot walked/indexed wallets = 12,063 owners of ~50.5 M minted Moments (the id→edition map covers 5.36 M ids); All Day / Golazos / UFC = wallets looked up on RPC only; Pinnacle's owner map sees 477 k of 1.62 M minted pins (it starts at the Dec 2025 spork).
- **The full census source is Dune** (`flow.cadence_events` from 2020: `<Contract>.MomentMinted` / `Deposit` / `Withdraw`, latest Deposit per id = owner — the shape of query 7899011). Plan: one Dune query per collection that aggregates on Dune's side to (entity, owner) using an inlined VALUES map of our editions (set/play[/sub] → player key, team key, FMV, circulation, jersey), keeps the top 25 per metric and the per-entity totals, and is paged into `entity_top_fans` by a route on the `dune-proxy` worker (as `sync-topshot-ownership-dune`). ⛔ **Blocked:** the Analyst plan's 4,000 credits for the cycle are spent (11-14/15 acquisition staging); the cycle resets **12/14**. Extra credits are $1.875 / 100 once the team's "Limit extra credits" is raised above $0 (Team settings → Plan) — Trevor's call.
- **Usernames** (Trevor: "figure out usernames for those pinnacle users"): leaderboard owners came from mint/ownership maps that no username lane read (679 of 840 Pinnacle owners unnamed). One-off Atlas dispatch 4:38 PM PT → 838 / 840 named; standing: `queue_top_collector_usernames()` (migration 20261128010040) runs at the end of every refresh and queues Atlas lookups into `member_wallet_username_requests`, drained by pg_cron 650.
- Daily schedule: applied 11-27 ~6:20 PM PT via the dashboard SQL editor (see Schedule above).

## Full census pipeline (built 2026-11-27 evening; first run after the Dune credit reset)

Trevor 5:09 PM PT: "Keep going. We're going to wait" (for the 12/14 Dune cycle rather than buying extra credits).

| piece | where |
|---|---|
| SQL generator + per-collection config | `lib/dune/top-collector-census.ts` (`censusSql`, `TOP_N` = 15) · print: `npx tsx scripts/print-top-collector-census-sql.mjs <topshot\|allday\|golazos\|pinnacle>` |
| saved Dune queries (public) | Top Shot **9205180** · All Day **9205183** · Golazos **9205184** · Pinnacle **9205185** — SQL identical to the generator (re-saved 12-14 11:30 AM PT with owner/exclude padding); first runs 12-14 — see "First runs (12-14)" below |
| upload | `dune-proxy` `POST /upload_csv` — only `rpc_census_map_(topshot\|allday\|golazos\|pinnacle)`; query allowlist gained the four ids |
| route | `/api/cron/top-collector-census-dune?collection=<slug>` (resume: `&execution_id=`) — pipeline `top-collector-census-dune`; ok only if every result row was keyed and staged |
| schedule | `.github/workflows/top-collector-census.yml`, Mondays 12:23 UTC (4:23 AM PT); dispatch for one collection. ⚠ **At most one successful census per collection per Dune billing cycle** — the route skips a collection whose `dune_census` landed since `dune_budget_status().cycle_start` (`skipped: censused_this_cycle`, no spend), so later Mondays are free retries for a failed run |
| spend gate | the route calls `readDuneBudget('top-collector-census-dune')` before any spend and stops (logged `budget_stopped`, ok:true) on `dune_budget_state.paused`, its `dune_budget_allocation` row `enabled = false`, or `credits_est_left = 0`; an unreadable budget fails closed (ok:false). It does **not** gate on the datapoint caps (retired Free-plan meter; Analyst bills credits). |
| DB | migration `20261128020000_audit_20261127_top_collector_census` (applied 11-27 ~6:05 PM PT through the dashboard SQL editor; the first draft never left its session, this one was rebuilt from the route + generator). Adds `top_collector_census_map(_csv)` (Top Shot `ek` = `set:play:sub`, 0 = Standard), `entity_top_fans_census_stage`, `stage_/finalize_top_collector_census` (finalize refuses an empty or short stage, then queues usernames for the new owners), the refresh skip for a `dune_census` collection, and `census_complete` in the reader. |

How it decides an owner: the latest `<C>.Deposit` or Cadence-1 `NonFungibleToken.Deposited` (type `<C>.NFT`) per NFT id, unless a later `Withdraw` / `Withdrawn` / burn / `NFT.ResourceDestroyed` means it is in nobody's collection. System accounts (`flowty_excluded_addresses`) ride in the map as `kind='exclude'`.

**First-run checks (12/15)** — the DB half (20261128020000 + 20261128021000) was rebuilt by hand on 11-27 and has never seen real Dune output; the likeliest first-run fault is an `ek` spelling mismatch between the uploaded map and the mint event (a run that finalizes far fewer entities than exist). Check each collection before trusting it, Pinnacle especially (`pinnacle_catalog.render_id` vs `$.renderID`). Validated 11-27: Top Shot map 30,333 rows / 15,163 editions / 0 bad keys / 2.1 MB CSV; Pinnacle 6,740 rows; a short stage is refused and cleared. Also: credits per execution and per MB exported (`getUsage` before/after) · `NonFungibleToken.Deposited` `$.type` really is the `A.<addr>.<C>.NFT` string in Dune's `data` · `$.to` comes back `0x`-prefixed hex · Top Shot holders/items for one team vs the old partial numbers (expect far more owners) · `rows_unkeyed = 0` · the Blazers Top Shot #1 is no longer only the wallets RPC walked. UFC is not in the census (its editions key on a name slug, not the on-chain set) — it stays "waiting".

**All Day editions (2026-12-24, `20261224210431`).** `CensusConfig.editionTopN` (All Day only, 5) adds kind `edition` to the same query: the five biggest holders of each edition by count, ties by lowest serial (`low_serial`, NULL on team and player rows), keyed by `editions.external_id`. `get_allday_edition_top_owners` reads it for the edition page's Top Owners section, which shows nothing until a census has returned editions. 36 editions with neither player nor team are not in the map, so they get no section. At most 29,160 extra rows, ~58 credits a cycle (estimate). The other three queries are unchanged.

**Will January's credits cover it? (worked out 12-24 from Dune's own usage list.)** A census is billed twice: the query (12-14: Top Shot 112, All Day 73, Golazos 57, Pinnacle 41 = 283) and reading its rows (about 2 credits per 1,000: about 96,000 rows, 190). With the new edition rows that is **about 530 for all four**. ⚠ The Top Owners cost is almost all reading, so `executionCostCredits` does not show it: read `getUsage` grouped by query and product. Trevor gave January's credits to the old pack-history load first (12-18), which needs about 3,335 of 4,000 from Jan 14. Both fit with roughly 130 to spare. If the load runs out, the Jan 17 task pauses Dune, the Monday censuses log `budget_stopped` (planned, not a defect), and the next chance is Mon 02-15, after the cycle resets on 02-13 at 4 PM PT.

The page needs nothing else: `get_entity_top_fans.census_complete` flips to true when a collection's run source is `dune_census`, and the server stops sending a partial ranking before that (`rankingIsCensus`).

## First run after the 12/14 reset — the controlled order

Two switches are OFF on 11-27 and both must be on before anything spends:

1. `dune_budget_state.paused = true` (since 11-15, when the cycle was spent). Un-pausing re-arms every Dune lane, not just this one; the scheduled task Trevor set up on 11-15 for #190 is due to do it on 12-13 (see below). Nothing in this lane touches it.
2. `dune_budget_allocation` row `top-collector-census-dune` `enabled = false` (added 11-27 ~7:30 PM PT). Enabling it is the go-ahead for the census lane only — also **Trevor's** call: `UPDATE public.dune_budget_allocation SET enabled = true, updated_at = now() WHERE pipeline = 'top-collector-census-dune';`

The global pause is due to be lifted by the scheduled task "RPC #190 — resume Top Shot transfer-hop after Dune credit reset" (12-13, 5 PM PT). The pack-contents load and UFC Aptos wallet-link tasks spend from the same cycle on 12-14 (10:23 AM PT). **Scheduled task "RPC: Top Collector census — first Dune run check (12-15)"** (Mon 12-15, 11:13 AM PT, trig_012coXRHzigxGYSMt2gQQhz9) reads both switches and the credits left. If either switch is off it tells Trevor and stops; it never flips them. If both are on and ≥ 1,500 credits remain, it runs the order below and records the measured costs here.

**First runs (12-14, measured; Trevor "Fix it all").** Unblocked that morning: `dune-proxy` code with `POST /upload_csv` deployed by hand through the Cloudflare dashboard (`workers-deploy.yml` skips without `CLOUDFLARE_API_TOKEN`), the four ids added to the `DUNE_ALLOWED_QUERY_IDS` variable (which overrides the code default), lane enabled (migration 20261214185826). Golazos 11:00 AM PT: ok, 6,760 rows, 531 owners, 388 entities (= map), unkeyed 0, 57.2 credits. Pinnacle 11:03 AM PT: ok, 13,771 rows, 439 owners, 788 entities, unkeyed 0, 41.05 credits. All Day 11:06 AM PT: **refused** — 97 rows unkeyed because Dune strips leading zeros from Flow addresses (`0xa076d7e31bdad20`), 69.46 credits, nothing finalized. Fixed 11:30 AM PT: the SQL pads every owner and every exclude key to 0x + 16 hex (the exclusion compared stripped owners to padded keys too, so a zero-led system wallet would have slipped in), and `normalizeCensusRow` pads as well. Re-runs after the fix: **All Day 11:38 AM PT** ok, 34,948 rows (6 fewer than the refused run — zero-led system wallets now excluded), 4,037 owners, 1,456 entities, unkeyed 0, execution 54 s; **Top Shot 11:43 AM PT** ok, 40,238 rows, 4,414 owners, 1,474 entities, unkeyed 0, execution 43 s, ≈150 credits. All four Flow boards: every owner 0x + 16 hex, none in `flowty_excluded_addresses`. Cycle spend after all four: 1,200.7 / 4,000 (incl. other lanes). ⚠ Eyeball: Top Shot Blazers #1 and #2 are zero-led wallets (`0x0d744d23165bfb6c` 4,928 items, `0x05b67ba314000b2d` 3,994) that the old filter could never have shown — confirm they are collectors, not an unlisted custody/system account; if not, add them to `flowty_excluded_addresses` and the next cycle drops them. Checked 12:00 PM PT: #1 is MakatiNBAcardz (53k purchases in a year — a collector); #2 has no Top Shot username and no sales in a year (dormant or self-custody) — left on the board. **Usernames:** a finalize queues at most 1,200 owners, so jobid 1025 (`rpc-top-fans-username-backfill`, hourly :11) keeps queueing the rest. **Contract accounts (12:35 PM PT):** the rendered Chiefs board showed the All Day contract account `0xe4cf4bdc1751c65d` at #1 (issuer stock, on 1,062 boards) and Golazos' `0x87ca73a41bb50ad5` on 125 — both now in `flowty_excluded_addresses` and removed from this cycle's boards (migration 20261214203421). The footer now says the census counts every holder on Flow (`topFansSourceNote` `dune_census` branch), verified live after deploy `5811039`. **2:32 PM PT:** also excluded the TSHOT vault (`0x05b67ba314000b2d`, deploys TSHOT/TSHOTExchange — it was the Blazers #2) and the Flow EVM bridge escrow (`0x1e4aa0b87d10b141`), migration 20261214223149. ⚠ When a census board shows an unnamed wallet with tens of thousands of items, read its deployed contracts on the Flow access node (`rest-mainnet.onflow.org/v1/accounts/<addr>?expand=contracts`) before calling it a collector.

↳ **Day-after read 12-15 (11:25 AM PT):** boards — Top Shot 39,053 rows / 4,412 owners, All Day 33,885 / 4,035, Golazos 6,635 / 530, Pinnacle 13,771 / 439, 0 rows from `flowty_excluded_addresses`; the largest unnamed team/franchise-board holder has 833 items (none near 5,000, no new infrastructure account). Usernames — 0 census owners without a `wallet_usernames` row; 30 with a row but no name (Top Shot 23, All Day 6, Golazos 1; Top Shot + All Day was 31); jobid 1025 24/24 succeeded since 12-14 12:11 PM PT; `member-wallet-usernames-atlas` 4 of 143 runs failed in 24 h (2.8 %, last 12-14 3:48 PM PT). Pages — Chiefs #1 @yaozers3 and Blazers #1 @jamesdillonbond, neither contract account nor TSHOT vault on either board, footer "From an on-chain count of every Moment on Flow…" on both. Hero card — 0 `/api/profile/hero-moment` runtime errors since 12-14 3 PM PT. Dune — 3,999.999 / 4,000 credits used this cycle: the census cost ≈472, the rest was the wallet chain-ledger history/mints load (≈2,000 of it billed result reads), already removed at 3:25 AM PT (see ledger); the census is unaffected and next runs in the 01-14 cycle.

Cost (dated calibration, `docs/reference/apis-and-cadence.md`): one full-history `TopShot.Deposit` scan ≈ 80 credits; result reads ≈ 2 credits per 1,000 rows. Entities to rank (11-27): Top Shot 1,515 · All Day 1,507 · Pinnacle 859 · Golazos 388, up to 45 owner rows each. Expected: low hundreds of credits per collection; unmeasured until the first run.

Order: (1) with both switches on, dispatch `top-collector-census.yml` with `collection=laliga-golazos` (smallest); (2) read the execution's cost (`pipeline_runs` extra.execution_id → Dune `getExecutionResults` `executionCostCredits`, and `getUsage` before/after); (3) if Golazos cost × the size ratios fits the cycle with room for other Dune work, run disney-pinnacle, nfl-all-day, nba-top-shot one at a time, reading cost after each; (4) the first-run checks above per collection. If the 12/15 Monday tick fires first, it hits the gate and logs `budget_stopped` — expected.

## Status after 12-14 (thread close-out, ~6 PM PT)

All four Flow collections run on the Dune full-holder census (`entity_top_fans_runs.source = 'dune_census'`). Candy, Panini and UFC keep their own census sources. Nothing is open in the thread that built it; what remains is owned here:

- **Day-after read:** scheduled task "RPC: Top Fans census — day-after read of the 12-14 runs + fixes (12-15)" (11:13 AM PT 12-15, `trig_012coXRHzigxGYSMt2gQQhz9`). It checks the boards, the excluded accounts, the username backfill, the rendered Chiefs and Blazers boards, the hero-card errors and Dune spend. It is read-only and files an inbox item if anything is wrong.
- **Next census:** automatic. The weekly Monday tick of `top-collector-census.yml` re-runs each collection once per Dune cycle; the next cycle starts 01-14. That run also clears the small totals residue the 12-14 exclusions left on boards where an excluded account held too few to rank.
- **Usernames:** pg_cron jobid 1025 (hourly at :11) queues census owners with no username, re-trying nameless ones after 14 days. It is drained by jobid 650.
- **Infrastructure accounts:** excluded so far: the All Day and Golazos contract accounts, the TSHOT vault and the Flow EVM bridge escrow. A new census can surface others (bridges, vaults, escrows). Before calling an unnamed wallet holding tens of thousands of items a collector, read its deployed contracts on the Flow access node. Adding one to `flowty_excluded_addresses` is Trevor's call.

## Overlap — resolved 11-27

The older walked-wallet "Top Collectors" panels were retired the same evening (section below).

## Revert

```sql
DROP FUNCTION IF EXISTS public.get_entity_top_fans(uuid, text, text, text, integer);
DROP FUNCTION IF EXISTS public.refresh_entity_top_fans(uuid);
DROP TABLE IF EXISTS public.entity_top_fans, public.entity_top_fans_totals, public.entity_top_fans_runs;
```
Code: `git revert` the commit "Top Fans on every team and player page and both hubs" (by message).

## 2026-11-27 ~6:50 PM PT — the older walked-wallet "Top Collectors" panels retired

The player page still carried three pre-leaderboard rankings, each over a partial owner set: Top Shot (`get_topshot_rookie_collectors`, the rookie ownership index), Pinnacle (`get_pinnacle_character_top_collectors`, the owner map from Dec 2025), and Candy (`get_candy_player_top_collectors`, a full census, but a duplicate of the leaderboard's Candy tab). Two of them published exactly the partial ranking Trevor rejected, on the same page where the leaderboard says "waiting on a full count". All three are removed; the Top Collector Leaderboard is the one ranking. The year-end rookie cut lines, which were drawn inside the Top Shot panel, now have their own **Rookie Cut Lines** section (Top Shot 2026 class only). The database functions are untouched (other surfaces may read them). `lib/entity/index-coverage-note.ts` had no other caller and was deleted. Tests re-pinned as absences: `panini-entity-pages`, `rookie-cut-lines`, `pinnacle-top-collectors-unknown-mint-is-not-zero`.
