# Cowork autonomous pass — Wed 2026-12-09 9:08 PM PT → Thu 12-10 (Trevor: "work autonomously for the next 8 hours … fix any issues you encounter")

**GREEN · 3 shipped (Panini collector walk, Candy card asks on chain, stats-sync chunk retry) · oldest routed: Move a direct-read board to the snapshot ladder when board-census names it (Claude Code, standing rule) 6 nights.**

> ⚠ Environment note, scoped to **this cloud session**: push worked from the cloud clone after `add_repo` (dry-run exit 0); no laptop folders were connected, so the mount lock / FREEZE file / stranded-output sweep were skipped (`docs/FREEZE.md` absent on origin). The Supabase MCP returned `Bad Gateway` for ~10 minutes around 10:05 PM PT while the site and the REST API answered normally from outside; it recovered on its own. Trevor's machine and Claude Code push normally. Nothing here is a fact about the repo.

## Health at start (9:09 PM PT)

- Trust breaches 0 · stalled pipelines 0 · zero-yield offenders 0 (502 inspected) · R118 blind 0.
- 24 h failures were transient or known: `panini-collector-walk` 9/89 (root-caused and fixed below), `refresh_wmc_fmv_changed` 24/869 over 72 h at its 30 s cap (5 PM PT IO spells; the 30-min lookback re-covers a killed tick), `candy-wallet-refresh` 6/40 (all before the 5:29 PM PT fix; 7/7 ok since), `player-stats-sync` 2/6 (fixed below), Atlas 403s at the base challenge rate.
- Vercel 24 h: 25 groups, all low count; the repeat is `get_set_activity` revalidation timeouts across 9 sets / 3 collections (IO-spell moments, already measured warm at 672 ms; 1 "degrading to empty" — under the ~5/day line).
- Client-error beacon 48 h: 0 visitor rows.
- FMV accuracy (R125, 7 d): Top Shot published ALL n 22,867, 15.8 % median error, **64.6 %** within ±25 %, ratio **1.000** (HIGH 76.2 %). All Day published ALL ratio **1.125** (HIGH 1.222, n 193) — past the 1.10 line, but 93 % of All Day sales are under $1 where this is tick noise; the R125 ≥ $1-band paired read is the scheduled task's (12-09 1:37 PM PT).
- Statement-timeout kills 9:05–10:12 PM PT: tonight 1, prior nights 3 / 0 / 0 — under the pacing stop.

## Shipped

1. **Panini collector walk — `8bc4230` (9:50 PM PT, deployed 9:54 PM PT).** Panini's collection-details page writes the cards it loaded to `sessionStorage.collected_data`; while that key exists the next collection page in the same tab never sends `userCollectedNftsV2`. Measured over 7 days: 1,123 of 2,636 recorded collection reads (43 %) waited the full 45 s and only the reload answered — 56,443 s of 69,709 s of walk time. The walk now removes that one key before each collection. Proof from the cloud (Panini answers from here): before, 1 of 6 collections then the 9-minute watchdog; after, wizwit 18/18 collections, 98/98 cards, `complete: true`, every collection on one load. **Takes effect on the laptop runner at its next pull of main** (the `.bat` runs `%USERPROFILE%\rip-packs-city`).
2. **Candy Magic Eden card asks judged on the chain — `34cdbbf` (pushed 10:56 PM PT; `dpl_CEbKDi5hofdj3bZUPvzestKi9jet` READY; CI, Smoke Tests, E2E DOM Smoke, Cadence check and board-census all green — census 46 asked / 46 ok / 0 degraded).** 69 of 2,019 active card asks were unfillable (card outside Magic Eden's escrow; 34 set their edition's published confirmed floor). Both lanes now read the chain in the same sweep: dead → not written + retired + marked; escrow → live (lifts a stale mark); unknown / failed read → unchanged. Controls: 69 dead / 5 live on the suspects, 100/100 live on random genuine asks.
3. **player-stats-sync chunk retry — same commit.** A stat-chunk upsert to our route is retried on a network error only (never HTTP, never a deadline, never the final run POST).

## Post-ship watch

