-- 2026-12-22 evening — Trevor approved scan-to-claim with these labels: a raw card is SELF-REPORTED ("In my
-- collection"); a graded slab is "PSA-verified card and grade" (never ownership); ONE PROFILE PER CERT, site-wide.
-- Supersedes docs/physical/physical-holdings-draft.sql for TCG cards (that draft keys on the undecided HCI catalogue).
--   kind 'raw'    — tcg_single_id required (the scanned / typed card), quantity ≥ 1, one row per user per card
--   kind 'graded' — grader + cert_number required, unique across ALL users; verified_* filled by the cert route
--                   from the grader's own record (PSA public API) — until then the row is not "verified"
-- No value columns: a physical card's price is never stored here or joined into RPC FMV (values come from the
-- catalogue's TCGplayer market price at read time, labelled as such).
-- Writes go only through app/api/physical/claims (service role); a signed-in client may read its own rows.
SET LOCAL lock_timeout = '3s';

CREATE TABLE IF NOT EXISTS public.physical_card_claims (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id         uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  kind            text NOT NULL CHECK (kind IN ('raw', 'graded')),
  tcg_single_id   uuid REFERENCES public.tcg_singles(id),
  added_via       text NOT NULL CHECK (added_via IN ('scan', 'typed', 'cert')),
  quantity        int  NOT NULL DEFAULT 1 CHECK (quantity BETWEEN 1 AND 999),
  grader          text CHECK (grader IN ('psa', 'bgs', 'cgc', 'sgc')),
  cert_number     text CHECK (cert_number ~ '^[0-9]{6,12}$'),
  grade           text,
  verified_by     text CHECK (verified_by IN ('psa')),
  verified_at     timestamptz,
  verified_subject text,
  verified_year   text,
  verified_set    text,
  verified_card_number text,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  CHECK (kind <> 'raw' OR (tcg_single_id IS NOT NULL AND grader IS NULL AND cert_number IS NULL AND verified_by IS NULL)),
  CHECK (kind <> 'graded' OR (grader IS NOT NULL AND cert_number IS NOT NULL AND quantity = 1)),
  CHECK ((verified_by IS NULL) = (verified_at IS NULL))
);
-- One profile per cert, site-wide (Trevor 12-22).
CREATE UNIQUE INDEX IF NOT EXISTS physical_card_claims_one_cert
  ON public.physical_card_claims (grader, cert_number) WHERE kind = 'graded';
-- One raw row per user per card (a second scan adds to quantity).
CREATE UNIQUE INDEX IF NOT EXISTS physical_card_claims_one_raw_row
  ON public.physical_card_claims (user_id, tcg_single_id) WHERE kind = 'raw';
CREATE INDEX IF NOT EXISTS physical_card_claims_user ON public.physical_card_claims (user_id, created_at DESC);

ALTER TABLE public.physical_card_claims ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.physical_card_claims FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.physical_card_claims TO authenticated;
GRANT ALL ON TABLE public.physical_card_claims TO service_role;
CREATE POLICY physical_card_claims_select_own ON public.physical_card_claims
  FOR SELECT TO authenticated USING (user_id = (select auth.uid()));

-- Row cap per user (the route's count-then-insert can race; the DB holds the line).
CREATE OR REPLACE FUNCTION public.physical_card_claims_row_cap()
RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('physical_card_claims:' || NEW.user_id::text, 0));
  IF (SELECT count(*) FROM public.physical_card_claims WHERE user_id = NEW.user_id) >= 2000 THEN
    RAISE EXCEPTION 'physical_card_claims row cap reached' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END $$;
-- anon-exec: revoked (physical_card_claims_row_cap) — trigger function; no role calls it directly.
REVOKE ALL ON FUNCTION public.physical_card_claims_row_cap() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER physical_card_claims_row_cap BEFORE INSERT ON public.physical_card_claims
  FOR EACH ROW EXECUTE FUNCTION public.physical_card_claims_row_cap();

COMMENT ON TABLE public.physical_card_claims IS
  'Physical cards a user claims into their profile (2026-12-22). raw = self-reported; graded = card+grade verified with the grader when verified_by is set — never proof of ownership. One profile per cert. No value columns; never joined into RPC FMV. Writes via app/api/physical/claims only.';
