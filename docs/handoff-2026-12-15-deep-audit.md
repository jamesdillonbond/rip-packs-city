# Handoff — 2026-12-15 monthly deep audit residue

From the scheduled deep-audit pass (report: `docs/audits/deep-audit-2026-12-15.md`, which has every evidence number and window). Everything below was found read-only and NOT shipped. Times are Pacific.

## 1. ATTENDED — apply the two staged migrations (P1, both small)

Neither could be applied unattended: `apply_migration` of the DROP was held for a confirmation nobody could answer, and auto mode refused routing around that gate. In an attended session:

1. **A-1 `portfolio_snapshots` public read (P1 security).** `docs/proposals/audit_20261215_portfolio_snapshots_drop_public_read-STAGED.sql`.
   - PRE-CHECK: `select polname, polroles::regrole[], pg_get_expr(polqual,polrelid) from pg_policy where polrelid='public.portfolio_snapshots'::regclass` → one row `public_read_portfolio_snapshots`, `{-}` (PUBLIC), `true`.
   - Apply with `apply_migration` (name `audit_20261215_portfolio_snapshots_drop_public_read`), then commit the file as `supabase/migrations/<recorded version>_audit_20261215_portfolio_snapshots_drop_public_read.sql` (read the version back from `supabase_migrations.schema_migrations`).
   - POST-CHECK: `begin; set local role anon; select count(*) from public.portfolio_snapshots; rollback;` → 0. Then load `/profile/<your handle>` signed in and confirm the value-history card still renders (it reads via service role).
   - Optional: add a `check_public_security_invariants()` arm for "a policy with `USING true` on a table holding `owner_key`/`user_id`" so the class cannot come back silently.
2. ✅ **APPLIED 12-15 ~9:45 AM PT (Claude Code cloud) as `20261215174304`; file moved to `supabase/migrations/`. POST-CHECK passed (non-zero medians/totals for candy/panini/ufc).** — **D-2 `/analytics/sets` "Series ? · $0 median · $0 total" (P1 wrong public data).** `docs/proposals/audit_20261215_analytics_sets_series_null_series_join-STAGED.sql`.
   - PRE-CHECK: `select md5(prosrc) from pg_proc where proname='analytics_sets_series_overview'` → `99c9c774e2564aaa389e16fdd253f5e2` (stop if it moved — full-body replace).
   - Apply, commit under the recorded version. `series-2026-27-in-every-series-map.test.ts` reads the NEWEST definition — the file keeps every map entry, but run that test after renaming.
   - POST-CHECK: `select collection, series_label, edition_count_with_fmv, median_edition_fmv, total_series_fmv_robust from analytics_sets_series_overview() where series is null` → non-zero medians/totals for candy/panini/ufc; rendered `/analytics/sets` shows no `$0 median` row.

## 2. Trevor decisions

