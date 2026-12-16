-- audit_20261216_pack_pull_log_drop_inert_public_read_policy
-- APPLIED 2026-12-16 11:15 AM PT (attended, Trevor authorized).
--
-- A-2 follow-up (deep audit 2026-12-15). 20261215235000 revoked every anon /
-- authenticated grant on pack_pull_log, which left public_read_pack_pull_log
-- (USING true) inert. Dropping it so a future GRANT cannot silently re-open
-- the table's hashed-IP column to every client. The only writer is
-- app/api/pack-pulls/route.ts on service_role, which bypasses RLS.
--
-- POST-CHECK: 0 policies on pack_pull_log, RLS still enabled, anon SELECT false.
-- REVERT: CREATE POLICY public_read_pack_pull_log ON public.pack_pull_log
--           FOR SELECT USING (true);
-- anon-exec: n/a (no function created or changed)

DROP POLICY IF EXISTS public_read_pack_pull_log ON public.pack_pull_log;
