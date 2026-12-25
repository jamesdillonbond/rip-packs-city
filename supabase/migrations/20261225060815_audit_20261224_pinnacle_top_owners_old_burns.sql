-- audit_20261224_pinnacle_top_owners_old_burns
--
-- Pin pages said "263 copies sit with Disney Pinnacle's own accounts (unsold stock or locked pins)" of a pin whose issuer
-- counts 242 burned. RPC reads burns from 2026-12-10; a copy burned before that is still with the issuer's account in the
-- owner map. get_pinnacle_pin_top_owners now takes those out of system_copies and adds them to burned_copies.
-- Measured on the 1,517 pins that rank owners: 9,145 such copies on 152 pins, inside the system copies on every one;
-- what is left (111,011) matches the issuer's unreleased + locked (110,140). Holders, owners and coverage do not change.
-- Test: supabase/tests/pinnacle_burned_pins_are_not_held.sql
--
-- anon-exec: unchanged (get_pinnacle_pin_top_owners) — CREATE OR REPLACE of an existing fn; ACL preserved, verified anon=false.
--
-- REVERT: re-run get_pinnacle_pin_top_owners from 20261225020150.

CREATE OR REPLACE FUNCTION public.get_pinnacle_pin_top_owners(p_render_id text, p_limit integer DEFAULT 10)
RETURNS jsonb
LANGUAGE sql
STABLE
SET search_path = public
AS $fn$
  WITH pin AS (
    SELECT pc.render_id, pc.edition_id, pc.total_minted FROM public.pinnacle_catalog pc WHERE pc.render_id = p_render_id
  ), o AS (
    SELECT m.owner, m.copies, m.is_system FROM public.mv_pinnacle_render_owners m WHERE m.render_id = p_render_id
  ), n AS (
    SELECT COALESCE(sum(copies) FILTER (WHERE is_system AND owner <> 'burned'), 0) AS system,
           COALESCE(sum(copies) FILTER (WHERE owner = 'burned'), 0) AS burned FROM o
  ), old AS (
    -- Copies burned before RPC began reading burns (2026-12-10): the issuer's all-time count less every burn RPC has
    -- read. The map still has them with Disney Pinnacle's own accounts, never with a collector: on all 1,517 pins that
    -- rank owners they fit inside the system copies (2026-12-24).
    SELECT LEAST(n.system, GREATEST(COALESCE((
             SELECT s.burned - (SELECT count(*) FROM public.pinnacle_burn_events e WHERE e.edition_id = pin.edition_id AND e.burned_at <= s.fetched_at)
               FROM pin JOIN public.atlas_edition_supply s ON s.product = 'disney' AND s.edition_id = pin.edition_id), 0), 0)) AS copies
      FROM n
  ), top AS (
    SELECT o.owner, o.copies FROM o WHERE NOT o.is_system
     ORDER BY o.copies DESC, o.owner
     LIMIT LEAST(GREATEST(COALESCE(p_limit, 10), 1), 50)
  )
  SELECT CASE WHEN NOT EXISTS (SELECT 1 FROM pin) THEN NULL ELSE jsonb_build_object(
    'total_minted', (SELECT total_minted FROM pin),
    -- copies whose fate is known: held by a collector, held by a system account, or burned
    'seen_copies', COALESCE((SELECT sum(copies) FROM o), 0),
    'system_copies', (SELECT n.system - old.copies FROM n, old),
    'burned_copies', (SELECT n.burned + old.copies FROM n, old),
    'holders', (SELECT count(*) FROM o WHERE NOT is_system),
    'owners', COALESCE((
      SELECT jsonb_agg(jsonb_build_object('wallet', t.owner, 'username', wu.username, 'copies', t.copies)
                       ORDER BY t.copies DESC, t.owner)
        FROM top t LEFT JOIN public.wallet_usernames wu ON wu.wallet_addr = t.owner), '[]'::jsonb)
  ) END
$fn$;