- **B-1 Dune credits exhausted (P1).** The 12-13 → 1-13 cycle's 4,000 credits are spent; both Top Shot acquisition Dune lanes 402 every tick since 10:42 PM 12-14 (history 26% loaded, mints 94%). Choose: buy credits to finish the 70-wallet rebuild, or pause (`dune_budget_state.paused=true`, reason "resume 1/13 4 PM PT") and remove the two vercel.json lanes until then. Also: the local credit counter did not trip before Dune refused — fix the counter whichever you pick. `top-collector-census-dune` (enabled 12-14) will hit the same wall.
- **C-1 Giannis `8:62` at FMV $2 (P1).** Pricing-logic change, so not autonomous. Suggested order: (b) an ASK_ONLY arm in `v_fmv_sanity_flags` (flag when a bid seen in 24 h is >3× FMV) — monitoring only, low-risk; (a) `_histcap`/cold-tail ignore sales whose serial exceeds circulation; (c) re-key or quarantine the Tier-B mis-keyed sales (#116 reopened in substance).
- **B-2 laptop fallback double-fires fmv-recalc.** Add `rpc-pipeline.yml` to `SKIP` in `scripts/gha-schedule-fallback.mjs`, or accept the overlap. 54% vs 9% `historical_fallback_error` inside/outside the windows.

## 3. Claude Code (code; each low-to-moderate risk)

- **D-1** `/api/analytics/packs/summary` ~45% statement timeouts in 23 h (regression of the 11-21/22 fix): EXPLAIN (ANALYZE, BUFFERS) `analytics_packs_summary`; check `pack_ev_history` index bloat (`listing_covering` 309 MB, `listing_time` 164 MB); else move to the snapshot ladder.
  - ✅ **APPLIED 2026-12-15 9:50 AM PT** (`20261215175021_audit_20261215_analytics_packs_summary_loose_index_scan_latest_key.sql`). Not bloat: the key pass read the WHOLE listing_time index (1.23M rows / 5,611 packs; 43k buffers, 21k cold reads, 11.5 s cold). Loose index scan: 127 ms, 243 cold reads; 0 diffs vs live on 3 shapes, planted ASC 3 diffs. Watch pgss mean/max for a day; snapshot ladder only if it still times out.
- **C-2** apply `pack-deals.ts`'s 80% coverage gate to the +EV verdict in `pack_table_rows`, the dist page and the OG card; key parallel lookups by `::sub`.
- **C-3** writers set NO_DATA when FMV is NULL; headline counter adds `fmv_usd is not null`.
  - ✅ **SHIPPED 2026-12-15** (Claude Code cloud): counter half in `ede9f7f77` (10:56 AM PT); write half `20261215214802` (1:48 PM PT) — the phantom blocker and its Panini twin now write NO_DATA on a withheld price (87 of 110 rows). The other 23 rows (Top Shot `ultimate-v1` ASK_ONLY with ask_proxy_fmv, SALES_ONLY, STALE) are other writers — still open. ⛔ **CORRECTED 5:55 PM PT: that split was wrong.** The live census has 108 null-price rows with a confidence other than NO_DATA, and **all 108 predate the 1:48 PM PT fix (0 since)**. All 28 non-Panini rows and 57 of the 80 Panini rows are in `fmv_phantom_attempts`. The other 23 Panini rows went through `panini_fmv_snapshots_withhold_over_cap`, which does not log there. No other writer produces this shape. The old rows clear as their editions are recomputed; nothing more to ship.
- **D-5** ✅ shipped `ede9f7f77` (10:56 AM PT): unknown volume renders "—".
- **D-3** `/analytics/sets/[id]` must not ISR-cache "This set's rollup didn't load" (#33 pattern). ↳ **MEASURED 12-15 ~9:50 AM PT (Claude Code cloud) — no change.** Vercel logs, 23 h: `[sets/detail/page] timeout` fired ONCE, a 3-page burst in one second at 1:22 AM PT (`bbdeb724`, `e351e445`, `e243c21d`) — the audit's own crawl. All three now render the set (`x-vercel-cache: HIT`). `analytics_sets_detail` pgss: mean 198 ms, max 17.9 s vs the 12 s budget. The page IS cached for 6 h, but the whole-page rate is ~1 burst/day, and register #249/#266 already decided a throw-on-regeneration is not worth it at that rate (a throw on a FIRST render serves Next's bare 500). The `entity-section` last-good cache would not help either: its 2 h ceiling is shorter than this page's 6 h window. Reopen if a 7-day read shows repeated bursts outside an audit crawl.
- **D-5** `flowty_analytics_wallet_directory` + page: unknown volume → NULL → "—", not $0.
- **D-7** fallback image for `/api/public/pinnacle-image/*` 404 and NFL edition-110 media.
- **E-1** `candy-editions-ingest` 12-14 5:10 PM killed (INFERRED) / 8:10 PM 730 s with 17 write errors: read the Vercel log and the run's `extra`; if two more runs exceed 700 s, split the hydrate step.
- **E-2** `support-chat` badge-editions and underpriced-serials tools: add `total_is_capped`.
- **F-1** header search: when the query is a valid address (`lib/address.ts`), first row "Look up this wallet →" to `/share/<wallet>`.
- **F-2** share page caption: "incl. 22 sealed packs · $6,629" when the pack read succeeds.
- **A-2** salt/HMAC `pack_pull_log.ip_hash`; **A-3** pin `search_path` on the 6 new plpgsql fns flagged mutable; **A-4** make `claimUsernameFromTopShot`'s `opts` required.
  - ⛔ **A-3 DO NOT APPLY (measured 12-15 ~10:00 AM PT, Claude Code cloud).** All six "plpgsql fns" are PROCEDURES (`prokind=p`) and every one `COMMIT`s inside; a procedure with a `SET search_path` clause raises `2D000 invalid transaction termination` at its first COMMIT (docs/reference/database.md:899). An `ALTER FUNCTION` attempt failed atomically (`42809 … is not a function`) — 0 of 6 pinned, verified. The other five flags are `LANGUAGE sql` helpers, where a SET clause blocks inlining. The advisor finding is accepted as-is: all 11 are INVOKER and not executable by anon/authenticated.
- **C-5/C-6/C-7** Candy player-id gaps (26), Pinnacle wmc NULL `render_id` (464 rows), gacha `price_usd=0.00`-as-unknown.
  - ✅ **C-5 SHIPPED 2026-12-15 3:47 PM PT** (`20261215234630`): `candy_link_catalog` links a spelling-variant label by slug with a team guard; the 26 link at the 5:22 PM PT ingest run. ✅ **Verified 5:38 PM PT: 26/26 linked to the right players.**

## 4. Measure before acting

- **B-3** new 5:14–5:18 PM PT startup-timeout burst (12-07/12/14); weekly count 41 → 170. Read the Postgres log as was done for the :07 cluster on 12-10.
- **B-4** `ownership-onchain-walk` index-walk timeout ~1/day.

## Revert paths for what DID ship

Three code fixes (D-6, D-4, F-3) in one commit — `git revert <sha>` (sha in the ledger entry for 12-15 2:05 AM PT).

> **Status update 2026-12-15 ~9:57 AM PT (attended follow-up, Trevor: "Fix what you can"):**
> - **Shipped:** F-1 (wallet row in header search), C-2 (OG pack card coverage gate — the dist page already had it), A-4 (`opts` required), E-2 (`total_is_capped` at both concierge sites).
> - **Done by other sessions:** B-1 (Dune lanes removed until 1-14, `cfe4b85`), D-1 (loose index scan, ledger 9:52 AM PT).
> - **Still open:** §1 A-1 + D-2 — the `apply_migration` confirmation timed out again with Trevor present; run the DROP in the Supabase SQL editor, or retry and watch for the prompt. F-2 left for Trevor (conflicts with the "one number" rule). D-3 left under #249's recorded decision (reopen only on a measured whole-page rate). D-5, A-3, C-3, C-5/6/7, D-7, E-1, B-2/3/4 unchanged.

> **Status update 2026-12-15 ~1:55 PM PT (attended, Trevor: "Keep going"):**
> - **Done since 9:57 AM by other sessions:** D-2 applied (`20261215174304`), D-5 + C-3 counter (`ede9f7f`). A-3 must NOT be applied (`d6ebf5e` — COMMITting procedures).
> - **E-1 / B-3: slot moved, not code.** `candy-editions-ingest` `10 1,4` → `22 1,4` UTC (5:22 / 8:22 PM PT). Evidence and exit in the ledger entry. Hydration was not the cost; contention with pg_cron 408 (:09) + 303 (:07) on wallet_moments_cache was.
> - **C-6 cleared on its own** (0 NULL `render_id` Pinnacle wmc rows at 1:50 PM PT). **D-7 Pinnacle 404 is by design** (`GEN-20CG-ALIN-S0` is a 1-of-1 with no upstream image; the route 404s so the tile falls back).
> - **A-1 still not applied:** a third `apply_migration` confirmation timed out unanswered. Run the one-line DROP in the Supabase SQL editor.
