# Focus — 2026-08-17, steers appended through 2026-09-05 (accuracy-gate phase; the June studio-platform program is HISTORY)

⚠ **This file was 54 days stale until 2026-08-17** (it was still the 2026-06-24 studio-platform post-ship watch). That is not merely untidy: three of its steers had gone **actively wrong**, and a night pass following them would have been misdirected. The obsolete steers are listed at the bottom under "RETIRED STEERS" with the reason each died, so nobody re-adds them from an old copy. The June program's detail is **not lost** — it lives in `docs/overnight/ledger.md` and `docs/handoff-2026-06-24-studio-platform-gql-deep-history.md`.

**Rewrite rule for whoever edits this next: a focus file STEERS the next night, it is not an archive.** If a section is describing something that shipped more than ~a week ago and is not still a live trap, move it to the ledger and delete it here. A stale steer is worse than no steer.

## STEER — added 2027-01-01 · 1:00 PM PT (Cowork cloud; Trevor: "keep going until there's nothing left for you to do") — wallet reads now price their rows before they finish; REPORT, do not change

From the first pass after 6:30 AM PT on 2027-01-02, then delete this block. Code: `b3e82c5`, `7bee933`, `552c57e`, live by 12:19 PM PT 01-01. Background: the 01-01 ledger entries. The Pinnacle block that stood here is answered: 186 runs to 8:15 AM PT 01-01, 0 failed, 3.8 minutes in all.

