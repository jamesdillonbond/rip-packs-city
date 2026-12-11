-- 2026-12-10 (Cowork cloud; Trevor: "work autonomously ... Fix any issues you encounter").
--
-- The All Day wallet walk reads a wallet's holdings from Dapper's Atlas index one page at a time through pg_net
-- (lib/chains/flow/allday-studio-holdings.ts; Vercel's egress is refused by Atlas). A page is 100 NFTs and Atlas
-- answers each with its full record: assets, badges, the whole edition, special serials. The walk uses three
-- fields of it: id, editionId, serialNumber.
--
-- Measured 12-10 from net._http_response joined to pg_net_request_log (the 6 h the table keeps):
--   * SearchNftsByOwner: 3,968 responses, 1,891 MB of body, 465 kB each on average. It is the largest thing in
--     that table (all lanes together: 4,167 MB).
--   * By hour (PT): 81 MB at 3 PM, 380 MB at 4 PM, 1,352 MB at 5 PM (2,832 pages), then 45 / 19 / 14 MB. The
--     5 PM hour is the evening seed-wallet-refresh pass.
--   * `atlas_await_response` hands the whole body to the caller, so every one of those bytes is also serialized
--     by Postgres and sent to the Vercel function, which keeps three fields per NFT.
--   * A stored 100-NFT page: 494,318 bytes; the three fields plus isLocked and the pagination block: 6,471 bytes.
--
-- This adds `atlas_await_owner_page(request_id, max_ms)`: the same wait and the same envelope as
-- `atlas_await_response`, with the body cut down inside the database to
--   { nfts: [ { id, editionId, serialNumber, isLocked } ... ], pagination }
-- in the order Atlas returned them. A body with no `nfts` array comes back with `nfts: null`, which the caller's
-- parser already treats as a failed page (never as "holds nothing"). Non-200, timed-out and not-yet-arrived
-- responses answer exactly as `atlas_await_response` does.
--
-- What this does not change: pg_net still stores the full response (that is pg_net, and Atlas offers no field
-- selection that we know of); `atlas_await_response` itself, which the pack-count and Pinnacle readers share.
--
-- anon-exec: revoked (atlas_await_owner_page) — new SECURITY DEFINER reader of net._http_response; service_role only, as atlas_await_response is.
--
-- Read back after apply (12-10 ~9:26 PM PT, against the pages pg_net still held):
--   * 160 of 160 stored 200-status pages: (id, editionId, serialNumber) in order and the pagination block are
--     identical to what atlas_await_response returns (15,529 NFTs); 78 MB of body became 1,264 kB (63x smaller).
--   * 25 of 25 non-200 envelopes identical; an id with no response yet answers the same atlas_timeout envelope;
--     a 200 body with no nfts array answers nfts: null.
--   * has_function_privilege: anon false, authenticated false, service_role true;
--     check_secdef_anon_execute_violations() returned [].
--
-- Revert: point lib/chains/flow/allday-studio-holdings.ts back at atlas_await_response (git revert the code
--         commit), then DROP FUNCTION public.atlas_await_owner_page(bigint, integer);

CREATE OR REPLACE FUNCTION public.atlas_await_owner_page(p_request_id bigint, p_max_ms integer)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $fn$
DECLARE
  v_deadline timestamptz := clock_timestamp() + make_interval(secs => LEAST(GREATEST(p_max_ms, 250), 20000) / 1000.0);
  r record;
  c jsonb;
BEGIN
  LOOP
    SELECT status_code, content, error_msg, timed_out INTO r FROM net._http_response WHERE id = p_request_id;
    IF FOUND THEN
      IF r.status_code = 200 AND NOT COALESCE(r.timed_out, false) THEN
        c := r.content::jsonb;
        RETURN jsonb_build_object(
          'ok', true,
          'body', jsonb_build_object(
            'nfts', CASE WHEN jsonb_typeof(c -> 'nfts') = 'array' THEN (
                      SELECT COALESCE(jsonb_agg(jsonb_build_object(
                               'id', n -> 'id',
                               'editionId', n -> 'editionId',
                               'serialNumber', n -> 'serialNumber',
                               'isLocked', n -> 'isLocked') ORDER BY ord), '[]'::jsonb)
                        FROM jsonb_array_elements(c -> 'nfts') WITH ORDINALITY AS a(n, ord))
                    END,
            'pagination', c -> 'pagination'));
      END IF;
      RETURN jsonb_build_object('ok', false, 'status', r.status_code, 'error', COALESCE(r.error_msg, left(r.content, 200)));
    END IF;
    IF clock_timestamp() > v_deadline THEN
      RETURN jsonb_build_object('ok', false, 'status', NULL, 'error', 'atlas_timeout');
    END IF;
    PERFORM pg_sleep(0.25);
  END LOOP;
END
$fn$;

REVOKE ALL ON FUNCTION public.atlas_await_owner_page(bigint, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.atlas_await_owner_page(bigint, integer) TO service_role;

COMMENT ON FUNCTION public.atlas_await_owner_page(bigint, integer) IS
  'Waits for a pg_net response like atlas_await_response, and returns an Atlas SearchNftsByOwner page cut down to {nfts:[{id,editionId,serialNumber,isLocked}],pagination}. A full page is ~490 kB; this is ~6 kB. Caller: lib/chains/flow/allday-studio-holdings.ts (All Day wallet walk). 2026-12-10.';

DO $chk$
BEGIN
  IF has_function_privilege('anon', 'public.atlas_await_owner_page(bigint, integer)', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.atlas_await_owner_page(bigint, integer)', 'EXECUTE') THEN
    RAISE EXCEPTION 'atlas_await_owner_page: anon/authenticated can execute it';
  END IF;
  IF NOT has_function_privilege('service_role', 'public.atlas_await_owner_page(bigint, integer)', 'EXECUTE') THEN
    RAISE EXCEPTION 'atlas_await_owner_page: service_role cannot execute it';
  END IF;
END
$chk$;
