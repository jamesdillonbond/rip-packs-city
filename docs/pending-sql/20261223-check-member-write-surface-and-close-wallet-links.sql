-- ⛔ NOT APPLIED. Queued 2026-12-23 9:12 PM PT by the evening full-audit pass (Claude Code cloud).
--
-- `apply_migration` held this for the operator's confirmation at 9:07 PM PT and nobody was there to answer, so it
-- never reached Postgres (read 9:11 PM: the function is absent, wallet_links still has its 4 policies, no migration
-- of this name is recorded). An unattended session cannot answer that prompt. Nothing below is live.
--
-- TO SHIP IT (an attended session, about 20 minutes):
--   1. Re-read production first: `select * from pg_policies where tablename = 'wallet_links'` must still show the three
--      member write policies named below, the table must still hold 0 rows, and the function body, run as a plain
--      query, must return only wallet_links rows beyond the allowlist. If a thirteenth table has appeared, decide on
--      it before applying: the post-condition refuses the migration unless the check reads zero.
--   2. `apply_migration`, name `audit_20261223_check_member_write_surface_and_close_wallet_links`, with the text
--      below from "SET LOCAL lock_timeout" down (keep the header comment too, re-dated).
--   3. Move this file to `supabase/migrations/<recorded version>_<that name>.sql` and delete it from here.
--   4. Move `20261223-check-member-write-surface.pin.sql` to `supabase/tests/check_member_write_surface.sql`, put the
--      migration's path where it says __MIGRATION__, and register it in PINS in
--      `__tests__/db-invariants-drift-guard.test.ts`.
--   5. `git apply docs/pending-sql/20261223-check-member-write-surface.smoke-arm.patch` (the smoke-test arm and its
--      five tests; totals go 56 -> 57, hard 44 -> 45). Apply the migration BEFORE this reaches production, or the
--      arm reports that the check could not run, which is a hard failure.
--   6. `npm run preflight`, ledger entry, push.
--
-- PROVEN ON A SCRATCH POSTGRES 16 (9:03 to 9:05 PM PT 12-23):
--   · the pin passes, and fails on each of ten planted defects in the function (allowlist filter removed, the OR
--     test removed, the TRUNCATE arm emptied, wallet_links allowlisted, the grant test removed, RESTRICTIVE policies
--     counted, the role filter removed, hard-false counted, the service-role test dropped, ALL not matched for DELETE);
--   · this file applies in one transaction and leaves the check at 0 rows; the REVERT block restores the prior state;
--     with one extra member-writable table planted, the post-condition refuses and everything rolls back;
--   · the smoke arm's tests fail on two planted defects in the arm (always-pass; non-array read as empty).
--
-- 2026-12-23 ~9:10 PM PT (Claude Code cloud, evening full-audit pass; Trevor 5:13 PM PT: "audit of the entire
-- platform … cybersecurity … fix any issues you encounter").
--
-- WHAT
--   1. public.check_member_write_surface(): the `authenticated` twin of check_anon_write_surface(). It lists every
--      public base table a signed-in member can write straight through /rest/v1/<table>: a permissive INSERT /
--      UPDATE / DELETE / ALL policy that applies to `authenticated` or to PUBLIC, on a table where `authenticated`
--      holds the matching privilege, unless the policy is hard-false or is the service-role test with no OR beside
--      it. Twelve tables reviewed tonight as a member's own rows are allowlisted in the body. A second arm lists
--      any TRUNCATE grant to `anon` or `authenticated` (row-level security does not govern TRUNCATE); it has no
--      allowlist and stands at zero (733 tables read 9:02 PM PT, 0 with the grant for either role).
--   2. wallet_links: the three member write policies are dropped and INSERT / UPDATE / DELETE revoked from the
--      member roles. A member could insert and update their own rows there, including `verified_at`.
--
-- WHY
--   Five account tables were found member-writable earlier tonight (migrations 20261224013703 and 20261224014057).
--   Their grants were made outside a versioned migration, so the migration-file guard added tonight
--   (__tests__/migration-new-member-write-grant-states-its-decision.test.ts) could never have seen them, and
--   check_anon_write_surface() reads `anon` only. This check reads the catalog, which sees a grant however it was
--   made. The smoke test calls it and expects zero rows.
--
-- READ FIRST (production, 9:00 to 9:05 PM PT)
--   The function body, run as a plain query, returned 24 policies on 13 tables: the twelve in the allowlist plus
--   wallet_links. wallet_links holds 0 rows; no file under app/, lib/, components/, scripts/, workers/ or
--   supabase/functions/ names it; no function, view, materialized view or other table's policy names it. So
--   nothing trusts `verified_at` today and nothing writes the table, and closing it changes nothing a member can
--   do in the product. Its SELECT grant and read policy are untouched.
--
-- anon-exec: revoked (check_member_write_surface) — new SECURITY DEFINER function; EXECUTE revoked FROM PUBLIC, anon, authenticated in one statement below and granted to service_role only; verified with has_function_privilege in the post-conditions.
--
-- REVERT
--   DROP FUNCTION public.check_member_write_surface();
--   GRANT INSERT, UPDATE, DELETE ON public.wallet_links TO authenticated;
--   CREATE POLICY wallet_links_insert_own ON public.wallet_links FOR INSERT TO authenticated WITH CHECK (user_id = (SELECT auth.uid()));
--   CREATE POLICY wallet_links_update_own ON public.wallet_links FOR UPDATE TO authenticated USING (user_id = (SELECT auth.uid())) WITH CHECK (user_id = (SELECT auth.uid()));
--   CREATE POLICY wallet_links_delete_own ON public.wallet_links FOR DELETE TO authenticated USING (user_id = (SELECT auth.uid()));
--   (and remove the smoke arm "public base tables: no member-satisfiable write policy outside the reviewed list"
--   from app/api/smoke-test/route.ts, or it reports that the check could not run)

SET LOCAL lock_timeout = '3s';

DROP POLICY IF EXISTS wallet_links_insert_own ON public.wallet_links;
DROP POLICY IF EXISTS wallet_links_update_own ON public.wallet_links;
DROP POLICY IF EXISTS wallet_links_delete_own ON public.wallet_links;
REVOKE INSERT, UPDATE, DELETE ON public.wallet_links FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.check_member_write_surface()
RETURNS TABLE(object_name text, policyname text, cmd text)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public', 'pg_catalog'
AS $function$
  WITH allowlist(tablename) AS (VALUES
    ('collection_preferences'), ('fast_break_lineups'), ('fast_break_player_uses'),
    ('followed_wallets'), ('follows'), ('funnel_events'), ('recent_searches'),
    ('rtr_user_state'), ('user_favorite_players'), ('user_favorite_teams'),
    ('user_trade_offers'), ('user_wishlists')
  ),
  pol AS (
    SELECT c.oid AS relid, c.relname, p.polname,
           CASE p.polcmd WHEN 'a' THEN 'INSERT' WHEN 'w' THEN 'UPDATE' WHEN 'd' THEN 'DELETE' ELSE 'ALL' END AS cmd,
           COALESCE(pg_get_expr(p.polqual, p.polrelid), '') AS qual,
           COALESCE(pg_get_expr(p.polwithcheck, p.polrelid), '') AS with_check,
           p.polroles
    FROM pg_policy p
    JOIN pg_class c ON c.oid = p.polrelid
    WHERE c.relnamespace = 'public'::regnamespace
      AND c.relkind IN ('r', 'p')
      AND p.polpermissive
      AND p.polcmd IN ('a', 'w', 'd', '*')
  ),
  member_policies AS (
    SELECT pol.relname::text AS object_name, pol.polname::text AS policyname, pol.cmd
    FROM pol
    -- the policy applies to a signed-in member: TO authenticated, or TO PUBLIC (role 0)
    WHERE (0::oid = ANY (pol.polroles)
           OR EXISTS (SELECT 1 FROM pg_roles r WHERE r.rolname = 'authenticated' AND r.oid = ANY (pol.polroles)))
      -- and the member holds the table privilege the policy would let through
      AND (   (pol.cmd IN ('INSERT', 'ALL') AND has_table_privilege('authenticated', pol.relid, 'INSERT'))
           OR (pol.cmd IN ('UPDATE', 'ALL') AND has_table_privilege('authenticated', pol.relid, 'UPDATE'))
           OR (pol.cmd IN ('DELETE', 'ALL') AND has_table_privilege('authenticated', pol.relid, 'DELETE')))
      -- a clause that is hard-false admits nobody
      AND NOT (pol.qual = 'false' OR pol.with_check = 'false')
      -- a clause that is the service-role test, with no OR beside it, admits no member
      AND NOT (   (pol.qual       ~ 'auth\.role\(\)[^=]*=\s*''service_role''' AND pol.qual       !~* '\mor\M')
               OR (pol.with_check ~ 'auth\.role\(\)[^=]*=\s*''service_role''' AND pol.with_check !~* '\mor\M'))
      AND pol.relname NOT IN (SELECT tablename FROM allowlist)
  ),
  truncate_grants AS (
    -- TRUNCATE is not governed by row-level security, so a grant alone is the whole gate.
    -- No allowlist: this stands at zero.
    SELECT c.relname::text AS object_name, ('(table grant to ' || r.rolname || ')')::text AS policyname, 'TRUNCATE'::text AS cmd
    FROM pg_class c
    CROSS JOIN (VALUES ('anon'), ('authenticated')) AS r(rolname)
    WHERE c.relnamespace = 'public'::regnamespace
      AND c.relkind IN ('r', 'p')
      AND EXISTS (SELECT 1 FROM pg_roles pr WHERE pr.rolname = r.rolname)
      AND has_table_privilege(r.rolname, c.oid, 'TRUNCATE')
  )
  SELECT object_name, policyname, cmd FROM member_policies
  UNION ALL
  SELECT object_name, policyname, cmd FROM truncate_grants
  ORDER BY object_name, cmd, policyname;
$function$;

REVOKE ALL ON FUNCTION public.check_member_write_surface() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.check_member_write_surface() TO service_role;

COMMENT ON FUNCTION public.check_member_write_surface() IS
'Signed-in-member twin of check_anon_write_surface(). Zero rows is the clean reading. Lists public base tables a member can write directly (a permissive write policy that applies to authenticated or PUBLIC, plus the matching table privilege), outside the allowlist of reviewed own-row tables in the body, and any TRUNCATE grant to anon or authenticated. Blind to: column-level grants, writes through functions a member can execute, and policies whose test admits a member through a subquery this does not read. Adding a table to the allowlist is a decision: say why in the migration that does it. 2026-12-23.';

-- Post-conditions, read through has_*_privilege (never the ACL text).
DO $$
DECLARE
  n int;
BEGIN
  SELECT count(*) INTO n FROM public.check_member_write_surface();
  IF n <> 0 THEN
    RAISE EXCEPTION 'check_member_write_surface() returned % row(s) at apply; expected 0', n;
  END IF;
  IF has_function_privilege('anon', 'public.check_member_write_surface()', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.check_member_write_surface()', 'EXECUTE') THEN
    RAISE EXCEPTION 'anon or authenticated can still execute check_member_write_surface()';
  END IF;
  IF NOT has_function_privilege('service_role', 'public.check_member_write_surface()', 'EXECUTE') THEN
    RAISE EXCEPTION 'service_role cannot execute check_member_write_surface()';
  END IF;
  IF has_table_privilege('authenticated', 'public.wallet_links', 'INSERT')
     OR has_table_privilege('authenticated', 'public.wallet_links', 'UPDATE')
     OR has_table_privilege('authenticated', 'public.wallet_links', 'DELETE')
     OR has_table_privilege('anon', 'public.wallet_links', 'INSERT')
     OR has_table_privilege('anon', 'public.wallet_links', 'UPDATE')
     OR has_table_privilege('anon', 'public.wallet_links', 'DELETE') THEN
    RAISE EXCEPTION 'a member role still holds a write privilege on wallet_links';
  END IF;
  IF NOT has_table_privilege('service_role', 'public.wallet_links', 'INSERT') THEN
    RAISE EXCEPTION 'service_role lost INSERT on wallet_links';
  END IF;
END $$;
