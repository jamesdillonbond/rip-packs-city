-- Backup + plan for re-stamping current Top Shot prices under the 12-12 recent-sale floor (see
-- 20261212232011_audit_20261212_topshot_offer_pull_recent_sale_floor). One row per edition whose NEWEST snapshot is an
-- offer-pulled price (its fmv_offer_pull_log row for that snapshot still equals it) and that the new rule would lift.
-- Filled and applied by data statements on 12-12 (1,499 lifted in place + pushed to wallet_moments_cache /
-- rwfc_applied; 6 more rows: prices the thin-sale haircut had cut under a floor, restored). Revert per row:
--   UPDATE fmv_snapshots fs SET fmv_usd = r.old_fmv_usd, algo_version = r.old_algo
--     FROM audit_20261212_topshot_recent_sale_floor_restamp r
--    WHERE fs.id = r.snapshot_id AND fs.computed_at = r.computed_at AND fs.fmv_usd = r.new_fmv_usd;
-- then let refresh_wmc_fmv_changed / the reconcile lanes carry it (or push wmc the same way).
CREATE TABLE public.audit_20261212_topshot_recent_sale_floor_restamp (
  snapshot_id   bigint NOT NULL,
  edition_id    uuid NOT NULL PRIMARY KEY,
  computed_at   timestamptz NOT NULL,
  confidence    text,
  old_fmv_usd   numeric NOT NULL,
  old_algo      text,
  pre_fmv_usd   numeric NOT NULL,
  bid_usd       numeric,
  low10         numeric NOT NULL,
  n_last10      int NOT NULL,
  last_sale_at  timestamptz NOT NULL,
  new_fmv_usd   numeric NOT NULL,
  applied_at    timestamptz,
  reverted_at   timestamptz
);
ALTER TABLE public.audit_20261212_topshot_recent_sale_floor_restamp ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.audit_20261212_topshot_recent_sale_floor_restamp FROM PUBLIC, anon, authenticated;
