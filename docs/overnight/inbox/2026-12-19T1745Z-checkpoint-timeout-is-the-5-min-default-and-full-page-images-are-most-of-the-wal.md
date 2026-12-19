# checkpoint_timeout is the 5-minute default, and full-page images are most of the WAL — a no-restart config change Trevor can run (12-19 ~9:45 AM PT)

Filed by Claude Code cloud (attended, Trevor: "Keep going"). Read-only measurements, nothing changed. **Needs Trevor:** the change is a production Postgres config override, CLI-only, and needs an Owner/Administrator access token. This session has neither the token nor network access to `api.supabase.com`, and the decision belongs to Trevor anyway.

## What was measured

- **The stalls are not confined to windows any more.** `postgres_logs` checkpoints 7:00–9:30 AM PT 12-19: syncs of 37 s (7:42), 54 s (8:02), 25 s, 21 s, 23 s, 16 s, **54 s with one 31 s file fsync (8:43 AM)**, 36 s (9:03), 37 s (9:08). That follows the 3–5:30 AM window (inbox `0735Z`). The degradation is now near-continuous this morning.
- **Settings:** `checkpoint_timeout` = **300 s (default)**, `max_wal_size` 4 GB, `checkpoint_completion_target` 0.9, `wal_compression` zstd, `full_page_writes` on.
- **`pg_stat_checkpointer`** since 8-11: 36,708 timed vs 137 requested. So **99.6 % of checkpoints come from the 5-minute timer**, not from WAL volume.
- **`pg_stat_wal`** since 8-11: 6.85 TB WAL, 12.2 B records, **2.57 B full-page images (21 % of records)**. Assuming ordinary records average ~100 B (not measured), FPIs are roughly **85 % of WAL bytes**. An FPI is written on the first change to each page after every checkpoint, so its volume scales with checkpoint frequency.
- Current WAL rate: 0.4–1.07 GB per 5-min checkpoint (`distance` in the checkpoint lines).
- Top WAL producers (pgss, same stats window): `refresh_wmc_fmv_changed` 853 GB (17 %), a PostgREST RPC 406 GB, `atlas_market_drain` 396 GB, `wallet_moments_cache.lock_checked_at` updates 389 GB. `wallet_moments_cache` updates are **3.6 % HOT** (9.1 M of 258 M) across 22 indexes. That is write amplification on our side, but the index trade-offs were already ranked in inbox `2026-08-29T0015Z` and nothing new is shippable there without a read regression.

## The change

```
supabase --experimental --project-ref bxcqstmqfzmuolpuynti postgres-config update \
  --config checkpoint_timeout=15min --config max_wal_size=8GB --no-restart
```

Per the Supabase docs ("Customizing Postgres configs"), both parameters are **CLI-only and need no restart**. `max_wal_size` goes up with it: at the current 1.07 GB / 5 min peak, a 15-minute interval is ~3.2 GB, and with completion target 0.9 a checkpoint is forced at ≈ max_wal_size / 1.9 (≈ 2.1 GB at 4 GB). Without the raise, the timer would just be replaced by WAL-triggered checkpoints.

**Expected effect (a prediction, not a measurement):** a page that is rewritten several times in 15 minutes gets one FPI instead of up to three, so less WAL and fewer write bursts reach the disk that is stalling. Data-file fsyncs happen a third as often. A single checkpoint carries more dirty pages, but the completion target spreads them over ~13.5 min.

**Costs:** crash recovery replays up to 15 min of WAL instead of 5 (at current rates, a couple of minutes at most). pg_wal can grow to ~8 GB on disk.

**This does not replace the Support question** (inbox `0305Z` / `0735Z`). Single-file fsyncs of 25–55 s are a storage-side latency problem. This only lowers the write pressure we put on it.

**Verify after the change:** `SHOW checkpoint_timeout` = 15min. In `postgres_logs` the checkpoint lines should be ~15 min apart. `pg_stat_wal.wal_fpi` growth per hour (sample before and after) should fall. Timeout kills in `pipeline_runs` should be compared across a full day each side.

**Revert:** `--config checkpoint_timeout=5min --config max_wal_size=4GB` (the CLI overwrites defaults, so set explicit values; `reset` does not restore them).

## ↪ 12-19 ~10:05 AM PT (same session) — our biggest avoidable write: Atlas re-sightings, measured but NOT shipped

- `atlas_market_drain` → `atlas_market_upsert_events` runs `ON CONFLICT (uuid) DO UPDATE` with **no WHERE clause**. Over 24 h it saw 992,961 events, and only **77,624 (7.8 %) were new**. The other ~915k were rewrites of existing rows, mostly just `last_seen_at = now()`.
- `topshot_atlas_market_events`: **HOT 0.0 %** (18k of 55.3 M updates). 9 of its 12 indexes contain an updated column (`last_seen_at`, `completed`, `purchased`, …), so each re-sighting is a new tuple plus 12 index entries. Fillfactor cannot fix that.
- Why it was not changed: `last_seen_at` is read at **minute precision by 16 functions**. `sync_sales_from_atlas` pages on it as a CURSOR, `atlas_edition_verify_settle` compares it to dispatch time, `get_topshot_listings_by_serial` has a 10-minute "confirmed_verified" window, and the verify dispatchers, listing syncs and `v_rpc_trust_health` read it too. Skipping no-change rewrites ("only when a field changed or `last_seen_at` is older than N min") would shift every one of those signals by up to N minutes. That is a design decision for an attended session that reads all 16, not an unattended ship.
- If someone takes it on: the cheapest-to-prove form is `DO UPDATE … WHERE (EXCLUDED.completed AND NOT e.completed) OR … OR e.last_seen_at < now() - interval 'N minutes'`, with N chosen below the tightest reader window (10 min). Measure the `wal_bytes` delta on pgss queryid `5480388204091088487` across a day.

## ✅ APPLIED — 12-19 10:40 AM PT (Claude Code cloud, at Trevor's "You do it all")

`checkpoint_timeout` 5min → 15min and `max_wal_size` 4GB → 8GB were applied through the new dispatch-only workflow `.github/workflows/postgres-config.yml` (GHA run 50524496599, `--no-restart`). Afterwards `pg_settings` shows 900 s and 8192 MB from the configuration file with `pending_restart=false`, and `pg_postmaster_start_time()` is unchanged, so there was no restart. The WAL baseline taken at 10:36 AM PT is in the session scratchpad and the handoff, for an FPI-rate comparison later on 12-19. To revert, dispatch the workflow with `config=checkpoint_timeout=5min,max_wal_size=4GB`.
