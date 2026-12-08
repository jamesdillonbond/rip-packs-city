# Top Shot supply counts: the "refuted by observed opens" floor counts opens made AFTER Dapper's summary, so every pack still being opened reads refuted

**Filed:** 2026-12-08 9:30 AM PT, Claude (cloud session, attended — Trevor: "Keep going" on /insights/drops). Fixed for the drops page only; the shared gate is unchanged and its other readers are listed below.

## Measured (live, 2026-12-08 ~9:10 AM PT)

`atlasTierCounts(atlas, observedPacksOpened)` (`lib/pack-dist/tier-counts.ts`) drops Dapper's supply summary WHOLE when `total_pack_count − unopened_count < observedPacksOpened`. Its callers pass `pack_table_rows.observed_packs_opened`, a count of ALL opens to date — but `topshot_atlas_dists.summary_fetched_at` is hours older, and packs keep opening in between.

| dist | pack | Dapper opened (summary time) | seen opened, all to date | seen opened by summary time (`pack_rips.sealed_at <= summary_fetched_at`) | gate today |
|---|---|---|---|---|---|
| 8957 | Origins Jukebox | 311 (12-07 1:16 PM) | 313 | 310 | refuted |
| 8960 | 2026 WNBA Premium Vault | 654 (12-08 5:21 AM) | 656 | 654 | refuted |
| 8961 | 2026 WNBA Vault | 4,617 (12-07 1:49 PM) | 4,655 | 4,617 | refuted |
| 8962 | AJ Dybantsa Origins Tip-Off | 1,512 (12-08 5:36 AM) | 1,513 | 1,512 | refuted |
| 8963 | Cameron Boozer Origins Tip-Off | 125 (12-07 6:45 PM) | 125 | 125 | ok |
| 8965 | Darryn Peterson Origins Tip-Off | 698 (12-08 12:16 AM) | 699 | 698 | refuted |

Time-scoped, Dapper and our chain record agree **exactly** on 5 of 6 and within one open on the sixth: none is actually refuted. Against the running total, **5 of the 6 packs still being opened are rejected** — the packs collectors are most likely looking at. The 2026-10 note "measured: 9 of 3,169 refuted" was over all dists, mostly dormant ones, where the two counts coincide.

Cost of the time-scoped floor: one `count(*)` per dist on `pack_rips` with `sealed_at <= summary_fetched_at`, index-only on `idx_pack_rips_dist_agg_v4`: **2.9 ms / 360 buffers** for the largest (8961, 4,617 rows). No duplicate rows per pack (8961: 4,663 rows = 4,663 distinct `pack_nft_id`).

## Fixed (drops page only)

`attachSupplyAndResale` in `lib/insights/drops-board.ts` passes the time-scoped count into the unchanged `atlasTierCounts`. Test pinned with the 8962 case; planting the all-opens floor fails it.

## NOT changed — the other readers of the same floor (owner decision)

- **Pack detail page** — `app/(collections)/[collection]/pack/dist/[distId]/page.tsx` → Atlas "packs remaining" falls back to v20 / nothing on actively-opening packs.
- **Pack Sniper / chase odds** — `lib/packs/chase-odds.ts` (counts these as `refuted` and skips them).
- **Chase alerts** — `lib/packs/chase-alerts.ts`, `app/api/alerts/pack-chase/route.ts`, `app/api/packs/chase/route.ts`. ⚠ Fixing the floor here makes MORE packs eligible, so alerts that were silently suppressed could start firing — check alert volume before/after.

Suggested: one helper returning opens-seen-by-a-timestamp per dist (`pack_rips`, as above), used by all four; or carry `summary_fetched_at` into `pack_table_rows` and compute the scoped count there. Keep the WHOLE-payload drop for a genuine refutation (more opens seen before the summary than it admits).

## ✅ CORRECTED 2026-12-08 ~10:15 AM PT (same author) — the "other readers" section above is WRONG; nothing is open

The pack page, the Pack Sniper (`/api/packs/chase`) and both chase-alert paths (`lib/packs/chase-alerts.ts`, `/api/alerts/pack-chase`) **already** use the time-scoped floor: `asOfObservedFloors` / `observedOpensAsOf` in `lib/pack-dist/observed-as-of.ts` (2026-11-02), which re-reads `topshot_confirmed_opens_as_of(dist, summary_fetched_at)` wherever the all-time count would refute a payload. I read the `atlasTierCounts(…, observed_packs_opened)` call sites without reading what their callers pass in. Only the drops page (added today) skipped the helper.

Also corrected: the drops fix above counted ALL `pack_rips` by `dist_id`, including opens whose drop was only INFERRED — the 11-02 note shows 595 such rips once "refuted" correct Dapper counts on 8 drops. The drops page now uses the same `asOfObservedFloors` (confirmed opens only). Live check 10:10 AM PT: all six packs in the table above are admitted under the shared rule.

No action for any owner.
