-- audit_20261214_exclude_allday_golazos_contract_accounts
--
-- The 12-14 full-holder census (Dune) ranked the NFL All Day contract account 0xe4cf4bdc1751c65d as the #1
-- "collector" on 1,062 All Day team/player boards (e.g. Chiefs: 44,665 Moments) and the LaLiga Golazos contract
-- account 0x87ca73a41bb50ad5 on 125 Golazos boards. Those are the issuers' own accounts holding unreleased /
-- sealed stock, not collectors. Neither was in flowty_excluded_addresses, the list the census map (and
-- get_edition_top_owners, the hot-floor and top-accumulator readers) excludes by.
--
-- 1. Add both to flowty_excluded_addresses — every later census and every reader of that list drops them.
-- 2. Take them out of this cycle's boards now instead of waiting for January's census:
--    - entity_top_fans_totals: holders − 1 and items / special_items minus the account's row, for every entity
--      where the account is in the stored top rows (exact there). Entities where it holds too few to rank keep
--      its small contribution in their totals until the next census (cannot be derived from the stored rows).
--    - entity_top_fans: delete the account's rows.
--    entity_top_fans_runs is left as written (a run's own record).
--
-- Revert: DELETE FROM flowty_excluded_addresses WHERE address IN ('0xe4cf4bdc1751c65d','0x87ca73a41bb50ad5');
--         the board rows come back with the next census (or re-run it for those two collections).

INSERT INTO public.flowty_excluded_addresses (address, label, reason, added_at) VALUES
  ('0xe4cf4bdc1751c65d', 'NFL All Day contract account',
   'AllDay contract account; holds the issuer''s unreleased / sealed Moments (2.6M+ on the 12-14 census) — not a collector', now()),
  ('0x87ca73a41bb50ad5', 'LaLiga Golazos contract account',
   'Golazos contract account; holds the issuer''s unreleased / sealed Moments — not a collector', now())
ON CONFLICT (address) DO NOTHING;

DO $$
DECLARE
  v_allday  constant uuid := (SELECT id FROM public.collections WHERE slug = 'nfl_all_day');
  v_golazos constant uuid := (SELECT id FROM public.collections WHERE slug = 'laliga_golazos');
  v_tot integer; v_del integer;
BEGIN
  IF v_allday IS NULL OR v_golazos IS NULL THEN RAISE EXCEPTION 'collection ids not found'; END IF;

  WITH sys AS (
    SELECT f.collection_id, f.entity_kind, f.entity_key, f.items, f.special_items
      FROM public.entity_top_fans f
     WHERE (f.collection_id = v_allday  AND f.owner = '0xe4cf4bdc1751c65d')
        OR (f.collection_id = v_golazos AND f.owner = '0x87ca73a41bb50ad5')
  )
  UPDATE public.entity_top_fans_totals t
     SET holders = greatest(t.holders - 1, 0),
         items = greatest(t.items - s.items, 0),
         special_items = greatest(t.special_items - coalesce(s.special_items, 0), 0)
    FROM sys s
   WHERE t.collection_id = s.collection_id AND t.entity_kind = s.entity_kind AND t.entity_key = s.entity_key;
  GET DIAGNOSTICS v_tot = ROW_COUNT;

  DELETE FROM public.entity_top_fans f
   WHERE (f.collection_id = v_allday  AND f.owner = '0xe4cf4bdc1751c65d')
      OR (f.collection_id = v_golazos AND f.owner = '0x87ca73a41bb50ad5');
  GET DIAGNOSTICS v_del = ROW_COUNT;

  -- measured 12:35 PM PT: 1,062 All Day + 125 Golazos rows
  IF v_del NOT BETWEEN 1150 AND 1250 OR v_tot <> v_del THEN
    RAISE EXCEPTION 'unexpected counts: deleted %, totals updated %', v_del, v_tot;
  END IF;
  RAISE NOTICE 'deleted % board rows, adjusted % totals', v_del, v_tot;
END $$;
