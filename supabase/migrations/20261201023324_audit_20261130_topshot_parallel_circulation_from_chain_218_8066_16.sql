-- audit_20261130_topshot_parallel_circulation_from_chain_218_8066_16
-- 2026-11-30 (PT ~7:25 PM). One-row data fix + the evidence that the chain value IS readable.
--
-- A census of all 5,223 Top Shot parallel ('::N') editions against the chain
-- (SubeditionAdmin.getNumberMintedPerSubedition, borrowed read-only from the TopShot account's
-- storage in a script — see docs/reference/apis-and-cadence.md, "Top Shot parallel mint counts")
-- found exactly ONE circulation mismatch: 218:8066::16 (Orlando Magic, 2025-26 Base Set, parallel 16)
-- stored circulation_count = 1 (last written 2026-10-22) while the chain reports 99 minted. A '/1'
-- reads as a one-of-one on every surface that prints circulation — a false rarity claim.
-- 0 cache rows and 0 sales point at it today, so nothing else moves.
--
-- Update rule is the parallel-circulation lane's own (monotone): GREATEST(chain, current).
-- The same census found 91 editions with ZERO mints on chain (phantoms) — not touched here;
-- filed as known-issues #264.
--
-- Revert: UPDATE editions SET circulation_count = 1
--   WHERE collection_id = '95f28a17-224a-4025-96ad-adf8a4c63bfd' AND external_id = '218:8066::16';

SET LOCAL lock_timeout = '3s';

UPDATE editions
SET circulation_count = GREATEST(99, COALESCE(circulation_count, 0)), updated_at = now()
WHERE collection_id = '95f28a17-224a-4025-96ad-adf8a4c63bfd'
  AND external_id = '218:8066::16'
  AND COALESCE(circulation_count, 0) < 99;
