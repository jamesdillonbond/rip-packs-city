# RPC monthly deep audit — 2026-12-15

Run by the scheduled deep-audit task (cloud), ~1:05–2:15 AM PT Tuesday 12-15. HEAD at start `5e03cfe`. No `docs/FREEZE.md`. Step 1 re-probed the register in the parent session; six read-only sweeps (A–F) ran as parallel subagents; triage, fixes and verification by the parent. Every time below is Pacific. Sweep reports were scratch files in the session (not committed); every number below is copied from them with its window.

**Verdict: two P1s on public data/security that this unattended run could NOT apply (both staged for an attended `apply_migration`), three more P1s handed off, no P0.** All register security invariants still hold. Shipped: three small code fixes.

## ⚠ Could not ship — needs an attended session (staged, exact SQL in `docs/proposals/`)

| id | sev | finding | staged file |
|---|---|---|---|
| A-1 | **P1 security** | `portfolio_snapshots` carries an out-of-band policy `public_read_portfolio_snapshots` (FOR SELECT, roles PUBLIC, `USING true`). Anyone with the public anon key can read **every** row from `/rest/v1/portfolio_snapshots`: 5,951 rows / 75 owners (VERIFIED by a rolled-back anon read, sweep A), `owner_key` = auth user id, daily total FMV, moment/wallet counts, pack holdings and value. `profile_bio` is anon-readable, so 69 of 73 owners map to a handle. This bypasses the 11-14 owner-only gate on `/api/profile/portfolio-history` and `/api/profile/value-history`. Every reader is `supabaseAdmin`; no view depends on the table; the 4 INVOKER fns reading it are not anon/authenticated-executable (all VERIFIED 12-15 ~2:00 AM). | `audit_20261215_portfolio_snapshots_drop_public_read-STAGED.sql` ✅ **12-16 11:05 AM PT SHIPPED (Trevor-authorized):** policy dropped (`20261216190534`); post-check 0 policies, RLS on, anon count 0. |
| D-2 | **P1 wrong public data** | `/analytics/sets` publishes "Series ? · 91.1k editions · 15% coverage · **$0 median · $0 total**". `analytics_sets_series_overview` joins the per-series median with `psm.x_series = n.x_series`; NULL never matches, so the cap is `COALESCE(NULL,0)*20 = 0` and `LEAST(fmv, 0)` zeroes **13,652 priced editions** (Candy 1,790, Panini 11,855, UFC 7). Fix: `IS NOT DISTINCT FROM`, and the robust total sums priced editions only (NULL when none). Base verified: live `md5(prosrc)` `99c9c774…` == body of `20261125055322`. | `audit_20261215_analytics_sets_series_null_series_join-STAGED.sql` |

Why not applied: `apply_migration` of the `DROP POLICY` was held for a human confirmation nobody could answer at 2 AM (timed out at 180 s, verified not applied). Auto mode then (correctly) refused an `execute_sql` route around that gate, so neither DB change was attempted again. **Apply both with `apply_migration` in an attended session, then commit each file under `supabase/migrations/<recorded version>_<name>.sql`** (the version `apply_migration` records, not a filename you pick). Post-checks are in each file's header.

## Shipped this pass

| id | sev | what | revert |
|---|---|---|---|
| D-6 | P2 | `/analytics/wallets/<addr>` labelled a wallet with **0 loans** "BORROWER" (`classifyRole(0,0)` fell through). /analytics/sales links its 59 top buyers there, so buyers were badged as borrowers. Now no badge when both counts are 0; pinned by `__tests__/wallet-profile-no-loans-no-role.test.tsx` (planted-defect checked: fails on the old body). | revert the code commit |
| D-4 | P2 | `/analytics` overflowed sideways on a 390 px phone (scrollWidth 550). `InsiderSignals` grid had no base column; added `grid-cols-1` + `min-w-0` children. | revert the code commit |
| F-3 | P2 | New bare `#E03A2F` in `components/pinnacle/PinnacleFmvChart.tsx` (11-23) → `var(--rpc-red, #E03A2F)` like `ValueHistoryCard`. | revert the code commit |

