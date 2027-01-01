-- Set the Top Shot pack supply lane back to 2 requests a minute. NOT applied yet.
-- APPROVED by Trevor 2026-12-31 6:32 PM PT, for the one-time task trig_01E4iH5Mg5crGzUgmNK3Txfu
-- (Sun 2027-01-03 12:20 PM PT) and only once READY below is true.
--
-- It was raised to 3 on 2026-12-30 (20261230180000) for a while, so every listed drop is re-read once and its special
-- serial flags (#1, jersey match, last mint) are kept. The plan then was to set it back to 2 when that finished.
--
-- READY when this is 25 or fewer (658 on 2026-12-31 6:22 PM PT, about 40 an hour, all due within 48 h):
--   select count(*) from topshot_atlas_dists t where t.remaining_total > 0
--     and exists (select 1 from pack_ask_state a where a.collection_slug = 'nba-top-shot' and a.dist_id = t.dist_id and a.is_listed)
--     and exists (select 1 from topshot_atlas_dist_editions e where e.dist_id = t.dist_id and e.pass = t.editions_pass and e.serial_one is null);
-- CHECK FIRST that the live command is exactly `SELECT public.topshot_pack_supply_tick(3)`.
-- AFTER: change "3 until" to 2 in docs/reference/packs.md, ledger entry, delete this file.
-- REVERT: the same statement with (3).

SELECT cron.alter_job(
  job_id  := (SELECT jobid FROM cron.job WHERE jobname = 'rpc-topshot-pack-supply-atlas'),
  command := 'SELECT public.topshot_pack_supply_tick(2)');
