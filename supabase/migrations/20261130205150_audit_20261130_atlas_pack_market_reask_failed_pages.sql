-- 2026-11-30 · atlas_pack_market_tick: re-ask a page that failed for good IN THE SAME PASS after a 5-min
-- cooldown, instead of stranding the whole pass until PASS_ABANDON (60 min).
--
-- MEASURED 11-30: Dapper Studio's pack GraphQL answered HTTP 530 from ~10:55 AM PT, so the Atlas book was
-- the only pack ask book. Top Shot and Golazos fell back to it (snapshot-pack-asks source=atlas). All Day
-- could not: its last COMPLETE nfl pass finished 8:58 AM PT, past ATLAS_BOOK_MAX_AGE (2 h), because every
-- nfl pass since (10:05 AM, 11:06 AM, 12:06 PM PT) had one page lose three consecutive 1-minute Cloudflare
-- 403 challenges -- the 12:06 one was page 0, so the pass never even sized. Each loss stranded the pass for
-- the full 60-minute abandon window. /api/pack-listings (All Day) and the All Day leg of snapshot-pack-asks
-- answered 503 / ok:false the whole time.
--
-- The change: in the dispatch section, before the regular page loop, any offset of the current incomplete
-- pass whose every request has drained with none landing, and whose last failure is >= 5 min old, is
-- re-asked at attempt 1 (under the same MAX_INFLIGHT cap and the same Atlas-challenge hold). A page out of
-- attempts still fails its run (ok=false) -- the count stays honest; the pass is simply not thrown away.
-- New field: pages_reasked (log extra + return).
--
-- Base verified: live prosrc md5 fa351647a22c38b581b2c9482a05ce72 == 20261101022135 body == pinned test copy.
--
-- REVERT: re-apply the atlas_pack_market_tick definition from 20261101022135_audit_20261031_atlas_pack_market_book.sql.

CREATE OR REPLACE FUNCTION public.atlas_pack_market_tick()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  MAX_ATTEMPTS  constant integer  := 3;
  PER_TICK      constant integer  := 4;   -- pages dispatched per product per minute
  MAX_INFLIGHT  constant integer  := 4;   -- undrained pages per product
  PASS_EVERY    constant interval := interval '15 minutes';
  PASS_ABANDON  constant interval := interval '60 minutes';
  -- 2026-11-30: a page that failed for good is re-asked IN THE SAME PASS after this cooldown,
  -- instead of stranding the pass until PASS_ABANDON. Measured that day: one page losing three
  -- consecutive 1-minute 403 challenges cost a whole nfl pass, three passes in a row (10:05 AM,
  -- 11:06 AM, 12:06 PM PT), so the All Day fallback book went 4 h without a complete walk --
  -- through a Studio HTTP 530 outage, when it was the only book there was.
  REASK_COOLDOWN constant interval := interval '5 minutes';
  v_started   timestamptz := clock_timestamp();
  r           record;
  s           record;
  v_body      jsonb;
  v_retry     boolean;
  v_n         integer;
  v_pages     integer := 0;
  v_failed    integer := 0;
  v_retried   integer := 0;
  v_written   integer := 0;
  v_sent      integer := 0;
  v_completed jsonb := '[]'::jsonb;
  v_errors    jsonb := '[]'::jsonb;
  v_market    integer;
  v_market403 integer;
  v_held      boolean;
  v_inflight  integer;
  v_k         integer;
  v_ok_pages  integer;
  v_reasked   integer := 0;
  q2          record;
