# Top Shot rip pricing reads 14 days of rips to find about 100: one small index (handoff 12-23 queue item 32)

Found and measured 2026-12-24, 12:10 to 12:36 PM PT (Claude Code cloud, evening-audit thread). **Nothing applied.** It is a database change, so it waits for Trevor's go-ahead in an attended session.

## What is wrong

`run_price_recent_topshot_rips()` (pg_cron job 599, every 10 minutes) is the job with the most statement-timeout kills on the estate: 13 of 430 runs in the 72 hours to 12:10 PM PT 12-24. Since the statistics were last reset it has run 13,193 times at a mean of 15.2 s and **60,152 blocks a run, 12,643 of them read from disk**. It prices about 1,500 rips a day.

The cost is not the pricing. Three of its statements look for the same thing, Top Shot rips sealed in the last 14 days with no pull value yet:

```sql
WHERE pr.collection_id = v_ts AND pr.sealed_at > now() - interval '14 days' AND pr.pull_value_usd IS NULL
```

The only index that fits is `idx_pack_rips_collection_time_pv (collection_id, sealed_at DESC) INCLUDE (pull_value_usd)`. Two of the three statements need columns it does not hold, so Postgres fetches every rip of the 14 days from the table and only then drops the priced ones. Measured on production at 12:35 PM PT (the function's own first statement, with the collection id written in):

- 114 rows returned, **29,526 rows fetched and thrown away**
- 27,555 blocks, 14,562 of them from disk, 14.5 s

The second statement repeats that walk and the third counts over the same range, which accounts for the 60,152 blocks a run.

## The fix

An index that holds only the unpriced Top Shot rips:

```sql
CREATE INDEX CONCURRENTLY idx_pack_rips_ts_unpriced_sealed
  ON public.pack_rips (sealed_at DESC)
  WHERE collection_id = '95f28a17-224a-4025-96ad-adf8a4c63bfd' AND pull_value_usd IS NULL;
```

- **Size, estimated from table statistics, not counted:** `pack_rips` is 26.6 % Top Shot (about 1.02 M rows) and 86.3 % of all rows have no pull value, so the index holds between about 0.49 M and 1.02 M rows, roughly 12 to 30 MB. The index it relieves is 314 MB.
- **The function does not change.** It holds the collection id in a variable; a scratch Postgres 16 run of the same shape (a function with the id in a variable, the same partial index, seven calls in one session) used the partial index on every call, 3 buffers each.
- **Expected:** each of the three statements reads the roughly 100 unpriced rows instead of roughly 29,600. What the pricing step itself costs was not measured separately.
- **Write cost:** every new Top Shot rip enters the index unpriced and leaves it when priced.

## To apply (attended; follow `docs/reference/database.md`, "CREATE INDEX CONCURRENTLY IS REACHABLE", lines 293 on)

1. Read `pg_stat_activity` for long transactions first; a concurrent build waits behind every open one.
2. Build with the one-statement pg_cron recipe from that section (role timeout raised before the job fires and `RESET statement_timeout` straight after; never `RESET ALL`). Build **without** `IF NOT EXISTS`.
3. Check: `select indisvalid, indisready from pg_index where indexrelid = 'public.idx_pack_rips_ts_unpriced_sealed'::regclass` reads `true, true`. If it reads invalid and no backend is still building, drop it with a single-statement `DROP INDEX CONCURRENTLY` and start again.
4. Apply `20261224-pack-rips-ts-unpriced-index.record.sql` as the migration `audit_20261224_pack_rips_ts_unpriced_index_record` (it creates nothing when the index exists and raises if the index is not valid), and commit it under `supabase/migrations/` at the recorded version.
5. Read the next three runs of pipeline `price-recent-topshot-rips`: `duration_ms` should fall from a 22 s median to a few seconds, and `pg_stat_statements` blocks per call for `SELECT public.run_price_recent_topshot_rips()` should fall well below 60,152 (the figure pools every run since the last reset, so compare the delta of the counters, not the mean).

## Revert

`DROP INDEX CONCURRENTLY public.idx_pack_rips_ts_unpriced_sealed;` (single statement). The function goes back to the 314 MB index by itself.