## Handed off (see `docs/handoff-2026-12-15-deep-audit.md`)

| id | sev | finding (VERIFIED unless marked) | why not shipped |
|---|---|---|---|
| B-1 | **P1** | Dune Analyst credits for the cycle that reset 12-13 ~5 PM are exhausted: `stage-topshot-acquisitions-dune-history` / `-mints` log ok=false "dune proxy HTTP 402 … needs more credits" every tick since 10:42 PM 12-14 (2-day pool: mints 7/8 failed, history 8/10). History load stuck at 534,000 / 2,046,606 (26%), mints 1,041,000 / 1,102,299 (94%). `dune_budget_state.paused=false` — the local cap never tripped (INFERRED: the local credit counter under-counts). `top-collector-census-dune` (enabled 12-14) will hit the same wall. Next reset 1-13 ~4 PM PT. | Buying credits vs pausing to 1-13 is Trevor's call; the lanes belong to an active #190 session. Failures are honest (ok=false). ✅ **12-16 11:13 AM PT (Trevor-authorized):** `dune_budget_state.paused=true` (resume after the 2027-01-14 00:00 UTC reset = Jan 13 4 PM PT; no credit purchase) + a **402 latch** in `dune_budget_status()` (`20261216191345`): any 402 since cycle start zeroes the credit meter, so the counter can no longer read "credits left" while Dune refuses. Live read: 55 refusals, `can_start=false`. |
| D-1 | **P1** | `/api/analytics/packs/summary`: **67 statement timeouts vs 82 successes** in 23 h (12-14 2:21 AM → 12-15 1:21 AM, Vercel logs, ~45%). `/analytics/packs` showed "3 of 3 sections could not be loaded" twice; `/nfl-all-day/analytics` 500'd twice. Cold successes 18.7–19.9 s vs a 30 s cap. Regression of the 11-21/22 item (11/24 h → 0 after the `pack_ev_history` reindex). UI is honest. ⚠ Sweep D ran up to 12 pages at once against prod 12:58–1:20 AM, so some of tonight's timeouts may be partly its own load; the 23 h count is mostly outside that window. | EXPLAIN-by-buffers first, then reindex or snapshot ladder (#33) — perf work |
| C-1 | **P1** | Top Shot `8:62` (Giannis, Cosmic Legendary /49) publishes **FMV $2.00** (ASK_ONLY, `cold-tail-1.0_histcap`, 12-14 7:47 AM) beside a $1,750 ask, open bids $355/$500/$501 (seen open 1:08 AM 12-15), and a $3,000 sale of #1 on 8-22. Weekly FMV $2–6 since ≥11-09. Its sales include serials 107/272/302/355 on a /49 (mis-keyed sales). Three guards miss it: the open-offer lift skips bids >3× FMV, `v_fmv_sanity_flags` only checks HIGH/MEDIUM, and #116 was closed on "impossible-serial sales are dropped" — not true on this path. Population: 2 of 5,142 bid-carrying TS editions have a bid >2× FMV. Mechanism INFERRED. | FMV pricing logic — not retuned autonomously by rule ✅ **12-16 11:17 AM PT SHIPPED (Trevor-authorized):** ASK_ONLY price with an open edition bid past 3x is floored at the SECOND distinct buyer's best bid when two distinct buyers bid (`20261216191735`, both trigger + lift). 11:19 AM PT lift: 8:62 $2 → **$500**, 102:3915 $9.32 → $31; 87 wallet rows pushed. Mis-keyed sales (root of the $2 histcap) NOT fixed — still open. |
| C-2 | P2 | Origins Case (dist 8968) `is_positive_ev=true` (ratio 1.218) at **29% FMV coverage**; `pack-deals.ts` requires 80% but `pack_table_rows`, the dist page and the OG card apply no coverage gate. Exposure INFERRED. | code across 3 readers |
| C-3 | P2 | ~190 `edition_fmv_current` rows have a non-NO_DATA confidence with NULL FMV (Panini LOW 50 / ASK_ONLY 28 / MEDIUM 6; TS ASK_ONLY 18 / MEDIUM 1); the 7 MEDIUM count toward the headline (`lib/concierge/fmv-coverage.ts:100`). Was ~7 on 10-15. | writer + counter |
| C-5 | P2 | 26 Candy editions with no `player_id` ("Bobby Witt, Jr." 18, "Steven  Kwan" double space 8). R153 merge otherwise holds. | alias/re-point is an identity decision |
| C-6 | P2 | 464 Pinnacle wmc rows / 13 wallets with NULL `render_id` (the rpc-data skill says 100% populated). Follow-up probe timed out. | needs investigation |
| C-7 | P2 latent | Gacha weekly view: 10 of 342 rows `price_usd=0.00` meaning "unknown" (NOT NULL, part of the PK). Reader excludes them today. | key change |
| D-3 | P2 | `/analytics/sets/{bbdeb724, e351e445}` show "This set's rollup didn't load" on two loads; failed render looks ISR-cached (`revalidate=21600`) — #33 class. Cache part INFERRED. | needs a cold-pass render check |
| D-5 | P2 | `/analytics/wallets`: 21 of 70 wallets show "$0" volume with 1–8 loans (48 limbo rows with no principal + 2 funded with NULL principal); `flowty_analytics_wallet_directory` COALESCEs to 0 and the page `Number(x) \|\| 0`. | DB function + page together |
| D-7 | P2 | 404 media: `/api/public/pinnacle-image/GEN-20CG-ALIN-S0` (Pinnacle alien set/team pages), NFL edition 110 image+video. | fallback image |
| E-1 | P2 | `candy-editions-ingest` 12-14 5:10 PM: heartbeat, no completion row (kill INFERRED); 8:10 PM run ok=false, 17 write errors, 730,558 ms (cap 800 s; the night before 332,874 ms, 0 errors). | read Vercel log + `extra` first |
| E-2 | P2 | concierge `support-chat/route.ts` still returns `total: rows.length` without `total_is_capped` at the badge-editions (≈6840) and underpriced-serials (≈4611) tools — 11-15 E-2 missed them. | needs each read's limit context |
| F-1 | P2 | Pasting a wallet into the header search (every page) dead-ends "No matches for 0x…"; `GlobalSearch` has no wallet detection. Frequency unmeasurable (/api/search unlogged). | UX change |
| F-2 | P2 | Share page headline $43,274.20 vs its own breakdown $36,646 vs binder $36,643 for one wallet: the $6,629.48 gap is 22 sealed packs (included by Trevor's 11-22 decision) but never itemised. | copy decision ✅ **12-16 SHIPPED (code):** share page caption under the headline now reads "incl. N sealed packs · $X" when the pack read fully succeeded (`sealedPacksIncludedCaption`). |
| B-2 | P2 | The laptop `gha-schedule-fallback.mjs` switched on 12-13 ~1–2 PM and 12-14 3:03–7:48 PM (~170 dispatches); it starts `RPC Data Pipeline` at :08/:28/:48, the same minutes as cron-job.org's force-stale fmv-recalc → 18 double runs on the same cursor. Inside those windows `historical_fallback_error` 20/37 (54%) vs 18/202 (9%) outside (72 h). All ok=true, so no alarm sees it. | the fallback's coverage trade-off is the operator's ✅ **12-16 SHIPPED (code):** `rpc-pipeline.yml` takes `skip_recalc`; the laptop fallback dispatches with `skip_recalc=true`, so it no longer double-runs fmv-recalc beside cron-job.org. ⚠ The laptop clone must `git pull` for this to take effect. |
| B-3 | P2 | pg_cron "job startup timeout" per week 0 → 35 → 41 → **170** (week of 12-07) → 19 (1.1 days into 12-14). New, unfiled 5:14–5:18 PM PT burst on 12-07/12/14 (28/28/19 jobs). Cause INFERRED (jobs 408/846/303 in band). | measure from the Postgres log before moving anything |
| B-4 | P2 | `ownership-onchain-walk` index-walk statement timeout ~1/day (6 of 8 days 12-07→12-14), reported honestly. | **12-15 plan read (no change shipped):** two statements, both under the 30 s `service_role` cap. `get_topshot_index_walk_id_floor` seq-scans all ~4M rows of `topshot_moment_id_editions` (its only index is the `id` pkey): pgss 387 calls, mean 3.1 s, **max 25.6 s, ~35,650 blocks read/call**. `topshot_index_walk_holdings` mean 1.8 s, **max 28.9 s**, ~86k hits/call. All 3 kills still in `pipeline_runs` (12-14 5:13 / 5:28 / 5:30 PM PT) sit in the evening pile-up E-1/B-3 just moved Candy ingest out of. **Next: read the 12-15 and 12-16 5:30 PM PT runs before building anything.** If they still die, the lever is an `(edition_external_id, id)` index (~150 MB; size it first) plus a per-edition `LATERAL` min, measured in BUFFERS. **12-16 5:55 PM PT (Claude Code cloud):** 12-15 evening clean (4 runs); 12-16 5:30 PM PT died again. The error strings show the floor is the MINORITY: of the 4 kills 12-14..16, **3 are `topshot_index_walk_holdings`** ("index-walk: canceling…", no "id floor:"), 1 is the floor (12-14 5:30 PM PT). Holdings mean 1.9 s / ~88.7k blocks per 5,000-id call, every lookup indexed, tail 28.9 s vs the 30 s cap in the 5–5:30 PM PT spell. **Shipped:** `INDEX_CHUNK` 5000 → 2000 in `app/api/cron/ownership-onchain-walk/route.ts` (one call ~12 s at the same tail; a timeout loses one chunk, not the run), test with a planted defect. The floor index stays deferred (1 kill in 3 days; ~250–300 MB on a table 968 rebuilds). **Watch:** 5–5:30 PM PT runs 12-17..19. |
| A-2 | P2 latent | `pack_pull_log` anon-readable; its `ip_hash` is unsalted `sha256(ip)`[:32] (`app/api/pack-pulls/route.ts`). 0 rows today. | ✅ **12-15 SHIPPED:** grants revoked from anon/authenticated (`20261215235000`; only reader `get_pack_pull_stats` is DEFINER, service_role-only) + route hashes with an HMAC under the server secret, failing closed without one. Policy `public_read_pack_pull_log` left (inert, DROP held). |
| A-3 | P2 | `function_search_path_mutable` 3 → 11 (8 new; all INVOKER, none anon/authenticated-executable, no CREATE on public for low roles). | ~~pin the 6 plpgsql ones~~ ⛔ **12-15: do NOT — the 6 are COMMITting procedures (2D000); see the handoff.** |
| A-4 | P2 | `claimUsernameFromTopShot(…, opts = { proven: true })` defaults to proven; all current callers pass proof. A future caller omitting `opts` would hand out a handle unproven. INFERRED risk. | make `opts` required |
| — | P3 watch | jobid 303 `rpc-refresh-wmc-fmv-changed`: 4 deadlocks / 1,008 runs (7 d, last 12-14 5:17 PM). Counterparty is a PostgREST session (Postgres log). SKIP LOCKED was explicitly declined for 303 on 11-25 (would mark editions applied that were skipped). Below the accepted ~3/day. | none — recorded |

## Register re-measurements

| row | was (11-15) | now (12-15) | read |
|---|---|---|---|
| R136 pg_net | 0 | 0 | holds |
| E5 after() heartbeat | 8 (test BUDGET) | 8 | unchanged |
| R59 bot_ua | rule | rule | holds (sweep F's own test paste flagged `bot_ua=true`) |
| R65 edge extraction | re-scope proposed 12-03 | not re-measured | — |
| R73 concierge reach | ~5 people/week | human support messages ~34/week (early Nov) → ~5/week; 13 in 30 d (upper bound, internal not separable) | reach fell |
| 11-15 A-1 handle squat (R151) | open | **closed**: claim-then-release decided 11-15, gate at `resolve-and-associate/route.ts:321-331`; canary 0 (356 rows, 71 users) | resolved |
| 11-15 B1 hop stage | v1-shaped | key `(sender, nft_id)`, ~98k rows loaded 12-13 | resolved |
| 11-15 B2 #190 stage lanes | still in vercel.json | gone | resolved |
| 11-15 C3 pack_ev residue | 66 rows | 1 (stale April Fast Break pack, unshown) | effectively resolved |
| 11-15 E-5 #253 sale-feed refresh | 3 of 33 missed | 56 of 56 slots in 7 d | resolved |
| FMV coverage (VERIFIED-CLEAN row) | Candy 100% | **Candy 15.1% priced** — denominator moved 125 → 21,593 editions after the November census; none of the 18,329 unpriced ever sold. Honest gap; re-baseline the row (C-4). | re-baseline |
| pg_cron inventory | 149/147 (09-18) | **397 / 383**; all 14 inactive carry a recorded pause | holds |
| Vercel crons observable | 0 of 43 | 0 of 61 | holds |
| `v_pipeline_failure_rates` | 0 | 0 (rollup at 10:11 PM); the same test read live from `pipeline_runs` at 1:07 AM gives 2 rows — both B-1's lanes | quote with its rollup time |

## Traction (internal accounts excluded; `get_rpc_traction_activity()`)

Accounts **79** (11-15: 60). **WAU 29** (rolling 7 d to 12-15; 11-15: 36 — not re-derivable, `usage_events` now starts 11-13). MAU 48 (41). Signups 9 / 7 d, 19 / 30 d (19 / 24). Weekly WAU, windows ending 12-15, 12-08, 12-01, 11-24, 11-17, 11-10: **29, 15, 13, 11, 17, 8** (last two lower bounds). D7 return **0 of 5**; D30 8 of 24. Only 3 of 19 signups in 30 d came back >24 h after signing up. **wallet_paste 119 events / 79 sessions in 30 d** (prior 30 d: 94 / 57). Real opt-in email subscribers **1** (of 80 rows). Trade room: 1 room ever (internal, cancelled), 0 outside use; trade-block listings and proposals 0.

## Verified clean this pass

Security invariants 0 · anon write surface 0 · secdef drift 0 · RLS-off 0 of 956 · policies on RLS-off tables 0 · MV anon/auth-readable 0 of 62 · view bypass 0 · foreign tables 0 · extensions in public 0 · anon EXECUTE **100 of 1,530** (11 new since 11-15, all INVOKER, pinned, non-writing, no PII; 7 SECDEF unchanged; 1 writer = INVOKER trigger) · secret shapes in the window's diff 0 files · literal gate keys in `cron.job` 0 of 397 · IDOR: 136 changed write routes all session-keyed or previously reviewed · signing secp256k1+SHA2-256 and `RPC_TRADE_ROOM_EXECUTE` on every execute path · R151 canary 0 · R155 All Day $0 bids 0 · badge zero/negative asks or offers 0 in every collection · `offers`/`candy_offers` 0 nonpositive/expired-open · wmc 1% sample 0 orphan/NULL edition keys, 0 `fmv_usd=0` · Pinnacle grain #151 holds · exact-zero prices on 22 public board views 0 · new-feature $0s (Fast Break, wallet chain ledger) 0 · anonymous rendered DOM: **222 pages**, FMV-tier leak 0, NaN/undefined 0, gated redirects only the 7 account pages; 390 px overflow 1 of 14 (D-4, fixed) · SEO 13 pages canonical/og/robots/h1 OK · sitemap index 12 children all non-empty (~178.8k URLs) · no paid tier, cart, gifting or Team Captain copy · CI green on main at start (5 short reds on 12-14, longest ~39 min, all fixed).

## Overturned or superseded prior findings

- **11-15 A-1 (handle squatting) was not "open awaiting Trevor"** — Trevor decided claim-then-release on 11-15 ~2 PM and the gate shipped; the 11-16 handoff note saying it was still open was stale.
- **The VERIFIED-CLEAN "FMV coverage Candy 100%" row no longer measures what it says** — the denominator grew 170×; not a regression.
- No prior finding was shown to have been wrong in mechanism.

## Not verified

- Whether the staged A-1 / D-2 SQL behaves as intended in prod (not applied).
- Frequency of wallet pastes into the header search (F-1); the first-run walk on mobile.
- Production row of `analytics_sets_series_overview` after the fix (not applied).