1. `pipeline_runs` since 12:20 PM PT 01-01, pipelines `wallet-backfill`, `wallet-backfill-allday`, `wallet-backfill-golazos`: any `ok = false` other than `empty_scan_custody_unread` (Cloudflare's challenge, known), and the longest run. A `wallet-backfill` run over 290 s is a finding: the wall is 300 s.
2. `extra ? 'unpriced'`: a walk whose pricing lost its lock three times. A few that are followed by a run of the same wallet without it are the design. A wallet that ends on one is a finding.
3. `extra ? 'finish_handed_off'` with no later `wallet-backfill` run for that wallet within 15 minutes: a finding, since its read is then never recorded.
4. `reconcile_wmc_fmv_for_wallet` in `pg_stat_statements`: calls and mean. Expected about 165 a day, 0.3 to 3 s each.
5. If 1 or 3 shows failures, put it at the top of the report with the revert from the ledger.

## STEER — added 2026-12-31 9:40 PM PT (Claude Code cloud; Trevor: "Work through anything still open") — five read-backs from New Year's Eve; REPORT, do not change

From the first pass after 7:20 PM PT on 2027-01-01. Skip it if the ledger already has an entry from the one-time task `trig_01UKTMyvjYYi7zCNKCKg96zo` with these results; that task may have no database access. Then delete this block. Log windows can end in the past but span 24 hours at most.

1. **Daily parallel check** (`pipeline_runs`, pipeline `drain-conflated-subeditions`, the 12:30 PM PT run on 01-01): `truncated_steps` empty and `seeded_recent` near 15,000. Background: ledger 12-31 1:19 PM.
2. **Evening wallet refresh:** edge logs 4:45 to 5:10 PM PT on 01-01, POST `/rest/v1/rpc/refresh_seeded_wallet_stats`: calls made, none with status 500 (10 failed on 12-31).
3. **Insights refresh minutes:** share of visitor reads over 3 s by minute of the hour, 12:00 to 7:00 PM PT on 01-01, for these nine paths under `/rest/v1/`: `rpc/get_edition_detail`, `rpc/get_edition_top_owners`, `rpc/get_edition_market_bundle`, `rpc/get_team_detail`, `rpc/get_set_activity`, `rpc/panini_edition_set_slug`, `v_topshot_edition_pull_provenance`, `rpc/get_pack_contents`, `rpc/get_edition_offers`. Before: 0.45 % at :07, 0.53 % at :22, 0.36 % at :52, 0.37 % at :38; quiet minutes 0.00 to 0.04 %. Still about three times the average means the pile-up was not the cause.
4. **Pack page history:** edge logs 7:25 PM PT 12-31 to 7:20 PM PT 01-01, `/rest/v1/rpc/get_pack_lifecycle_page`: none over 5 s (8 pack pages failed in 23 h before).
5. **Set pages:** `get_set_activity` failures in the same day; 2 in about 1,180 is the known level, 10 or more is a finding.

## STEER — added 2026-12-31 PT (Cowork cloud) — two reads that finish by themselves; REPORT, do not change

1. **Top Shot special serials, from the pass of 2027-01-03.** Run the count in `docs/pending-sql/20261231-topshot-pack-supply-tick-back-to-2.sql`. Report the number. ⛔ Do not apply it: Trevor approved it on 12-31 for the one-time task `trig_01E4iH5Mg5crGzUgmNK3Txfu` (Sun 2027-01-03 12:20 PM PT), which applies it only if the read has finished, then removes this block. If that task has run and this is still here, read its ledger entry.
2. **All Day's first full pack read, from the pass of 2027-01-02.** `select ev_method, count(*) from v_allday_pack_ev_corrected group by 1`: say how many drops are still `withheld` (15 on 12-31). A few are expected. Then delete this item.

## STEER — added 2026-12-31 6:30 PM PT (Claude Code cloud, Search Console thread, archived after this; Trevor: "Do what you think is best") — ~55K pages are out of Google's reach ON PURPOSE; do not put them back

- **The sitemap fell from 193,541 to ~138.5K URLs on 12-31 by design** (139,007 at 6:22 PM PT). Unpriced Candy cards, BALLERZ Ballerz and Sneakerz, and MFL Players and Clubs are `noindex, follow` and unlisted; `/sitemap/11.xml` is a 404 on purpose. One rule: `lib/seo-index-policy.ts`. ⛔ Do not file the fall, the missing segment or those `noindex` tags as defects, and do not re-list a page kind without search evidence.
- **Do not judge it early.** Google crawls us in bursts and is in a quiet stretch, so its noindex count will lag. The dated read is a standalone task: `trig_015q4eqYBCvwtR1GwAPS9i1w`, Thu 2027-01-28 1:20 PM PT. It answers from RPC's own data without Chrome.
- **Cowork, from a chat linked to Trevor's laptop, before 01-28:** recreate that task tied to the computer (same prompt and time), confirm it shows a `bound_device`, then switch the untied copy off. Without this it has no Chrome and the exact Search Console figures will be missing. ⛔ Do not repurpose the tied task `trig_0131PCJqH99WTGzbAVz7Dgzh`: it only counts Baller pages and may change code.
- Remove this block after the 01-28 read.

## STEER — added 2026-12-30 10:07 AM PT (Claude Code cloud; Trevor 10:00 AM PT: "Do all you can") — four carried queue items are settled; do not re-carry them

- **"Supabase Support question: the storage fsync stalls" is CLOSED** — it was sent on 12-19 (ticket SU-604983, follow-up 12-22, no human reply by 10 AM PT 12-30). Only Trevor can link the ticket to the account. The stalls eased: the longest single checkpoint sync was 3.2 s on 12-26 and 4.2 s on 12-27, against 66 s earlier in December. ⚠ Checkpoint lines have not reached the log store since 7:13 PM PT 12-27 although `log_checkpoints` is on, so an empty checkpoint search is a missing log, not a calm disk. Read `pg_stat_checkpointer.sync_time` twice instead.
- **"Plan usage. This run fired on time (Trevor, nights)" is CLOSED** — the scheduled runs have fired on time every night since 12-18. Reopen only if a run fails with `USAGE_LIMIT_REACHED` again.
- **"DB growth +1.3 to 1.9 GB a day. Nobody has measured it by table yet" is DONE** — measured by table, ledger 7:59 AM PT 12-30; baseline in `docs/reference/database.md`.
- **"prepared, not applied: allday-pack-ev-copies-left, All Day rip EV from the copies actually left" is DONE** — `20261229-allday-pack-ev-copies-left` was applied 7:42 AM PT 12-30 on Trevor's yes.

## STEER — added 2026-12-29 10:32 AM PT (Claude Code cloud; Trevor 10:08 AM PT, to a list that named each item: "Do everything mentioned") — two price records to finish before Monday's email; the Analytics store is filling

1. **Run these two files once each on the next pass, as they stand. Trevor approved both records.** `docs/pending-sql/20261229-fmv-restatements-allday-1-9-1.sql` and `docs/pending-sql/20261229-fmv-restatements-golazos-ask75.sql`. Each only adds editions not recorded yet, so a second run is harmless. They tell the weekly email (Mon 2027-01-04, 8:35 AM PT) which price changes were ours and not the market's. If a run is held for confirmation, say so in the handoff's first line. Count at 6:05 PM PT 12-29: All Day 592, Golazos 30. **And a third, once a day: `docs/pending-sql/20261229-fmv-restatements-panini-medium-trim.sql`** (`panini-1.5.0`, live the evening of 12-29; the walk reaches about 1,050 of its 5,570 cards a day, so expect rows until about 01-04). Remove this item when a later run adds 0 rows to all three.
2. **Golazos prices fall about 17 % on 12-29 on purpose** (75 % of the lowest ask, was 90 %; migration `20261229181604`). A Golazos market-cap or FMV drop that day is this, not a fault. **The same for Panini from the evening of 12-29 to about 01-04:** MEDIUM prices of $5 to $10,000 fall by a quarter as the walk reaches them (`panini-1.5.0_thintrim`). LOW, HIGH and cheaper prices must not move.
3. **`analytics-answer-store` fills about 144 new answers over about two days.** Its slow boards (27 to 83 s for a tiny collection) read about 25 times less since 5:57 PM PT 12-29 (migration `20261230015707`), so it should now catch up by itself. `still_due` above 0 until about 12-31 is expected, and the four panels read live until theirs is stored. ⛔ Do not speed job 1091 up. After 12-31, `still_due` staying above about 20 means the job cannot keep up: it has 72 runs a day for roughly 55 to 60 long reads.

## STEER — added 2026-12-27 3:30 PM PT (Claude Code cloud, evening-audit thread, closing; Trevor 11:32 AM PT: "Take care of all of this") — handoff items 43, 50 and 51 are APPLIED; three new things in the logs are expected; that thread is closed and its open queue is listed here

Record: `docs/handoff-2026-12-23-evening-full-audit.md`, the two sections dated 12-27 from 11:30 AM PT on, and the ledger entries of 11:54 AM, 12:35 PM, 12:39 PM and 12:40 PM PT 12-27.

1. **Items 5 and 6 of the 9:15 AM 12-26 steer below are out of date.** `mfl_refresh_squad_stats` was rewritten (migration `20261227195405`) and the old `pack_rips` index is dropped (`20261227195422`). Do not apply either again. The first scheduled MFL census run on the new body is 4:07 AM PT 12-28: 27.9 s a run on average before and 86.4 s at worst; 4.0 s once by hand with the pages in memory. A statement timeout or a `stats_error` on `mfl-squad-census` after that is a finding; the undo is in the 11:54 AM ledger entry.
2. **`rpc-panini-property-totals` is a new hourly pg_cron job (job 1089, minute 35, pipeline `panini-property-totals`, about 8,700 rows in 1 to 2 s), not an unknown lane.** Panini league pages read `panini_property_totals`. If the job stops for three hours the pages fall back to the per-card read, which is slow and correct, so a `[panini/property] read exceeded 8000ms` line means: look at the job first.
3. **On `/api/public/wallet-packs`, a warning `live pack value read for … still running after 5000 ms: answered from the cached row` is the change working** (the visitor was answered at 5 s). A `read failed (57014)` line for the same request after it is the read finishing behind the response. The read itself is still slow for wallets with thousands of opened packs: handoff item 59, open.
4. **Requests to `/api/profile/me` fell from about 2.2 % of all requests to 0.2 % at 1:35 PM PT 12-27.** Signed-out browsers stopped asking; that is not lost visitors or lost sign-ins. If a member reports being shown as signed out after a reload, `lib/auth/profile-me-client.ts` is the first suspect (undo in the 12:40 PM ledger entry).
5. **A day's read of all of the above is the one-time task `trig_01HC4W1VKibyeRnPp6t3Uzxz`, Mon 12-28 1:10 PM PT.** Do not repeat it. If the handoff has no section from it after that time, read the census run in item 1 yourself.
6. **That handoff's open queue is not in the nightly handoff's queue.** For Claude Code: P2 items 4, 5, 25, 28; P3 items 6, 7, 9, 10, 12, 14, 15, 19, 24, 27, 29, 33, 59. Trevor's: 3, 11, 17, 18, 23, 58. None is urgent today (58 is P1 only if the crawl returns; it was not running at 11:40 AM PT 12-27). Read the item in the handoff before acting on its number.

## STEER — added 2026-12-26 6:20 PM PT (Cowork cloud, audit thread; Trevor 6:18 PM PT: "delete the 12") — 12 dashboard artifacts are DELETED on purpose; two remain

**Live now: `rpc-live-health` and `rpc-deploys-and-cost` only.** Deleted from claude.ai on Trevor's word (he does not open them): rpc-rewards-console, rpc-pack-lifecycle, rpc-panini-squeeze-v2, candy-chain-two-onboarding-v2, rpc-trade-in-value-finder, rpc-rookie-supply-ladder, rpc-my-wallet, rpc-qa-scorecard, rpc-traction, rpc-tracked-fmv-confidence, rpc-set-challenge-roi, and the roster-less "RPC Pack Board". ⛔ Do not republish any of them, and do not file a missing live artifact, a source with no live page, or a drifted query in one of those eleven sources as a finding. The eleven sources were removed from `docs/cowork-skills/` at 6:29 PM PT 12-26 (git history has them) and the two skills now describe a two-dashboard estate. Your own stored prompt may still name eleven or thirteen dashboards, and #114's URL map still lists the dead links: this steer wins. What is left is in `docs/handoff-2026-12-26-dashboard-retirement.md`. Validate and repair only the two that remain.

## STEER — added 2026-12-26 5:20 PM PT (Claude Code cloud, evening-audit thread; Trevor: "Keep going") — OPEN, Trevor's call: the MFL crawl is back under the same user agent from 19 other networks. Measured; no firewall or crawler rule changed; our footer stops multiplying its requests by 66

1. **The crawl the 9:54 AM rule stopped is running again and the rule does not see it.** Read 5:15 to 5:18 PM PT 12-26 (Vercel `vercel.cdn_request.count`): the user agent ending `Chrome/145.0.0.0 Safari/537.36` made 89,724 of 104,646 requests in the 30 minutes from 4:48 PM (86 %), a steady 9,400 to 11,000 every three minutes. In the 15 minutes from 5:00 PM it came from 19 networks, none of them the one the rule names (the largest: Datacamp Limited 8,906, Web2Objects LLC 8,488, M247 Europe SRL 7,156, Charles River Operation 5,651, Contact Consumers 5,634, FDCservers.net 4,981). Every one of those requests reads `wafAction` allow. That is about 3,300 requests a minute, against 1,900 to 2,100 a minute for the first wave overnight (handoff, the 2:25 AM 12-26 section) and about 700 a minute at the moment the rule went in. The page rate is the same as the first wave: 763 Player pages in 15 minutes, 51 a minute (46 then). I could not read when it began: without Observability Plus the lookback is 30 minutes.
2. **What it costs.** Requests: Vercel billed 3.85 million CDN requests and $27.27 on 12-25, and 2.45 million and $18.43 so far on 12-26 (read 5:15 PM; the billing figures lag by an unknown amount). At the rate above this visitor alone is about 200,000 requests an hour; by 12-25's ratio of total bill to requests that is roughly $1.40 an hour, my estimate, not a billed figure. Database: little, as in the first wave. `get_mfl_player_holder` ran 215 times a minute at 5:25 PM, all cheap reads, and most of those are not this visitor: the item route was requested about 3,600 times in the 15 minutes from 5:15 PM, GPTBot 1,476, this user agent 881, PerplexityBot 620, ElevenlabsCrawler 386, a backlinks bot 222. The named crawlers ask for one document a page and run no scripts. (That also answers the gap the 2:25 AM write-up left open between page views and database renders.) ⚠ **The crawl does not render `/mfl/market`**: the heavy Market reads ran 3 times a minute at 5:25 PM (`get_mfl_player_catalog` +3, `get_mfl_listing_board_v2` +2 in 57 seconds) while about 220 Market prefetches a minute arrived from its Player pages, so a prefetch does not run the page's reads. A first sample at 5:13 PM read 30 a minute; the post-deploy browser test was running then (15,904 requests in that quarter hour), and I had wrongly put that on the crawl before re-sampling.
3. ⛔ **The 10:00 AM steer still binds: do not widen the rule, do not add a second rule unattended, no robots or code-level block.** This session's Vercel connection cannot read or change the firewall in any case. The choices are handoff queue item 58.
4. **Five sixths of those requests are our own footer's link prefetches, and that part ships as code in the push that carries this steer.** By route for that user agent, 5:05 to 5:20 PM PT: 763 item-page views, and 650 to 652 requests for each of about 45 footer routes (every Insights board, `/about`, `/help`, `/leagues`, `/teams`), 5,842 for collection overviews, 3,362 for collection Market pages: 50,573 requests in all, 66 a page view. `components/SiteFooter.tsx` now carries `prefetch={false}` on every link (the header menu has since 10-04). This is not a block: the crawl's page views still arrive. What it changes is that a page view costs a handful of requests where it cost 66, for this visitor and every other. **Re-measured on the new deploy, 5:46 to 5:51 PM PT (deploy READY about 5:44 PM): 284 Player pages, 3,519 requests, 12.4 a page view where it was 66; about 700 requests a minute where it was 3,300, with the crawl still arriving at the same 57 pages a minute.** The footer rows are gone from the by-route list (`/teams` 4, `/leagues` 1, no Insights board above 3). What is left for each page: the document, `/api/profile/me`, the analytics beacon, 4.8 Market prefetches (the MFL section row and one "Other Players rated" link) and four header prefetches. The post-deploy browser test made 15,904 requests in the 15 minutes from 5:05 PM; its figure on the new deploy is in the handoff section for 5:45 PM onward. **Re-measured again after the 6:44 PM PT push (MFL section row and catalog links off), 6:48 to 6:53 PM: 296 Player pages, 2,777 requests, 9.4 a page view, about 560 a minute.** I had predicted 7.6; three requests a page view for `/mfl/market` (two) and `/mfl/collection` (one) come from site chrome outside the files that push changed. Every collection tab page's prefetch returns the route tree only (fifteen addresses probed), so the next code push turns prefetch off on the tab bar, the header's collection chip and Packs hub, the phone bar's MY BINDER and PACKS and the phone's collection pills; the CDN-served Market and Insights hubs keep it. Expected after that: about 6.4 a page view; read it by route before believing it. Handoff: the 6:45 to 7:40 PM section. **Re-measured after the 7:45 PM PT push (site chrome links off), 7:50 to 7:55 PM: 285 Player pages, 1,797 requests, 6.3 a page view, about 360 a minute; no tab-page prefetch left.** Left a page: the page, `/api/profile/me`, the beacon, three CDN-served header prefetches (`/`, `/market`, `/insights`, kept on purpose) and 0.25 `/login` prefetches. Links to the login page are next (a prefetch of it returns 199 bytes). Handoff: the 7:40 to 8:10 PM section. **Re-measured after the 8:47 PM PT push (login and home links off), 8:51 to 8:56 PM: about 5.1 a page view; 0 `/index.rsc` and 0 `/login.rsc` in the next 549 crawled pages (580 and 189 in the ten minutes before).** ⚠ The line above calls `/` CDN-served; it is not (158 bytes, MISS, a function call), which is why it went off too. Left a page: the page, the beacon, `/api/profile/me`, and the `/market` and `/insights` prefetches the CDN does serve. Nothing more to take out in links; the `/api/profile/me` skip needs a signed-in browser first (handoff, Cowork task 11). Handoff: the 8:10 to 9:15 PM section.
5. **To re-measure** (works without Observability Plus if the window starts in the last 30 minutes): `query_observability_metrics`, metric `vercel.cdn_request.count`, aggregation count, `groupBy` `["asnName"]` with `filter` on `clientUserAgent`, or `groupBy` `["clientUserAgent"]` for the share. A longer window, a `unique` metric or `pathType` in the grouping answers 402 or 403: leave those. ⚠ Do not read the count for the one network in the rule and call the crawl stopped; that is how this went unseen from 10:00 AM.

## STEER — added 2026-12-26 10:00 AM PT (Claude Code, Trevor's box; Trevor: "Do it all") — the MFL crawler is challenged, Panini Ingest has a new yardstick, two dead functions are gone

1. **The crawler's network is at 5 to 20 requests per 15 minutes since 10:00 AM PT 12-26, from 8,000 to 21,000. That is the firewall rule, not an outage and not lost readers.** ⚠ Read the total by visitor, not alone: it did NOT fall in the first hour (17,690 requests in the 15 minutes from 9:30 AM, 32,997 in the 15 from 10:45), because our own post-deploy browser test (user agent `RPC-E2E-Smoke`, GitHub's runners) made 37,882 requests from 10:45 to 11:10 AM, around two deploys. While the month's request allowance is used up (until January 13), each code deploy has that cost: batch code pushes. Rule "MFL page crawler - GTT Chrome 145": network 3257 AND `Chrome/145.0.0.0`, Challenge. If the same crawl returns under another network or browser version, measure it and tell Trevor; do not widen the rule. Do not add a second rule unattended. Remove it once that network has been quiet for a week.
2. **Panini Ingest stays amber until about 7 AM PT 12-27, then should clear.** The Sentinel needs its own reading from 20 to 28 h earlier (`pipeline_runs.extra.panini_tail_h`; the first, 211.4, was stored at 11:04 AM PT 12-26, so the first sweep that can use it is about 7 AM PT 12-27). Clear means its detail reads "stalest edition Nh, Mh when read 24h ago". If it still says "vs rotation" after noon PT 12-27, the reading is not being stored: look at `sentinel_panini_health()`'s `prior_tail_h`. If it says "tail not being reached" with two readings in it, that is real.
3. **Do not change the Panini walker's cadence or its recently-sold list for this warning.** Both were kept on purpose.

