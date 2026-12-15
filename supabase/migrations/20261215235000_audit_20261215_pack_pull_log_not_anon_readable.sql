-- Deep-audit A-2 (2026-12-15): pack_pull_log is no longer readable by anon /
-- authenticated.
--
-- Before: anon had SELECT and a `public_read_pack_pull_log` policy (USING true)
-- for anon+authenticated, so every column — including `ip_hash`, then an
-- unsalted sha256(ip)[:32], reversible over IPv4 by table — was public through
-- PostgREST. authenticated also held INSERT/UPDATE/DELETE (inert: no policy
-- admitted them).
--
-- Every reader is server-side: /api/pack-pulls writes and counts with the
-- service role, and its GET reads through get_pack_pull_stats(), which is
-- SECURITY DEFINER and executable by postgres/service_role only. No client and
-- no view reads the table (grep of app/lib/components/scripts/functions, and
-- pg_views, 12-15). The route's hash becomes an HMAC under the server secret
-- in the same change.
--
-- The policy is left in place (inert without a grant); dropping it is a
-- separate, held DROP.
--
-- Revert: GRANT SELECT ON public.pack_pull_log TO anon;
--         GRANT SELECT, INSERT, UPDATE, DELETE ON public.pack_pull_log TO authenticated;
-- anon-exec: none (no function created or changed)

REVOKE ALL ON TABLE public.pack_pull_log FROM anon, authenticated;

DO $$
BEGIN
  IF has_table_privilege('anon', 'public.pack_pull_log', 'SELECT')
     OR has_table_privilege('authenticated', 'public.pack_pull_log', 'SELECT') THEN
    RAISE EXCEPTION 'pack_pull_log still readable by anon/authenticated';
  END IF;
  IF NOT has_table_privilege('service_role', 'public.pack_pull_log', 'SELECT,INSERT') THEN
    RAISE EXCEPTION 'service_role lost pack_pull_log access';
  END IF;
END $$;
