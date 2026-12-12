-- 2026-12-11 (Cowork cloud; Trevor: "keep pushing … features from other collections we have yet to bring over")
-- Panini Set Completers — the Panini twin of /insights/set-completers (Top Shot).
--
-- A Panini set page is one (product, set name) pair, and the set name already carries the parallel
-- ("Phenomenon Prizms Orange"), so a card in a set is one PLAYER in it. A collector completes the set
-- by holding at least one card of every player in it. Owners come from panini_card_serials (every
-- serial Panini's own serial pages list, by username) — the same census the Top Fans tables use.
-- Counts are a floor: a serial the walk has not read cannot add to a holder's count.
--
-- Precomputed once a day by cron_heavy (the serial scan alone runs ~3 min, like rpc-entity-top-fans-panini).

CREATE TABLE IF NOT EXISTS public.panini_set_completers (
  product_set_id integer     NOT NULL,
  set_name       text        NOT NULL,
  set_slug       text,
  product_name   text,
  sport          text,
  cards          integer     NOT NULL,
  holders        integer     NOT NULL,
  completers     integer     NOT NULL,
  one_away       integer     NOT NULL,
  leaders        jsonb       NOT NULL DEFAULT '[]'::jsonb,
  computed_at    timestamptz NOT NULL,
  PRIMARY KEY (product_set_id, set_name)
);

COMMENT ON TABLE public.panini_set_completers IS
  'Panini Set Completers (2026-12-11): per (product, set name) — cards = distinct players; holders = usernames holding 1+; completers = holding every player; one_away = missing exactly one; leaders = top 10 {owner, owned}. Floor counts from panini_card_serials. Written only by refresh_panini_set_completers().';

ALTER TABLE public.panini_set_completers ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS panini_set_completers_read ON public.panini_set_completers;
CREATE POLICY panini_set_completers_read ON public.panini_set_completers FOR SELECT TO anon, authenticated USING (true);
REVOKE ALL ON public.panini_set_completers FROM anon, authenticated;
GRANT SELECT ON public.panini_set_completers TO anon, authenticated;

CREATE INDEX IF NOT EXISTS panini_set_completers_rank_idx
  ON public.panini_set_completers (completers DESC, one_away DESC, holders DESC);
CREATE INDEX IF NOT EXISTS panini_set_completers_product_idx
  ON public.panini_set_completers (product_set_id);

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

  -- One row per (owner, set, player) held. Burnt serials and blank owners never count.
  CREATE TEMP TABLE _psc_own ON COMMIT DROP AS
    SELECT h.product_set_id, h.set_name, h.owner, count(*)::int AS owned
      FROM (
        SELECT DISTINCT s.owner, c.product_set_id, c.set_name, c.player_name
          FROM panini_card_serials s
          JOIN _psc_cards c ON c.external_id = s.edition_external_id
         WHERE s.owner <> '' AND s.serial_state IS DISTINCT FROM 'BURNT'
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

-- anon-exec: revoked (refresh_panini_set_completers) — new SECURITY DEFINER writer; REVOKE FROM PUBLIC, anon, authenticated below; only cron_heavy and service_role may run it.
REVOKE EXECUTE ON FUNCTION public.refresh_panini_set_completers() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.refresh_panini_set_completers() TO cron_heavy, service_role;

COMMENT ON FUNCTION public.refresh_panini_set_completers() IS
  'Rebuilds panini_set_completers (2026-12-11). Daily pg_cron rpc-panini-set-completers as cron_heavy. Revert: SELECT cron.unschedule(''rpc-panini-set-completers''); DROP FUNCTION public.refresh_panini_set_completers(); DROP TABLE public.panini_set_completers;';
