-- audit_20261218_allday_team_squeeze_floor_per_edition
--
-- 2026-12-18 (PT, 6:13 AM; Claude Code cloud, attended; Trevor: "Keep going").
-- Ready-queue item 2 (handoff-2026-12-18-overnight-pass): All Day `get_team_squeeze` timeouts.
--
-- WHY. The All Day arm joined `allday_edition_floor_ask`, a DISTINCT ON (edition_id) view over EVERY live All Day
-- listing. The planner cannot parameterize it (a LATERAL with `f.edition_id = e.id` was flattened back to the
-- same plan), so each team page sorted the whole live book (33,548 rows, 6,055 buffers) to price ~160 editions.
-- Measured on miami-dolphins (157 editions): 7,342 buffers per call; the floor leg alone 6,055.
-- The 8 s statement_timeout fires only under estate IO saturation (12-17 11:59 AM-12:33 PM PT: 4 of the 6 degrades
-- in 24 h, beside job 1033's kill and three other heavy lanes; reads measured 12-18 at ~3,700/s, 1.6 ms each vs the
-- lifetime 0.26 ms). This migration does not touch that; it cuts what each squeeze call asks of the disk.
--
-- WHAT.
--   1. idx_cl_v2_edition_active_price: cached_listings_v2 (edition_id, price_usd) INCLUDE (collection_id, expiry_at,
--      listing_resource_id, source) WHERE completed_at IS NULL AND edition_id IS NOT NULL — 3.5 MB (54k live rows
--      of 382k). Built first with CREATE INDEX CONCURRENTLY via execute_sql; the statement below is a no-op there
--      and replays it on a fresh database.
--   2. get_team_squeeze's All Day floor = per-edition min(price_usd) over the view's EXACT predicate (collection,
--      completed_at IS NULL, price_usd > 0, unexpired, not in allday_listings_sold_after_listing). The view's
--      floor_ask is the first row of ORDER BY price_usd, listed_at DESC, i.e. min(price_usd) of that same set.
--      Proved over the population before shipping: 6,190 All Day editions, 4,741 priced both ways, 0 mismatches.
--      The view is unchanged and keeps its other readers.
--   Measured after (same query, same team): 7,342 -> 2,825 buffers; floor leg 6,055 -> 1,546 (index-only).
--   The per-edition cost scales with team size: the largest team (New England, 241 editions) stays ~2.4k,
--   under the view's flat ~6k.
--   Base: live prosrc md5 e538f89632416329a370e7d50fddf4ed (asserted below). Top Shot arm unchanged.
--
-- anon-exec: unchanged (false before and after) — CREATE OR REPLACE keeps the existing grants; no new function.
-- Verified after apply (6:13 AM PT): new prosrc md5 b7f460d67572fed2e1a1567c5a4d72a2; get_team_squeeze(allday, s, 50)
--   byte-identical (md5 of the jsonb) before/after for miami-dolphins, new-england-patriots, los-angeles-rams,
--   baltimore-ravens, new-orleans-saints, san-diego-chargers (50 rows each).
-- REVERT: re-apply the body from 20261027040640_audit_20261026_allday_team_squeeze.sql (or this file's splice
--   reversed), then DROP INDEX CONCURRENTLY IF EXISTS public.idx_cl_v2_edition_active_price;

SET lock_timeout = '10s';

CREATE INDEX IF NOT EXISTS idx_cl_v2_edition_active_price
  ON public.cached_listings_v2 (edition_id, price_usd)
  INCLUDE (collection_id, expiry_at, listing_resource_id, source)
  WHERE completed_at IS NULL AND edition_id IS NOT NULL;

DO $mig$
DECLARE
  v_def  text;
  v_old  constant text := '      LEFT JOIN allday_edition_floor_ask fa ON fa.edition_id = e.id
';
  v_new  constant text := '      -- 2026-12-18: per-edition floor over allday_edition_floor_ask''s exact predicate (min price = its DISTINCT ON
      -- first row); the view sorted every live All Day listing per call. idx_cl_v2_edition_active_price.
      LEFT JOIN LATERAL (
        SELECT min(cl.price_usd) AS floor_ask
        FROM cached_listings_v2 cl
        WHERE cl.edition_id = e.id
          AND cl.collection_id = v_allday_uuid
          AND cl.completed_at IS NULL
          AND cl.price_usd > 0::numeric
          AND (cl.expiry_at IS NULL OR cl.expiry_at > now())
          AND NOT EXISTS (SELECT 1 FROM allday_listings_sold_after_listing g
                          WHERE g.listing_resource_id = cl.listing_resource_id AND g.source = cl.source)
      ) fa ON true
';
BEGIN
  IF (SELECT md5(prosrc) FROM pg_proc WHERE oid = 'public.get_team_squeeze(uuid,text,integer)'::regprocedure)
       <> 'e538f89632416329a370e7d50fddf4ed' THEN
    RAISE EXCEPTION 'get_team_squeeze is not the body this migration was written against: re-read prosrc';
  END IF;
  v_def := pg_get_functiondef('public.get_team_squeeze(uuid,text,integer)'::regprocedure);
  IF (length(v_def) - length(replace(v_def, v_old, ''))) / length(v_old) <> 1 THEN
    RAISE EXCEPTION 'floor-ask join anchor not found exactly once';
  END IF;
  EXECUTE replace(v_def, v_old, v_new);
  IF (SELECT prosrc FROM pg_proc WHERE oid = 'public.get_team_squeeze(uuid,text,integer)'::regprocedure)
       LIKE '%allday_edition_floor_ask fa ON%' THEN
    RAISE EXCEPTION 'splice did not land';
  END IF;
END
$mig$;