BEGIN
  DELETE FROM public.atlas_pack_market_requests WHERE drained_at < now() - interval '2 days';

  -- ── drain ────────────────────────────────────────────────────────────────
  FOR r IN
    SELECT q.request_id, q.product, q.offset_at, q.attempt, q.pass_started_at,
           h.status_code, h.error_msg, h.content, (h.id IS NOT NULL) AS has_resp
      FROM public.atlas_pack_market_requests q
      LEFT JOIN net._http_response h ON h.id = q.request_id
     WHERE q.drained_at IS NULL
       AND (h.id IS NOT NULL OR q.dispatched_at < now() - interval '10 minutes')
     ORDER BY q.request_id
     LIMIT 60
  LOOP
    v_pages := v_pages + 1;
    v_body := CASE WHEN r.has_resp AND r.status_code = 200 AND r.content IS NOT NULL
                        AND pg_input_is_valid(r.content, 'jsonb') THEN r.content::jsonb END;
    IF v_body IS NULL OR jsonb_typeof(v_body -> 'distributions') IS DISTINCT FROM 'array' THEN
      v_retry := r.attempt < MAX_ATTEMPTS
                 AND (NOT r.has_resp OR r.status_code IS NULL
                      OR r.status_code IN (403, 408, 429) OR r.status_code >= 500);
      UPDATE public.atlas_pack_market_requests
         SET drained_at = clock_timestamp(), status_code = r.status_code,
             error = CASE WHEN v_retry THEN 'retried ' ELSE '' END
                  || CASE WHEN NOT r.has_resp THEN 'no-response'
                          ELSE coalesce(r.status_code::text, 'no-status') || ': ' || left(coalesce(r.error_msg, r.content, ''), 200) END
       WHERE request_id = r.request_id;
      IF v_retry THEN
        PERFORM public.atlas_pack_market_request_page(r.product, r.offset_at, r.attempt + 1, r.pass_started_at);
        v_retried := v_retried + 1;
      ELSE
        v_failed := v_failed + 1;
        v_errors := v_errors || jsonb_build_object('product', r.product, 'offset', r.offset_at,
                      'status', r.status_code, 'has_response', r.has_resp);
      END IF;
      CONTINUE;
    END IF;

    v_n := public.atlas_pack_market_ingest_page(r.product, v_body, r.pass_started_at);
    v_written := v_written + v_n;
    UPDATE public.atlas_pack_market_requests
       SET drained_at = clock_timestamp(), status_code = 200, rows_upserted = v_n
     WHERE request_id = r.request_id;
    -- The first page of a pass sizes it. totalCount is a string on the wire.
    IF r.offset_at = 0 AND v_body -> 'pagination' ->> 'totalCount' ~ '^[0-9]+$' THEN
      UPDATE public.atlas_pack_market_state
         SET pages_expected = greatest(1, ceil(((v_body -> 'pagination' ->> 'totalCount')::integer) / 100.0)::integer),
             updated_at = now()
       WHERE product = r.product AND pass_started_at = r.pass_started_at;
    END IF;
  END LOOP;

  -- ── completion: a pass is the book only when EVERY page of it landed ─────
  FOR s IN SELECT * FROM public.atlas_pack_market_state LOOP
    IF s.pass_started_at IS NOT NULL AND s.pages_expected IS NOT NULL
       AND s.last_complete_pass_started_at IS DISTINCT FROM s.pass_started_at THEN
      SELECT count(DISTINCT q.offset_at) INTO v_ok_pages
        FROM public.atlas_pack_market_requests q
       WHERE q.product = s.product AND q.pass_started_at = s.pass_started_at AND q.rows_upserted IS NOT NULL
         AND q.offset_at < s.pages_expected * 100;
      IF v_ok_pages >= s.pages_expected THEN
        UPDATE public.atlas_pack_market_state
           SET last_complete_pass_started_at = s.pass_started_at, last_complete_at = clock_timestamp(), updated_at = now()
         WHERE product = s.product;
        v_completed := v_completed || to_jsonb(s.product);
      END IF;
    END IF;
  END LOOP;

  -- ── dispatch ─────────────────────────────────────────────────────────────
  -- Hold while the Atlas market lane is being challenged (topshot_pack_supply_tick's rule):
  -- that lane is the one the moment Sniper reads, this one is the fallback book.
  SELECT count(*), count(*) FILTER (WHERE error LIKE 'atlas 403%')
    INTO v_market, v_market403
    FROM public.topshot_atlas_market_requests
   WHERE dispatched_at > now() - interval '10 minutes' AND drained_at IS NOT NULL;
  v_held := v_market >= 4 AND v_market403 * 2 > v_market;

  IF NOT v_held THEN
    FOR s IN SELECT * FROM public.atlas_pack_market_state ORDER BY product LOOP
      -- A new pass: none yet, the last one completed and is PASS_EVERY old, or it has
      -- been stuck for PASS_ABANDON (a page out of attempts never completes it).
      IF s.pass_started_at IS NULL
         OR (s.last_complete_pass_started_at = s.pass_started_at AND s.pass_started_at < now() - PASS_EVERY)
         OR s.pass_started_at < now() - PASS_ABANDON THEN
        UPDATE public.atlas_pack_market_state
           SET pass_started_at = clock_timestamp(), next_offset = 0, pages_expected = NULL, updated_at = now()
         WHERE product = s.product
        RETURNING * INTO s;
      END IF;
      SELECT count(*) INTO v_inflight FROM public.atlas_pack_market_requests
       WHERE product = s.product AND drained_at IS NULL;
      -- Re-ask (attempt 1) an offset of THIS incomplete pass whose every request has drained and
      -- none landed, once its last failure is REASK_COOLDOWN old. Page 0 included: an unsized pass
      -- dispatches nothing else, so a lost page 0 is the costliest page to strand.
      IF s.last_complete_pass_started_at IS DISTINCT FROM s.pass_started_at THEN
        FOR q2 IN
          SELECT q.offset_at
            FROM public.atlas_pack_market_requests q
           WHERE q.product = s.product AND q.pass_started_at = s.pass_started_at
             AND (s.pages_expected IS NULL OR q.offset_at < s.pages_expected * 100)
           GROUP BY q.offset_at
          HAVING bool_and(q.drained_at IS NOT NULL) AND bool_and(q.rows_upserted IS NULL)
             AND max(q.drained_at) < now() - REASK_COOLDOWN
           ORDER BY q.offset_at
           LIMIT greatest(MAX_INFLIGHT - v_inflight, 0)
        LOOP
          PERFORM public.atlas_pack_market_request_page(s.product, q2.offset_at, 1, s.pass_started_at);
          v_inflight := v_inflight + 1; v_sent := v_sent + 1; v_reasked := v_reasked + 1;
        END LOOP;
      END IF;
      v_k := 0;
      WHILE v_k < PER_TICK AND v_inflight < MAX_INFLIGHT
            -- Page 0 alone until it sizes the pass; then up to the last page.
            AND ((s.pages_expected IS NULL AND s.next_offset = 0)
                 OR (s.pages_expected IS NOT NULL AND s.next_offset < s.pages_expected * 100)) LOOP
        PERFORM public.atlas_pack_market_request_page(s.product, s.next_offset, 1, s.pass_started_at);
        UPDATE public.atlas_pack_market_state SET next_offset = next_offset + 100, updated_at = now()
         WHERE product = s.product RETURNING * INTO s;
        v_k := v_k + 1; v_inflight := v_inflight + 1; v_sent := v_sent + 1;
      END LOOP;
    END LOOP;
  END IF;

  IF v_pages > 0 THEN
    -- ok = no page failed for good AND the tick moved a walk forward (rows written, or a page
    -- re-asked that may still land). rows_written = dist rows actually upserted.
    PERFORM public.log_pipeline_run(
      'atlas-pack-market', v_started, v_pages, v_written, v_failed,
      v_failed = 0 AND (v_written > 0 OR v_retried > 0),
      CASE WHEN v_failed > 0 THEN v_failed || ' page(s) failed' END,
      NULL, NULL, NULL,
      jsonb_build_object('pages', v_pages, 'pages_failed', v_failed, 'pages_retried', v_retried,
                         'pages_reasked', v_reasked,
                         'rows_upserted', v_written, 'pages_sent', v_sent, 'held', v_held,
                         'passes_completed', v_completed, 'errors_sample', v_errors));
  END IF;
  RETURN jsonb_build_object('pages', v_pages, 'pages_failed', v_failed, 'pages_retried', v_retried,
                            'pages_reasked', v_reasked,
                            'rows_upserted', v_written, 'pages_sent', v_sent, 'held', v_held,
                            'passes_completed', v_completed);
END;
$function$;

REVOKE ALL ON FUNCTION public.atlas_pack_market_tick() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.atlas_pack_market_tick() TO service_role;
