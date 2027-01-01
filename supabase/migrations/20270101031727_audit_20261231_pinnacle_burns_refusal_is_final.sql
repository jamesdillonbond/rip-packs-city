-- 2026-12-31: a refused Pinnacle burn window is refused ONCE.
--
-- ingest_pinnacle_burns() refuses a window that does not start at the cursor. It raised that refusal as 40001
-- (serialization_failure), which tells the API layer "nothing is wrong with the request, run it again". PostgREST does,
-- once a second, for as long as it is up. This refusal can never succeed on a retry (the cursor only moves forward), so
-- one collision on 2026-12-27 at 7:19 PM PT was still being retried four days later: 3,600 errors an hour, each one
-- taking a pooled connection and a row lock on the burn cursor. No client was sending it: the edge log holds only the
-- lane's own 96 calls a day, all 200.
--
-- Same body, one literal: 55000 (object_not_in_prerequisite_state), which nothing retries. The lane already stops on any
-- error and reads the cursor again on its next tick.
-- anon-exec: unchanged (ingest_pinnacle_burns) — CREATE OR REPLACE of an existing fn; ACL read back as postgres + service_role only.
-- REVERT: the same statement with ERRCODE = '40001' (20261224162911).

DO $g$ BEGIN
  IF (SELECT md5(prosrc) FROM pg_proc WHERE oid = 'public.ingest_pinnacle_burns(jsonb,bigint,bigint)'::regprocedure) <> 'd7397eff0208cdbf8a8201efc6eadbbf' THEN
    RAISE EXCEPTION 'ingest_pinnacle_burns changed since it was read';
  END IF;
END $g$;

CREATE OR REPLACE FUNCTION public.ingest_pinnacle_burns(p_rows jsonb, p_from bigint, p_to bigint)
RETURNS integer
LANGUAGE plpgsql
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  k_event constant text := 'A.edf9df96c92f4595.Pinnacle.NFT.ResourceDestroyed';
  v_at bigint;
  v_n integer := 0;
BEGIN
  IF p_from IS NULL OR p_to IS NULL OR p_to < p_from THEN
    RAISE EXCEPTION 'ingest_pinnacle_burns: bad window % .. %', p_from, p_to USING ERRCODE = '22023';
  END IF;
  SELECT last_processed_height INTO v_at FROM pinnacle_event_cursors WHERE event_type = k_event FOR UPDATE;
  IF v_at IS NULL THEN
    RAISE EXCEPTION 'ingest_pinnacle_burns: no cursor row' USING ERRCODE = '22023';
  END IF;
  IF v_at <> p_from - 1 THEN
    RAISE EXCEPTION 'ingest_pinnacle_burns: cursor is at %, the window starts at %', v_at, p_from USING ERRCODE = '55000';
  END IF;

  INSERT INTO pinnacle_burn_events (nft_id, edition_id, serial_number, burned_by, tx_hash, block_height, burned_at)
  SELECT x->>'nft_id', x->>'edition_id', (x->>'serial_number')::bigint, x->>'burned_by', x->>'tx_hash',
         (x->>'block_height')::bigint, (x->>'burned_at')::timestamptz
    FROM jsonb_array_elements(COALESCE(p_rows, '[]'::jsonb)) x
  ON CONFLICT (nft_id) DO NOTHING;
  GET DIAGNOSTICS v_n = ROW_COUNT;

  UPDATE pinnacle_event_cursors SET last_processed_height = p_to, updated_at = now() WHERE event_type = k_event;
  RETURN v_n;
END
$function$;
