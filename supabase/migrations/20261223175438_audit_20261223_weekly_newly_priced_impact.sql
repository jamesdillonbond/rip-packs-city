-- audit_20261223_weekly_newly_priced_impact — 2026-12-23 ~10 AM PT (Cowork cloud; Trevor 9:03 AM PT: "Keep going and
-- make sure nothing is left unresolved from this thread"; decided under the standing delegation, see REVERT).
--
-- WHY. The 12-21 weekly portfolio email told a collector "+61.2 % this week". $3,110.80 of his +$3,128.85 was one
-- 1-of-1 whose edition had NO price until 12-15 (fmv_snapshots: cold-tail NO_DATA rows on 12-07 and 12-14, then
-- ultimate-v1_tiercap from 12-15 10:35 PM PT). Nothing he held went up 61 %; our estimate started counting something.
-- Measured on the 12-23 comparison window (get_weekly_portfolio_movers(0,7), 70 members): 17 members hold 53 such
-- editions, $2,062.91 in all; for one member they are +$528.26 inside a +$311.56 week. The mirror case (a held
-- edition LOSING its price) was looked for in the same read: 0 of 201,645 held editions, so it is not built.
-- get_weekly_repricing_impact (20261122221721) already separates our price CORRECTIONS the same way.
--
-- WHAT.
--   1. idx_fmv_snapshots_unpriced_time: a partial index over the UNPRICED price records only (fmv_usd IS NULL;
--      2,281 rows in the last 8 days of ~4.4M), by time. Without it the reader had to probe every edition a member
--      holds: 7.3 s warm / 13 s first call and 183,962 blocks for the largest member, 110 s for the 70 together.
--   2. get_weekly_newly_priced_impact(owner_key, prior_date, latest_date) -> {usd, editions, moments}: over the
--      member's saved wallets, the value now carried by held moments on editions that (a) have an UNPRICED record as
--      their NEWEST price record in the 8 days before the prior snapshot row was written (the unpriced sweep writes
--      weekly) and (b) have a PRICED record after it and at or before the latest snapshot row: the same window the
--      weekly delta measures. Collection-scoped join (#142).
--      THREE STATES: counted on a positive record at both ends; no record in those 8 days = unknown = NOT counted;
--      NULL when either snapshot row is missing (the caller must not send a bare delta then).
--      Approximation, stated in the email copy ("about"): the price record is per edition, the wallet value per
--      moment, and a wallet's cached value can trail the price record by a refresh.
--
-- PROVED on production before this apply (the slow form, self-aborting): the 12-21 case answers
-- {"usd": 3110.80, "editions": 1, "moments": 1}; all 70 members: 17 with a part, 53 editions, $2,062.91.
-- AFTER the apply the fast form gives the same answers (3110.80 / 1 for the 12-21 case; 17 members, 53 editions,
-- $2,062.91) at 46,467 blocks and 134 ms warm for the largest member (was 183,962 and 7.3 s); 70 members in 4.3 s
-- warm. COLD, the first call of a run reads the week's unpriced records from disk: 11.5 s once, 48 s for the 70.
-- The service role allows 30 s; the loader retries once on an error.
--
-- anon-exec: REVOKED (get_weekly_newly_priced_impact) — reads a member's saved wallets by owner key; service_role only
-- (the weekly-digest route).
-- REVERT: DROP FUNCTION public.get_weekly_newly_priced_impact(text, date, date);
--         DROP INDEX public.idx_fmv_snapshots_unpriced_time;
--         and revert the weekly-digest commit that reads it (the email then prints the bare change again).
--   Trevor: this was his open question ("should a first price read as a weekly gain?"). The answer shipped is the
--   one the email already gives for our price corrections: state the part, and drop the % from the subject when the
--   part is at least half of the move. Overrule by reverting the commit.

SET LOCAL lock_timeout = '20s';

CREATE INDEX IF NOT EXISTS idx_fmv_snapshots_unpriced_time
  ON public.fmv_snapshots (computed_at, edition_id)
  WHERE fmv_usd IS NULL;

CREATE OR REPLACE FUNCTION public.get_weekly_newly_priced_impact(p_owner_key text, p_prior_date date, p_latest_date date)
RETURNS jsonb
LANGUAGE sql
STABLE
SET search_path TO 'public', 'pg_temp'
AS $function$
  WITH win AS (
    SELECT
      (SELECT created_at FROM public.portfolio_snapshots WHERE owner_key = p_owner_key AND snapshot_date = p_prior_date) AS t0,
      (SELECT created_at FROM public.portfolio_snapshots WHERE owner_key = p_owner_key AND snapshot_date = p_latest_date) AS t1
  ),
  wallets AS (
    SELECT array_agg(DISTINCT sw.wallet_addr) AS a
    FROM public.saved_wallets sw
    WHERE sw.user_id::text = p_owner_key
  ),
  cand AS (
    -- editions with an UNPRICED price record in the 8 days before the week began (the unpriced sweep writes
    -- weekly). A few thousand rows, read through idx_fmv_snapshots_unpriced_time; never the member's holdings.
    SELECT DISTINCT fs.edition_id
    FROM public.fmv_snapshots fs
    CROSS JOIN win
    WHERE fs.fmv_usd IS NULL
      AND fs.computed_at <= win.t0
      AND fs.computed_at >  win.t0 - interval '8 days'
  ),
  newly AS (
    SELECT e.collection_id, e.external_id
    FROM cand c
    JOIN public.editions e ON e.id = c.edition_id
    CROSS JOIN win
    -- the edition's NEWEST record at the start of the week must be the unpriced one …
    JOIN LATERAL (
      SELECT fs.fmv_usd
      FROM public.fmv_snapshots fs
      WHERE fs.edition_id = c.edition_id
        AND fs.computed_at <= win.t0
        AND fs.computed_at >  win.t0 - interval '8 days'
      ORDER BY fs.computed_at DESC
      LIMIT 1
    ) at_start ON true
    WHERE at_start.fmv_usd IS NULL
      AND e.external_id IS NOT NULL
      -- … and a price must have ARRIVED inside the week
      AND EXISTS (
        SELECT 1 FROM public.fmv_snapshots f2
        WHERE f2.edition_id = c.edition_id
          AND f2.computed_at >  win.t0
          AND f2.computed_at <= win.t1
          AND f2.fmv_usd > 0)
  ),
  hit AS (
    -- what the member holds of those editions now, at the value the estimate carries (collection-scoped:
    -- an edition_key is unique only within a collection, #142)
    SELECT n.collection_id, n.external_id, count(*) AS moments, sum(wmc.fmv_usd) AS usd
    FROM newly n
    JOIN public.wallet_moments_cache wmc
      ON wmc.collection_id = n.collection_id AND wmc.edition_key = n.external_id
    WHERE wmc.wallet_address = ANY ((SELECT a FROM wallets)::text[])
      AND wmc.fmv_usd IS NOT NULL AND wmc.fmv_usd > 0
    GROUP BY n.collection_id, n.external_id
  )
  SELECT CASE WHEN (SELECT t0 FROM win) IS NULL OR (SELECT t1 FROM win) IS NULL THEN NULL
    ELSE jsonb_build_object(
      'usd',      round(COALESCE((SELECT sum(usd) FROM hit), 0), 2),
      'editions', (SELECT count(*) FROM hit),
      'moments',  COALESCE((SELECT sum(moments) FROM hit), 0))
  END
$function$;

REVOKE ALL ON FUNCTION public.get_weekly_newly_priced_impact(text, date, date) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_weekly_newly_priced_impact(text, date, date) TO service_role;