## STEER — added 2026-12-26 9:15 AM PT (Claude Code cloud, evening-audit thread) — the eight queued database changes are APPLIED (Trevor 7:43 AM PT: "Fix it all"); four steers below are out of date on that point; the smoke-test route now needs the bearer

Record: `docs/handoff-2026-12-23-evening-full-audit.md`, the section dated 7:43 AM PT onward on 12-26, and the ledger entries of 7:45 to 8:56 AM PT 12-26.

1. **Queue items 37, 38, 39, 44, 45, 47, 48 and 49 are applied and their files are on `main`.** Where a steer below says "queued", "do not apply 44 or 45 unattended", "the index is queued, do not build it" or "the change is queued", read it as done. Do not apply any of them again and do not re-derive them.
2. **What to expect from them, so a reading is not filed as new (first readings, 12-26: job 208 took 12.8 s at 10:05 AM against 33 to 44 s, its neighbours a quarter of their usual time; minute 14 at 10:14 AM had no run over 10 s).** Job 850 runs at 9:34 AM and 9:34 PM PT only. Job 208 (minute 5 of UTC hours 0, 6, 12, 18) should be much shorter from 10:05 AM PT 12-26; if minute 5 is still slow after that, that IS new. Job 975 (`pinnacle-owner-discovery-backward`) is inactive on purpose. Job 1087 (`rpc-panini-pack-ev-model-store`) is new and runs at minutes 5, 20, 35, 50. `match-topshot-players` at 1:00 AM PT should now be gated and short; the 11:32 PM PT run on 12-26 is a full walk by design.
3. **Sentinel is down to two warnings since the 7:51 AM PT sweep (Panini Ingest and the `rpc-topshot-split-followup` arm); corrected 10:20 AM PT, this item first said "from the 12:04 PM sweep on".** Zero-Yield Lanes left at the first sweep after item 38. Trust Health left at 7:04 AM PT, BEFORE item 45 was applied, so a quiet Trust Health arm today is not evidence that the new budgets work: count it over several board-liveness records (about 12:48 and 6:48, AM and PM PT). Cadence Collapse was not being named this morning. `rpc-topshot-split-followup` (next run about 2:15 PM PT 12-26) is untouched; Panini Ingest is answered in the steer above and clears about 11 AM PT 12-27. If one of the three answered warnings is still named, read its `detail` before assuming the change failed: each arm can name a different lane.
4. **`/api/smoke-test` answers 401 without the scheduler's bearer, for a signed-in account too.** That is the change, not an outage. Its three callers send one. If the Vercel cron (minute 17 every four hours) or cron-job.org's daily entry (1:08 AM PT) stops writing `smoke_test_results` rows, that caller's bearer is the thing to check.
5. **`mfl_refresh_squad_stats` took 92 s on 12-26 against a 120 s limit** (handoff item 50). If the MFL census reports a statement timeout, this is the first place to look. Nothing was changed.
6. ⛔ **Still not decided, still Trevor's:** any new index or schedule move for MFL or the 4:29 to 4:37 AM PT jobs, and dropping the old `pack_rips` index (item 51).

