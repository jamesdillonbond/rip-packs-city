-- audit_20261130_the_4xx_arm_attributes_the_main_tree_watch
--
-- 2026-11-30 (PT, ~5:00 AM; Claude Code cloud, autonomous pass).
--
-- WHY: the 4:13 AM PT sentinel carried a HIGH `pg_net_http_429` row whose six endpoints (per
-- pg_net_request_log, #241) were all GET raw.githubusercontent.com/jamesdillonbond/rip-packs-city/main/<f>
-- -- the seven sentinel files the main-tree watch (20261117233007, pg_cron `rpc-main-tree-watch`,
-- every 10 min) reads. GitHub throttled ONE tick (pipeline_runs main-tree-watch: 1 'unreadable' of
-- 144 ticks in 24 h, 11:xx UTC 11-30; every other tick 'present'). The watch already judges its own
-- reads: a 404 raises CRITICAL main_tree_missing, three consecutive unreadable ticks raise HIGH
-- main_tree_watch_blind (check_main_tree_missing). But check_edge_fn_http_failures() could not
-- attribute the responses -- rpc_main_tree_watch() DELETES its request rows on the next tick, 10 min
-- later, inside the arm's 2 h window -- so a single throttled tick paged as an unknown HIGH.
--
-- WHAT (additive; rpc_main_tree_watch() untouched -- the sold_lane_request_ids shape, 20261127223054):
--   * main_tree_watch_request_ids keeps every request id the watch records (AFTER INSERT trigger on
--     main_tree_watch_requests; backfilled from the current rows), pruned after 3 days by pg_cron.
--   * the arm joins it as lane 'main-tree-watch': INFO for a 429 (GitHub's raw CDN throttling the
--     shared egress; the watch's own 3-consecutive blind arm is the escalation) and for a 404 (the
--     watch's own CRITICAL main_tree_missing arm already pages it, with the file names); HIGH for
--     any other 4xx (the URL shape or host refused us -- the watch is reading nothing).
--   md5-asserted splice against the live body (0120283c75b054509c8451f2e9c323c0), each anchor
--   asserted unique, transform asserted landed.
--
-- anon-exec: revoked (log_main_tree_watch_request_id) — trigger function only; REVOKE FROM PUBLIC, anon, authenticated below.
-- anon-exec: revoked (check_edge_fn_http_failures) — read only by get_pipeline_alerts (SECURITY DEFINER); REVOKE below, asserted.
--
-- REVERT: re-run this file's DO block with the four replacements inverted (or restore the body
--   whose prosrc md5 is 0120283c75b054509c8451f2e9c323c0 from 20261127223054 applied over
--   20261127200810); then
--   SELECT cron.unschedule('rpc-main-tree-watch-request-ids-prune');
--   DROP TRIGGER main_tree_watch_requests_id_log ON public.main_tree_watch_requests;
--   DROP FUNCTION public.log_main_tree_watch_request_id(); DROP TABLE public.main_tree_watch_request_ids;

CREATE TABLE IF NOT EXISTS public.main_tree_watch_request_ids (
  request_id  bigint PRIMARY KEY,
  path        text NOT NULL,
  recorded_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS main_tree_watch_request_ids_recorded_at_idx ON public.main_tree_watch_request_ids (recorded_at);
ALTER TABLE public.main_tree_watch_request_ids ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.main_tree_watch_request_ids FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.main_tree_watch_request_ids TO service_role;

CREATE OR REPLACE FUNCTION public.log_main_tree_watch_request_id()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $f$
BEGIN
  INSERT INTO public.main_tree_watch_request_ids (request_id, path)
  VALUES (NEW.request_id, NEW.path)
  ON CONFLICT (request_id) DO NOTHING;
  RETURN NULL;
END
$f$;
REVOKE ALL ON FUNCTION public.log_main_tree_watch_request_id() FROM PUBLIC, anon, authenticated;

-- main_tree_watch_requests is written every 10 min by pg_cron; the trigger DDL takes a brief lock.
-- (Applied 11-30 without this line, under a clean apply; added for the lock-taking-DDL guard and any replay.)
SET LOCAL lock_timeout = '3s';
DROP TRIGGER IF EXISTS main_tree_watch_requests_id_log ON public.main_tree_watch_requests;
CREATE TRIGGER main_tree_watch_requests_id_log
  AFTER INSERT ON public.main_tree_watch_requests
  FOR EACH ROW EXECUTE FUNCTION public.log_main_tree_watch_request_id();

INSERT INTO public.main_tree_watch_request_ids (request_id, path)
SELECT request_id, path FROM public.main_tree_watch_requests
ON CONFLICT (request_id) DO NOTHING;

DO $mig$
DECLARE
  v_src text; v_new text; v_args text;
  a1 constant text := 'WHEN (SELECT can_attribute FROM bounds) AND (spr.request_id IS NOT NULL OR scs.request_id IS NOT NULL) THEN ''sold-pack-reads''';
  n1 constant text := a1 || E'\n             WHEN (SELECT can_attribute FROM bounds) AND mtw.request_id IS NOT NULL THEN ''main-tree-watch''';
  a2 constant text := 'LEFT JOIN public.sold_lane_request_ids scs ON scs.request_id = r.id AND scs.lane = ''container_search''';
  n2 constant text := a2 || E'\n      LEFT JOIN public.main_tree_watch_request_ids mtw ON mtw.request_id = r.id';
  a3 constant text := 'WHEN ''sold-pack-reads'' THEN 21 ELSE 0 END';
  n3 constant text := 'WHEN ''sold-pack-reads'' THEN 21 WHEN ''main-tree-watch'' THEN 22 ELSE 0 END';
  -- a4: the generic ELSE arm (the one that filed this row); the new lane goes in front of it.
  a4 constant text := '(\n\s*)ELSE(\s+jsonb_build_object\(\s+''severity'', CASE WHEN g\.status_code IN \(401, 403\) THEN ''critical'')';
  n4 constant text :=
       '\1WHEN ''main-tree-watch'' THEN'
    || '\1  jsonb_build_object('
    || '\1    ''severity'', CASE WHEN g.status_code IN (404, 429) THEN ''info'' ELSE ''high'' END,'
    || '\1    ''type'',     ''edge_fn_http_error'','
    || '\1    ''pipeline'', ''main-tree-watch-upstream-'' || g.status_code::text,'
    || '\1    ''detail'',   g.n || '' main-tree watch read(s) (rpc_main_tree_watch -> GET raw.githubusercontent.com/<repo>/main/<sentinel file>) returned HTTP '''
    || '\1                || g.status_code || '' in the last '' || p_window::text'
    || '\1                || ''. ATTRIBUTED, NOT GUESSED: net._http_response.id joined to main_tree_watch_request_ids, which a trigger on '''
    || '\1                || ''main_tree_watch_requests records at dispatch (20261130130000). The watch judges its own reads: a 404 is the '''
    || '\1                || ''CRITICAL main_tree_missing alert (with the file names), three consecutive unreadable ticks are the HIGH '''
    || '\1                || ''main_tree_watch_blind alert -- so a 429 (GitHub''''s raw CDN throttling the shared egress; the next tick re-reads) '''
    || '\1                || ''and a 404 are info here. Any other 4xx is HIGH: the host refused the URL shape and the watch reads nothing. '''
    || '\1                || ''Body: '' || COALESCE(g.sample, ''(empty)'')'
    || '\1  )'
    || '\1ELSE\2';
BEGIN
  SELECT p.prosrc, pg_get_function_arguments(p.oid) INTO v_src, v_args
    FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
   WHERE n.nspname = 'public' AND p.proname = 'check_edge_fn_http_failures';
  IF v_src IS NULL THEN
    RAISE EXCEPTION 'check_edge_fn_http_failures() not found';
  END IF;
  IF md5(v_src) <> '0120283c75b054509c8451f2e9c323c0' THEN
    RAISE EXCEPTION 'base drifted: prosrc md5 % is not the body this splice was written against', md5(v_src);
  END IF;
  IF (length(v_src) - length(replace(v_src, a1, ''))) / length(a1) <> 1
     OR (length(v_src) - length(replace(v_src, a2, ''))) / length(a2) <> 1
     OR (length(v_src) - length(replace(v_src, a3, ''))) / length(a3) <> 1
     OR regexp_count(v_src, a4) <> 1 THEN
    RAISE EXCEPTION 'an anchor is not unique';
  END IF;
  v_new := regexp_replace(replace(replace(replace(v_src, a1, n1), a2, n2), a3, n3), a4, n4);
  IF position('JOIN public.main_tree_watch_request_ids mtw ON mtw.request_id = r.id' in v_new) = 0
     OR position('THEN ''main-tree-watch''' in v_new) = 0
     OR position('''main-tree-watch'' THEN 22' in v_new) = 0
     OR position('''main-tree-watch-upstream-''' in v_new) = 0
     OR regexp_count(v_new, 'CASE WHEN g\.status_code IN \(401, 403\) THEN ''critical''') <> 1 THEN
    RAISE EXCEPTION 'transform did not land';
  END IF;
  EXECUTE format(
    'CREATE OR REPLACE FUNCTION public.check_edge_fn_http_failures(%s) RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp, net AS $f$%s$f$',
    v_args, v_new);
END
$mig$;

REVOKE EXECUTE ON FUNCTION public.check_edge_fn_http_failures(interval) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.check_edge_fn_http_failures(interval) TO postgres, service_role;

DO $mig$
BEGIN
  IF has_function_privilege('anon', 'public.check_edge_fn_http_failures(interval)', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.check_edge_fn_http_failures(interval)', 'EXECUTE') THEN
    RAISE EXCEPTION 'anon/authenticated EXECUTE leaked';
  END IF;
  -- smoke: the spliced body must still execute
  PERFORM public.check_edge_fn_http_failures(interval '2 hours');
END
$mig$;

SELECT cron.schedule('rpc-main-tree-watch-request-ids-prune', '43 4 * * *',
  $$DELETE FROM public.main_tree_watch_request_ids WHERE recorded_at < now() - interval '3 days'$$);

-- POST-APPLY BACKFILL (run by execute_sql the same turn; idempotent): the ids of the throttled tick were
-- already deleted from main_tree_watch_requests, so seed the log from pg_net_request_log (#241). The
-- watch is the only dispatcher to raw.githubusercontent.com/<repo>/main (grep of supabase/migrations).
-- Read back: 1,022 ids; the 4:13 AM PT row re-files as main-tree-watch-upstream-429 · info.
INSERT INTO public.main_tree_watch_request_ids (request_id, path, recorded_at)
SELECT l.request_id, substr(l.path, length('/jamesdillonbond/rip-packs-city/main/')+1), l.dispatched_at
  FROM public.pg_net_request_log l
 WHERE l.host = 'raw.githubusercontent.com' AND l.path LIKE '/jamesdillonbond/rip-packs-city/main/%'
   AND l.dispatched_at > now() - interval '3 days'
ON CONFLICT (request_id) DO NOTHING;
