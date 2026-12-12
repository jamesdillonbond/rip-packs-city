-- audit_20261211_topshot_set_completers_series
--
-- Same session, follow-up to 20261212024248. The set page reads completion by SET NAME, and Top Shot reuses names
-- across series ("Metallic Gold LE", "Signature Series" 241 and 260), so a page can match several on-chain sets: each
-- row now carries its series so the page can label it. Also, within a tie on Moments owned, collectors with a Top Shot
-- username are listed before bare addresses (a tie among 300 completers was otherwise ordered by address).
-- anon-exec: unchanged (refresh_topshot_set_completers) — CREATE OR REPLACE of an existing fn; ACL preserved, verified anon=false 2026-12-11.
-- Revert: ALTER TABLE public.topshot_set_completers DROP COLUMN series; re-apply the function body from 20261212024248.
SET LOCAL lock_timeout = '3s';
ALTER TABLE public.topshot_set_completers ADD COLUMN series smallint;

CREATE OR REPLACE FUNCTION public.refresh_topshot_set_completers()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $fn$
DECLARE
  v_run timestamptz := clock_timestamp();
  v_n integer;
BEGIN
  WITH base AS MATERIALIZED (
    SELECT e.set_id_onchain AS sid, e.set_name, e.series, e.external_id::text AS x
    FROM public.editions e
    WHERE e.collection_id = '95f28a17-224a-4025-96ad-adf8a4c63bfd'::uuid
      AND e.external_id ~ '^[0-9]+:[0-9]+$'
      AND e.set_id_onchain IS NOT NULL
  ), per_set AS MATERIALIZED (
    SELECT b.sid, min(b.set_name) AS set_name, min(b.series)::smallint AS series, count(*)::int AS plays,
           count(c.edition_external_id)::int AS with_row,
           sum(c.census_rows)::numeric / nullif(sum(c.circulation), 0) AS walked
    FROM base b
    LEFT JOIN public.topshot_edition_concentration c ON c.edition_external_id = b.x
    GROUP BY b.sid
  ), eligible AS MATERIALIZED (
    SELECT p.sid, p.set_name, p.series, p.plays, least(p.walked, 1)::numeric(5,3) AS walked
    FROM per_set p
    WHERE p.plays >= 5 AND p.with_row = p.plays AND p.walked >= 0.90
  ), own AS MATERIALIZED (
    SELECT b.sid, public.resolve_canonical_owner(o.owner_address) AS w, o.edition_external_id AS x
    FROM public.topshot_ownership o
    JOIN base b ON b.x = o.edition_external_id
    JOIN eligible g ON g.sid = b.sid
    WHERE o.walk_missed_at IS NULL
  ), held AS MATERIALIZED (
    SELECT o.sid, o.w, count(DISTINCT o.x)::int AS owned
    FROM own o
    WHERE o.w IS NOT NULL
      AND NOT EXISTS (SELECT 1 FROM public.flowty_excluded_addresses fx WHERE fx.address = o.w)
    GROUP BY o.sid, o.w
  ), ranked AS (
    SELECT h.*, row_number() OVER (PARTITION BY h.sid ORDER BY h.owned DESC,
             (SELECT u.username FROM public.wallet_usernames u WHERE u.wallet_addr = h.w AND u.username IS NOT NULL LIMIT 1) IS NULL,
             h.w) AS rk
    FROM held h
  )
  INSERT INTO public.topshot_set_completers (set_id_onchain, set_name, series, plays, completers, one_away, holders, walked_share, leaders, computed_at)
  SELECT g.sid, g.set_name, g.series, g.plays,
         count(r.*) FILTER (WHERE r.owned >= g.plays)::int,
         count(r.*) FILTER (WHERE r.owned = g.plays - 1)::int,
         count(r.*)::int,
         g.walked,
         COALESCE(jsonb_agg(jsonb_build_object('owner', r.w, 'owned', r.owned,
                    'username', (SELECT u.username FROM public.wallet_usernames u WHERE u.wallet_addr = r.w AND u.username IS NOT NULL LIMIT 1))
                  ORDER BY r.rk) FILTER (WHERE r.rk <= 10), '[]'::jsonb),
         v_run
  FROM eligible g
  LEFT JOIN ranked r ON r.sid = g.sid
  GROUP BY g.sid, g.set_name, g.series, g.plays, g.walked
  ON CONFLICT (set_id_onchain) DO UPDATE
    SET set_name = EXCLUDED.set_name, series = EXCLUDED.series, plays = EXCLUDED.plays, completers = EXCLUDED.completers,
        one_away = EXCLUDED.one_away, holders = EXCLUDED.holders, walked_share = EXCLUDED.walked_share,
        leaders = EXCLUDED.leaders, computed_at = EXCLUDED.computed_at;
  -- Write first, then retire only what this run did not write (R123 ordering).
  DELETE FROM public.topshot_set_completers WHERE computed_at < v_run;
  SELECT count(*)::int INTO v_n FROM public.topshot_set_completers;
  RETURN v_n;
END;
$fn$;

SELECT public.refresh_topshot_set_completers();
