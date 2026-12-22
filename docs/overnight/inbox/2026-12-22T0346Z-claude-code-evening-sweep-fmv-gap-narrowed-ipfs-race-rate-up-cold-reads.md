# Claude Code — evening sweep, 12-21 ~7:46 PM PT (attended cloud session; Trevor: "Keep going and doing all you can")

Reads taken after the afternoon IO spell (2:14 PM to ~6:25 PM PT) ended. One ship this evening (job 633 → 1065 on `cron_heavy`, ledger ~7:10 PM PT). The rest are measurements that close or re-size open items. None needs Trevor.

## 1 — Ready-queue #11 (Top Shot published FMV ratio): trigger NOT met; gap narrowed, error improved

`topshot_fmv_backtest(7)`, 7:45 PM PT:

| estimator | conf | n | median abs err | within 25 % | median ratio |
|---|---|---|---|---|---|
| published | ALL | 26,747 | 13.6 % | 70.9 % | **0.944** |
| last3_median_30d | ALL | 26,092 | 13.3 % | 70.5 % | 0.971 |
| published | HIGH | 8,600 | 10.5 % | 83.4 % | **0.900** |
| last3_median_30d | HIGH | 8,600 | 10.5 % | 82.5 % | 0.947 |

The handoff's trigger was "published < 0.90 with naive ≥ 0.93". ALL is 0.944, so it is not met; HIGH is on the line (0.900), not under it. Against the handoff's read (ALL 0.900 / naive 0.944, 15.8 % / 65.2 %), the ALL gap fell from 0.044 to 0.027, and published accuracy moved 15.8 → 13.6 % median abs error and 65.2 → 70.9 % within 25 %. Published still sits below naive by 0.027 (ALL) and 0.047 (HIGH), the direction the 12-19 clamp and the haircut push. **Next read:** the same function on the next pass. If HIGH drops under 0.90 while naive HIGH stays ≥ 0.93, split by day around 12-19 3:21 PM PT as the handoff says.

## 2 — `ipfs-media: another gateway answered first`: the rate is ~45× what the route's comment records

- **65 lines in 23 h** (Vercel runtime logs, grouped by deployment; 31 of them on `dpl_5j7L2f1D…`). The comment in `app/api/public/ipfs-media/[cid]/route.ts` (above the loser loop) records ~1.4 a day.
- **Still harmless to the visitor:** request `phpcw-…` logged the error twice at 16:57:05.369Z, then `ok gateway=ipfs.filebase.io type=image/png bytes=6372 elapsedMs=167` and `streamed`. The same few CIDs repeat (`QmUvW4Ey…`, `QmaUhmEg…`).
- **No change.** The comment forbids another fix without a reproduction on Node 24, and this sandbox runs Node 22.23. Note for whoever picks it up: the error text exists only in our own `controllers[i].abort(new Error(...))`, so whatever prints it is printing our abort reason. Not aborting an in-flight loser (letting its own 8 s headers timer end it, and cancelling its body if it settles) removes the line by construction, but holds each loser up to 8 s. Weigh that against billed duration before shipping it.
- **Reproduction attempted on Node 24 (~8:10 PM PT): NOT reproduced.** (a) Plain Node v24.24.0, this route's attempt + loser loop verbatim against a local 4-endpoint server (403 / slow-body 200 / 300 ms 200 / fast 200): 600 races, each aborting an in-flight loser, **0 stderr lines**. (b) A minimal Next **16.4.5** app (`next build` + `next start`, Node 24.24.0) with the same loop: 60 requests, each aborting two in-flight losers, **0 stderr lines**. So neither Node 24 nor Next's patched `fetch` prints the abort reason. What remains is Vercel's own runtime (the launcher in `/opt/rust/nodejs.js` seen in other stacks). Live, each request logs one line per in-flight loser, at the same millisecond. So the count tracks how often a loser is still in flight when filebase wins, not a rare race. No local harness can reach the printer. The only by-construction fix is not aborting in-flight losers, and that holds each one for up to 8 s.

## 3 — Cold reads, not plans: three timeout groups measured warm

All three time out only when their pages are not in cache, and their errors fall almost entirely inside the afternoon IO spell.

- **`get_wallet_tc_report`:** covered in inbox `2026-12-21T0735Z` (evening section). Measured 17.7 s cold, 0.28 s warm, on the 52k wallet.
- **`get_set_activity` (Candy MLB set pages, 12 visitors in 24 h):** `palm-garden-inklings` 146 ms warm (0 rows); `2022-all-star-icons` 2.9 s cold, then 51 ms warm (382 editions). ISR serves the cached page while revalidation fails, so the section goes stale but never shows false data. The filed lever (skip the 5,000-row head pass for collections under the 50k gate) stands, but it touches a pinned function to save cold-cache time only. Not taken.
- **Pack detail, All Day `v_allday_pack_lifecycle` (7 visitors):** the plan pushes `dist_id` into the grouped CTE and reads `idx_pack_rips_dist_agg_v4` index-only (EXPLAIN, cost ~56). So it is not the unbounded aggregate it looks like: the same aggregate over every distribution ran past 60 s (the query was gone when checked). It is cold IO at a 5 s bound.

