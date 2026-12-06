-- audit_20261206_pinnacle_release_book_reader_and_set_checklist
--
-- Cowork cloud, written and applied 2026-12-06 ~11:59 AM PT (attended; Trevor: "do all you can. Don't leave anything
-- unresolved"). Two readers, no table change.
--
--   1. get_pinnacle_release_book(timestamptz): Disney Pinnacle's release book (pinnacle_releases, written
--      by the pinnacle-releases lane) for releases whose sale closes after p_since, each with the number
--      of pins in its capsule odds table (0 = not a capsule sale). The drops calendar builds its capsule
--      price / open / close from it (lib/insights/manual-drops.ts releaseBookCorrections), so a capsule
--      sale is dated the first time the lane reads it and no longer waits for a hand entry.
--   2. get_pinnacle_checklist(text, text, text): a third kind, 'set' (the set's full name). The set page
--      mounts the wallet checklist with it, grouped by finish: which designs a wallet still needs in each
--      finish and what they cost (Gingerbread Vol.1 rewards one finish locked by 1/5/2027). The character
--      and franchise arms are unchanged; body copied literally from 20261123214500 plus the one arm.
--
-- anon-exec: revoked (get_pinnacle_release_book) — new function, service_role only.
-- anon-exec: unchanged (get_pinnacle_checklist) — CREATE OR REPLACE of an existing fn; ACL preserved, verified has_function_privilege anon=false, authenticated=false, service_role=true (read 12-06 ~11:58 AM PT).
--
-- REVERT: DROP FUNCTION public.get_pinnacle_release_book(timestamptz); re-apply the
--   get_pinnacle_checklist block from 20261123214500.

DO $guard$
DECLARE v_md5 text;
BEGIN
  SELECT md5(trim(regexp_replace(prosrc, '\s+', ' ', 'g'))) INTO v_md5
    FROM pg_proc WHERE oid = 'public.get_pinnacle_checklist(text,text,text)'::regprocedure;
  IF v_md5 IS DISTINCT FROM 'fceadaa2538a142b0c3c860ad080bde5' AND v_md5 IS DISTINCT FROM '2f18b38bd4299f69e2940dea2e7b7226' THEN
    RAISE EXCEPTION 'get_pinnacle_checklist is not the body this was written against (md5 %); re-read it before replacing', v_md5;
  END IF;
END $guard$;

CREATE OR REPLACE FUNCTION public.get_pinnacle_release_book(p_since timestamptz DEFAULT NULL)
RETURNS TABLE (
  release_id uuid,
  title text,
  set_key text,
  price_usd numeric,
  purchase_start timestamptz,
  purchase_end timestamptz,
  dist_ids text[],
  total_purchase_count bigint,
  last_seen_at timestamptz,
  capsule_pins integer
)
LANGUAGE sql
STABLE
SET search_path = public
AS $fn$
  SELECT r.release_id, r.title, r.set_key, r.price_usd, r.purchase_start, r.purchase_end, r.dist_ids,
         r.total_purchase_count, r.last_seen_at,
         (SELECT count(*)::integer FROM public.pinnacle_release_capsule_odds o WHERE o.release_id = r.release_id) AS capsule_pins
  FROM public.pinnacle_releases r
  WHERE p_since IS NULL OR r.purchase_end IS NULL OR r.purchase_end >= p_since
  ORDER BY r.purchase_start DESC NULLS LAST, r.release_id
  LIMIT 500;
$fn$;

REVOKE EXECUTE ON FUNCTION public.get_pinnacle_release_book(timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_pinnacle_release_book(timestamptz) TO service_role;

CREATE OR REPLACE FUNCTION public.get_pinnacle_checklist(p_kind text, p_name text, p_wallet text DEFAULT NULL)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO 'public', 'pg_temp'
AS $function$
  WITH r AS (
    SELECT pc.render_id, pc.character_name, btrim(pc.set_name) AS set_name, pc.series_name, pc.edition_type,
           pc.variant, pc.parallel_type, pc.printing, pc.total_minted, pc.is_chaser, pc.thumbnail_url,
           CASE WHEN pc.fmv_usd > 0 THEN pc.fmv_usd END   AS fmv_usd,
           CASE WHEN pc.floor_ask > 0 THEN pc.floor_ask END AS floor_ask_usd
      FROM public.pinnacle_catalog pc
     WHERE (p_kind = 'character'
            AND (EXISTS (SELECT 1 FROM unnest(pc.characters) c WHERE lower(btrim(c)) = lower(btrim(p_name)))
                 OR (cardinality(pc.characters) > 1
                     AND lower(btrim(p_name)) IN (lower(array_to_string(pc.characters, ' & ')),
                                                  lower(array_to_string(pc.characters, ' '))))))
        OR (p_kind = 'franchise'
            -- franchise slugs and page names drop ™/®/© (CLAUDE.md "Disney Pinnacle grain").
            AND EXISTS (SELECT 1 FROM unnest(pc.franchises) f
                         WHERE lower(btrim(regexp_replace(f, '[™®©]', '', 'g'))) = lower(btrim(regexp_replace(p_name, '[™®©]', '', 'g')))))
        -- 2026-12-06: a SET, by its full name ("<Studio> • <Set>") — the set page's checklist, and
        -- the "one of every design in a finish" tracker for a capsule release.
        OR (p_kind = 'set' AND lower(btrim(pc.set_name)) = lower(btrim(p_name)))
  ), priced AS (
    SELECT r.*,
           CASE WHEN floor_ask_usd IS NOT NULL AND fmv_usd IS NOT NULL AND floor_ask_usd <= fmv_usd * 3 THEN floor_ask_usd
                WHEN fmv_usd IS NOT NULL THEN fmv_usd
                WHEN floor_ask_usd IS NOT NULL THEN floor_ask_usd END AS cost_usd,
           CASE WHEN floor_ask_usd IS NOT NULL AND fmv_usd IS NOT NULL AND floor_ask_usd <= fmv_usd * 3 THEN 'ask'
                WHEN fmv_usd IS NOT NULL THEN 'fmv'
                WHEN floor_ask_usd IS NOT NULL THEN 'ask_no_fmv' END AS cost_source
      FROM r
  ), owned AS (
    SELECT w.render_id, count(*)::int AS copies
      FROM public.wallet_moments_cache w
     WHERE p_wallet IS NOT NULL
       AND w.collection_id = '7dd9dd11-e8b6-45c4-ac99-71331f959714'::uuid
       AND w.wallet_address = p_wallet
       AND w.render_id IN (SELECT render_id FROM r)
     GROUP BY w.render_id
  ), rows AS (
    SELECT p.*,
           CASE WHEN p_wallet IS NULL THEN NULL ELSE COALESCE(o.copies, 0) END AS owned_count
      FROM priced p LEFT JOIN owned o ON o.render_id = p.render_id
  ), need AS (
    -- With a wallet: the pins it is missing. Without one: the whole character at today's prices.
    SELECT * FROM rows WHERE p_wallet IS NULL OR owned_count = 0
  )
  SELECT CASE WHEN NOT EXISTS (SELECT 1 FROM r) THEN NULL ELSE jsonb_build_object(
    'kind', p_kind,
    'character', p_name,
    'wallet', p_wallet,
    'wallet_cached', CASE WHEN p_wallet IS NULL THEN NULL ELSE EXISTS (
        SELECT 1 FROM public.wallet_moments_cache w
         WHERE w.collection_id = '7dd9dd11-e8b6-45c4-ac99-71331f959714'::uuid AND w.wallet_address = p_wallet) END,
    'total', (SELECT count(*) FROM r),
    'owned', CASE WHEN p_wallet IS NULL THEN NULL ELSE (SELECT count(*) FROM rows WHERE owned_count > 0) END,
    'missing', CASE WHEN p_wallet IS NULL THEN NULL ELSE (SELECT count(*) FROM need) END,
    'cost_at_ask_usd',        round(COALESCE((SELECT sum(cost_usd) FROM need WHERE cost_source = 'ask'), 0), 2),
    'priced_at_ask',          (SELECT count(*) FROM need WHERE cost_source = 'ask'),
    'cost_at_fmv_usd',        round(COALESCE((SELECT sum(cost_usd) FROM need WHERE cost_source = 'fmv'), 0), 2),
    'priced_at_fmv',          (SELECT count(*) FROM need WHERE cost_source = 'fmv'),
    'cost_ask_no_fmv_usd',    round(COALESCE((SELECT sum(cost_usd) FROM need WHERE cost_source = 'ask_no_fmv'), 0), 2),
    'priced_ask_no_fmv',      (SELECT count(*) FROM need WHERE cost_source = 'ask_no_fmv'),
    'unpriced',               (SELECT count(*) FROM need WHERE cost_source IS NULL),
    'pins', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
               'render_id', x.render_id, 'name', x.character_name, 'set_name', x.set_name,
               'series_name', x.series_name, 'edition_type', x.edition_type, 'variant', x.variant,
               'parallel_type', x.parallel_type, 'printing', x.printing, 'total_minted', x.total_minted,
               'is_chaser', x.is_chaser, 'thumbnail_url', x.thumbnail_url,
               'fmv_usd', x.fmv_usd, 'floor_ask_usd', x.floor_ask_usd,
               'cost_usd', x.cost_usd, 'cost_source', x.cost_source, 'owned_count', x.owned_count)
             ORDER BY x.set_name NULLS LAST, x.edition_type NULLS LAST, x.variant NULLS LAST, x.render_id)
        FROM rows x), '[]'::jsonb)
  ) END
$function$;
