# Top Shot box / case drop day — give it an EV the day it lands

Written 2026-11-12 (Cowork cloud) after the Rookie Debut 2026-27 Box (8917) and Case (8916) sat a day with no EV.

## ⭐ Automated since 2026-12-07 — run this by hand only for a SKIP

`/api/cron/topshot-container-recipe-seed` (Vercel cron, `:20` hourly, so `:28` prices the seed the same hour) does steps 1–3 itself (`lib/packs/container-recipe-seed.ts`). It seeds a `description` recipe only when every named pack resolves to exactly one pack of the SAME drop (title starts with the container's drop name) and Σ count = the stated packs = `number_of_pack_slots` and Σ count × inner slots = the stated Moments. Otherwise it writes nothing and records why.

**What tells you it skipped:** the trust arm below still breaches, and the run's reason is in
```sql
SELECT started_at, ok, rows_written, extra->'skipped' AS skipped, extra->'seeded' AS seeded, error
FROM pipeline_runs WHERE pipeline = 'topshot-container-recipe-seed' ORDER BY started_at DESC LIMIT 5;
```
Typical reasons: `unresolved: "Box Topper"` (the drop's topper is not listed yet — it usually lands hours later and the next run seeds), a description in free prose (WNBA Rookie Revelation style — seed by hand below; since 12-18 a first sentence that is the whole counted list, "5 Origins Premium Packs and a Box Topper.", is read), or a count that does not reconcile (read the description; do not force it). Silence of the job itself is watched (`pipeline_cadence_watchlist`, 150 / 300 min).

## Why this is needed

A box or case is a PackNFT that yields PackNFTs, so it has no Moment pool. `refresh_container_pack_ev()` (pg_cron `:28` hourly) prices it as Σ count × inner-pack EV, but **only from a `pack_container_recipes` row**, and recipes are `observed` from opened containers. A new drop has no opened container, so it has no recipe and no EV until someone opens one. Background: `docs/reference/packs.md`, "Top Shot boxes and cases — the product model".

## What tells you

The trust arm **`topshot_container_missing_recipe_count`** (`v_rpc_trust_health`, migration `20261112153211`) counts Top Shot dists that are a box or case (typed `pack_type` box|case, or the title ends in "Box"/"Case"), first seen in the last 30 days, with no recipe. It breaches at 1, and the sentinel lists it in its Trust Health warning every tick until it clears.

## Steps

1. **Find the containers and their inner packs.**
   ```sql
   SELECT pd.dist_id, pd.title, pd.metadata->>'number_of_pack_slots' AS slots, pd.metadata->>'description' AS description
   FROM pack_distributions pd
   WHERE pd.collection_id = '95f28a17-224a-4025-96ad-adf8a4c63bfd'
     AND pd.first_seen_at > now() - interval '30 days'
   ORDER BY pd.dist_id;
   ```
   The container's description names its contents ("holds 5 packs and 18 Moments: a Box Topper and 4 … Collector Packs"). The inner packs are the same drop's other dists (Collector Pack, Box Topper, Case Topper, Premium Pack…), each with its own `number_of_pack_slots`.
2. **Write the seed migration** from the template `supabase/migrations/20261112144751_audit_20261112_rookie_debut_2026_box_and_case_recipes.sql`: one `('95f28a17-…', '<container>', '<inner>', <count>, 'description')` row per inner pack, `ON CONFLICT DO NOTHING`. Keep its DO block, so the migration fails if Σ count ≠ the container's `number_of_pack_slots`, or if the Moment total ≠ the number the description states.
3. **Apply it** (`apply_migration`), rename the file to the version the DB assigned, commit it with a ledger entry.
4. **Price it now** instead of waiting for `:28`: `SELECT public.refresh_container_pack_ev();` then `SELECT public.refresh_mv_pack_ev_latest();`. Confirm `mv_pack_ev_latest` has a row for each container. Then confirm on the next **scheduled** run as well (`pipeline_runs` `topshot-container-pack-ev`, `containers` up by the number seeded). A manual run does not prove the scheduled one.
5. **Check the page.** `/nba-top-shot/pack/dist/<container>` shows "What's inside this box/case" with Rip EV and Sealed value. Its hero EV reads `/box` or `/case`.

## What to expect

- The container's `fmv_coverage_pct` is the **minimum** inner coverage. A topper whose chase editions have not sold yet keeps the container under `pack_table_rows`' 25 % gate (the 2026-27 Case read 21 % on drop day). That is correct: the page panel shows each inner pack's EV and the sealed value, and withholds the Rip EV total. Nothing to fix; it publishes once the topper prices.
- The first opened container replaces the `description` recipe with an `observed` one (step 1 of the writer).
- No description, nothing to seed from (e.g. 8426 "2025-26 NBA Playoffs Mega Box": one pack NFT, no metadata). Leave it; the arm's 30-day window lets it age out instead of reading red forever.
- **The inner packs have no EV either on drop day (2026-11-16, WNBA Finals 8932-8940).** The Atlas pack-supply lane (`topshot_pack_supply_tick`) read each dist's summary minutes after listing, before any pack was minted (`totalPackCount` 0), and parked all nine for 30 days — no edition pass, no `pack_drop_pool`, no EV until 12-16. Fixed in `20261117053146`: a dist first seen ≤ 14 days ago whose summary reads 0 minted is re-read every 2 h. Check after a drop: `select dist_id, total_pack_count, next_due_at from topshot_atlas_dists where dist_id in (…)` — a new dist due a month out with `total_pack_count` 0 is this class again.
