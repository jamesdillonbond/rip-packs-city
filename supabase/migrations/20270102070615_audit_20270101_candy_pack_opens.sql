-- Who opened each Candy pack (2027-01-01, Trevor: "make sure these pack opening data is fully accurate all the way through").
--
-- An opened Candy pack is not burnt: its token goes from the collector back to Candy. Traced on Solana for
-- every 2026 pack Candy holds again: mint to Candy's minter -> Transfer to the buyer -> Transfer back to the
-- minter (median ~2 h later) -> the Nov 5-6 custody move to the treasury. So the opener is the last collector
-- who held the token before it went back. The 2026-12-20 note that nothing on chain names the opener was wrong.
--
-- source 'chain'  = the trace (docs/research/candy-pack-opens-2026/), opened_at = the return transfer's block time.
-- source 'census' = the daily owner walk saw a collector's pack move to the treasury; opened_at = when it was SEEN.
-- A pack sent to a candy_buyback wallet is a sale back to Candy, not an opening, and is not recorded.
--
-- Revert: DROP TRIGGER candy_sealed_packs_note_open_trg ON public.candy_sealed_packs;
--         DROP FUNCTION public.candy_note_pack_open(); DROP TABLE public.candy_pack_opens;
SET LOCAL lock_timeout = '3s';

CREATE TABLE public.candy_pack_opens (
  token_mint text PRIMARY KEY,
  pack_collection text NOT NULL,
  opener text NOT NULL,
  opened_at timestamptz NOT NULL,
  open_tx text,
  source text NOT NULL CHECK (source IN ('chain', 'census')),
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (source <> 'chain' OR open_tx IS NOT NULL)
);
CREATE INDEX candy_pack_opens_opener_idx ON public.candy_pack_opens (opener);
ALTER TABLE public.candy_pack_opens ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.candy_pack_opens FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.candy_pack_opens TO service_role;
COMMENT ON TABLE public.candy_pack_opens IS 'One row per opened Candy pack: opener = the last collector who held the token before it went back to Candy. source chain = traced on Solana (opened_at exact); census = seen by the daily owner walk (opened_at = when seen). Sales back to a candy_buyback wallet are not openings. 2027-01-01.';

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
REVOKE EXECUTE ON FUNCTION public.candy_note_pack_open() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.candy_note_pack_open() TO postgres, service_role;

CREATE TRIGGER candy_sealed_packs_note_open_trg
AFTER UPDATE OF owner ON public.candy_sealed_packs
FOR EACH ROW WHEN (OLD.owner IS DISTINCT FROM NEW.owner)
EXECUTE FUNCTION public.candy_note_pack_open();
