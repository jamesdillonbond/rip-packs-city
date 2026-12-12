-- audit_20261211_panini_set_completers_index_only
-- 2026-12-11 ~4:45 PM PT (Cowork cloud). refresh_panini_set_completers() (20261212002349) read panini_card_serials
-- with a heap scan (9.2 GB) under IO contention; the first fill (job 998, 4:33 PM PT) was still running at 5 min.
-- WHAT: the (owner, edition) pairs now come from an index-only scan of idx_panini_serials_owner_lower_cover
-- (1.2 GB, heap ~99.8 % all-visible), and the temp tables are ANALYZEd before the join. Output is unchanged.
-- anon-exec: unchanged (refresh_panini_set_completers) — CREATE OR REPLACE of an existing fn; ACL preserved (revoked from anon / authenticated in 20261212002349, verified has_function_privilege('anon', …) = false).
-- Revert: re-apply the function body from 20261212002349.

CREATE OR REPLACE FUNCTION public.refresh_panini_set_completers()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_start timestamptz := clock_timestamp();
  v_sets  integer;
  v_holds bigint;
BEGIN
  SET LOCAL work_mem = '256MB';

  CREATE TEMP TABLE _psc_cards ON COMMIT DROP AS
    SELECT e.external_id, e.product_set_id, e.set_name, e.player_name
      FROM panini_editions e
     WHERE e.product_set_id IS NOT NULL AND e.set_name IS NOT NULL AND e.player_name IS NOT NULL;

  CREATE TEMP TABLE _psc_size ON COMMIT DROP AS
    SELECT c.product_set_id, c.set_name, count(DISTINCT c.player_name)::int AS cards, min(c.external_id) AS any_ext
      FROM _psc_cards c
     GROUP BY 1, 2
    HAVING count(DISTINCT c.player_name) >= 5;

  -- (owner, edition) pairs from the owner index alone: idx_panini_serials_owner_lower_cover carries owner,
  -- edition_external_id and serial_state for every owner <> '' row (1.2 GB) and the heap is ~all-visible, so an
  -- index-only scan reads ~1/7 of a heap scan (9.2 GB, measured 12-11). The planner prefers the seq scan on its
  -- own (the first fill was still reading the heap at 5 min of a 600 s budget), so seq and bitmap scans are off here.
  SET LOCAL enable_seqscan = off;
  SET LOCAL enable_bitmapscan = off;
  CREATE TEMP TABLE _psc_pairs ON COMMIT DROP AS
    SELECT DISTINCT s.owner, s.edition_external_id
      FROM panini_card_serials s
     WHERE s.owner <> '' AND s.serial_state IS DISTINCT FROM 'BURNT';
  SET LOCAL enable_seqscan = on;
  SET LOCAL enable_bitmapscan = on;
  ANALYZE _psc_pairs;
  ANALYZE _psc_cards;

  -- One row per (owner, set, player) held. Burnt serials and blank owners never count.
  CREATE TEMP TABLE _psc_own ON COMMIT DROP AS
    SELECT h.product_set_id, h.set_name, h.owner, count(*)::int AS owned
      FROM (
        SELECT DISTINCT p.owner, c.product_set_id, c.set_name, c.player_name
          FROM _psc_pairs p
          JOIN _psc_cards c ON c.external_id = p.edition_external_id
      ) h
     GROUP BY 1, 2, 3;
  GET DIAGNOSTICS v_holds = ROW_COUNT;

  CREATE TEMP TABLE _psc_out ON COMMIT DROP AS
    WITH ranked AS (
      SELECT o.*, row_number() OVER (PARTITION BY o.product_set_id, o.set_name ORDER BY o.owned DESC, lower(o.owner)) AS rn
        FROM _psc_own o
    )
    SELECT z.product_set_id, z.set_name, z.any_ext, z.cards,
           count(r.owner)::int                                              AS holders,
           (count(r.owner) FILTER (WHERE r.owned >= z.cards))::int          AS completers,
           (count(r.owner) FILTER (WHERE r.owned = z.cards - 1))::int       AS one_away,
           coalesce(jsonb_agg(jsonb_build_object('owner', r.owner, 'owned', r.owned) ORDER BY r.rn)
                      FILTER (WHERE r.rn <= 10), '[]'::jsonb)               AS leaders
      FROM _psc_size z
      JOIN ranked r ON r.product_set_id = z.product_set_id AND r.set_name = z.set_name
     GROUP BY z.product_set_id, z.set_name, z.any_ext, z.cards;

  DELETE FROM panini_set_completers;
  INSERT INTO panini_set_completers
    (product_set_id, set_name, set_slug, product_name, sport, cards, holders, completers, one_away, leaders, computed_at)
  SELECT o.product_set_id, o.set_name, panini_edition_set_slug(o.any_ext), p.name,
         coalesce(r.sport, initcap(p.last_grid_sport)), o.cards, o.holders, o.completers, o.one_away, o.leaders, v_start
    FROM _psc_out o
    LEFT JOIN panini_products p ON p.set_id = o.product_set_id
    LEFT JOIN LATERAL (
      SELECT pr.sport FROM panini_product_rollup pr WHERE o.product_set_id = ANY (pr.product_set_ids) LIMIT 1
    ) r ON true;
  GET DIAGNOSTICS v_sets = ROW_COUNT;

  RETURN jsonb_build_object('sets', v_sets, 'owner_set_rows', v_holds,
                            'seconds', round(extract(epoch FROM clock_timestamp() - v_start)::numeric, 1));
END;
$function$;
