-- audit_20261214_the_4xx_arm_attributes_the_candy_owner_card_lane
--
-- 2026-12-14 (PT, ~10:00 PM; Claude Code cloud, autonomous pass). Inbox 2026-12-14T2235Z.
--
-- WHY: run_big_spender_candy_usernames() (pg_cron, every 10 min, 20261128025619) reads candy.io card
-- pages through pg_net to name Solana big-spender wallets. check_edge_fn_http_failures() could not
-- join its responses, so a Cloudflare challenge on that host filed as the generic `pg_net_http_403`
-- CRITICAL (12-14 2:30 PM PT) / `pg_net_http_429` HIGH (12-12). The lane DOES record its dispatch id:
-- big_spender_candy_owner_checks.request_id, kept with the collected status_code (errors pruned after
-- 1 day, 200s kept).
--
-- MEASURED BEFORE (12-14 ~9:50 PM PT): the last 200 from candy.io was 11:42 AM PT 12-13; every one of
-- the 12 reads since (4 AM → 8 PM PT 12-14) answered 403. So this is not a base-rate challenge: the
-- lane is BLOCKED, and the pipeline_runs row said ok=true on every tick because `harvested` counted
-- responses, not 200s. The attributed row therefore reads HIGH today, and says why.
--
-- WHAT:
--   * the arm joins big_spender_candy_owner_checks as lane 'candy-owner-cards'. INFO while a 200 has
--     landed in the last 6 h or fewer than 3 reads failed since the last 200; HIGH otherwise (the
--     usernames-lane rule, 20261002150259). Its text names the last 200 and the unnamed-wallet count.
--   * run_big_spender_candy_usernames() logs `harvested_ok` (200s) and `last_200_at` beside
--     `harvested`, so the run row stops reading a blocked lane as a working one. `ok` keeps its
--     meaning (the lane's own steps ran); the arm above is the upstream signal.
--   md5-asserted splice against the live body (e8bd52536ec791e8f54cd8fd45f54a0c), anchors unique,
--   transform asserted landed.
--
-- anon-exec: revoked (check_edge_fn_http_failures) — read only by get_pipeline_alerts (SECURITY DEFINER); REVOKE below, asserted.
-- anon-exec: revoked (run_big_spender_candy_usernames) — pg_cron only; REVOKE below.
--
-- REVERT: re-apply the check_edge_fn_http_failures body with prosrc md5 e8bd52536ec791e8f54cd8fd45f54a0c
--   (this file's DO block with the four replacements inverted), and the run_big_spender_candy_usernames
--   body from 20261128025619.

DO $mig$
DECLARE
  v_src text; v_new text; v_args text;
  a1 constant text := 'WHEN (SELECT can_attribute FROM bounds) AND mtw.request_id IS NOT NULL THEN ''main-tree-watch''';
  n1 constant text := a1 || E'\n             WHEN (SELECT can_attribute FROM bounds) AND cdy.request_id IS NOT NULL THEN ''candy-owner-cards''';
  a2 constant text := 'LEFT JOIN public.main_tree_watch_request_ids mtw ON mtw.request_id = r.id';
  n2 constant text := a2 || E'\n      LEFT JOIN public.big_spender_candy_owner_checks cdy ON cdy.request_id = r.id';
  a3 constant text := 'WHEN ''main-tree-watch'' THEN 22 ELSE 0 END';
  n3 constant text := 'WHEN ''main-tree-watch'' THEN 22 WHEN ''candy-owner-cards'' THEN 23 ELSE 0 END';
  a4 constant text := '(\n\s*)ELSE(\s+jsonb_build_object\(\s+''severity'', CASE WHEN g\.status_code IN \(401, 403\) THEN ''critical'')';
  n4 constant text :=
       '\1WHEN ''candy-owner-cards'' THEN'
    || '\1  jsonb_build_object('
    || '\1    ''severity'', CASE WHEN ((SELECT max(checked_at) FROM public.big_spender_candy_owner_checks WHERE status_code = 200) IS NULL'
    || '\1                       OR (SELECT max(checked_at) FROM public.big_spender_candy_owner_checks WHERE status_code = 200) < now() - interval ''6 hours'')'
    || '\1                      AND (SELECT count(*) FROM public.big_spender_candy_owner_checks'
    || '\1                            WHERE checked_at IS NOT NULL AND status_code IS DISTINCT FROM 200'
    || '\1                              AND checked_at > COALESCE((SELECT max(checked_at) FROM public.big_spender_candy_owner_checks WHERE status_code = 200), ''-infinity''::timestamptz)) >= 3'
    || '\1                     THEN ''high'' ELSE ''info'' END,'
    || '\1    ''type'',     ''edge_fn_http_error'','
    || '\1    ''pipeline'', ''candy-owner-cards-upstream-'' || g.status_code::text,'
    || '\1    ''detail'',   g.n || '' candy.io card-page read(s) (run_big_spender_candy_usernames -> GET candy.io/collectibles/<mint>, names Solana big-spender wallets) returned HTTP '''
    || '\1                || g.status_code || '' in the last '' || p_window::text'
    || '\1                || ''. ATTRIBUTED, NOT GUESSED: net._http_response.id joined to big_spender_candy_owner_checks.request_id, recorded at dispatch. '''
    || '\1                || ''NOTHING IS WRITTEN WRONG: a failed read names nobody and the card is re-asked after its error row ages out (1 day). '''
    || '\1                || ''THIS ROW ESCALATES TO high when no read has answered 200 in 6 h AND 3+ reads since the last 200 all failed '''
    || '\1                || ''(candy.io is challenging every read, not a base rate; wallets stay unnamed). Last 200: '''
    || '\1                || COALESCE(to_char((SELECT max(checked_at) FROM public.big_spender_candy_owner_checks WHERE status_code = 200) AT TIME ZONE ''UTC'', ''YYYY-MM-DD HH24:MI'') || ''Z'', ''never'')'
    || '\1                || ''; Solana big spenders still unnamed: '''
    || '\1                || (SELECT count(*) FROM public.big_spender_wallets WHERE chain = ''solana'' AND username IS NULL AND NOT muted)'
    || '\1                || ''. Body: '' || COALESCE(g.sample, ''(empty)'')'
    || '\1  )'
    || '\1ELSE\2';
BEGIN
  SELECT p.prosrc, pg_get_function_arguments(p.oid) INTO v_src, v_args
    FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
   WHERE n.nspname = 'public' AND p.proname = 'check_edge_fn_http_failures';
  IF v_src IS NULL THEN
    RAISE EXCEPTION 'check_edge_fn_http_failures() not found';
  END IF;
  IF md5(v_src) <> 'e8bd52536ec791e8f54cd8fd45f54a0c' THEN
    RAISE EXCEPTION 'base drifted: prosrc md5 % is not the body this splice was written against', md5(v_src);
  END IF;
  IF (length(v_src) - length(replace(v_src, a1, ''))) / length(a1) <> 1
     OR (length(v_src) - length(replace(v_src, a2, ''))) / length(a2) <> 1
     OR (length(v_src) - length(replace(v_src, a3, ''))) / length(a3) <> 1
     OR regexp_count(v_src, a4) <> 1 THEN
    RAISE EXCEPTION 'an anchor is not unique';
  END IF;
  v_new := regexp_replace(replace(replace(replace(v_src, a1, n1), a2, n2), a3, n3), a4, n4);
  IF position('JOIN public.big_spender_candy_owner_checks cdy ON cdy.request_id = r.id' in v_new) = 0
     OR position('THEN ''candy-owner-cards''' in v_new) = 0
     OR position('''candy-owner-cards'' THEN 23' in v_new) = 0
     OR position('''candy-owner-cards-upstream-''' in v_new) = 0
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

-- run_big_spender_candy_usernames: same body as live (read immediately before), plus harvested_ok / last_200_at.
DO $mig$
DECLARE
  v_src text; v_new text;
  a1 constant text := '    SELECT count(*) INTO v_harvested FROM got;';
  n1 constant text := '    SELECT count(*), count(*) FILTER (WHERE got.status_code = 200) INTO v_harvested, v_harvested_ok FROM got;';
  a2 constant text := '      RETURNING c.request_id';
  n2 constant text := '      RETURNING c.request_id, c.status_code';
  a3 constant text := '  v_harvested integer := 0;';
  n3 constant text := '  v_harvested integer := 0; v_harvested_ok integer := 0;';
  a4 constant text := 'jsonb_build_object(''harvested'', v_harvested, ''expired'', v_expired, ''cleared''';
  n4 constant text := 'jsonb_build_object(''harvested'', v_harvested, ''harvested_ok'', v_harvested_ok, '
                   || '''last_200_at'', (SELECT max(checked_at) FROM public.big_spender_candy_owner_checks WHERE status_code = 200), ''expired'', v_expired, ''cleared''';
BEGIN
  SELECT p.prosrc INTO v_src FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
   WHERE n.nspname = 'public' AND p.proname = 'run_big_spender_candy_usernames';
  IF v_src IS NULL THEN RAISE EXCEPTION 'run_big_spender_candy_usernames() not found'; END IF;
  IF (length(v_src) - length(replace(v_src, a1, ''))) / length(a1) <> 1
     OR (length(v_src) - length(replace(v_src, a2, ''))) / length(a2) <> 1
     OR (length(v_src) - length(replace(v_src, a3, ''))) / length(a3) <> 1
     OR (length(v_src) - length(replace(v_src, a4, ''))) / length(a4) <> 1 THEN
    RAISE EXCEPTION 'run_big_spender_candy_usernames: an anchor is not unique';
  END IF;
  v_new := replace(replace(replace(replace(v_src, a1, n1), a2, n2), a3, n3), a4, n4);
  EXECUTE format(
    'CREATE OR REPLACE FUNCTION public.run_big_spender_candy_usernames() RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $f$%s$f$',
    v_new);
END
$mig$;

REVOKE EXECUTE ON FUNCTION public.run_big_spender_candy_usernames() FROM PUBLIC, anon, authenticated;

DO $mig$
BEGIN
  IF has_function_privilege('anon', 'public.check_edge_fn_http_failures(interval)', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.check_edge_fn_http_failures(interval)', 'EXECUTE')
     OR has_function_privilege('anon', 'public.run_big_spender_candy_usernames()', 'EXECUTE') THEN
    RAISE EXCEPTION 'anon/authenticated EXECUTE leaked';
  END IF;
  -- smoke: the spliced body must still execute
  PERFORM public.check_edge_fn_http_failures(interval '2 hours');
END
$mig$;
