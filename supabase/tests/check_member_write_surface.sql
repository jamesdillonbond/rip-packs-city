-- DB invariant: public.check_member_write_surface() — the `authenticated` twin of
-- check_anon_write_surface(), wired into the smoke-test battery
-- (app/api/smoke-test/route.ts). It lists every public base table a SIGNED-IN member
-- can write straight through /rest/v1/<table>: a permissive INSERT / UPDATE / DELETE /
-- ALL policy that applies to `authenticated` (or to PUBLIC), on a table where
-- `authenticated` holds the matching privilege, unless the policy is hard-false or is
-- the service-role test. Tables reviewed as a member's own rows are allowlisted in the
-- function. It also lists any TRUNCATE grant to `anon` or `authenticated` (row-level
-- security does not govern TRUNCATE), with no allowlist.
--
-- WHY (2026-12-23). Five account tables carried own-row member write policies while the
-- app wrote them with the service role only; one let a member be recorded as the
-- verified owner of someone else's wallet. Their grants were made outside a versioned
-- migration, so the migration-file guard
-- (__tests__/migration-new-member-write-grant-states-its-decision.test.ts) could never
-- have seen them. This reads the catalog, which can.
--
-- The function DDL below is a VERBATIM copy of the committed migration
-- (supabase/migrations/20261224182347_audit_20261223_check_member_write_surface_and_close_wallet_links.sql);
-- __tests__/db-invariants-drift-guard.test.ts fails CI if this copy drifts.
--
-- Fixtures are real tables with real grants and policies, created and rolled back in
-- one transaction. Vanilla postgres has no `anon` / `authenticated` / `service_role`
-- roles and no auth.uid() / auth.role(): they are created here when absent.

BEGIN;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN CREATE ROLE anon NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN CREATE ROLE authenticated NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN CREATE ROLE service_role NOLOGIN; END IF;
END $$;

CREATE SCHEMA IF NOT EXISTS auth;
DO $$
BEGIN
  IF to_regprocedure('auth.uid()') IS NULL THEN
    CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS 'SELECT NULL::uuid';
  END IF;
  IF to_regprocedure('auth.role()') IS NULL THEN
    CREATE FUNCTION auth.role() RETURNS text LANGUAGE sql STABLE AS 'SELECT NULL::text';
  END IF;
END $$;

-- >>> BEGIN verbatim check_member_write_surface (keep byte-identical to the migration) >>>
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
-- <<< END verbatim check_member_write_surface <<<

-- A clean database reads zero before any fixture exists (the check must be
-- satisfiable at a population of zero).
SELECT _assert(
  (SELECT count(*) FROM public.check_member_write_surface() WHERE object_name LIKE 'mws\_%') = 0,
  'no fixture rows before the fixtures exist');

-- ── Fixtures — each is one table the function must classify ─────────────────────

-- (A) THE SHAPE THAT WAS LIVE: own-row INSERT policy TO PUBLIC + member grant ⇒ FLAGGED.
CREATE TABLE public.mws_own_row (id int, user_id uuid);
ALTER TABLE public.mws_own_row ENABLE ROW LEVEL SECURITY;
GRANT INSERT ON public.mws_own_row TO authenticated;
CREATE POLICY mws_own_row_ins ON public.mws_own_row FOR INSERT TO public WITH CHECK ((SELECT auth.uid()) = user_id);

-- (B) ALL policy TO authenticated, only DELETE granted ⇒ FLAGGED (cmd ALL).
CREATE TABLE public.mws_all_delete (id int, user_id uuid);
ALTER TABLE public.mws_all_delete ENABLE ROW LEVEL SECURITY;
GRANT DELETE ON public.mws_all_delete TO authenticated;
CREATE POLICY mws_all_delete_all ON public.mws_all_delete FOR ALL TO authenticated
  USING (user_id = (SELECT auth.uid())) WITH CHECK (user_id = (SELECT auth.uid()));

-- (C) The service-role test with an OR beside it admits a member ⇒ FLAGGED.
CREATE TABLE public.mws_service_or_own (id int, user_id uuid);
ALTER TABLE public.mws_service_or_own ENABLE ROW LEVEL SECURITY;
GRANT UPDATE ON public.mws_service_or_own TO authenticated;
CREATE POLICY mws_service_or_own_upd ON public.mws_service_or_own FOR UPDATE TO public
  USING (((SELECT auth.role()) = 'service_role') OR (user_id = (SELECT auth.uid())));

