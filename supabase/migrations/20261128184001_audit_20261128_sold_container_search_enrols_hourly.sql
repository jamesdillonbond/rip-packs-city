-- audit_20261128_sold_container_search_enrols_hourly
--
-- WHAT. run_sold_container_open_search() (pg_cron 946, `3-59/5`): step (1), the enrol scan, runs once an hour (the
-- :03 tick) instead of every 5 minutes. Steps (2) and (3) — reading answered windows and asking the next window of
-- every open search — still run every tick, so a search already in flight walks at the same speed. The run log
-- gains `enrol_ran`, so a tick that skipped the scan does not read as "looked and found nothing".
--
-- WHY. The lane is a finished backfill with a trickle of new work: 70 containers enrolled 11-27 10–11 AM PT, all
-- resolved by 5 PM PT (58 found / 12 exhausted), and 0 enrolled in the 23 h since. Every 5-minute tick still re-ran
-- the enrol scan: isolated EXPLAIN (ANALYZE, BUFFERS) 11-28 ~10:40 AM PT = 2.3 s, 142,734 buffers, returning the 12
-- already-enrolled rows that ON CONFLICT DO NOTHING then discards. Production ticks took 10–29 s each (pipeline_runs
-- sold-container-open-search; #5 query by disk reads, 24 h to 8:05 AM PT: 260 calls, 22.8 s / 19,138 blocks each).
-- Cost to freshness: a newly sold box is enrolled within 60 min instead of 5.
--
-- HOW. md5-asserted splice of the LIVE body (940fc962c675618552ca6086cb6d4111, the 20261127233707 definition), each
-- target asserted to occur exactly as often as expected. No test pins this function.
--
-- anon-exec: unchanged (run_sold_container_open_search) — CREATE OR REPLACE with the same signature and header (SECURITY
-- DEFINER, volatile, search_path public, pg_temp, statement_timeout 60s); EXECUTE stays service_role + postgres only.
--
-- REVERT: CREATE OR REPLACE from supabase/migrations/20261127233707_audit_20261127_sold_pack_work_list.sql (or the body
-- archived in flowty_archive.audit_20261128_sold_container_search_body).

CREATE TABLE IF NOT EXISTS flowty_archive.audit_20261128_sold_container_search_body (
  fn text PRIMARY KEY, prosrc text NOT NULL, md5 text NOT NULL, archived_at timestamptz NOT NULL DEFAULT now());
REVOKE ALL ON flowty_archive.audit_20261128_sold_container_search_body FROM PUBLIC, anon, authenticated;

DO $do$
DECLARE
  v_src text; v_new text; v_n int; v_def text;
  t1 text := '  v_new integer := 0; v_found integer := 0; v_sent integer := 0; v_err text;';
  r1 text := '  v_new integer := 0; v_found integer := 0; v_sent integer := 0; v_err text;' || E'\n' || '  v_enrol_ran boolean := false;';
  t2 text := '    -- (1) enrol new containers' || E'\n' || '    WITH ins AS (';
  r2 text := '    -- (1) enrol new containers -- 2026-11-28: once an hour (the :03 tick of 3-59/5). The scan cost ~142k buffers'
          || E'\n' || '    -- a tick and found nothing new for 23 h; steps (2)/(3) below still run every tick.'
          || E'\n' || '    IF extract(minute from now())::int < 5 THEN'
          || E'\n' || '    v_enrol_ran := true;'
          || E'\n' || '    WITH ins AS (';
  t3 text := '    SELECT count(*) INTO v_new FROM ins;';
  r3 text := '    SELECT count(*) INTO v_new FROM ins;' || E'\n' || '    END IF;';
  t4 text := '''enrolled'', v_new,';
  r4 text := '''enrolled'', v_new, ''enrol_ran'', v_enrol_ran,';
BEGIN
  SELECT prosrc INTO v_src FROM pg_proc WHERE oid = 'public.run_sold_container_open_search(integer)'::regprocedure;
  IF md5(v_src) IS DISTINCT FROM '940fc962c675618552ca6086cb6d4111' THEN
    RAISE EXCEPTION 'run_sold_container_open_search changed (md5 %) — re-read before applying', md5(v_src);
  END IF;
  INSERT INTO flowty_archive.audit_20261128_sold_container_search_body (fn, prosrc, md5)
  VALUES ('run_sold_container_open_search(integer)', v_src, md5(v_src)) ON CONFLICT (fn) DO NOTHING;

  v_new := v_src;
  v_n := (length(v_new) - length(replace(v_new, t1, ''))) / length(t1); IF v_n <> 1 THEN RAISE EXCEPTION 't1 occurs % times', v_n; END IF;
  v_new := replace(v_new, t1, r1);
  v_n := (length(v_new) - length(replace(v_new, t2, ''))) / length(t2); IF v_n <> 1 THEN RAISE EXCEPTION 't2 occurs % times', v_n; END IF;
  v_new := replace(v_new, t2, r2);
  v_n := (length(v_new) - length(replace(v_new, t3, ''))) / length(t3); IF v_n <> 1 THEN RAISE EXCEPTION 't3 occurs % times', v_n; END IF;
  v_new := replace(v_new, t3, r3);
  v_n := (length(v_new) - length(replace(v_new, t4, ''))) / length(t4); IF v_n <> 2 THEN RAISE EXCEPTION 't4 occurs % times', v_n; END IF;
  v_new := replace(v_new, t4, r4);

  EXECUTE format(
    'CREATE OR REPLACE FUNCTION public.run_sold_container_open_search(p_max integer DEFAULT 20) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO %L, %L SET statement_timeout TO %L AS %L',
    'public', 'pg_temp', '60s', v_new);
  RAISE NOTICE 'run_sold_container_open_search spliced: % -> %', md5(v_src), md5(v_new);
END
$do$;