| change | what to read | expect |
|---|---|---|
| collector walk `8bc4230` | `panini-collector-walk` `extra.timing.collections[].loads` after the laptop pulls main | share of `loads: 2` falls from ~43 % toward ~2 %; "short in N collection(s)" failures fall |
| Candy card asks on chain | first `candy-collections-market` (11:47 PM PT) and `candy-listings-indexer` (1:35 AM PT) rows after the deploy | `card_asks_chain_retired` ≈ 69 across the two, then ~0; `card_asks_chain_errors` 0; run ok |
| stats-sync retry | next `player-stats-sync` rows | no `chunk: fetch failed` with `chunks_ok < chunks` |

## Measured and left (with the reason)

- **Candy Market cold read** (`/api/market` on Candy, default sort): the first cold call times out at the 8 s bound (503 "market_unavailable"), the second takes 3.9 s, then the CDN holds it. `candy_market_board` touches ~50k buffers warm (136 ms) because the per-row serial lookup (18k) and the full Candy `candy_fmv_current` DISTINCT ON (14k) run for all ~3,600 rows before the sort/limit. Only 3 such timeouts in 24 h, all from this session's own probes. Lever if it starts hitting visitors: read `edition_fmv_current` (hourly, so up to ~1 h behind the snapshots — a freshness trade-off, not equivalent: 35 of 3,230 rows differed at 10:20 PM PT, all by that lag) or take the serial after the limit.
- **`candy-editions-ingest` failure-rate alarm (2/5 in 3 days):** every run re-fetches the same 266 metadata-less 2024 Team Ball cards from public gateways, and a > 10 % failure share fails the run. Data impact: up to ~79 of those cards miss one ownership refresh, recovered next run. The census already has a REUSE path for exactly this, but it carries three guards (#259 split editions, #247 alias canonicals, the 1-of-1 key check); porting it means extracting a shared resolver from the census — queued below rather than risked on a working lane.
- **`/ballerz` and `/mfl` "Couldn't load":** seen once in the 10:15 PM PT sweep with no failed request recorded; not reproduced in three further loads.

## Queued for Trevor / Claude Code

1. **[P3, Claude Code, 6 nights] Move a direct-read board to the snapshot ladder when board-census names it.** Standing rule; none named tonight (census after `34cdbbf`: 46 / 46 ok).
2. **[watch, 6 nights] From Fri 12-11: the UFC price-withdrawal rule after a full weekly re-price.** Criteria in focus steer 12-04 ~11:00 AM PT. Not due.
3. **[watch, 4 nights] `get_set_activity` / entity-section timeouts (#266).** 24 h: 1 "degrading to empty", ~10 background revalidation timeouts across 9 sets; under the ~5/day line. The 72 h re-read is PART 2 of the 12-12 1:17 PM PT scheduled task.
4. **[watch, 4 nights] `rpc-topshot-unsold-tier-comps`.** Act only on 3+ failures in 7 evenings.
5. **[watch, Cowork, 4 nights] First Sunday prune under the Candy proof rule: Sun 12-13 2:20 AM PT.** Not due.
6. **[watch, Cowork, 4 nights] `candy-tier-median-fmv` (job 977).** A filing only after two failures in a row.
7. **[P3, Claude Code, 3 nights] What rejects with a plain object on `/nba-top-shot/collection`?** Still no visitor row (0 in 48 h).
8. **[P3, Claude Code, 1 night] Port the census REUSE path to `candy-editions-ingest`** (above). Extract the census's resolver (`readExisting` + the #259/#247/1-of-1 guards) into a shared module and call it from both; then the registry walk stops re-fetching the same 266 Team Ball cards. Gate: output-identical holdings on a dry run of the Team Ball set.
9. **[P3, any session, 1 night] Candy Market cold read** (above) — only if a visitor timeout appears in Vercel (`[/api/market] candy fetch err: … read exceeded 8000ms` from a request that is not a probe).
10. **[watch, 2 nights] Job 886 close condition (72 clean runs to 8:41 PM PT 12-11)** and job 990 parallel-on-base through 12-10.

## Closed since the 12-09 overnight handoff

- `candy-wallet-refresh` budget-stop fix (Claude Code 5:29 PM PT): 7 of 7 runs ok since; no budget stop yet, so the continuation is untested in production.
- `topshot-parallel-on-base-watch` (job 990): fine through 12-09.

## Failed / blocked / reverted

None.
