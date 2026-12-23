-- 2026-12-22 — "Add to my profile" for a raw (self-reported) card. One row per user per card: a second add bumps
-- quantity (capped at 999) instead of inserting a duplicate. Race-free via ON CONFLICT on the partial unique index.
-- Returns the row's id and its quantity after the add. Called by app/api/physical/claims (service role) only.
-- anon-exec: revoked (add_raw_card_claim) — new SECDEF write function; service_role only, verified after apply.
CREATE OR REPLACE FUNCTION public.add_raw_card_claim(p_user_id uuid, p_tcg_single_id uuid, p_added_via text)
RETURNS TABLE (id uuid, quantity int)
LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  INSERT INTO public.physical_card_claims AS c (user_id, kind, tcg_single_id, added_via, quantity)
  VALUES (p_user_id, 'raw', p_tcg_single_id, p_added_via, 1)
  ON CONFLICT (user_id, tcg_single_id) WHERE kind = 'raw'
  DO UPDATE SET quantity = least(999, c.quantity + 1), updated_at = now()
  RETURNING c.id, c.quantity;
$$;
REVOKE ALL ON FUNCTION public.add_raw_card_claim(uuid, uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.add_raw_card_claim(uuid, uuid, text) TO service_role;
