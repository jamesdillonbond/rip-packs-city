-- audit_20261214_pack_reveal_import_execution_id
--
-- 2026-12-14 (PT, ~10:40 AM; Claude Code cloud, scheduled task trig_01815CPvwQcCAskR67UZdSVd; known-issue #263).
--
-- WHY: the Dune PackNFT.Revealed read (private temp query 9302464) is paged into pack_reveal_import by the
-- `?lane=reveals` lane of /api/cron/stage-topshot-acquisitions-dune. That route counts what the table holds
-- for ONE execution (so it can tell "this execution is staged in full" from "partly staged" and resume),
-- which needs the execution id on every row, as the other stage tables carry it.
--
-- WHAT: pack_reveal_import.dune_execution_id text (NULL for rows written by hand) + an index on it.
-- Additive; load_pack_reveal_import() does not read it.
--
-- REVERT: DROP INDEX public.pack_reveal_import_dune_execution_id_idx;
--   ALTER TABLE public.pack_reveal_import DROP COLUMN dune_execution_id;

SET LOCAL lock_timeout = '3s';

ALTER TABLE public.pack_reveal_import ADD COLUMN IF NOT EXISTS dune_execution_id text;

CREATE INDEX IF NOT EXISTS pack_reveal_import_dune_execution_id_idx
  ON public.pack_reveal_import (dune_execution_id);