-- (D) The estate's "service_role_all" shape: TO PUBLIC, the service-role test alone ⇒ NOT flagged.
CREATE TABLE public.mws_service_only (id int);
ALTER TABLE public.mws_service_only ENABLE ROW LEVEL SECURITY;
GRANT INSERT, UPDATE, DELETE ON public.mws_service_only TO authenticated;
CREATE POLICY mws_service_only_all ON public.mws_service_only FOR ALL TO public
  USING ((SELECT auth.role()) = 'service_role') WITH CHECK ((SELECT auth.role()) = 'service_role');

-- (E) Hard-false ⇒ NOT flagged.
CREATE TABLE public.mws_hard_false (id int);
ALTER TABLE public.mws_hard_false ENABLE ROW LEVEL SECURITY;
GRANT INSERT ON public.mws_hard_false TO authenticated;
CREATE POLICY mws_hard_false_ins ON public.mws_hard_false FOR INSERT TO authenticated WITH CHECK (false);

-- (F) Policy but no grant ⇒ NOT flagged (this is the state the five tables are in now).
CREATE TABLE public.mws_no_grant (id int, user_id uuid);
ALTER TABLE public.mws_no_grant ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.mws_no_grant FROM authenticated;
CREATE POLICY mws_no_grant_ins ON public.mws_no_grant FOR INSERT TO authenticated WITH CHECK (user_id = (SELECT auth.uid()));

-- (G) Grant but only a SELECT policy ⇒ NOT flagged (row-level security denies the write).
CREATE TABLE public.mws_select_policy (id int);
ALTER TABLE public.mws_select_policy ENABLE ROW LEVEL SECURITY;
GRANT INSERT, UPDATE, DELETE ON public.mws_select_policy TO authenticated;
CREATE POLICY mws_select_policy_sel ON public.mws_select_policy FOR SELECT TO authenticated USING (true);

-- (H) Policy TO service_role only, and one TO anon only ⇒ NOT flagged (neither applies to a member).
CREATE TABLE public.mws_other_roles (id int);
ALTER TABLE public.mws_other_roles ENABLE ROW LEVEL SECURITY;
GRANT INSERT ON public.mws_other_roles TO authenticated;
CREATE POLICY mws_other_roles_svc ON public.mws_other_roles FOR ALL TO service_role USING (true) WITH CHECK (true);
CREATE POLICY mws_other_roles_anon ON public.mws_other_roles FOR INSERT TO anon WITH CHECK (true);

-- (I) A RESTRICTIVE policy alone lets nothing through ⇒ NOT flagged.
CREATE TABLE public.mws_restrictive (id int);
ALTER TABLE public.mws_restrictive ENABLE ROW LEVEL SECURITY;
GRANT INSERT ON public.mws_restrictive TO authenticated;
CREATE POLICY mws_restrictive_ins ON public.mws_restrictive AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK (true);

-- (J) ALLOWLISTED: the shape of (A) on a reviewed table name ⇒ NOT flagged.
CREATE TABLE public.user_wishlists (id int, user_id uuid);
ALTER TABLE public.user_wishlists ENABLE ROW LEVEL SECURITY;
GRANT INSERT ON public.user_wishlists TO authenticated;
CREATE POLICY user_wishlists_ins ON public.user_wishlists FOR INSERT TO authenticated WITH CHECK (user_id = (SELECT auth.uid()));

-- (K) wallet_links is deliberately NOT allowlisted (closed by the same migration):
--     the same shape there ⇒ FLAGGED.
CREATE TABLE public.wallet_links (id int, user_id uuid);
ALTER TABLE public.wallet_links ENABLE ROW LEVEL SECURITY;
GRANT UPDATE ON public.wallet_links TO authenticated;
CREATE POLICY wallet_links_update_own ON public.wallet_links FOR UPDATE TO authenticated
  USING (user_id = (SELECT auth.uid())) WITH CHECK (user_id = (SELECT auth.uid()));

-- (L) TRUNCATE granted to a member, and (M) to anon, with no policy at all ⇒ both FLAGGED.
CREATE TABLE public.mws_truncate_member (id int);
ALTER TABLE public.mws_truncate_member ENABLE ROW LEVEL SECURITY;
GRANT TRUNCATE ON public.mws_truncate_member TO authenticated;
CREATE TABLE public.mws_truncate_anon (id int);
ALTER TABLE public.mws_truncate_anon ENABLE ROW LEVEL SECURITY;
GRANT TRUNCATE ON public.mws_truncate_anon TO anon;

