# Overnight pass — Tue 2026-12-22 (~1:01–1:25 AM PT, scheduled, cloud)

**GREEN (security [] ×4, stalled [] but one info arm explained, trust 43/45 — both breaches owned, 0 client errors 24 h) · 0 shipped · idle: routed-to-claude-code (an attended thread shipped DB + code until ~10:45 PM PT; nothing clearly-safe left outside its files) · oldest routed: `/nba-top-shot/collection` plain-object rejection, 16 nights (watch only)**

Items routed 3+ nights: `/nba-top-shot/collection` plain-object rejection (16, watch), Candy Market cold read (14, trigger-only), plan usage (6, Trevor), Supabase fsync question (5, Trevor), daily wmc prune backlog (6, watch), Top Shot MEDIUM $2–10 band (5, watch), All Day ≥$1 MEDIUM (5, ~12-25). None is broken for users.

> ⚠ Push worked from this cloud session (`git push --dry-run` exit 0). No environment blocker this run.

Mode: genuine overnight run (DB `now()` 1:02 AM PT = shell clock), no FREEZE, push available. Lock steps retired (12-11).

## Post-ship watch (12-21 ships)

| ship | read | verdict |
|---|---|---|
| job 889 one-pass thin (`20261221182700`) | 1:01 AM PT 12-22 run: succeeded, **19.8 s** (night run killed at 120 s on 12-21) | ✅ holds |
| job 633 → 1065 as `cron_heavy` | 1:04 AM PT run ok, 94 s. 12 h gap 1:04 PM → 1:04 AM is the move (new job created after its 7:04 PM slot), not a stall | ✅; the `pack-pulls-id-neighbours` cron_silent info arm is this gap and clears on its own |
| panini_sales_ingest churn / autovacuum override / covering index | `panini-ingest` 1,325/1,325 ok in 3 h, every Panini lane ok | ✅ |
| pack history last-good + quiet refresh | 6 error lines in the 10 PM hour (one wallet load, before the 10:15 PM ship); none after | ✅ nothing to attribute |
| `/sealed/sets` + sitemap segment | 200 in 0.8 s, renders "132 sets, newest release first" with game tabs | ✅ |
| Candy wallet reviews (2 collectors) | arm still 2 at 1:02 AM; retired by job 1005 at 7:49 AM PT as the ledger says | expected |
| wallet-intel 8 s → 25 s | see item 1 below | ⚠ partial |

## Health findings

