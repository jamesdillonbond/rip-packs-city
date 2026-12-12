-- audit_20261211_topshot_set_completers
--
-- Trevor, 2026-12-11 6:39 PM PT: "Keep going" (Top Shot roadmap: features other collections have that Top Shot lacks).
-- Panini (20261212002349) and Candy (20261212020044) set pages got "Closest to Completing" today. Top Shot — where
-- set completion started — has only /insights/set-completers, which covers ten hardcoded 2025 rookie sets.
--
-- WHAT IS COUNTED
--   · A Top Shot SET is an on-chain set (editions.set_id_onchain); a SLOT is one BASE play in it (external_id
--     'set:play', parallels ignored) — Top Shot's own completion rule, the same one topshot_set_completers_mv uses.
--   · Ranked only where the ownership index can answer: ≥ 5 base plays, EVERY base play has a
--     topshot_edition_concentration row, and the walked share (Σ census_rows ÷ Σ circulation) ≥ 0.90. Measured
--     2026-12-11 ~6:55 PM PT: 29 of 290 sets qualify (mostly Series 8); the rest have no or partial census rows, so
--     a count there would be invented. The set grows as the ownership walk grows.
--   · Holders: topshot_ownership rows not marked walk_missed, collapsed to one collector per parent/child Dapper
--     account (resolve_canonical_owner), minus flowty_excluded_addresses (Dapper's pack-distribution and other system
--     accounts). Counts are FLOORS: a copy the walk has not read cannot add to a holder.
--
-- OBJECTS
--   · topshot_set_completers — one row per ranked set: plays, completers, one_away, holders, walked_share, leaders
--     (top 10 {owner, owned, username}), computed_at. Write first, then delete what this run did not write (R123).
--   · refresh_topshot_set_completers() — SECURITY DEFINER, no exception handler (a killed run writes nothing and the
--     stamp ages). Measured warm-ish 2026-12-11: 13.9 s, 486k buffers (11k read). Daily as cron_heavy at 3:29 AM PT.
--   · pg_cron rpc-topshot-set-completers '29 11 * * *', ONE statement, role cron_heavy.
--
-- Read by lib/topshot/set-completers.ts → "Closest to Completing" on Top Shot set pages.
--
-- Rollback:
--   SET LOCAL ROLE cron_heavy; SELECT cron.unschedule('rpc-topshot-set-completers'); RESET ROLE;
--   DROP FUNCTION public.refresh_topshot_set_completers(); DROP TABLE public.topshot_set_completers;

CREATE TABLE public.topshot_set_completers (
  set_id_onchain integer PRIMARY KEY,
  set_name text NOT NULL,
  plays integer NOT NULL,
  completers integer NOT NULL,
  one_away integer NOT NULL,
  holders integer NOT NULL,
  walked_share numeric(5,3) NOT NULL,
  leaders jsonb NOT NULL DEFAULT '[]'::jsonb,
  computed_at timestamptz NOT NULL
);
CREATE INDEX topshot_set_completers_set_name_idx ON public.topshot_set_completers (set_name);
ALTER TABLE public.topshot_set_completers ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.topshot_set_completers FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.topshot_set_completers TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.topshot_set_completers TO cron_heavy;
COMMENT ON TABLE public.topshot_set_completers IS
  'Top Shot "Closest to Completing" per on-chain set (2026-12-11): a slot is one base play; sets with >= 5 base plays, every play census-indexed and >= 90 % of circulation walked; holders from topshot_ownership collapsed by resolve_canonical_owner minus flowty_excluded_addresses (floors). Rebuilt daily by refresh_topshot_set_completers() (pg_cron rpc-topshot-set-completers, cron_heavy). Read by lib/topshot/set-completers.ts.';

CREATE FUNCTION public.refresh_topshot_set_completers()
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
    SELECT e.set_id_onchain AS sid, e.set_name, e.external_id::text AS x
    FROM public.editions e
    WHERE e.collection_id = '95f28a17-224a-4025-96ad-adf8a4c63bfd'::uuid
      AND e.external_id ~ '^[0-9]+:[0-9]+$'
      AND e.set_id_onchain IS NOT NULL
  ), per_set AS MATERIALIZED (
    SELECT b.sid, min(b.set_name) AS set_name, count(*)::int AS plays,
           count(c.edition_external_id)::int AS with_row,
           sum(c.census_rows)::numeric / nullif(sum(c.circulation), 0) AS walked
    FROM base b
    LEFT JOIN public.topshot_edition_concentration c ON c.edition_external_id = b.x
    GROUP BY b.sid
  ), eligible AS MATERIALIZED (
    SELECT p.sid, p.set_name, p.plays, least(p.walked, 1)::numeric(5,3) AS walked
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
    SELECT h.*, row_number() OVER (PARTITION BY h.sid ORDER BY h.owned DESC, h.w) AS rk
    FROM held h
  )
  INSERT INTO public.topshot_set_completers (set_id_onchain, set_name, plays, completers, one_away, holders, walked_share, leaders, computed_at)
  SELECT g.sid, g.set_name, g.plays,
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
  GROUP BY g.sid, g.set_name, g.plays, g.walked
  ON CONFLICT (set_id_onchain) DO UPDATE
    SET set_name = EXCLUDED.set_name, plays = EXCLUDED.plays, completers = EXCLUDED.completers,
        one_away = EXCLUDED.one_away, holders = EXCLUDED.holders, walked_share = EXCLUDED.walked_share,
        leaders = EXCLUDED.leaders, computed_at = EXCLUDED.computed_at;
  -- Write first, then retire only what this run did not write (R123 ordering).
  DELETE FROM public.topshot_set_completers WHERE computed_at < v_run;
  SELECT count(*)::int INTO v_n FROM public.topshot_set_completers;
  RETURN v_n;
END;
$fn$;
REVOKE ALL ON FUNCTION public.refresh_topshot_set_completers() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.refresh_topshot_set_completers() TO service_role, cron_heavy;
-- anon-exec: revoked (refresh_topshot_set_completers) — SECDEF writer; service_role / cron_heavy only.
COMMENT ON FUNCTION public.refresh_topshot_set_completers() IS
  'Rebuilds topshot_set_completers from the Top Shot ownership index (2026-12-11). Caller: pg_cron rpc-topshot-set-completers (29 11 * * *, cron_heavy).';

SET LOCAL ROLE cron_heavy;
SELECT cron.schedule('rpc-topshot-set-completers', '29 11 * * *', $$SELECT public.refresh_topshot_set_completers()$$);
RESET ROLE;

DO $mig$
BEGIN
  IF (SELECT count(*) FROM cron.job WHERE jobname = 'rpc-topshot-set-completers'
        AND username = 'cron_heavy' AND schedule = '29 11 * * *' AND active
        AND command = 'SELECT public.refresh_topshot_set_completers()') <> 1 THEN
    RAISE EXCEPTION 'post-condition: the cron_heavy job did not land exactly once';
  END IF;
  IF has_function_privilege('anon', 'public.refresh_topshot_set_completers()', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.refresh_topshot_set_completers()', 'EXECUTE') THEN
    RAISE EXCEPTION 'anon/authenticated EXECUTE on refresh_topshot_set_completers';
  END IF;
END
$mig$;
