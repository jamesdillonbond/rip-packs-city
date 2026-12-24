-- audit_20261224 — UFC Strike joins the Special Serial Owners board (sign-in only, like the other two collections).
--
-- The board read two materialized views fed by RPC's tracked wallets. UFC Strike's Moments on Aptos are all counted, so
-- its #1 and last-mint holders are read live from the census (2 index probes an edition). A listed Moment is its
-- seller's; UFC Strike's own two wallets are left out. No jersey tag: fighters have no number.
-- Top Shot and All Day answer exactly as before.
--
-- anon-exec: unchanged (get_special_serial_owners_board) — CREATE OR REPLACE of an existing fn; ACL preserved, verified anon=false.
SET LOCAL lock_timeout = '3s';

CREATE VIEW public.ufc_special_serial_owners WITH (security_invoker = on) AS
  SELECT e.id AS edition_id, e.external_id AS edition_key, e.player_name, e.set_name, e.tier, e.series, NULL::text AS team_name,
         e.circulation_count, s.serial, s.tag, h.holder_address, NULL::text AS nft_id, h.moved_at AS holder_seen_at, f.fmv_usd AS edition_fmv
    FROM public.ufc_aptos_collections k
    JOIN public.editions e ON e.id = k.edition_id
    CROSS JOIN LATERAL (
      SELECT 1 AS serial, '#1'::text AS tag
      UNION ALL
      SELECT e.circulation_count, 'perfect' WHERE e.circulation_count > 1) s
    CROSS JOIN LATERAL (
      SELECT coalesce((SELECT '0x' || lpad(substr(l.seller, 3), 64, '0') FROM public.ufc_aptos_listings l
                        WHERE l.token_data_id = c.token_data_id AND l.listing_address = c.owner_address
                          AND l.seller LIKE '0x%' LIMIT 1), c.owner_address) AS holder_address,
             c.last_tx_at AS moved_at
        FROM public.ufc_aptos_census c
       WHERE c.aptos_collection_id = k.aptos_collection_id AND c.serial_number = s.serial
       LIMIT 1) h
    LEFT JOIN public.edition_fmv_current f ON f.edition_id = e.id
   WHERE h.holder_address NOT IN ('0x8a94446716e60160571b930bd1097b31c7788decbe4d375802bebfc79d928e7f',
                                  '0x80f686c7bba12a0fce839ff160cb69774715497288996b861528727ccd256cdb');
REVOKE ALL ON public.ufc_special_serial_owners FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.ufc_special_serial_owners TO service_role;

CREATE OR REPLACE FUNCTION public.get_special_serial_owners_board(p_tag text DEFAULT NULL::text, p_tier text DEFAULT NULL::text, p_player text DEFAULT NULL::text, p_holder text DEFAULT NULL::text, p_sort text DEFAULT 'fmv'::text, p_limit integer DEFAULT 100, p_offset integer DEFAULT 0, p_collection text DEFAULT 'nba-top-shot'::text)
 RETURNS TABLE(edition_id uuid, edition_key text, player_name text, set_name text, tier text, series smallint, team_name text, circulation_count integer, serial integer, tag text, holder_address text, nft_id text, holder_seen_at timestamp with time zone, edition_fmv numeric)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  WITH args AS (
    SELECT
      NULLIF(btrim(p_tag), '')                       AS f_tag,
      upper(NULLIF(btrim(p_tier), ''))               AS f_tier,
      NULLIF(btrim(p_player), '')                    AS f_player,
      lower(NULLIF(btrim(p_holder), ''))             AS f_holder,
      CASE WHEN lower(btrim(p_sort)) = 'recent' THEN 'recent' ELSE 'fmv' END AS f_sort,
      LEAST(GREATEST(COALESCE(p_limit, 100), 1), 200) AS f_limit,
      GREATEST(COALESCE(p_offset, 0), 0)             AS f_offset,
      CASE WHEN lower(btrim(p_collection)) IN ('nfl-all-day','nfl_all_day','allday')
           THEN 'allday'
           WHEN lower(btrim(p_collection)) IN ('ufc','ufc_strike') THEN 'ufc'
           ELSE 'topshot' END                        AS f_coll
  ),
  src AS (
    SELECT * FROM public.topshot_special_serial_owners_mv
      WHERE (SELECT f_coll FROM args) = 'topshot'
    UNION ALL
    SELECT * FROM public.allday_special_serial_owners_mv
      WHERE (SELECT f_coll FROM args) = 'allday'
    UNION ALL
    -- UFC Strike: read live from the Aptos census, where every #1 and last mint that migrated has a known holder
    SELECT u.edition_id, u.edition_key, u.player_name, u.set_name, u.tier, u.series, u.team_name, u.circulation_count,
           u.serial, u.tag, u.holder_address, u.nft_id, u.holder_seen_at, u.edition_fmv
      FROM public.ufc_special_serial_owners u
      WHERE (SELECT f_coll FROM args) = 'ufc'
  )
  SELECT
    o.edition_id,
    o.edition_key::text,
    o.player_name,
    o.set_name,
    o.tier::text,
    o.series,
    o.team_name,
    o.circulation_count,
    o.serial,
    o.tag,
    o.holder_address,
    o.nft_id,
    o.holder_seen_at,
    o.edition_fmv
  FROM src o, args a
  WHERE (a.f_tag    IS NULL OR o.tag = a.f_tag)
    AND (a.f_tier   IS NULL OR upper(o.tier::text) = a.f_tier)
    AND (a.f_player IS NULL OR o.player_name ILIKE '%' || a.f_player || '%')
    AND (a.f_holder IS NULL OR lower(o.holder_address) = a.f_holder)
  ORDER BY
    CASE WHEN a.f_sort = 'recent' THEN o.holder_seen_at END DESC NULLS LAST,
    CASE WHEN a.f_sort = 'fmv'    THEN o.edition_fmv     END DESC NULLS LAST,
    o.edition_fmv DESC NULLS LAST,
    o.edition_id,
    o.serial
  LIMIT (SELECT f_limit FROM args)
  OFFSET (SELECT f_offset FROM args);
$function$;