## STEER — added 2026-12-26 4:40 AM PT (Claude Code cloud, evening-audit thread) — slow jobs and API reads at 4:05 and 10:05 (AM and PM PT) are the pack-value view refresh; the index is queued, do not build it or move the job

Record: `docs/handoff-2026-12-23-evening-full-audit.md`, the section dated 3:20 to 4:40 AM PT 12-26 and queue item 48.

1. **About 35 seconds of slow disk reads at minute 5 of UTC hours 0, 6, 12, 18 is job 208** (`rpc-refresh-topshot-pack-rip-values`), until item 48 is applied. It was watched live: every active statement waiting on a data-file read, none on a lock. Do not file it as a new finding or as a storage stall.
2. ⛔ **Do not build the index, and do not move or re-time the job.** An index build on `pack_rips` is Trevor's word, and the job slows whatever minute it is in.
3. **The error list is longer since 3:43 AM PT 12-26 because more failures are logged, not because more happen.** Lines of the form `[<label>] read failed (<code>): ...` from social cards, held-pack value, pack observed-as-of and the other readers in the 3:41 AM ledger entry were silent fallbacks before. Compare counts across that push only by route and error text that existed on both sides.
4. **`rpc-refresh-candy-edition-holders` is stopped at its 300 s limit about once every three days** (7 of 168 runs in 21 days), mostly in the 4:33 AM and 4:33 PM slots where it overlaps other heavy jobs. A stopped run leaves `mv_candy_edition_holders` six hours old in place of three. Not changed; if Candy holder counts look stale, read that view's `refreshed_at` first.
5. **A cluster at 3:59 AM PT may be a third reader of every priced rip** (`rpc-pack-rip-value-quantiles`, once a day since 12-20). Six days of it lean that way and the crawler and deploys sit on the same days: it needs a quiet day's reading before anyone acts.

## STEER — added 2026-12-26 3:10 AM PT (Claude Code cloud, evening-audit thread) — read timeouts at minute 14 of even UTC hours are pg_cron job 850; the change is queued, do not re-derive it or move the job

Record: `docs/handoff-2026-12-23-evening-full-audit.md`, the section dated 2:40 to 3:10 AM PT 12-26 and queue item 47.

1. **A cluster of read timeouts or slow jobs at :14 to :16 of an even UTC hour (2:14, 4:14, 6:14 ... PT) is job 850** (`rpc-pack-rip-backfill-eligible-refresh`), until item 47 is applied. Do not file it as a new finding and do not attribute it to storage, the crawler or a deploy without first checking the minute. Read the job in `cron.job_run_details`, never in `pipeline_runs`: a run stopped at its 120 s limit (12 of 192 in 16 days) writes no row there.
2. ⛔ **Do not move the job to another minute.** It slows whatever starts beside it (measured). The queued change runs it twice a day; applying it is Trevor's word.
3. **After item 47 is applied the two remaining runs are at 9:34 PM and 9:34 AM PST.** Slower neighbours in that minute are expected and are the test that the finding was right. The file's header says what to read two days later.
4. **Every job waits about 37 s at 1:16 AM PT every night** (job 542, `VACUUM FULL` of the pg_net response table). It is not a stall and nothing fails in it. The 60-second line its own migration names has been crossed three times in 16 nights (70, 62 and 100 s): if a run passes 120 s or a job fails in that minute, measure the table before anything else.
5. **Two spells tonight are not explained** (1:37 to 1:42 AM and 2:06 AM PT 12-26). If the 1:37 AM minute is slow again on a night with no deploy near it, that is a second sample worth a look: compare the jobs in that minute against 12-19 to 12-24.

## STEER — added 2026-12-26 2:40 AM PT (Claude Code cloud, evening-audit thread) — traffic since 2:00 PM PT 12-24 is mostly one crawler; do not read it as people, and do not block it

Record: `docs/handoff-2026-12-23-evening-full-audit.md`, the section dated 2:25 to 2:40 AM PT 12-26 and queue item 46.

1. **Vercel request counts and Web Analytics page views from 2:00 PM PT 12-24 on are mostly one visitor.** About 107 MFL player pages a minute from one network under one fixed Chrome 145 user agent: roughly 74 % of requests and nine tenths of page views. Any Vercel traffic or "MFL is popular" reading from that window is this crawler until shown otherwise. `usage_events` is not inflated (1,970 page-view rows on 12-23, 1,189 on 12-25).
2. ⚠ **SUPERSEDED 12-26 9:54 AM PT: Trevor said go, and a Challenge rule for this one visitor is live (see the newest steer).** What stood here: ⛔ **Do not block, challenge or rate-limit it, and do not edit `app/robots.ts` or the firewall for it.** Crawler policy is Trevor's (note in `proxy.ts`, 08-01). The choices are written up as item 46.
3. **The Vercel bill is about $27 a day instead of $10, and part of that stays after the crawler leaves:** the month's included request allowance ran out on 12-24, so requests are charged until January 13. A cost reading in that window needs both facts.
4. **It is not a database problem.** About 2 seconds of database time a minute. Do not attribute a slow job or a timeout to it without a number; I looked and found none.
5. **If item-page traffic drops back under about 300 views an hour, the crawl has ended:** say so in the handoff with the hour, so the bill can be re-read.

## STEER — added 2026-12-26 1:30 AM PT (Claude Code cloud, evening-audit thread) — the Trust Health breach is `candy_offer_spread_board`, not the parallel-premiums view; two more queued changes; a nightly failure that is known

Record: `docs/handoff-2026-12-23-evening-full-audit.md`, the two sections dated 1:00 to 1:30 AM PT 12-26 and queue items 44 and 45.

