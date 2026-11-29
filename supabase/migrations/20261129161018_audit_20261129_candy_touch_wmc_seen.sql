-- audit_20261129_candy_touch_wmc_seen
--
-- 2026-11-29 (PT, morning; Claude Code cloud, autonomous pass). Found by the 11-28 DB-fix checks:
-- candy-wmc-fmv-resync's targeted pass filled ~26,000 NULL-priced Candy rows per run from 4:18 AM PT
-- (it had filled tens all day 11-28). Cause, read from both writers' source:
--   * the Candy collections census writes holdings INSERT-ONLY (upsert ignoreDuplicates), so a card it
--     sees on every lap never has its last_seen_at advanced;
--   * prune_stale_wmc (job 199, Sundays 2:20 AM PT) deletes non-saved wallets' rows unseen for 14 days.
-- So 14 days after the mid-November Candy load, the 11-29 prune deleted still-held Candy cards
-- (1,284,252 rows, 14,022 wallets, all collections) and the census re-inserted the Candy ones with
-- no FMV (30k+/hour from 2 AM; the 2-hourly fill re-priced them ~2 h later). Same class as #227
-- (11-02: "a skip-cached walk does not refresh last_seen_at"), which exempted SAVED wallets only.
--
-- FIX (this function + the census calling it): the census marks the cards it SEES as seen. Only rows
-- more than 3 days stale are touched, so each row is written at most every ~3 days (not every lap),
-- and a SOLD card's old-owner row — which the census no longer sees — still ages out and is pruned.
-- FOR UPDATE SKIP LOCKED: a touch never waits on another wallet_moments_cache writer, so it cannot be
-- one side of the wmc deadlock class (11-29 2:20 AM log). Skipping is safe here, unlike the declined
-- refresh_wmc_fmv_changed case: a touch records nothing else, and the next lap (hours, against a
-- 14-day window) catches any skipped row.
--
-- REVERT: DROP FUNCTION public.candy_touch_wmc_seen(text[], text[]);  (and revert the census code)
CREATE OR REPLACE FUNCTION public.candy_touch_wmc_seen(p_wallets text[], p_moments text[])
RETURNS integer
LANGUAGE sql
SET search_path TO 'public', 'pg_temp'
AS $function$
  WITH want AS (
    SELECT DISTINCT u.wallet_address, u.moment_id
      FROM unnest(p_wallets, p_moments) AS u(wallet_address, moment_id)
  ), lk AS (
    SELECT w.wallet_address, w.collection_id, w.moment_id
      FROM public.wallet_moments_cache w
      JOIN want ON want.wallet_address = w.wallet_address AND want.moment_id = w.moment_id
     WHERE w.collection_id = '209ade70-32c5-4470-bc7c-4793d660f713'::uuid
       AND w.last_seen_at < now() - interval '3 days'
     ORDER BY w.wallet_address, w.moment_id
       FOR UPDATE OF w SKIP LOCKED
  ), upd AS (
    UPDATE public.wallet_moments_cache w
       SET last_seen_at = now()
      FROM lk
     WHERE w.wallet_address = lk.wallet_address AND w.collection_id = lk.collection_id AND w.moment_id = lk.moment_id
    RETURNING 1
  )
  SELECT count(*)::integer FROM upd;
$function$;
-- anon-exec: revoked (candy_touch_wmc_seen) — a wallet_moments_cache writer; the census calls it with the service-role client.
REVOKE ALL ON FUNCTION public.candy_touch_wmc_seen(text[], text[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.candy_touch_wmc_seen(text[], text[]) TO service_role;
