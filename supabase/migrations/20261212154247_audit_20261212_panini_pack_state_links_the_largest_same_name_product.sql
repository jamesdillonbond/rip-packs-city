-- 2026-12-12 PT (Cowork; Trevor: "Keep working through anything still unresolved from this thread").
--
-- WHY: a Panini drop can span several product set ids (a base line + insert lines), and the collector
-- walk names every one of them after the same collection (route nameProducts / decideProductNames).
-- The ingest route links a pack to its product BY NAME (setIdByName in app/api/cron/panini-ingest),
-- and with a shared name the LAST row read wins. Measured 12-12 7:45 AM PT: 21 shared names,
-- 56 packs linked to a smaller product than the base, often one with 0 catalogued cards — e.g.
-- Track Kings 1067 -> 2336 (9 cards; base 2462 has 530), NWSL 1065 -> 2469 (30; base 2478 has 1,075,
-- the hand link of 20261123004017 silently undone), 2023 Prizm Football packs -> 2007 (7; base 1940
-- has 1,453). The pack EV models pool cards by the ONE linked product_set_id, so a model would price
-- such a pack from an insert line's cards. No published EV was affected (0 of the 56 are modeled;
-- previewed in a rolled-back block: relinking changes no modeled pack).
--
-- WHAT:
-- 1. Relink every pack whose product name is shared to the same-name product with the MOST
--    catalogued cards (ties: lowest set id).
-- 2. Trigger panini_pack_state_resolve_product_trg (BEFORE INSERT OR UPDATE OF product_set_id):
--    when a write offers a product whose name is shared, keep the row's existing link if it is in the
--    same name group (so a hand link survives every later run); otherwise pick the largest same-name
--    product. A product with a unique name passes through untouched.
--
-- Open (not done here): the model should pool cards across the whole same-name group, not one
-- set id; until it does, the base line is the best single choice.
--
-- Revert:
--   DROP TRIGGER IF EXISTS panini_pack_state_resolve_product_trg ON public.panini_pack_state;
--   DROP FUNCTION IF EXISTS public.panini_pack_state_resolve_product();
--   (the relink is not reverted by this; the route's next pack write re-links by name)

SET LOCAL lock_timeout = '3s';

WITH dup AS (
  SELECT lower(name) AS nm FROM public.panini_products WHERE name IS NOT NULL GROUP BY 1 HAVING count(*) > 1
), best AS (
  SELECT DISTINCT ON (lower(p.name)) lower(p.name) AS nm, p.set_id
    FROM public.panini_products p
    LEFT JOIN (SELECT product_set_id AS sid, count(*) AS c FROM public.panini_editions GROUP BY 1) e ON e.sid = p.set_id
   WHERE lower(p.name) IN (SELECT d.nm FROM dup d)
   ORDER BY lower(p.name), coalesce(e.c, 0) DESC, p.set_id
)
UPDATE public.panini_pack_state s
   SET product_set_id = b.set_id
  FROM best b
 WHERE lower(s.product_name) = b.nm
   AND s.product_set_id IS DISTINCT FROM b.set_id;

CREATE OR REPLACE FUNCTION public.panini_pack_state_resolve_product()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  v_name text;
  v_old  integer;
BEGIN
  IF NEW.product_set_id IS NULL THEN
    RETURN NEW;
  END IF;

  SELECT lower(name) INTO v_name FROM public.panini_products WHERE set_id = NEW.product_set_id;
  IF v_name IS NULL OR NOT EXISTS (
       SELECT 1 FROM public.panini_products WHERE lower(name) = v_name AND set_id <> NEW.product_set_id) THEN
    RETURN NEW;  -- unique (or unnamed) product: nothing to resolve
  END IF;

  -- Keep a link the row already has inside the same name group (a hand link survives).
  IF TG_OP = 'UPDATE' THEN
    v_old := OLD.product_set_id;
  ELSE
    SELECT product_set_id INTO v_old FROM public.panini_pack_state WHERE id = NEW.id;
  END IF;
  IF v_old IS NOT NULL AND EXISTS (
       SELECT 1 FROM public.panini_products WHERE set_id = v_old AND lower(name) = v_name) THEN
    NEW.product_set_id := v_old;
    RETURN NEW;
  END IF;

  SELECT p.set_id INTO NEW.product_set_id
    FROM public.panini_products p
   WHERE lower(p.name) = v_name
   ORDER BY (SELECT count(*) FROM public.panini_editions e WHERE e.product_set_id = p.set_id) DESC, p.set_id
   LIMIT 1;
  RETURN NEW;
END;
$$;

-- anon-exec: revoked (panini_pack_state_resolve_product) — new trigger function; no caller but the trigger.
REVOKE EXECUTE ON FUNCTION public.panini_pack_state_resolve_product() FROM PUBLIC, anon, authenticated;

COMMENT ON FUNCTION public.panini_pack_state_resolve_product() IS
  'When a pack is linked to a Panini product whose name other set ids share, keep the existing same-name link, else pick the one with the most catalogued cards. Migration audit_20261212_panini_pack_state_links_the_largest_same_name_product.';

-- Lock-taking DDL last (lock_timeout set above).
DROP TRIGGER IF EXISTS panini_pack_state_resolve_product_trg ON public.panini_pack_state;
CREATE TRIGGER panini_pack_state_resolve_product_trg
  BEFORE INSERT OR UPDATE OF product_set_id ON public.panini_pack_state
  FOR EACH ROW EXECUTE FUNCTION public.panini_pack_state_resolve_product();
