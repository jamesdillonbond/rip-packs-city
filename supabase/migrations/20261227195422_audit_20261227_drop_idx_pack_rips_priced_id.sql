-- audit_20261227_drop_idx_pack_rips_priced_id
--
-- APPLIED 2026-12-27 11:54:22 AM PT (Claude Code cloud, evening-audit thread); production recorded it as
-- version 20261227195422. Read back at once: the old index is gone and idx_pack_rips_priced_id_pulled is
-- valid.
--
-- Queue item 51 of docs/handoff-2026-12-23-evening-full-audit.md, on Trevor's "Take care of all of this"
-- of 2026-12-27 ~11:32 AM PT. Written 2026-12-27 (Claude Code cloud, evening-audit thread).
--
-- WHAT. Drops public.idx_pack_rips_priced_id (20261004150500):
--   btree (id) INCLUDE (pull_value_usd) WHERE (pull_value_usd IS NOT NULL), 29 MB.
--
-- WHY IT IS SAFE. public.idx_pack_rips_priced_id_pulled (20261226160516) is
--   btree (id) INCLUDE (pull_value_usd, moments_pulled) WHERE (pull_value_usd IS NOT NULL), 25 MB:
-- the same key, the same predicate, and one more carried column. Any plan that can use the old index can
-- use the new one, so the week of comparing scan counts that item 51 planned is not what makes the drop
-- safe. Read 12-27 about 11:47 AM PT: both valid; the old index's last scan was 12-26 2:47 AM PT (none in the
-- 33 hours since, 28 of them with both indexes present); the new one has 5 scans, the last 12-27 10:05 AM
-- PT (the pack-value view refresh it was built for). Nothing depends on the old index and it backs no
-- constraint.
--
-- WHY BOTHER. pack_rips takes writes all day (new rips, and the pricing job filling pull_value_usd), and
-- each one maintained two indexes that answer the same question.
--
-- DROP INDEX takes a brief ACCESS EXCLUSIVE lock on pack_rips; lock_timeout makes it give up after 3 s
-- instead of queueing readers behind it (the migration then fails whole and can simply be run again).
--
-- REVERT (builds in about 20 s; on production use a one-statement pg_cron job with CONCURRENTLY, as
-- docs/reference/database.md "CREATE INDEX CONCURRENTLY IS REACHABLE" describes):
--   CREATE INDEX idx_pack_rips_priced_id ON public.pack_rips USING btree (id) INCLUDE (pull_value_usd) WHERE (pull_value_usd IS NOT NULL);

SET LOCAL lock_timeout = '3s';

DROP INDEX IF EXISTS public.idx_pack_rips_priced_id;