1. **Overnight handoff 12-26 item 8 names the wrong board.** `public_board_liveness_probe()` counts a board whose probe passed ITS OWN `max_ms`. `v_topshot_parallel_premiums` has had 25,000 since 12-13 and was inside it (8,456 ms). The board over budget at the 10:28 PM PT sweep was `candy_offer_spread_board`, 4,152 ms against 3,000. To name the breaching board: join `public_board_liveness_state` to `public_board_liveness_watchlist` on `elapsed_ms > max_ms`; do not rank by `elapsed_ms`.
2. **The parallel-premiums view is profiled; do not profile it again.** 95,187 blocks a read; 4.6 s when 7,374 of them come from disk, 274 ms a minute later. Its work is small and its time is the instance's memory pressure. A cache-table version saves 10 % of the blocks and puts 20 of 5,533 rows up to an hour behind: not proposed.
3. ⛔ **Do not apply queue items 44 or 45 unattended** (`docs/pending-sql/20261226-*.sql`). 45 re-baselines the two boards behind 17 of the last 25 breaches; 44 changes a function. Both wait for Trevor's word.
4. **`match-topshot-players` failing at 1:00 AM PT with "rpc_failed: upstream request timeout" is known** (12-07, 12-21, 12-22, 12-23, 12-25, 12-26). The walk finishes in the database after the gateway gives up; the cause and the fix are item 44. Do not file it.
5. **Sentinel's four warnings tonight** are Panini Ingest, `rpc-topshot-split-followup`, Zero-Yield `pinnacle-owner-discovery` (items 1 and 2 of the steer below still hold for these) and Trust Health (items 1 and 3 above). Cadence Collapse `candy-wallet-refresh` was not among them at 12:59 or 1:04 AM.

## STEER — added 2026-12-25 7:05 PM PT, items 4 and 6 updated 7:50 PM, item 7 added 8:40 PM (Claude Code cloud, evening-audit thread) — tonight's Sentinel WARN is four known arms; three changes wait on Trevor; what not to re-file

Record: `docs/handoff-2026-12-23-evening-full-audit.md`, the sections dated 12-25 and its "Queued for Trevor / Claude Code" items 37 to 39.