- **Pipelines 24 h:** fail volume is upstream: `atlas-pack-market` 90 ("1 page failed", Atlas Cloudflare 403s), `wallet-backfill-allday` 33 + `multicollection-complete` 37 (atlas 403 custody unread, all 2:14–6:39 PM PT, none since), `pinnacle-wmc-render-id` 10 (Atlas 403). `ufc-aptos-census` 5/5 = known Geomi credit cap. `candy-chain-sales` 40.7 % = known RPC rate limit (inbox 12-21T0135Z). `apply-fmv-haircut` one failure at 2:35 PM PT in the spell (its slot was moved by `a0a0fe6`). `ballerz-evm-read` flowscan 403, `pinnacle-catalog-backfill` Atlas 403.
- **Statement-timeout rows** in `pipeline_runs`: 55 in 24 h vs 22 the 24 h before — 17 in the 2 PM hour and 10 in the 8 PM hour, i.e. the 12-21 afternoon/evening IO spell (2:14 PM → ~8:45 PM PT). Since 9 PM PT: 2, 0, 0, 0, 0. At 1:02 AM PT 12 of 15 active backends were in IO wait; by 1:05 AM 0 of 2.
- **Vercel 6 h:** 23 groups, every one a read bound or statement timeout with count 1–4, all between 8:13 PM and 10:05 PM PT (the spell's tail) except one `/sealed/[id]` product-history 8 s bound at 12:05 AM PT. No 5xx cluster.
- **10 PM PT burst watch (item 7): closed.** 10 PM hour = 6 error lines from one pack-history page load. The evening session already called the third night "one page load, no fixed-time caller".
- **`[object Object]` search** matches 4,421 lines on `/api/collection-moments` — all `info` debug lines (`RPC result data type: object …`) that log the payload. Not the plain-object rejection; that group is still absent. (The debug line logs every request's payload; noise, a route edit, not filed.)
- **FMV backtest (R125, 7 d):** Top Shot published ALL 0.944 / 13.6 % vs naive 0.976 / 13.3 %; HIGH 0.900 vs naive 0.947. All Day published ALL 0.889 / 23.1 % vs naive 0.882 / 25.0 %. Item 11's trigger ("published < 0.90 with naive ≥ 0.93") is still not met — HIGH sits on 0.900. Same numbers as the 7:45 PM PT read.
- **Daily wmc prune:** 12-21 7:54 PM PT run ok, 81,694 rows, 48 wallets, `stopped_early`, candidate wallets 464 → 406.

## Measured tonight (new)

1. **wallet-intel cold read still fails outside the spell.** `/api/public/wallet-intel?wallet=0x4d2c9216f1dca098` at ~1:05 AM PT: **500 at 25.57 s**, then 200 in 2.28 s. Two minutes later the DB had 0 of 2 active backends in IO wait. Vercel: 4 `read exceeded 25000ms` on this route in 23 h (one is this probe). Per inbox `2026-12-22T0126Z` step 3 this is the "500s at 25 s on a quiet minute" branch: the lever is a per-wallet precompute of `get_wallet_intel_summary` (snapshot ladder: serve last-good, refresh in the background), not a larger budget. Route + migration work → Claude Code (queued item 6).
2. **`topshot-parallel-on-base-watch` ok=false (12:27 PM and 12:27 AM PT) is seeder lag, not the #251 writer.** Both samples are `offer_fill` sales on set 282 bases. `53119409` (ingested 12-18 11:32 PM PT) got its `topshot_moment_subeditions` row at **3:37 PM PT 12-21, ~64 h after ingest** — after which the 6:27 PM tick read `unqueued` 0. `53471933` (ingested 12-19 4:52 PM PT) still has no row at ~56 h. The watch flags any sale older than 3 h without a queue row, while the seeder (job 452, `seed_topshot_parallel_base_targets(60, 4000, 10000)`, 1.9 s a run, 96/96 ok in 48 h) reaches some bases days later. `pending` grows 10,602 → 12,234 in 24 h. The 12-21 12:30 PM `drain-conflated-subeditions` run spent 120 s in each of `seed_held` / `seed_recent` and 110 s in `seed_miskeyed` and seeded 0 (in the spell). Not a price defect yet (the sale sits on base until resolved, the case #251 guards). Queued as item 7 for a session to read the seeder's cursor and decide between seeding `offer_fill` sales at ingest and widening the watch's 3 h grace.

## Inbox dispositions (filings since the 12-21 pass)

| filing | disposition |
|---|---|
| `2026-12-21T2238Z` daytime monitor, 2:14 PM IO spell | symptom; spell ended ~8:45 PM–9 PM PT (statement-timeout rows fall to ≤2/h from 9 PM). Distribution read not done tonight (heavy read in a pass with no ship need) — carried in item 1 context |
| `2026-12-22T0020Z` job 303 deadlocks sized | ✅ closes item 10 (no change; re-open rule in the filing) |
| `2026-12-22T0126Z` wallet-intel whale recheck | measured: quiet-minute 500 → step 3 branch, queued item 6 |
| `2026-12-22T0135Z` monitor 5:33 PM, parallel-on-base unqueued 1 | measured: seeder lag (above), queued item 7 |
| `2026-12-22T0346Z` evening sweep (FMV gap, ipfs race, cold reads) | read; FMV re-read tonight matches; ipfs-media 4 lines in 6 h, no change (comment forbids without a repro) |
| `2026-12-22T0434Z` monitor 8:33 PM, Candy house-wallet breach | ✅ handled 10:27 PM PT (two `collector` reviews); arm retires at 7:49 AM PT |
| later `inbox:` commits (`406543e`, `a0a0fe6`) | attended session's own closes; nothing for this pass |

No inbox file was moved or edited.

## Queued for Trevor / Claude Code

1. **[P2, Trevor, 5 nights] Supabase Support question: the storage fsync stalls.** Text in inbox `2026-12-19T0305Z`. The 12-21 2:14 PM → ~8:45 PM spell (6.5 h) is the longest on record this month; worth adding to the question.
2. **[P2, Trevor, 6 nights] Plan usage.** This run fired on time.
3. **[watch, 5 nights] Top Shot MEDIUM in the $2–10 band.**
4. **[watch, 5 nights] All Day ≥ $1 MEDIUM paired −5.3 pts vs naive** (~12-25).
5. **[watch, 6 nights] Daily wmc prune backlog** — 406 candidate wallets (464 last night).
6. **[P2, Claude Code, 1 night — NEW] wallet-intel per-wallet precompute** (measured item 1). The 52k-Moment wallet 500s cold at 25.5 s on a quiet minute.
7. **[P3, Claude Code, 1 night — NEW] parallel-on-base watch trips on seeder lag** (measured item 2). Read the seeder cursor; decide enqueue-at-ingest for `offer_fill` vs the watch's grace window. Do not change the watch first.
8. **[watch, 2 nights] Top Shot published FMV HIGH ratio 0.900 vs naive 0.947.** Trigger not met.
9. **[watch, 16 nights] `/nba-top-shot/collection` plain-object rejection.** No error group in 23 h (the token search hits only info lines, above).
10. **[P3, any session, 14 nights] Candy Market cold read.** Trigger-only; 0 `candy fetch err` in 23 h.
11. **[P3, Claude Code, 2 nights] `get_wallet_tc_report` cold cost.** 20 s budget shipped 12-21; 1 timeout in 6 h (8:28 PM PT, in the spell). Cold IO 17.7 s / warm 0.28 s per the evening session. Re-read the count tomorrow; close at 0 outside spells.

### Closed tonight

Job 889 thin (19.8 s at 1:01 AM), job 638 → 1062 (closed 12-21), job 984 :02 (moved, job 1063), job 303 deadlocks (sized, no change), 10 PM PT burst (one page load), Flow REST 429s (0 in 6 h per the evening session), Candy house-wallet breach (reviewed).

## Metrics (vs 12-21 1:15 AM PT)

- FMV HIGH+MED: nba 7603 → 7603 (2036 + 5567), panini 30875 → 31086 (+211), nfl 1679 → 1673 (−6), pinnacle 934 → 968 (+34), candy 187 → 185, golazos 9 → 9, ufc 0.
- Editions: panini 75,049 → 75,400 (+351), candy 21,772 → 21,853 (+81), nba 15,679 → 15,687, nfl 6,190, golazos 575, ufc 625.
- DB 75,235 → 76,171 MB. unmapped_sales open 1066 → 1065. Sentinel TS-UUID 48 h 0. Client errors 24 h 0.
- Prod deploy: `f3dc029` READY (`dpl_8CqJmQs7…`); the five docs-only tips after it CANCELED by `ignoreCommand`, as expected.

## Shipped

Nothing. No candidate was clearly-safe and outside the attended thread's files; the two new findings are route/pipeline logic (off-limits unattended).

## ✅ Item 11 closed 2026-12-22 ~4:50 PM PT (Claude Code cloud)

`get_wallet_tc_report` timeouts: Vercel production runtime logs, query `get_wallet_tc_report`, over the full 23 h window that Pro retention allows (12-21 5:51 PM → 12-22 4:51 PM PT). There was **1** hit, the 8:28 PM PT 12-21 `RPC_READ_TIMEOUT` (20000 ms) already counted above, inside the 2:14–8:45 PM PT spell. There were **0** outside a spell. This meets the close condition. Reopen if a timeout appears outside an IO spell.

## Item 7: measured 2026-12-22 ~4:52 PM PT (Claude Code cloud); the fix is designed, not shipped (IO spell)

Read: the live bodies of `topshot_parallel_sales_followup(2,3)` (job 884, md5 `e2925a92…`) and `check_topshot_parallel_sales_on_base(7)` (job 990, md5 `aed864ca…`), and 3 days of `pipeline_runs` for both.

1. **The populations differ, and that is the gap.** The follow-up queues a sale only if it was sold **or ingested in the last 2 days** (`p_days`). The watch's `unq` arm flags any sale **sold in the last 7 days**, ingested over 3 h ago, on a base with parallels, with no queue row. A sale that reaches such a base *after* its 2-day window is in the watch's set and in no writer's set. It stays unqueued until it ages out of the watch at 7 days, which hides it rather than fixing it. This holds **whoever the moving writer is**, so it does not need the cause the 2:33 PM PT filing could not find. `53471933` (sold 12-19 4:50 PM PT) fits: per that filing it was not on the base for ~20 ok follow-up runs inside its 2-day window.
2. **A second, compounding gap: one exception block for two steps.** Step 1 (queue) and step 2 (re-key) share one `BEGIN … EXCEPTION WHEN query_canceled OR OTHERS`. A timeout in step 2 rolls back step 1's inserts, and the run logs `queued` NULL. That happened **4 times in 3 days** (12-21 2:41 PM and 8:41 PM, 12-22 12:41 PM and 4:41 PM PT), at 120 s each. 9 more runs took 61–115 s.
3. **Design (not shipped):** (a) give step 1 its own exception block, so a re-key timeout no longer discards queued work; (b) add `OR s.sold_at > now() - interval '7 days'` to step 1's window, so the queue covers what the watch flags. This leaves the watch unchanged, as the item asks. Before (b): **measure step 1's buffers at 2 d vs 7 d** outside a spell. The watch reads the same 7-day set in ~36 s p50 (63 s max), and the follow-up is already at the timeout. If (b) costs too much, put it in its own pg_cron job on a quiet hour rather than in job 884.
4. **Not done now:** 10 of 11 active client backends were in IO wait at ~4:50 PM PT. This is a new spell; add it to the item 1 Supabase question. A cost probe now would measure the spell, not the query.

## ✅ Item 6 closed 2026-12-22 ~5:20 PM PT (Claude Code cloud)

wallet-intel: 0 `read exceeded 25000ms` since the 6:39 AM PT warm fix (23 h of Vercel logs: 3 hits, all before it). The 52k-Moment wallet answered 200 in 13.4 s cold *inside* the current spell. The precompute is not built. Detail and the reopen rule are in inbox `2026-12-22T0126Z`.

## Item 7: both parts SHIPPED 2026-12-22 ~5:45 PM PT (Claude Code cloud); close after the 6:41 PM PT run

- **(a)** `20261223005628` (v3): queue and re-key each have their own exception block. A re-key timeout no longer discards queued rows. The cost was visible right away: 216 NFTs were queue-eligible inside the 2-day window because the 4:41 PM PT timeout had discarded them.
- **(b)** `20261223014244` (v4): step 1 also queues sales sold in the watch's 7 days. Measured before shipping, outside the spell: step 1 went from 82k to 113k buffers (+37 %), 4.3 s → 1.8 s warm, 216 → 218 candidates. The watch is unchanged, as this item required.
- **Verify:** 6:41 PM PT job 884 should read `version` 4 and `queued` ≈218, and `53471933`'s NFT should have a queue row. The **6:27 PM PT watch still flags**: it runs before 6:41, because job 990's `27 2,8,14,20` is UTC, i.e. 6:27 PM / 12:27 AM / 6:27 AM / 12:27 PM PT. The 12:27 AM PT watch should read `unqueued` 0.

## ✅ Item 6 closed 2026-12-22 ~5:47 PM PT (Claude Code cloud): the precompute is not needed

The 6:39 AM PT warm fix (`20261222143625`) answered the measured case. There have been 0 `read exceeded 25000ms` on `get_wallet_intel_summary` since then, and the 52k-Moment wallet returned 200 in 13.4 s cold *inside* the 5:19 PM PT spell, against a 500 at 25.5 s on a quiet minute before. Detail and the reopen rule are in inbox `2026-12-22T0126Z` (CLOSED section).

## Item 7: job 884's 120 s budget left as is (decided ~5:47 PM PT)

- **What kills it is the server default** (`statement_timeout` 120000 ms from the config file), not the function's own `SET`. A function-level `SET` never arms in the call it is set for; measured and written up in `docs/reference/database.md`.
- **7 days:** 37 runs, 5 timeouts, all at exactly 120.0 s; p50 50 s; the slowest success was 114.5 s.
- **Not raised:** since v3 a timeout loses nothing lasting. Step 1's rows commit, and step 2's arm (a) re-tries every NFT resolved in the last 3 days on each 2-hourly run, so a missed re-key lands up to ~36 runs later. A bigger budget would only add write load inside the IO spells, which is when the timeouts happen. **Reopen** if `topshot_parallel_sales_rekey_log` stops gaining rows for a day while `topshot_moment_subeditions` keeps resolving parallels.

## Item 5 re-read 2026-12-22 ~5:49 PM PT: draining, keep as watch

`weekly-wmc-prune` candidate wallets: 521 (12-20 5:54 AM) → 464 → 386 → 406 → **367** (12-22 5:54 AM PT). That is about −40 a day net, with ~50 wallets pruned per run and two runs a day, so it clears in ~9 days unchanged. The 5:54 AM run took **249 s against a 120 s budget**: the budget is checked between wallets, so one large wallet's delete overran it. Rows deleted 195,920, ok. Not a defect; flag it if a run passes ~400 s.

## Note: the `pinnacle-wmc-render-id` Atlas 403s do not page

72 runs in 3 days, 23 with Atlas chunk errors (`HTTP 403 (Cloudflare challenge)`), 11 of which resolved nothing from Atlas. Atlas still resolved **6,700 of 13,616** render ids in that window, so the leg is worth keeping, and the lane's `ok:false` on a partial Atlas failure is honest. The failure-rate arm caps a named Cloudflare challenge at `medium` (`20261119171500`, `20261119214500`), so it does not page.

## #266 watch read 2026-12-22 ~5:51 PM PT (Claude Code cloud): 11 `[entity-section]` lines in 23 h; one recurring key measured, no change

- **Vercel production, `[entity-section]`, 23 h:** 11 lines.
  - **8 were background revalidations that failed** (`revalidating cache with key …`); readers got the last-good copy.
  - **3 degraded a panel to "couldn't load":** All Day `metallic-gold-le-signature-edition` set activity at 6:39 AM PT (the wide-set case already on this watch), Candy `shohei-ohtani` top sales at 5:55 AM PT, and All Day Jaguars team squeeze at 10:05 AM PT.
- **Recurring key:** Candy `palm-garden-inklings` `get_set_activity` failed revalidation **4 times**, at 8:13 PM, 1:17 AM, 8:19 AM and 12:52 PM PT.
  - The set has 1,026 editions and **0 sales in the year**, so the panel is empty either way.
  - It takes the wide-set branch: a 5,000-row heap pass (3.8k buffers) and two counts, then the small-collection literal `EXECUTE` (1.2k).
  - Each statement also costs about **5.4k buffers just to plan** against partitioned `sales`, which is why a first call reads ~27k buffers / 0.87 s while a warm one takes 53 ms.
- **Candidate measured, NOT shipped:** sending small collections (year sales < 50k) with more than 1,000 editions straight to the `EXECUTE` would skip that pass.
  - The population is 4 Candy sets. Top Shot and All Day are capped at 50k; Panini, Golazos and UFC have no set over 1,000 editions.
  - The output is identical on all 4 (sold_at md5).
  - Warm cost: 167/149/**8**/53 ms now vs 124/86/**35**/29 ms direct. `2022-leadoff-icons` (906 year sales) gets 4× slower because its window fills from the wide pass.
  - The gain is tens of ms on 4 sets whose timeouts readers never see, so it is not worth rewriting a pinned 10 kB function.
- **The lever if this grows:** fewer statements against `sales` per call. Planning is the warm floor, not the rows. Reopen if a `palm-garden`-style key starts degrading a panel instead of only a revalidation.

## `pinnacle-wmc-drift-arm` (medium alarm) FIXED ~6:02 PM PT (Claude Code cloud), migration `20261223020009`

- **The alarm said 3/9 failed; the truth was that 13 of 13 logged runs in 4 days did nothing.** Kills died in the read. The "ok" runs had `rows_found = left`: the read ran past the 75 s budget, so the loop exited before its first chunk. A run that finishes its slot logs nothing, so the visible runs were exactly the empty ones. **484 Pinnacle wallet rows** were drifted from their catalog.
- **Cause:** a merge join over all 135k Pinnacle wallet rows (~126k buffers) to keep one slot's ~6.5k. It is fast warm and 80–120 s cold. **Fix:** a per-render probe from the slot's catalog rows: 7k buffers, the same ids on all 24 slots.
- **Verified:** slot 2 went from 19 drifted to 0 in one call at 6:00 PM PT. The rest heal hour by hour. A check is scheduled for 12-23 6:20 PM PT (all 24 slots; expect ~0 of 484).
- **For the night pass:** do not read a time-bounded lane's `ok` as work done. Compare `left` with `rows_found` (equal means it wrote nothing), or count the outcome table. The silent completed-slot path is still unlogged; the test pins it, and changing it means re-pinning a dozen run-count assertions. That is a separate, small task if anyone wants the arm visible.

- **Estate sweep (same class), 3 days of `pipeline_runs`:** of the lanes that report leftover work (`left`, `stopped_early`, `budget_hit`, `wallets_not_reached`), only `pinnacle-wmc-drift-arm` had ok runs with 0 rows written and work left: 8 of 8. No other lane shows the pattern.

- **~6:22 PM PT: the finished-slot path now logs too** (migration `20261223022040`). The loose end above is closed. Every :55 run writes one row (`ok`, `rows_found` = ids read, `rows_written` = rows healed, `left` 0), so a dead job now reads as missing rows instead of silence. The `failure_rate` medium stays up until the pre-fix failures age out of its 3-day window; more ok rows only lower it.

## Item 7 CLOSED ~6:43 PM PT (Claude Code cloud)

- **6:27 PM PT `topshot-parallel-on-base-watch`:** ok, `unqueued` 0, pending 10,427, 47 s. The HIGH `running_but_not_succeeding` row is gone from `get_pipeline_alerts()`. What remains is the 3-day `failure_rate` medium (4/8), which ages out on its own. Do not act on it.
- **6:41 PM PT `topshot-parallel-sales-followup`, the first scheduled run of v4:** ok in 32 s, 28 queued, no queue or rekey error. The two scheduled runs before it today (12:41 and 4:41 PM PT, v2) were killed at 120 s.
- **Falsifier for the night pass:** a watch row with `unqueued > 0` whose sample sale was sold inside the last 7 days means a writer still files outside the follow-up's window. Read that sale's `ingested_at` before blaming v4.

## The five items waiting on Trevor: four done, one blocked (~7:39 PM PT, Claude Code cloud; Trevor: "Do it all and keep going")

- **`idx_panini_sales_edition_sold` (118 MB): DROPPED** concurrently at ~7:35 PM PT and recorded by `20261223033653` (ledger entry). Afterwards a key-only read uses the cover index as an Index Only Scan, 13 buffers.
- **`pinnacle_sales_studio_twins_20260928`: already gone since 12-06** (migration `20261206175321`). The waiting-on-Trevor list was stale. ⚠ `schema-truth.md` still names it (ledger flag 2); regenerate that doc.
- **Supabase SU-604983: follow-up SENT** from Trevor's Gmail at ~7:37 PM PT, in the same thread. Support has not answered beyond the auto-replies; the Pro target is 2–3 business days, i.e. from 12-19 (a Friday) through about 12-23 or 12-24. New stalls cited, all 24 h checkpoint reads (PT):
  - 2:31 PM 12-21: sync 172.9 s, longest 79.2 s.
  - 8:46 PM 12-21: 105.9 s, longest 59.9 s.
  - 6:59 AM 12-22: 60.2 s, longest 37.8 s. This matches the morning spell.
  - 4:44 PM 12-22: 46.8 s, longest 12.5 s.
  - Every other checkpoint in that 24 h synced in 0.02–7 s.
  - Trevor still has to link the ticket to his account using the dashboard link in the auto-reply. Only he can sign in to do that.
- **Plan usage: CLOSED, stop carrying it.** The 12-18 evening handoff already closed it on its own condition ("thin the fleet only if the limit is hit again"). The daytime monitor has filed every day since 12-19, the latest at 2:35 PM PT today. No `USAGE_LIMIT` appears in any 12-20+ filing.
- **`apply-fmv-haircut` 2:35 PM PT slot: still open, needs the cron-job.org console (Chrome).** This cloud session has no browser. Today's run was ok in 33 s with 5 rows; 12-21 failed inside the spell (5/9 legs). Suggested slot: ~11:35 AM PT. A Cowork session with Claude in Chrome can do it with the rpc-cron-ops recipe.
- **es-toolkit HIGH (Dependabot #43):** already fixed at 4:15 PM PT (commit 282a00e41). Listed here only so the night pass does not re-open it.

## Evening sweep (~7:44 PM PT, Claude Code cloud): wallet-intel watch passed; one medium read and not changed

- **wallet-intel watch (6:39 AM PT fix): PASSED.** Vercel shows 0 `read exceeded 25000ms` on `/api/public/wallet-intel` in the 13 h since. That window includes the 4:20–6:00 PM PT slow stretch. The same search over 23 h finds the 1:05 AM PT and 8:59 PM PT 12-21 failures, so the search works. The per-wallet precompute (item 6) is **not needed** while that holds. Re-open it only on a failure at a quiet minute.
- **`get_wallet_tc_report` (item 11):** 0 timeouts in 23 h. Closed unless it reappears.
- **`get_pipeline_alerts()`: 0 high / 0 critical.** The 6 mediums are known: Atlas 403s, ballerz flowscan, the drift-arm and parallel-watch 3-day failure rates aging out, and the one below.
- **`topshot-map-atlas-reconcile` (job 818, daily 6:48 AM PT): medium, NOT changed.** Runs took 102 s (12-20) and 118 s (12-21), then were killed at 300 s at 6:48 AM PT 12-22, inside the morning spell (the 6:59 AM PT 60 s checkpoint sync).
  - Each run GROUPs all 2.33M `topshot_atlas_market_events` rows (1.7 GB) to find about 2 NFTs a day.
  - Every find since 12-16 had an event first seen within about a day of the run, and map rows resolved months earlier. So an incremental "recent events only" read would be equivalent.
  - It was **not shipped**, because it needs a `last_seen_at` index over every nba row. `last_seen_at` is bumped on every re-seen event, so that index would add write cost to each of those updates, to save one ~110 s read a day. A `count(DISTINCT nft_id)` over 3 days without the index is a full scan (killed at 60 s, backend cancelled).
  - **Re-open if** a quiet-day run passes about 200 s or fails twice outside a spell. Then build the index (concurrently, under 120 s) and keep a weekly full sweep, since a map row can change without its `resolved_at` moving.

## 7:54–7:55 PM PT runs (read ~7:58 PM PT)

- **`pinnacle-wmc-drift-arm` slot 3:** ok, 56 found / 56 written, left 0, 7.0 s. This is the second scheduled run since the fix; 6:55 PM PT read slot 2 at 0, already healed. The full 24-slot check is the 6:20 PM PT 12-23 reminder.
- **Daily wmc prune (item 5):** ok, 95,404 stale rows deleted across 36 wallets, `stopped_early` at its 120 s budget. **Candidate wallets 406 → 335** (464 two nights ago). The backlog is shrinking about 70 a night, so it should clear in about 5 nights at this rate. Still watch-only.

## ~9:15–9:25 PM PT — sealed board 10 s tail (monitor filing 2026-12-23T0435Z): shipped

- **Cause:** the cost was CPU, not the query shape. `get_sealed_board_view` runs on a generic plan, and there `base`'s join of `latest` back to `prods` became a nested loop that re-scanned the sorted subquery once per product: pokemon spread, 3,001 loops and 3.9M rows discarded, 2.7 s warm with every buffer a hit, 4.6 s cold.
- **Shipped `20261223051915`:** `latest` now carries the product columns, so there is no join back. Warm time is **94 ms**. It is equivalent to the old body over 26 cases (6,113 rows, 0 differences, order included).
- **Shipped `20261223052142` / `…052327`:** a manual VACUUM plus `autovacuum_vacuum_insert_scale_factor = 0.02` on `sealed_price_snapshots`. Its last autovacuum was 12-14, and its index-only scans had been heap-fetching 13,456 of 13,788 rows. Buffers fell from 27.7k to 22.9k.
- **Still open:** a cold call during a storage stall can still go past 10 s (one post-apply cold call read 1,706 blocks in 6.2 s). That cost is the fsync spell (SU-604983), not this function. No precompute was needed; revisit only if the monitor still files the tail outside a spell.
- **Watch:** on the next filing, check whether the sealed board / launch-status timeouts fall outside an IO spell.

## ~9:25 PM PT — alert board sweep (after the sealed ship)

- **`candy-owner-cards-upstream-403` (high):** known since 12-14 (ledger 10:05 PM PT 12-14). candy.io has challenged every read since 12-13. 29 Solana big spenders are still unnamed, and nothing is written wrong. No action is possible from this egress.
- **`ballerz-evm-read` (medium, NEW cause):** `evm.flowscan.io` has answered 403 to the 3:37 AM PT run on 12-21 and 12-22 (last ok 12-20, 17 holders). A one-off probe from the DB egress (pg_net, ~9:24 PM PT) got the same Cloudflare "Just a moment" page, so this is a challenge at the explorer for every egress, not a Vercel-IP block. The lane is honest: ok=false, `token_list_complete` 0, nothing retired.
  - **Decision for a later session:** if it persists past ~12-27, re-read holders from the Flow EVM JSON-RPC instead: `ownerOf` over the 225-token supply, and `eth_getLogs` for the Seaport fills. That is a real rewrite of `lib/flow-items/evm.ts` for a collection that is `is_active=false`, so it was not built tonight.

## ~9:55 PM PT — pg_stat_statements sweep for the sealed-board shape (ruled out; nothing shipped)

Looked for user-facing reads like the sealed board: a high minimum time with ~0 % disk reads, which means CPU or a bad plan rather than the storage stalls. pgss was reset 08-12, so its totals are ~4 months of history; re-take a call-count delta before trusting any of them as current.
- `get_player_top_sales` (2 timeouts at 8:15 PM PT): 181 ms / 8.7k buffers live. Its timeouts share the minute with a sealed-board timeout, so they were an instance stall, not the function.
- `list_indexable_player_hubs()`: 0.9 s / 226k buffers, all hits. The sitemap pages it with `.range()`, which runs it 3× per build (2,432 rows). About 93 s/day estate-wide, so not worth a change. If it is ever touched, return one array row in place of paging.
- The `wallet_moments_cache` `moment_id`-only `ORDER BY … OFFSET` read (94,863 calls, 2.2 s mean): no code in the tree builds this exact query, and 0 calls in a 4-min window. Likely a retired caller.
- `upsert_wmc_batch` / `backfill_wmc_metadata_from_editions` lead total time but are the core wallet pipelines, with 0 calls in the same 4-min window. Not touched blind.
- `pinnacle-wmc-drift-arm` medium: all 5 runs since the 6:21 PM PT fix are ok, 3–7 s, left 0. The 3 failures are from before the fix, and the alarm pools across it.

## ~10:30 PM PT — sealed board follow-ups (nothing shipped)

- **One board timeout after the fix, at 10:07 PM PT.** It was a background ISR revalidation, so visitors kept the stale page. It came during a busy 10:05–10:19 PM PT window: the scheduler's per-minute average ran 11–13 s against the usual 2–4. Sniper, pack-detail and franchise-hub bounded reads also timed out in that window, and it overlaps the other session's temporary catalogue re-walk job.
- **Tried and REJECTED: inlining `prods` into `latest`,** so the snapshot read could hash-join the way `newest` does. Under the generic plan it made `newest` a per-product nested loop as well: 1,456 → 13,954 buffers, ~31k total versus 22.9k shipped. Do not retry that shape. The remaining cold cost is ~3,001 per-product index probes in `latest`. The next lever, if the tail persists outside IO spells, is the board-MV precompute the monitor filing suggested.
- **The same plan showed the ingest re-dirtying the visibility map:** 5,194 heap fetches and 1,788 pages dirtied about an hour after the 9:22 PM PT VACUUM. That is the daily snapshot write, and the new 0.02 insert threshold exists to clean up after it. Check `last_autovacuum` on `sealed_price_snapshots` tomorrow: it should move within ~2 days.
- **`v_rpc_trust_health`:** every arm ok at ~10:30 PM PT.

## ~10:45 PM PT — thread close-out: where every follow-up lives

The thread "Autonomous roadmap and issue sweep" is being archived. Nothing waits on it any more:
- **Pinnacle drift 24-slot check + sealed autovacuum check:** standalone task `RPC: verify Pinnacle drift-slot fix + sealed snapshot autovacuum (12-23)`, 6:20 PM PT 12-23, fresh session. It replaces the reminder that was bound to this thread (deleted).
- **Ballerz Flow EVM (flowscan Cloudflare 403):** standalone task `RPC: Ballerz Flow EVM read — still blocked by flowscan? (12-28)`, 10:17 AM PT 12-28. If the lane is still blocked, it rewrites the holders read onto Flow EVM JSON-RPC.
- ⚠ **Both tasks were created without connectors.** This session could not attach any. Trevor must add **Supabase** (and **Vercel** for the Ballerz one) on each task's page, or the runs cannot read the database.
- **`apply-fmv-haircut` cron-job.org slot move:** a Cowork/Chrome steer in `docs/overnight/focus.md`, unchanged.
- **Trevor only:** link Supabase ticket SU-604983 from the dashboard link in Support's auto-reply (storage fsync stalls).
- **Lesson promoted:** the sealed-board generic-plan case and the rejected variant are now in `docs/reference/database.md` (generic-plan section).

## ~6:30 PM PT 12-23 — scheduled verification (cloud, read-only; nothing changed in the database)

**Check 1 — Pinnacle drift arm. The job is healthy. The drifted count is 2,346, not ~0, and the cause is new: live minting, not the read.**

- **Runs, last 24 h: 24 of 24 ok**, one per hour at :55 from 6:55 PM PT 12-22 to 5:55 PM PT 12-23. Every row has `left` 0 and `rows_written = rows_found`; 874 rows healed in total. 23 runs took 3.4–8.9 s, one took 22.1 s (11:55 AM PT). The read fix holds.
- **Drifted rows at ~6:24 PM PT (per-render read, all 24 slots): 2,346, against 484 before the fix.** Per slot: 0:125 1:0 2:64 3:48 4:77 5:27 6:39 7:54 8:222 9:280 10:168 11:179 12:123 13:132 14:104 15:215 16:63 17:36 18:75 19:36 20:0 21:83 22:69 23:127.
- **By arm: 2,314 are `mint_count` only, 32 are `character_name`, 0 are set, image or player.** They sit on 95 renders in 54 wallets.
- **The 2,314 are a lag behind a moving catalogue, not unhealed rows.** The Gingerbread Vol.1 pins are still minting (Limited Release catalogue rows created 12-22 1:38 PM PT, plus the Open Editions). Each run of `app/api/admin/backfill-pinnacle-catalog/route.ts` raises `total_minted` to the chain's count: `minted_raised` was 63, 40, 46, 31, 21, 43, 85 over the last 30 h and **94 at 5:45 PM PT 12-23**. Every wallet row of a raised render is then behind until its slot's hour, up to 24 h later.
  - All 2,314 rows have the wallet value BELOW the catalogue, none above, which is what a raise-only writer leaves.
  - Slot 1 is the only slot that has run since the 5:45 PM PT raise, and it reads 0. Slots 21, 22, 23 and 0 healed 80, 89, 118 and 79 rows between 1:55 and 4:55 PM PT and were behind again after 5:45 PM PT.
  - Example: `LRV1-DIGB-CIND-S2` reads 307 in the catalogue and 276 on all 116 of its wallet rows (4 wallets). A few wallets hold many copies, which is why 95 renders make 2,314 rows.
  - The raise is a bare `.update({ total_minted })`, so `pinnacle_catalog.updated_at` does not move (newest is 1:38 PM PT). Do not date a mint-count change from that column.
- **The 32 are two writers disagreeing about whitespace, and they will never reach 0.** Two catalogue names carry a stray space: `LEEV1-YOTH-ANGU-E6` "Angus␠" (23 rows, 10 wallets) and `LEV2-SWDR-PIT-S6` "␠DUM-Series Pit Droid" (9 rows, 6 wallets). The drift arm writes `c.character_name` as it is; `backfill_pinnacle_wmc_metadata_from_editions` (the wallet-walk post-pass) writes `btrim` of it. Each undoes the other, so the same 32 rows are rewritten every day. This is read from the two function bodies and the current rows, not from a watched rewrite.
- **For the night pass:** "expect ~0 drifted" is the wrong test while a release is minting. Read `left` = 0 with `rows_written = rows_found`, and count the non-mint arms.

**Smallest fixes (not shipped: this run was read-only).**
1. Whitespace: in `derive_pinnacle_wmc_drift_slot`, compare and write `NULLIF(btrim(c.character_name), '')`, the post-pass's expression. Check `derive_pinnacle_wmc_from_catalog` for the same verbatim write. One migration plus the verbatim test copy.
2. Mint lag: either accept it (bounded at 24 h, self-healing, a held pin shows e.g. 276 where the edition is at 307), or heal at the source: after the raise step in the catalogue route, set `mint_count` on the wallet rows of the raised renders only (at most 94 a run so far, one `idx_wmc_render_id` probe each). That is route code plus a migration, so a Claude Code task. Trevor's call.

**Check 2 — `sealed_price_snapshots` autovacuum. Not yet run, and not yet due. Not a failure.**

- `reloptions` still holds `autovacuum_vacuum_insert_scale_factor=0.02`.
- `last_vacuum` is 9:21 PM PT 12-22 (the manual one). `last_autovacuum` is still 5:14 PM PT 12-13 (`autovacuum_count` 15).
- `n_ins_since_vacuum` is 6,493. The trigger is about 17,082 (1,000 + 0.02 × 804,112 `reltuples`), so it is 38 % of the way there, or 0.8 % of the table. At ~6.5k inserts a day the third daily ingest after the vacuum crosses it, around 12-25. `n_dead_tup` is 6,662, far below the ordinary trigger (~160.9k).
- `relpages` 11,594 and `relallvisible` 11,502 (99.2 %) are the figures the 9:21 PM PT VACUUM stamped, not a live reading of the visibility map.
- **Next read:** `last_autovacuum` should move by ~12-25. If `n_ins_since_vacuum` passes ~17.1k and it has not, that is the failure.

## ~7:20 PM PT 12-23 — both fixes above SHIPPED (Claude Code cloud; Trevor: "Have it go faster, don't settle for poor performance")

- **Mint lag: healed at the source.** Migration `20261224031404` adds `sync_pinnacle_wmc_mint_counts`, and the catalogue route now calls it (Phase 4) for exactly the renders whose `total_minted` the run changed. A wallet row follows in the same run, not within 24 h. The 24-slot rotation stays as the backstop.
- **Whitespace: fixed in both derive functions** (same migration). They write and compare the name trimmed, as the post-pass does.
- **Backlog healed now:** 2,250 rows through the new function, 32 padded names trimmed. **0 drifted across all 24 slots at 7:19 PM PT** (139,497 Pinnacle wallet rows read).
- **First run on the new code:** the 11:45 PM PT floor refresh. Read `extra.wmc_mint_sync_complete` (true) and `wmc_mint_synced` on its `pinnacle-catalog-floor-refresh` row. Detail and revert: ledger 7:19 PM PT 12-23.

## ~11:55 PM PT 12-23 — first scheduled run on the wallet mint sync: watch closed (read-only check)

- **The 11:45 PM PT floor refresh ran the new code and finished its sync:** ok, 91 renders raised, 91 named to the sync, **3,024 wallet rows written in 16 calls**, `wmc_mint_sync_complete` true, no sync error, 54 s for the whole run (33–66 s before the change). At 11:52 PM PT all 24 slots read **0 drifted** over 138,648 Pinnacle wallet rows, seven minutes after a 91-render raise that would have left about 3,000 rows behind for up to a day.
- **Drift arm on the trimmed-name body:** 4 of 4 runs ok since 7:55 PM PT (slots 3–6), each `rows_found` 0, `left` 0, 4.9–10.3 s. Still to come: the 1:37 AM PT full run, the first on the before-picture path (check-in set for 1:50 AM PT).
- **~1:52 AM PT 12-24 — the first FULL run on the before-picture path also finished (read-only check).** The 1:37 AM PT `pinnacle-catalog-backfill` run was ok with no errors: 3,202 rows upserted, 87 raises, **50 renders whose count ended different**, 2,590 wallet rows written in 13 calls, `wmc_mint_sync_complete` true, 49.8 s. The 37 raises not synced are renders the upsert lowered to Atlas's count and the raise put back, so nothing changed for their wallet rows. All 24 slots read 0 drifted at 1:50 AM PT (138,648 rows). Both code paths have now run under their scheduler; nothing is left to watch here.
