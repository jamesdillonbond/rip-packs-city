-- audit_20261218_pack_purchases_coll_nft_kind_index
-- APPLIED 2026-12-18 8:08 AM PT (Claude Code, attended; Trevor: "Work through it all").
--
-- WHY. v_topshot_pack_lifecycle_global (rewritten in 20261218153845) still fetched ~491k pack_purchases heap pages,
-- because its purchases leg needs collection_id + pack_nft_id + event_kind and no index carried all three (it used
-- idx_pack_purchases_pack_nft_id with a collection filter). Under the estate's IO load that leg was the view's
-- largest cost (9 s of read wait in one 31 s run).
--
-- WHAT. A covering btree (collection_id, pack_nft_id) INCLUDE (event_kind): 36 MB. It was built first with
-- CREATE INDEX CONCURRENTLY via execute_sql at 8:07 AM PT (indisvalid and indisready true; pack_purchases
-- relallvisible 17,123 of 17,631 pages). The statement below is therefore a no-op in production; it records the
-- index for fresh databases and for the parity check.
--
-- EFFECT (EXPLAIN ANALYZE BUFFERS, 12-18 8:08 AM PT): purchases leg 491k → 17.5k buffers (Index Only Scan, 13k heap
-- fetches). Whole global view 716k → 272k buffers.
-- Write cost: one more btree on an ingest table (~522k Top Shot rows; Atlas pack-sales ingest inserts).
--
-- anon-exec: n/a — no function in this file.
-- Revert: DROP INDEX CONCURRENTLY IF EXISTS public.idx_pack_purchases_coll_nft_kind;  (one statement, no prefix)

SET LOCAL lock_timeout = '3s';
CREATE INDEX IF NOT EXISTS idx_pack_purchases_coll_nft_kind ON public.pack_purchases USING btree (collection_id, pack_nft_id) INCLUDE (event_kind);
DO $mig$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_index WHERE indexrelid = 'public.idx_pack_purchases_coll_nft_kind'::regclass AND indisvalid AND indisready) THEN
    RAISE EXCEPTION 'post-condition: idx_pack_purchases_coll_nft_kind is not valid';
  END IF;
END
$mig$;