1. **Sentinel reads WARN on four arms, 0 critical, each with a known cause. Do not re-file them.** Panini Ingest (stalest edition past its rotation; Trevor's decision). `rpc-topshot-split-followup` (a deadlock on its last run; it runs again about 2:15 PM PT 12-26 and a standalone task reads the result at 3:20 PM, `trig_017RGpCq4DHKtNtPFzWFca7S`). Zero-Yield `pinnacle-owner-discovery` (the backward scan finished on 12-18 and has run as a no-op since; queue item 38). Cadence Collapse `candy-wallet-refresh` (a visitor-driven lane after a six-day wave, nothing failing; queue item 39).
2. ⛔ **Do not apply queue items 37, 38 or 39 unattended.** Each is built and tested in `docs/pending-sql/` and waits for Trevor's word. Auto mode refused the Pinnacle one on 12-25 at 4:21 PM PT; that refusal is the operator's control, not an obstacle.
3. **Error groups whose line starts `revalidating cache with key` are not failed pages.** Next prints that line when a background refresh fails and the visitor is given the kept answer. Ready-queue item "Candy Market cold read" (17 nights) is this case: move it to a watch or close it.
4. **Kills for pacing rule 5.** Three statement-timeout kills at 5:28 to 5:31 PM PT 12-25, after two deploys 33 minutes apart (4:38 PM another session, 5:11 PM this one). A fourth at 7:04 PM (`pinnacle-burns`, at its purge step; its third that day). A fifth at 7:19 PM (the same job). A count that starts at 5:13 PM 12-25 therefore stands at 5 against 1 and 0 on the two nights before (read 7:41 PM); by last night's times the gap is under 3 after about 10:30 PM if tonight adds none. Another session deployed again at 7:04 PM (the phone design pass). Read the count and the deployment list before a push or a sweep; this thread pushed no code after 5:11 PM.
5. **A test that fails only at some hour: both suites were run with the clock moved on 12-25 and nothing else fails.** If a SQL test goes red at one time of day, the recipe is the last bullet of `docs/reference/testing-and-ci.md`.
6. **`pinnacle-burns` failing with `purge wallet cache: canceling statement due to statement timeout` is known and has a built fix.** It failed twice in a row on 12-25 (7:04 and 7:19 PM) and 168 burned pins stayed in five collections until the 7:34 PM run; the cause is that its delete reads every pin in each affected wallet. The fix is code only and needs no decision: handoff queue item 40, `docs/pending-sql/20261225-pinnacle-burns-purge-window-and-ladder-log.patch`. A pass that may push code and finds the count in item 4 back under the line can ship it; do not re-derive it.
7. **`/api/candy-properties` answering "candy property board read failed" a few minutes after a deploy is known and has a built fix** (queue item 41 in the evening-audit handoff, `docs/pending-sql/20261225-candy-brand-board-kept.patch`, code only). 4 in 48 hours to 8 PM PT 12-25. Do not file it; any session may ship the patch once the job-timeout count allows a code push. `topshot-active-listings-ingest-backstop` showing 0 ok runs is not a finding either: only FAILED backstop runs are logged under that name.

## STEER — added 2026-12-25 12:04 AM PT (Panini thread, archived after this) — two dated Panini reads; none has a task of its own

Record: top block of `docs/strategy/collections/panini.md`. The pass that finds one done removes it here.

1. ✅ Done 12-25 (`20261225080801`): a new product takes its pack's name.
2. **On or after 2026-12-31: 2026 Flawless World Cup Soccer** (a Dutch auction from $1,000, about 12-30). Its `panini_products` rows should have `walk_cards`, a `property_slug` and a name within a day of the drop: `select set_id, name, walk_cards, property_slug, last_grid_items from panini_products where first_seen_at > '2026-12-25'`.
3. **On or after 2027-02-01: crafting.** Its events close Jan 31, 7 AM PT. `/panini-blockchain/challenges#crafting` should say none is running, or list the next ones, and never keep showing the old ones as open.

## STEER — added 2026-12-24 11:45 AM PT (Claude Code cloud, evening-audit thread) — new Vercel error groups from Analytics and wallet-intel are old failures made visible; one migration is queued

1. **Do not file the new groups as a regression.** Until today 114 failure branches logged at info level and answered 5xx, so they reached no error group. They log at error level now (guard `__tests__/api-5xx-answers-are-logged-at-error-level.test.ts`; lesson at the end of `docs/reference/key-files-and-honesty.md`). Expect groups tagged `[analytics/...] rpc_error`, `[api/public/wallet-intel] code=timeout`, `[market-pulse]`, `[cross-collection-deals]` and a few admin routes. A burst of five Analytics timeouts a few minutes after a deploy is the post-deploy smoke run reading a cold cache: handoff 12-23 queue items 25 and 28 carry the fix (two migrations).
2. **`/api/public/wallet-intel` answers a timeout as 503 with `Retry-After`, not 500.** Count its timeouts from the `code=timeout` error line from now on; the precompute decision (queue item 29) should be re-opened on that count.
3. ✅ **Applied 2026-12-25 11:16 AM PT on Trevor's go-ahead** (migration `20261225191607`; ledger 12-25). `sold-pack-opener-names` reads the work list and `rpc-allday-pull-sales-naming` is on minute 40. Was: queued 12-24 after auto mode refused the apply. The three other queued changes went in the same quarter hour (sealed board, pack-summary store, rip-pricing index); `docs/pending-sql/` holds only the older 11-02 mint-probes file.

## STEER — added 2026-12-24 ~12:15 PM PT, revised 11:58 PM PT (Candy thread, archived after this) — dated Candy reads

**Item 1 has its own standalone task; nothing waits on the thread:** `trig_014LE5Lrnpbt6kJSx13rNskN` (01-06 10:43 AM PT). Run it here only if its result is missing from `docs/strategy/collections/candy-mlb.md` a day later. **Item 2 has no task: it is this file's.** Read it on the first pass of each week.


1. **On or after 2027-01-06: Hot Floors.** Re-read Candy sweep sessions over 30 days (12-24: 13 by 9 buyers, unchanged since 12-06). A board is worth proposing at about 40 sessions by 20 buyers; below that, write the two numbers in `docs/strategy/collections/candy-mlb.md` and move this date a month.
2. **When 2026 MLB Postseason ICONs go on sale** (Candy: "in the new year"). On sale = a sealed pack outside Candy's wallets: `select count(*) from candy_sealed_packs p join candy_collections c on c.address = p.pack_collection where coalesce(c.display_name, c.name) = '2026 MLB Postseason ICONs' and not exists (select 1 from candy_house_wallets h where h.wallet_address = p.owner)` above 0. The pack's pull value switches itself on once 90 % of its Core, Uncommon and Rare cards have prices. Check once that `/candy-mlb/set/2026-mlb-postseason-icons` shows "What a Sealed Pack Holds", and that the average sits near what sealed packs sell for (the All-Star pack: $23.41 against a $23.18 ask).

## STEER — added 2026-12-23 ~3:10 PM PT (Cowork cloud, night-audit thread 12-22 11:28 PM → 12-23, archived after this; Trevor: "Make sure any scheduled tasks live outside of this thread") — the wallet waves changed shape today; what not to re-file; what is still open

Record: `docs/handoff-2026-12-23-cowork-night-audit-pass.md` (Rounds four to seven and the queued list). Ledger: the entries dated 2026-12-23.

1. **The seeded-wallet waves have a new shape since 2:46 PM PT 12-23 (`9a3ce10`).** Each low-priority wallet rides ONE of the two daily primaries, fixed by a hash of its address. Expect about 158 wallets on the 4:45 PM PT wave and about 169 on the 4:45 AM one (each was ~81), and a forced backstop wave whose `low_priority_due` is near 0 (it was walking 177–178 wallets a day). **Do not file the larger primaries as a regression, and do not file a near-empty backstop as a dead lane.** The defect coming back looks like this: a forced wave with `low_priority_due` above 50 after a primary that wrote all four cohort rows. The 12-23 4:45 PM wave is the hand-over and is small (about 77). The off switch (`SEED_REFRESH_LOWPRI_HOME_WAVE=0`) is Trevor's call, not a pass's.
2. **Every dated read this thread owes has its own standalone task; nothing waits on the thread.** All three have Supabase and Vercel attached and append their results to the handoff: `trig_018NgNc6YzfBJZ4JxWZ3QkHJ` (11:20 PM PT 12-23: the morning's changes, the Ultimate recalc running once, the Candy auto-review lane's first run, whether the midday failures repeated), `trig_014bPJvNCzHfhKgu87ufZ3za` (6:17 PM PT 12-24: the first four waves on the split; it closes handoff item 16 if they pass), `trig_01HJDBbWSqhbyYS1LwSvEhX7` (9:13 AM PT Mon 12-28: the weekly email's first run with the "had no price a week ago" line). The two re-created on 12-23 morning are in the steer below.
3. **Candy house-wallet candidates are reviewed by a lane now** (`candy-wallet-auto-review`, GitHub schedule 8:11 AM / 8:11 PM PT, after the detector's 7:49). A plain migration batch should clear within a day with no session. A candidate still listed after two detector runs is one the rule refused: read that lane's `pipeline_runs.extra.outcomes` for the reason before tracing by hand. The lane never records a wallet as Candy's own.
4. **Still open, owner named:** Resend two-factor sign-in (Trevor; handoff item 3). One line in `CLAUDE.md` (handoff item 13 has the exact text; Trevor approved it 12-23 11:29 AM PT and the thread's session was not permitted to write that file).
- **Do not re-file:** a `/sealed` "board bound" line that sits beside `revalidating cache` (a background refresh; the visitor is served the previous board); the hourly `/api/owned-flow-ids` computation-limit warning for one large wallet (the route falls back to cached holdings by design); the 12-23 12:10–12:35 PM PT failures (the backstop wave plus one long `wallet_moments_cache` autovacuum pass; ledger 12:50 PM and 1:58 PM PT); the weekly email's 12-21 doubling (every member's read was slower on a busier database; the limit is 800 s now).

## STEER — added 2026-12-22 ~10:55 PM PT (Claude Code cloud, thread "Autonomous roadmap and issue sweep", archived after this; Trevor: "Hand off anything you need to cowork") — three Cowork items

Record: `docs/handoff-2026-12-22-overnight-pass.md` (close-out section at the end).

1. **Move the cron-job.org entry "RPC Apply FMV Haircut" from 2:35 PM PT (22:35 UTC) to 11:35 AM PT (19:35 UTC). This needs Chrome.** The 2:35 PM slot sits inside the afternoon IO-stall window: 12-21 failed 5 of 9 legs there. Follow the rpc-cron-ops skill: no broad page read, because the Bearer header is on the COMMON tab. Set the schedule with the crontab-field `insertText` recipe, check the minutes grid, and Save. Verify on the jobs LIST page. Check the first 11:35 AM PT tick: an `apply-fmv-haircut` row in `pipeline_runs` with ok=true and every leg present. Update `docs/operations/cron-schedule.md` and add a ledger entry (revert: back to `35 22 * * *`).
2. ✅ **DONE 12-23 7:32 AM PT (Cowork cloud, Trevor's go-ahead 7:26 AM): both re-created with all connectors as `trig_01HWXfFYMwjNZP43pxyo51RG` (12-23 6:20 PM PT) and `trig_01JKAM3DCcPsvCdeqwJX7zYf` (12-28 10:17 AM PT), same prompts and times; the two connector-less copies below are deleted.** ~~Re-create two standalone tasks WITH connectors.~~ A cloud Claude Code session cannot attach connectors in this organization (same as item 4 of the 12-13 steer below), so both fire without database access. Read each one with `get_trigger`. Re-create it with the same prompt, time and fresh-session mode, attaching the listed connectors. Then delete the connector-less copy:
   - `trig_01UtY2ydptWUP1uE2NkFcuGx` — "RPC: verify Pinnacle drift-slot fix + sealed snapshot autovacuum (12-23)", 6:20 PM PT 12-23. Attach Supabase.
   - `trig_01TRLwXfZv4S4vz5TpHJEX2j` — "RPC: Ballerz Flow EVM read — still blocked by flowscan? (12-28)", 10:17 AM PT 12-28. Attach Supabase and Vercel.
   ⚠ 12-24: the EVM read was rebuilt on Flow's own node (ledger 2:28 PM PT), so `trig_01JKAM3DCcPsvCdeqwJX7zYf` now only checks that both Ballerz morning jobs ran by themselves. Do not rewrite the read; the item 3 backstop for it is that check.
   If Trevor has already added connectors on a task's page (`mcp_connections` is non-empty in `get_trigger`), leave that task alone.
3. **Backstop.** If 12-23 ~7 PM PT passes with no "scheduled verification" section in that handoff, a night pass runs the 12-23 read itself, using the prompt text of the task above. The same applies to the Ballerz read after 12-28 ~11 AM PT.
- **Do not re-file:** the 10:07 PM PT 12-22 sealed board timeout. It was one ISR revalidate during a busy stretch, after the fix `20261223051915`. Do not retry the "filters inside `latest`" variant either: it measured worse, see `docs/reference/database.md`.

## ⏬ Older steers rolled to [focus-archive-2026-H2.md](focus-archive-2026-H2.md): 2026-09-14 and earlier on 2026-09-24; 2026-09-18 → 2026-09-20 on 2026-10-03; 2026-10-03 → 2026-10-15 on 2026-10-24; 2026-10-17 → 2026-10-20 on 2026-10-28; 2026-10-23 → 2026-10-31 on 2026-11-08; 2026-11-01 → 2026-11-16 on 2026-11-24; 2026-11-17 → 2026-11-29 on 2026-12-08; 2026-11-30 → 2026-12-13 on 2026-12-24. The persistent sections below (do-not-re-flag, inbox append-only, STANDING, sentinel queue, DECIDED, RETIRED STEERS) were kept.

## STEER — do NOT re-flag these (current)

- **`check_zero_yield_lanes()` flagging `pinnacle-pack-openers` / `pinnacle-metadata-backfill` is BENIGN-INTERMITTENT, not a stall** (dispositioned 2026-10-17). Both write only on Disney Pinnacle pack-opens, which are bursty (a 6-day zero gap 10-03→10-08 self-resolved with a 10-09 burst). Every tick ok=true, 0 gql/write errors. ⛔ Do NOT add a zero-yield suppression (it would blind the 09-12 "ok-while-queues-silent" failure class). Re-open ONLY on ok=false / write_errors / gql_errors, or upstream pack-opens resuming (enqueued/windows_done > 0) with attributed staying 0.
- ✅ **2026-10-04 ~7:13 AM PT: `v_rpc_trust_health` reads 0 breaches** (re-derive before quoting). `public_board_slow_count` cleared once the 4:28 AM PT sweep was clean; its 4 slow readings were the 11:28 PM PT sweep under Flowty load. The three Panini boards that timed out the `panini-boards` snapshot got indexes (`20261004123243`, `…124114`, `…124411`), and the snapshot rebuilt at 5:52 AM PT. The line below is the PRIOR state, kept for history.
- **The three standing trust breaches are all known-class.** `panini_sale_price_capture_dry_days` (an arm that is **crying wolf** — it counts dry days on a field deliberately abandoned and replaced on 08-08, while the replacement works at ~22%; the fix is to RE-POINT the arm, not to chase the capture), `unmapped_resolution_backlog_max` (AllDay permanent floor — its own text says do NOT raise `breach_at`) [⏹ **STALE 2026-10-17 ~6:55 PM PT:** the arm is gone from `rpc_trust_health_precompute`, and All Day has **0** open `unmapped_sales` (#160 drained 10-11). The 1,080 open rows are UFC 1,054 (closed market), Top Shot 19 and Golazos 7], `public_board_slow_count` (saturation collateral; **do not characterize its direction from fewer than several days** — it has been called both "climbing" and "oscillating down" on ~1-day windows and both were fair).
- **Sentry issues titled `smoke check could not run: …` are the honest-degradation path WORKING**, not security failures. Verify against the live invariant (`check_public_security_invariants()`, `check_anon_write_surface()`) before treating one as a breach.
- **`rpc-topshot-pack-opens-history` returning `done: true` ~96×/day is a DELIBERATE STANDBY.** It looks like a dead cron on every instrument. Do not unschedule it.
- **SERIAL-FMV-MULT-CRON — BY DESIGN.** `serial_fmv_multipliers` and `serial_fmv_power_model` refresh **weekly** via pg_cron. Staleness ≤7d is expected; do not re-queue as an escalating cron-silent item.

## ⚠ DO NOT ARCHIVE `docs/overnight/inbox/` FILES (measured 2026-08-17 — a queued action that would have broken things)

The `inbox/` convention says files are "archived to `inbox/archive/` after draining", and the 08-17 handoff had ~40 Aug 9–14 files queued to archive "once push is restored". **Do not run that.** Those files have become **permanent citation targets**: they are referenced by exact path from `CLAUDE.md` (4), `docs/overnight/ledger.md` (many), a dozen handoffs, the roadmap, `docs/sessions/2026-08.md`, **four committed `supabase/migrations/*.sql` files**, and **`lib/analytics/rpc-with-retry.ts:268`** (live product source). Moving them breaks every one of those, and migrations are immutable history that must not be edited to chase a path.

Evidence this has already bitten: `inbox/archive/2026-08-10T0515Z-…md` cites `inbox/2026-08-09T1941Z.md` — an already-archived file pointing at a still-live inbox path.

**The convention and the citation practice are in conflict, and the citations win.** Treat `inbox/` as append-only. If the directory's size becomes a real problem, the fix is a redirect/stub or an index — not a `git mv`. ⚠ **THIS IS ENFORCED: `__tests__/inbox-is-append-only-since-the-rule.test.ts` bans any filing dated on or after the rule from sitting in `archive/`.** ⛔ **And the 2026-08-24 night-pass handoff queued the OPPOSITE** — *"a push-capable pass should archive resolved items"*, calling ~200 live filings *"the accrued cost of the long NO-PUSH streak"*. **They are not debt; they are the intended steady state.** A push-capable pass tried it on 2026-08-24 and the guard stopped it. **Retire a filing by annotating it in place with a ✅ RESOLVED section — never by moving it.**

## STANDING (added 2026-06-22 — do NOT drop on the next focus rewrite) — pg_cron failure check

Every monitor + night-pass health sweep, also run `SELECT * FROM check_pgcron_recent_failures();` — this surfaces the pg_cron-internal failure class that `detect_stalled_pipelines()` CANNOT see (it watches `pipeline_runs`, not `cron.job_run_details`). Empty array = all pg_cron healthy. A listed job is a real finding **only if its `last_run` is AFTER the relevant same-day fix landed**; a failure timestamp that predates a fix is a STALE pre-fix run that clears on the job's next tick — do NOT alarm on it. A genuinely-recent pg_cron failure = HIGH-PRIORITY inbox candidate. (Also permanent in both task SKILL.md health-sweep sections; this note is belt-and-suspenders.)

## SENTINEL DECISION-QUEUE (2026-08-17 PT) — dispositions, so nobody re-derives these

The queue's own warning was that **re-derivation is this project's recurring cost**, and three of its five
items had already been measured elsewhere. Current state:

- ✅ **Item 5 (`pinnacle-nft-resolver`, ~900 null-edition rows) is CLOSED — it is the 08-15 catalog gap.**
  `pinnacle_sales.edition_id` FKs to `pinnacle_editions` (551 rows); the editions live only in
  `pinnacle_catalog` (2,561). Re-measured 08-18T0112Z: `distinct_editions=161 · in_editions=0 ·
  in_catalog=161`, up from 114 on 08-15 (**+41 % in three days**). Filed:
  `inbox/2026-08-18T0112Z-pinnacle-null-edition-pool-is-the-catalog-gap-…md`.
  ⛔ **Do NOT "park the unresolvable rows"** — they are not permanently unresolvable, and parking them
  hides a widening gap. ⚠ The resolver's `failed: 0` means it **never reaches** these rows (946 of 954
  have `resolution_attempts = 0`), not that it declines them gracefully.
- ⏸ **Item 1 (pack-EV `fmv_current` JOIN) — mechanism CONFIRMED, still correctly unshipped.** Fully
  measured already in `inbox/2026-08-16T1829Z-fmv-current-does-not-push-down-through-distinct-on.md`
  (~3,100× — 335 buffers vs 1,046,192). ⚠ **The queue framed this as one coordinated migration because
  "the function is pinned AND two of three are unmeasured". Those two facts are DECOUPLED — verified
  08-18 — and splitting them makes the expensive half shippable on its own:**

  | function | pinned? | measured? |
  |---|---|---|
  | `compute_pack_ev_per_edition_weighted` | **YES** — `supabase/tests/compute_pack_ev_per_edition_weighted.sql`, PINS entry at `__tests__/db-invariants-drift-guard.test.ts:170` | **YES** — jobid 71's callee, confirmed by the timeout CONTEXT; ~100 min/week of `cron_heavy` for zero rows |
  | `compute_pack_ev_from_pool` | no pin file | no |
  | `compute_pack_ev_from_pool_tier_weighted` | no pin file | no |

  So the **pinned one is the measured one**, and it is the one actually burning the budget. It can ship
  alone (migration + pin `.sql` + repoint the PINS migration name); the two unpinned ones need
  measurement but **no pin work**, and must not gate it. ⛔ Never `CREATE OR REPLACE VIEW fmv_current`
  (resets `security_invoker`); fix the CALLERS via a lateral accessor. Measure in a quiet window —
  during a saturation spell no timing is interpretable.
- 🔑 **Item 2 (`wallet-username-resolver`) is OPERATOR-ONLY — it is not pg_cron.** Caller enumerated
  08-18: absent from `vercel.json` (36 crons), pg_cron (94 jobs), GHA and in-repo fetches. It is
  **cron-job.org**, firing `POST /api/cron/resolve-wallet-usernames` 2×/hour. Trevor chose lever (a),
  cut the cadence → **every 3 h**. Sizing: 72.3 % of runs fail, and the failures still pay the full
  21-day `sales` scan before `wallet_usernames_unresolved`'s `statement_timeout=60s` kills them, for
  ~31 usernames/day. ⚠ Cadence only — **do not narrow the 21-day window** (breaks the 14-day retry).
- 🔍 **Item 3's lever is NOT the index alone.** The cost is in `aggregate_saved_wallet_stats`, whose
  `top_tier` **correlated subquery re-scans `wallet_moments_cache` once per `collection_id`**, and no
  index carries `tier` (confirmed: 14 indexes, none include it; `idx_wmc_cohort_cover` is now **464 MB**,
  not 458). Fold the subquery into the existing `GROUP BY` before considering a wider index — a fold
  costs no write amplification on a 98 %-non-HOT table.

⚠ **Measurement hygiene, learned the hard way 08-18:** the Supabase MCP 60 s cap abandons the RESULT, not
the query — a "timed out" EXPLAIN keeps running (seen at 86 s) and retrying it stacks copies onto the
saturation being measured. Take a positive control first (`count(*) FILTER (WHERE wait_event_type='IO')`
over `pg_stat_activity`); if most active sessions are in IO wait, **every duration that hour is
uninterpretable** — compare Buffers, never wall time.

## STANDING — read the three daily instrument LOGS, not their badges (added 2026-08-22)

Three credentialed detectors run daily and are the only things that can see their rot classes:
`edge-fn-drift` (06:40Z) · `db-pin-staleness` (07:20Z) · `migration-parity` (07:40Z). **Measured 2026-08-22:
edge-fn-drift red 14 consecutive runs, db-pin-staleness red 13, migration-parity 14/14 green — and BOTH red
ones are LOUDLY CORRECT, not broken.** 25 edge functions are not running `main`; 6 of 187 DB pins no longer
match live. Details: known-issues **#23**, **#24**.

⚠ **Nothing surfaces them (#25).** The sentinel — the thing actually read — has no GitHub Actions arm, so a
correct detector can stay red indefinitely and nobody notices. Until that is fixed, **reading these three
logs is a MANUAL step in any health sweep**, and CLAUDE.md's rule applies literally: *check the LOG, not the
badge* — a permanently-red instrument and a broken one look identical.

✅ **#24 is RESOLVED as of 2026-08-22 — all six pins re-pinned, assertions reviewed, not merely repointed.**
The warning that stood here (repointing without reviewing the assertions converts a working alarm into a
silent green) was honoured: every pin got its own diff, and five gained mutation-tested assertions for the
behaviour that had drifted. ⚠ **VERIFY, do not assume:** the 07:20Z `db-pin-staleness` run should now report
**187 clean, 0 needing attention** — its first green since 2026-08-03. If it names a pin instead, read WHICH
before reopening. 🚨 **IT DID NAME PINS — this prediction was FALSIFIED on 08-23 and the reason is durable;
see the 2026-08-23 STEER above.** Closure is a moment, not a state: a same-day rewrite of a pinned function
re-opens the instrument within hours. Recipe + what the six taught: [database.md](../reference/database.md).

⚠ **#23 and #25 remain OPEN and are operator-blocked.** 25 edge functions are still not running `main`
(redeploy needs both `deno.json` in `files` AND `import_map_path`, or a stale-but-working function goes
hard-down — and the list includes off-limits `compute-*-pack-ev` / `ingest-*`). Nothing still reads the
daily detectors; that fix is a sentinel arm keyed on a failure STREAK, blocked on putting a GitHub token
with `actions: read` into Vercel env.

## DECIDED 2026-08-22 — two open decisions closed, so nobody re-opens them

- ✅ **pg_cron jobid 70 / the `cron_heavy` privilege question: do NOT grant, no grant is needed.**
  `postgres` IS a member of `cron_heavy`, and `cron_heavy` already holds EXECUTE on `cron.schedule` and
  `cron.unschedule` — only `cron.alter_job` is missing, and `cron.schedule` upserts on
  `(jobname, username)`, so rescheduling under the job's own role updates it in place. Granting
  `alter_job` would widen a privilege to buy a capability the role already has by another door.
  ⚠ **The blocker is the HARNESS, not the database** — the Claude Code auto-mode classifier denies
  `SET ROLE`. The two-line self-checking recipe (and what to do if it returns a jobid other than 70) is
  in **known-issues item 19**, which has been corrected: its old "NO session-reachable role can
  reschedule" headline was **REFUTED**. **Transferable:** *"the sandbox could not do it" is not evidence
  that the DATABASE forbids it* — that conflation turned a two-line fix into a privilege-grant proposal.
- ✅ **The FMV-confidence accuracy meter: the destination is a NIGHTLY MATERIALISED TALLY**, not a
  cheaper in-band query. Rationale in §7 of
  `inbox/2026-08-22T1745Z-the-headline-accuracy-metric-is-unreadable-20h-a-day-…md`. The short form: a
  3.3× cheaper query still runs in-band and can still be killed in a spell — it lowers the odds without
  removing the dependency; and **a GATE metric needs a SERIES, which the in-band rewrite does not
  provide at all**. ⚠ **The lateral rewrite is NOT the alternative — it is the tally's WRITER**, so the
  23:10Z measurement (`trig_01H3p6o5iB7yyjLVzrbbviaA`) keeps its full value and has been repointed at
  that question. ⚠ **The tie check is now BLOCKING**: a tally is computed once and read all day, so an
  arbitrary tie-break is frozen into the published number. ⚠ **New third state for the redesign:
  STALE** — a stored tally that silently ages is worse than a query that loudly times out, because a
  timeout is falsifiable. Nothing has shipped: no table, no writer, no migration.

## RETIRED STEERS — these were in this file and are now WRONG; do not re-add

- ⛔ **"TS on-chain unmapped spike — do NOT skip/retire this class."** `topshot-flowty-unmapped-drain` was **deliberately RETIRED 2026-08-16** (schedule removed from `vercel.json`, verified absent) because its queue reached **0 open** and proving emptiness cost a full backlog scan on ~73 ticks/day. The old steer now argues against a decision that was correctly made.
- ⛔ **"evm-transfers-ingest Base-429 — benign, don't chase."** That cron was **disabled 2026-08-02** as pure waste (`evm_nft_transfers` holds ZERO rows; absent from `vercel.json`, GHA and pg_cron). There is nothing left to not-chase.
- ⛔ **"`unmapped_resolution_backlog_max` self-clears <100 in ~1–2 days."** It did not. It is **291** and is now understood as an AllDay **permanent-class floor**, continuously replenished. Do not wait for it to clear and do not raise its threshold.
- **The whole 2026-06-24 studio-platform post-ship watch** (3 backfill routes, the watchlist follow-ups, the TS dead-media tail, the spork-proxy correction, the UFC studio resolver) — all shipped and long since folded into `CLAUDE.md` + the ledger. Kept out of this file to stop it decaying into an archive again.
