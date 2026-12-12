-- Research table (2026-12-12): Top Shot edition offers placed well under an edition's recent sale level,
-- with the edition's sale history at the time and what happened next. Read-only research; drop when done.
CREATE TABLE public.audit_20261212_lowball_offer_study (
  offer_id        uuid PRIMARY KEY,
  edition_id      uuid NOT NULL,
  created_at      timestamptz NOT NULL,
  bid             numeric NOT NULL,
  status          text,
  resolved_at     timestamptz,
  buyer_address   text,
  fill_tx_hash    text,
  n_prior         int,
  med10           numeric,
  low10           numeric,
  max10           numeric,
  last_sale_at    timestamptz,
  low_all         numeric,
  tier            text,
  circulation     int,
  next_sale_at    timestamptz,
  next_sale_price numeric,
  next_sale_tx    text
);
ALTER TABLE public.audit_20261212_lowball_offer_study ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.audit_20261212_lowball_offer_study FROM PUBLIC, anon, authenticated;