## 4 — pg_cron startup timeouts, 6 h warn on the 7:04 PM sentinel: one hour, already explained

157 of the 165 sat in the 2 PM PT hour, the start of the IO spell, and 8 more in the 5 PM hour. Every other hour of the last 30 read 0–1. `cron-and-schedulers.md` documents this as a saturation symptom, not a slot cap; do not change `cron.max_running_jobs`. Nothing to do.

## 5 — Closed or still watching

- **Ready-queue #8 job 889:** fixed at 10:27 AM PT (one pass); 1:01 PM PT ran 9 s. The watch is the 1:01 AM PT run. Same minute is crowded: job 303 ran 321 s across it on 12-21, and job 1065 (ex-633) now starts at 1:04 AM PT on a 600 s budget.
- **Ready-queue #10 job 303 deadlocks:** 3 in 72 h, none since 11:37 PM PT 12-20. Sized in `2026-12-22T0020Z`; no change.
- **Client-error beacon, 72 h:** 2 rows, both crawler `ChunkLoadError` on 12-19. Nothing from a visitor.
- **Sentinel 7:04 PM PT:** the Pipeline Success Coverage critical is the known trio (pinnacle-catalog Atlas 403, apply-fmv-haircut awaiting the second cron-job.org slot, ballerz flowscan 403).

## Night (Claude Code, ~10:20 PM PT, 12-21): Panini sales write churn removed, player read now index-only

Three production changes, each with a ledger entry (~10:08, ~10:11, ~10:18 PM PT):

1. **`panini_sales_ingest` stops rewriting re-seen sales** (`20261222060743`). Previously ~197k of ~205k offered rows a day were rewritten, 56 % non-HOT. In the first 26 runs after the apply: 710 valid, 2 new, 0 rewritten, 0 failed. ⚠ **`extra.sales_history_refreshed` on panini-ingest now reads ~0 by design. It is not a stall.**
2. **`panini_sales` autovacuum override** (`20261222061136`; same values as `moments`). Autovacuum ran at once: **34.7 % → 100 % all-visible** at 10:12:58 PM PT.
3. **Covering index `idx_panini_sales_edition_sold_cover`** (`20261222061754`, built concurrently, 154 MB). The player-page read is now an Index Only Scan with 0 heap fetches: 7,013 → 3,554 buffers on the largest player.

**For Trevor (one statement, raises the destructive prompt so I did not run it):** `idx_panini_sales_edition_sold` (118 MB) is now redundant. Every query it served has the same leading keys on the new index. Before dropping it, check that `pg_stat_user_indexes.idx_scan` for it has stopped growing (read 81,765,377 at ~10:05 PM PT). Then run:
`DROP INDEX CONCURRENTLY public.idx_panini_sales_edition_sold;`

### Follow-up (~10:40 PM PT): confirmed, plus two candidates found by grepping the expression

- **Confirmed:** `panini_sales.n_tup_upd` was 8,829,041 at 10:10 PM and still 8,829,041 at 10:40 PM PT, so **0 updates in 30 min** (was ~8k/h). The ingest ran throughout.
- **Candidate, NOT changed: `topshot_atlas_market_events`** (689 MB, 2.36 M rows). `atlas_market_upsert_events` has the same unconditional `DO UPDATE … last_seen_at = now()`, and the table shows 57.5 M updates, **0 % HOT**. But here `last_seen_at` is **load-bearing**: 16 functions read it (listing verify/settle, `sync_cached_listings_from_atlas`, `get_topshot_listings_by_serial`, alert deals, the prune) plus `v_rpc_trust_health`. Throttling it would change listing freshness on a change-only feed. It needs those readers' contract read first. Do not copy the Panini fix blindly.
- **Candidate, NOT changed: `panini_card_serials`** (10 GB, 8.0 M rows, 64 M updates, **2 % HOT**). In 24 h the panini-ingest route bulk-upserted 1.13 M serial rows (`extra.serials`) and applied 158k sale prices (`extra.sales_applied`). Whether those writes are no-ops can't be measured from the table, because every row's stamp changes on each write. Lever: a differential upsert (R101 v2: offer only rows whose fields changed). The per-sale `update` uses `last_sale_at.lte.<sold_at>`, so re-applying the same sale rewrites an identical row. Owner: any session with a measured before/after.

### apply-fmv-haircut: the leg is fast, the slot is the problem (~10:43 PM PT)

- Dry run of the candy_mlb leg in a quiet window (10:42 PM PT): **9.7 s** (479 examined, 0 to cut). At 2:35 PM PT today it hit the gateway at 125 s, and golazos took 97 s. 12-20's 2:35 PM PT run was ok in 34 s total and **removed $3,825 from 6 rows**, so this catch-up sweep is worth keeping.
- 2 of its 3 logged runs (12-19, 12-21) failed. Both fell inside the daily IO spell, which started 2:14 PM PT today. **Trevor: move the cron-job.org job off 2:35 PM PT** (e.g. ~11:35 AM PT, ahead of the spell, or ~7:35 PM PT, after it on most days). That is the whole fix. No code change needed; the 12-19 skip-scan fix already made the legs cheap.