-- (N) TRUNCATE on an allowlisted name is still flagged: the allowlist covers row writes only.
GRANT TRUNCATE ON public.user_wishlists TO authenticated;

-- ── Assertions ────────────────────────────────────────────────────────�

CREATE TEMP TABLE mws_out ON COMMIT DROP AS
  SELECT * FROM public.check_member_write_surface()
  WHERE object_name LIKE 'mws\_%' OR object_name IN ('user_wishlists', 'wallet_links');

SELECT _assert((SELECT count(*) FROM mws_out) = 7,
  'exactly 7 rows: own-row, ALL-with-delete, service-or-own, wallet_links, and three TRUNCATE grants');

SELECT _assert(EXISTS (SELECT 1 FROM mws_out WHERE object_name = 'mws_own_row' AND cmd = 'INSERT' AND policyname = 'mws_own_row_ins'),
  '(A) an own-row INSERT policy TO PUBLIC with a member grant is flagged');
SELECT _assert(EXISTS (SELECT 1 FROM mws_out WHERE object_name = 'mws_all_delete' AND cmd = 'ALL'),
  '(B) an ALL policy is flagged when the member holds only DELETE');
SELECT _assert(EXISTS (SELECT 1 FROM mws_out WHERE object_name = 'mws_service_or_own' AND cmd = 'UPDATE'),
  '(C) the service-role test with an OR beside it is flagged');
SELECT _assert(NOT EXISTS (SELECT 1 FROM mws_out WHERE object_name = 'mws_service_only'),
  '(D) the service-role test alone is not flagged');
SELECT _assert(NOT EXISTS (SELECT 1 FROM mws_out WHERE object_name = 'mws_hard_false'),
  '(E) a hard-false policy is not flagged');
SELECT _assert(NOT EXISTS (SELECT 1 FROM mws_out WHERE object_name = 'mws_no_grant'),
  '(F) a policy with no member grant is not flagged');
SELECT _assert(NOT EXISTS (SELECT 1 FROM mws_out WHERE object_name = 'mws_select_policy'),
  '(G) a grant behind a SELECT-only policy is not flagged');
SELECT _assert(NOT EXISTS (SELECT 1 FROM mws_out WHERE object_name = 'mws_other_roles'),
  '(H) policies TO service_role or TO anon only are not flagged');
SELECT _assert(NOT EXISTS (SELECT 1 FROM mws_out WHERE object_name = 'mws_restrictive'),
  '(I) a RESTRICTIVE policy alone is not flagged');
SELECT _assert(NOT EXISTS (SELECT 1 FROM mws_out WHERE object_name = 'user_wishlists' AND cmd <> 'TRUNCATE'),
  '(J) an allowlisted table''s own-row policy is not flagged');
SELECT _assert(EXISTS (SELECT 1 FROM mws_out WHERE object_name = 'wallet_links' AND cmd = 'UPDATE'),
  '(K) wallet_links is not allowlisted');
SELECT _assert(EXISTS (SELECT 1 FROM mws_out WHERE object_name = 'mws_truncate_member' AND cmd = 'TRUNCATE' AND policyname = '(table grant to authenticated)'),
  '(L) TRUNCATE granted to authenticated is flagged');
SELECT _assert(EXISTS (SELECT 1 FROM mws_out WHERE object_name = 'mws_truncate_anon' AND cmd = 'TRUNCATE' AND policyname = '(table grant to anon)'),
  '(M) TRUNCATE granted to anon is flagged');
SELECT _assert(EXISTS (SELECT 1 FROM mws_out WHERE object_name = 'user_wishlists' AND cmd = 'TRUNCATE'),
  '(N) TRUNCATE on an allowlisted table is still flagged');

-- Closing a hole clears its row: revoke the grant behind (A).
REVOKE INSERT ON public.mws_own_row FROM PUBLIC, anon, authenticated;
SELECT _assert(NOT EXISTS (SELECT 1 FROM public.check_member_write_surface() WHERE object_name = 'mws_own_row'),
  'revoking the member grant clears the row');

-- The function itself is not callable by the roles it reports on.
REVOKE ALL ON FUNCTION public.check_member_write_surface() FROM PUBLIC, anon, authenticated;
SELECT _assert(NOT has_function_privilege('anon', 'public.check_member_write_surface()', 'EXECUTE')
           AND NOT has_function_privilege('authenticated', 'public.check_member_write_surface()', 'EXECUTE'),
  'anon and authenticated cannot execute the check');

\echo '✓ check_member_write_surface invariants pass'

ROLLBACK;
