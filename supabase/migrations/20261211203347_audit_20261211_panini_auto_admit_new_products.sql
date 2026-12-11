-- 2026-12-11 PT (Cowork; Trevor: "Are we prepared for the panini drop that happened today?" -> "Yes"
-- to building automatic admission).
--
-- WHY: a Panini product's cards are walked only once panini_products.walk_cards is flipped, and that
-- flip has always been by hand (tier 1 = 50+ active listings, docs/strategy/panini-multi-product-2026-09-28.md).
-- Nobody flipped it after 11-22, so two drops sat unwalked with 0 cards on RPC: Track Kings Racing
-- (#1067, 12-04; set 2462, 794 listings) for a week, and Mangaverse Football (#1069, 12-11 8 AM PT;
-- set 2465, 649 listings) on drop day. Both were admitted by hand at 12:21 PM PT 12-11.
--
-- WHAT: a BEFORE INSERT/UPDATE trigger admits a product the moment discovery records it with
-- 50+ grid listings, if it was FIRST SEEN within 14 days (a new drop). Older unadmitted products
-- (WWE 1875/2065/2105, Collegiate 1643/1771: 259-907 listings, first seen 11-22) are NOT swept in:
-- with 9,650 admitted editions already > 7 d stale (stalest 211 h, measured 12-11 12:40 PM PT),
-- adding a backlog is a capacity decision for Trevor, not a rule.
--
-- New column admission_hold: true = never auto-admit. Set automatically when walk_cards is flipped
-- true -> false (a hand un-admission sticks), and set now on the two products marked "never admit"
-- (987654321 event tickets; 987789987 "NFT Car", non-card psku).
--
-- walk_cards_since is stamped HERE: trg_panini_products_walk_cards_since fires only on
-- UPDATE OF walk_cards (a column in the statement's SET list), never on a value another trigger set.
-- This trigger's name sorts before it, so on a hand flip both run and agree.
--
-- Revert:
--   DROP TRIGGER IF EXISTS panini_products_auto_admit_trg ON public.panini_products;
--   DROP FUNCTION IF EXISTS public.panini_products_auto_admit();
--   ALTER TABLE public.panini_products DROP COLUMN IF EXISTS admission_hold;
--   (products it admitted carry 'auto-admitted' in note:
--    UPDATE public.panini_products SET walk_cards = false WHERE note LIKE '%auto-admitted%';)

SET LOCAL lock_timeout = '3s';

ALTER TABLE public.panini_products
  ADD COLUMN IF NOT EXISTS admission_hold boolean NOT NULL DEFAULT false;

COMMENT ON COLUMN public.panini_products.admission_hold IS
  'true = never auto-admit (panini_products_auto_admit). Set by hand, or automatically when walk_cards is flipped true -> false.';

UPDATE public.panini_products
   SET admission_hold = true
 WHERE set_id IN (987654321, 987789987);

CREATE OR REPLACE FUNCTION public.panini_products_auto_admit()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  -- A hand un-admission sticks: discovery must not re-admit it on the next sighting.
  IF TG_OP = 'UPDATE' AND COALESCE(OLD.walk_cards, false) AND NOT COALESCE(NEW.walk_cards, false) THEN
    NEW.admission_hold := true;
    RETURN NEW;
  END IF;

  IF NOT COALESCE(NEW.walk_cards, false)
     AND NOT COALESCE(NEW.admission_hold, false)
     AND COALESCE(NEW.last_grid_items, 0) >= 50
     AND COALESCE(NEW.first_seen_at, now()) > now() - interval '14 days'
  THEN
    NEW.walk_cards := true;
    NEW.walk_cards_since := now();
    NEW.note := COALESCE(NEW.note || ' | ', '')
      || to_char(now() AT TIME ZONE 'America/Los_Angeles', 'YYYY-MM-DD HH12:MI AM')
      || ' PT: auto-admitted, tier 1 (' || NEW.last_grid_items || ' grid listings >= 50; first seen '
      || to_char(COALESCE(NEW.first_seen_at, now()) AT TIME ZONE 'America/Los_Angeles', 'YYYY-MM-DD')
      || ' PT). Undo: walk_cards=false (sets admission_hold).';
  END IF;
  RETURN NEW;
END;
$$;

-- anon-exec: revoked (panini_products_auto_admit) — new trigger function; no caller but the trigger.
REVOKE EXECUTE ON FUNCTION public.panini_products_auto_admit() FROM PUBLIC, anon, authenticated;

COMMENT ON FUNCTION public.panini_products_auto_admit() IS
  'Admits a Panini product to the card walk when discovery records 50+ grid listings within 14 days of first sighting; a hand un-admission sets admission_hold. Migration audit_20261211_panini_auto_admit_new_products.';

-- Lock-taking DDL last (lock_timeout set above).
DROP TRIGGER IF EXISTS panini_products_auto_admit_trg ON public.panini_products;
CREATE TRIGGER panini_products_auto_admit_trg
  BEFORE INSERT OR UPDATE OF last_grid_items, walk_cards ON public.panini_products
  FOR EACH ROW EXECUTE FUNCTION public.panini_products_auto_admit();
