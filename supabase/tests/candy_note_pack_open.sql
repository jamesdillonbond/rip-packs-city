-- DB invariant: candy_note_pack_open() — a collector's Candy pack going back to the treasury is an opening. Pinned 2027-01-01.
-- What must hold:
--   1. collector -> treasury writes one row: opener = the collector, opened_at = when the walk saw it, source census;
--   2. collector -> a buyback wallet is a sale back to Candy: no row;
--   3. collector -> collector, and house -> treasury (an unsold pack): no row;
--   4. a pack already traced on chain keeps its chain row.
-- The DDL is VERBATIM from supabase/migrations/20270102070615_audit_20270101_candy_pack_opens.sql; __tests__/db-invariants-drift-guard.test.ts fails CI on drift.
-- Runs in a rolled-back transaction.

BEGIN;

CREATE TABLE public.candy_house_wallets (wallet_address text PRIMARY KEY, holder_kind text);
INSERT INTO public.candy_house_wallets VALUES ('TREAS', 'treasury'), ('INV', 'candy_inventory'), ('BUY', 'candy_buyback');
CREATE TABLE public.candy_sealed_packs (token_mint text PRIMARY KEY, pack_collection text, owner text, last_seen_at timestamptz);
CREATE TABLE public.candy_pack_opens (token_mint text PRIMARY KEY, pack_collection text NOT NULL, opener text NOT NULL,
  opened_at timestamptz NOT NULL, open_tx text, source text NOT NULL, created_at timestamptz NOT NULL DEFAULT now());

-- >>> BEGIN verbatim candy_note_pack_open >>>
CREATE OR REPLACE FUNCTION public.candy_note_pack_open() RETURNS trigger
LANGUAGE plpgsql SET search_path TO 'pg_catalog', 'public' AS $function$
BEGIN
  IF EXISTS (SELECT 1 FROM public.candy_house_wallets h WHERE h.wallet_address = NEW.owner AND h.holder_kind = 'treasury')
     AND NOT EXISTS (SELECT 1 FROM public.candy_house_wallets h WHERE h.wallet_address = OLD.owner) THEN
    INSERT INTO public.candy_pack_opens (token_mint, pack_collection, opener, opened_at, source)
    VALUES (NEW.token_mint, NEW.pack_collection, OLD.owner, NEW.last_seen_at, 'census')
    ON CONFLICT (token_mint) DO NOTHING;
  END IF;
  RETURN NULL;
END;
$function$;
-- <<< END verbatim candy_note_pack_open <<<

CREATE TRIGGER candy_sealed_packs_note_open_trg
AFTER UPDATE OF owner ON public.candy_sealed_packs
FOR EACH ROW WHEN (OLD.owner IS DISTINCT FROM NEW.owner)
EXECUTE FUNCTION public.candy_note_pack_open();

INSERT INTO public.candy_sealed_packs VALUES
  ('opened', 'C', 'alice', '2027-01-01'), ('soldback', 'C', 'alice', '2027-01-01'), ('traded', 'C', 'alice', '2027-01-01'),
  ('unsold', 'C', 'INV', '2027-01-01'), ('traced', 'C', 'alice', '2027-01-01'), ('untouched', 'C', 'alice', '2027-01-01');
INSERT INTO public.candy_pack_opens VALUES ('traced', 'C', 'bob', '2026-07-29', 'sig', 'chain');

UPDATE public.candy_sealed_packs SET last_seen_at = '2027-01-02', owner = CASE token_mint
  WHEN 'soldback' THEN 'BUY' WHEN 'traded' THEN 'carol' WHEN 'untouched' THEN 'alice' ELSE 'TREAS' END;

DO $$
DECLARE r record;
BEGIN
  SELECT * INTO r FROM public.candy_pack_opens WHERE token_mint = 'opened';
  IF r.opener IS DISTINCT FROM 'alice' OR r.source <> 'census' OR r.opened_at <> '2027-01-02'::timestamptz THEN
    RAISE EXCEPTION '1: collector -> treasury must record the collector: %', r; END IF;
  IF EXISTS (SELECT 1 FROM public.candy_pack_opens WHERE token_mint = 'soldback') THEN RAISE EXCEPTION '2: a buyback is not an opening'; END IF;
  IF EXISTS (SELECT 1 FROM public.candy_pack_opens WHERE token_mint IN ('traded', 'unsold', 'untouched')) THEN RAISE EXCEPTION '3: no opening happened'; END IF;
  SELECT * INTO r FROM public.candy_pack_opens WHERE token_mint = 'traced';
  IF r.opener <> 'bob' OR r.source <> 'chain' THEN RAISE EXCEPTION '4: the chain row must survive: %', r; END IF;
  IF (SELECT count(*) FROM public.candy_pack_opens) <> 2 THEN RAISE EXCEPTION 'exactly two rows expected'; END IF;
END $$;

ROLLBACK;
