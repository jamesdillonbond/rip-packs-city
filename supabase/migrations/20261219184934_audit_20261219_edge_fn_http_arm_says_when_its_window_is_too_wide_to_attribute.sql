-- audit_20261219_edge_fn_http_arm_says_when_its_window_is_too_wide_to_attribute
--
-- WHAT HAPPENED (2026-12-19, 10:37 AM PT). A scheduled read-only task called
--   SELECT public.check_edge_fn_http_failures(interval '24 hours')
-- and got two rows: `pg_net_http_403` CRITICAL (425 calls) and `pg_net_http_400` HIGH (371 calls).
-- It reported both to Trevor's phone as live alerts. Neither was. At the 2-hour window
-- get_pipeline_alerts reads -- and at 6 and 12 hours -- the same answers file as seven `info` rows,
-- each attributed to its lane (Cloudflare challenges on the older Atlas host that are retried, and
-- 382 of 382 HTTP 400s being the hydrator's designed "panic: no nft" for a Moment that has moved).
--
-- WHY THE FUNCTION ANSWERED THAT WAY. It is the designed fallback of 20260905110532: attribution is
-- claimed only for windows of 12 hours or less (`bounds.can_attribute`), because past a request
-- table's retention "absent" means "pruned", not "not this lane". A wider window degrades to the
-- ORIGINAL text at the ORIGINAL severity for everything. That bound is load-bearing and stays.
--
-- THE DEFECT IS THE TEXT, NOT THE BOUND. At a wide window the generic row still read
--   "... NOT attributable to the Atlas editions walk, the Atlas market feed or the pack-pull chain
--    hydrator (all three ARE attributable, by a request_id join, and their failures are reported as
--    separate rows)"
-- which is true at 12 hours or less and false at 24: nothing is separated there, and no row says so.
-- A failed attribution rendered as an answer -- the reader cannot tell "we looked and it is nobody's"
-- from "we did not look".
--
-- THE CHANGE. One splice: the generic arm's detail now LEADS with a sentence when
-- `can_attribute` is false. Severity, type, pipeline name, and every other arm are untouched, and at
-- 12 hours or less the CASE yields '' so the detail is byte-identical to before.
--   Rehearsed before this apply on a pg_temp copy of the spliced body, against the live function, same
--   minute: 2 hours 7 of 7 rows md5-identical, 12 hours 7 of 7 md5-identical, 24 hours both generic
--   rows lead with the sentence at critical / high.
--
-- NOT DONE HERE, RECORDED SO IT IS NOT REDISCOVERED AS NEW: the attributed rows' percentages are
-- diluted at windows over 6 hours -- net._http_response keeps about 6 hours, so the numerator stops
-- growing while the dispatched denominator keeps counting (market feed read 2.8% at 6 hours and 1.4%
-- at 12 hours over the same 49 challenges). Production reads 2 hours, where it does not bite.
--
-- anon-exec: unchanged (check_edge_fn_http_failures) -- in-place splice of an existing function, no new overload; ACL preserved, read before this apply with has_function_privilege: anon=false, authenticated=false.
--
-- REVERT. Splice the sentence back out (the function is not pinned; its body is assembled by splices):
--   DO $$ DECLARE s text; d text; BEGIN
--     SELECT prosrc, pg_get_functiondef(oid) INTO s, d FROM pg_proc
--      WHERE oid = 'public.check_edge_fn_http_failures(interval)'::regprocedure;
--     EXECUTE replace(d, s, regexp_replace(s,
--       'CASE WHEN \(SELECT can_attribute FROM bounds\) THEN '''' ELSE ''ATTRIBUTION IS OFF AT THIS WINDOW.*?'' END \|\| ', ''));
--   END $$;
-- and confirm md5(prosrc) = 'c039ca5aca76e66f8e65e98ff8783cee' (the body this file was written against).

DO $mig$
DECLARE
  v_src text; v_new text; v_def text; v_wide jsonb; v_narrow jsonb;
  c_fn constant regprocedure := 'public.check_edge_fn_http_failures(interval)'::regprocedure;
  a1 constant text := $a$g.n || ' pg_net-dispatched call(s) returned HTTP '$a$;
  n1 constant text := $n$CASE WHEN (SELECT can_attribute FROM bounds) THEN '' ELSE 'ATTRIBUTION IS OFF AT THIS WINDOW: p_window is over 12 hours, so no lane is separated and this row POOLS the answers of every lane at the original severity -- including outcomes that file as info at 12 hours or less (a moved-Moment panic, a Cloudflare challenge that is retried). This is the wide-window fallback of 20260905110532 and cannot tell a designed outcome from an outage: re-read at 12 hours or less (get_pipeline_alerts reads 2 hours) and judge those rows. The text after this sentence describes the 12-hour-or-less case. ' END || $n$ || a1;
BEGIN
  SELECT prosrc INTO v_src FROM pg_proc WHERE oid = c_fn;
  IF md5(v_src) <> 'c039ca5aca76e66f8e65e98ff8783cee' THEN
    IF position('ATTRIBUTION IS OFF AT THIS WINDOW' in v_src) > 0 THEN
      RETURN;   -- already spliced: replay is a no-op
    END IF;
    RAISE EXCEPTION 'premise: check_edge_fn_http_failures changed since read (md5 %)', md5(v_src);
  END IF;
  IF (length(v_src) - length(replace(v_src, a1, ''))) / length(a1) <> 1 THEN
    RAISE EXCEPTION 'the anchor is not unique';
  END IF;
  v_new := replace(v_src, a1, n1);
  IF (length(v_new) - length(replace(v_new, 'ATTRIBUTION IS OFF AT THIS WINDOW', ''))) / length('ATTRIBUTION IS OFF AT THIS WINDOW') <> 1
     OR regexp_count(v_new, 'CASE WHEN g\.status_code IN \(401, 403\) THEN ''critical''') <> regexp_count(v_src, 'CASE WHEN g\.status_code IN \(401, 403\) THEN ''critical''')
     OR regexp_count(v_new, 'p_window <= interval ''12 hours''') <> 1 THEN
    RAISE EXCEPTION 'transform did not land, or touched severity or the bound';
  END IF;
  v_def := pg_get_functiondef(c_fn);
  IF (length(v_def) - length(replace(v_def, v_src, ''))) / length(v_src) <> 1 THEN
    RAISE EXCEPTION 'def does not carry prosrc verbatim';
  END IF;
  EXECUTE replace(v_def, v_src, v_new);
  IF (SELECT md5(prosrc) FROM pg_proc WHERE oid = c_fn) <> md5(v_new) THEN RAISE EXCEPTION 'post: body did not land'; END IF;
  IF has_function_privilege('anon', 'public.check_edge_fn_http_failures(interval)', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.check_edge_fn_http_failures(interval)', 'EXECUTE') THEN
    RAISE EXCEPTION 'post: anon/authenticated EXECUTE leaked';
  END IF;

  -- Controls, both directions (a failure here rolls the whole migration back).
  -- NO-CHANGE control: at the window production reads, no row may carry the sentence.
  v_narrow := public.check_edge_fn_http_failures(interval '2 hours');
  IF jsonb_typeof(v_narrow) = 'array' AND EXISTS (
       SELECT 1 FROM jsonb_array_elements(v_narrow) e
        WHERE e->>'detail' LIKE '%ATTRIBUTION IS OFF AT THIS WINDOW%') THEN
    RAISE EXCEPTION 'control: the sentence appeared at 2 hours';
  END IF;
  -- POSITIVE control: past the bound, every generic row must LEAD with it, at its original severity.
  v_wide := public.check_edge_fn_http_failures(interval '24 hours');
  IF jsonb_typeof(v_wide) = 'array' AND EXISTS (
       SELECT 1 FROM jsonb_array_elements(v_wide) e
        WHERE e->>'pipeline' LIKE 'pg\_net\_http\_%'
          AND (e->>'detail' NOT LIKE 'ATTRIBUTION IS OFF AT THIS WINDOW%'
               OR e->>'severity' IS DISTINCT FROM CASE WHEN e->>'pipeline' IN ('pg_net_http_401', 'pg_net_http_403') THEN 'critical' ELSE 'high' END)) THEN
    RAISE EXCEPTION 'control: a generic row past the bound does not lead with the sentence, or changed severity';
  END IF;
END
$mig$;
