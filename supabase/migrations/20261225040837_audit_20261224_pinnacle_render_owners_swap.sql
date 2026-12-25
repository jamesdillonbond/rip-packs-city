-- audit_20261224_pinnacle_render_owners_swap
--
-- The owner map that files burned copies under 'burned' (mv_pinnacle_render_owners_next, 20261225020150) takes the name
-- every reader uses. Readers are functions that resolve it by name; refresh_pinnacle_render_owners() needs no change.
-- Refreshed just before the swap in production; the DO block fills it on a fresh database.
-- Approved by Trevor 2026-12-24 8:07 PM PT.
--
-- REVERT: recreate mv_pinnacle_render_owners from 20261027022819 under a _next name, refresh, swap the same way.

SET LOCAL lock_timeout = '3s';

DO $do$
BEGIN
  IF NOT (SELECT relispopulated FROM pg_class WHERE oid = 'public.mv_pinnacle_render_owners_next'::regclass) THEN
    REFRESH MATERIALIZED VIEW public.mv_pinnacle_render_owners_next;
  END IF;
END $do$;

DROP MATERIALIZED VIEW public.mv_pinnacle_render_owners;
ALTER MATERIALIZED VIEW public.mv_pinnacle_render_owners_next RENAME TO mv_pinnacle_render_owners;
ALTER INDEX public.mv_pinnacle_render_owners_next_key RENAME TO mv_pinnacle_render_owners_key;
