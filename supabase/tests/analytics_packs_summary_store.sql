-- DB invariant: the Analytics pack summary's stored copy (2026-12-24).
--   public.refresh_analytics_packs_summary_store()  runs the walk once and stores the answer
--   public.analytics_packs_summary_stored()         what /api/analytics/packs/summary reads
-- Claims they must keep:
--
--   1. After a refresh the reader answers from the stored row and does NOT run the walk, and says
--      `source: stored`. (The walk is 54,000 blocks; five servers starting it at once after a
--      deploy is what this exists to stop.)
--   2. A stored row more than 30 minutes old is never served: the reader runs the walk and says
--      `source: walk`. With no stored row at all it does the same.
--   3. A walk that RAISES leaves the stored row exactly as it was, and the refresh says
--      ok = false with the error. A statement-timeout kill (57014) is recorded the same way:
--      the handler names query_canceled.
--   4. An answer with no collections object, or one that names no collection, is not stored.
--   5. There is one row, however many refreshes run.
--   6. anon and authenticated can execute neither function and cannot read the table.
--
-- The DDL below is VERBATIM from the committed migration
-- (supabase/migrations/20261225191513_audit_20261224_analytics_packs_summary_store.sql).
-- __tests__/db-invariants-drift-guard.test.ts fails CI on drift.
--
-- Runs inside a rolled-back transaction so it leaves no residue.

BEGIN;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN CREATE ROLE anon; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN CREATE ROLE authenticated; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN CREATE ROLE service_role; END IF;
END $$;

-- Stand-in for the walk. A sequence counts the calls (nextval is allowed inside the STABLE reader,
-- an INSERT is not), and a one-row switch makes it answer, answer badly, raise or stall.
CREATE SEQUENCE public.walk_calls_t;
CREATE TABLE public.walk_switch_t (mode text NOT NULL, marker text NOT NULL);
INSERT INTO public.walk_switch_t VALUES ('ok', 'first');
CREATE FUNCTION public.analytics_packs_summary(p_collections text[])
RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE s record;
BEGIN
  PERFORM nextval('public.walk_calls_t');
  SELECT * INTO s FROM public.walk_switch_t;
  IF s.mode = 'raise' THEN RAISE EXCEPTION 'walk failed on purpose'; END IF;
  IF s.mode = 'stall' THEN PERFORM pg_sleep(5); END IF;
  IF s.mode = 'no_collections' THEN RETURN jsonb_build_object('as_of', now()); END IF;
  IF s.mode = 'empty' THEN RETURN jsonb_build_object('collections', '{}'::jsonb, 'as_of', now()); END IF;
  IF s.mode = 'null' THEN RETURN NULL; END IF;
  RETURN jsonb_build_object(
    'collections', jsonb_build_object(
      'topshot', jsonb_build_object('packs_tracked', 3, 'marker', s.marker),
      'allday',  jsonb_build_object('packs_tracked', 2, 'marker', s.marker)),
    'as_of', now(),
    'note', 'stub');
END $$;
CREATE FUNCTION public.walks_t() RETURNS bigint LANGUAGE sql AS
  $$ SELECT CASE WHEN is_called THEN last_value ELSE 0 END FROM public.walk_calls_t $$;

-- ── VERBATIM from the migration ───────────────────────────────────────────────
CREATE TABLE public.analytics_packs_summary_store (
  id          boolean     PRIMARY KEY DEFAULT true CHECK (id),
  payload     jsonb       NOT NULL,
  computed_at timestamptz NOT NULL,
  compute_ms  integer     NOT NULL
);
ALTER TABLE public.analytics_packs_summary_store ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.analytics_packs_summary_store FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public.refresh_analytics_packs_summary_store()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $fn$
DECLARE
  v_t0   timestamptz := clock_timestamp();
  v      jsonb;
  v_keys integer;
  v_ms   integer;
BEGIN
  v := public.analytics_packs_summary(NULL);

  -- Only a real answer is stored. An answer of the wrong shape, or one that names no collection,
  -- would be served for the next 30 minutes as the state of every pack market.
  IF v IS NULL OR jsonb_typeof(v->'collections') IS DISTINCT FROM 'object' THEN
    RETURN jsonb_build_object('ok', false, 'written', 0,
      'error', 'analytics_packs_summary answered without a collections object; the stored copy is left as it was');
  END IF;
  SELECT count(*) INTO v_keys FROM jsonb_object_keys(v->'collections');
  IF v_keys = 0 THEN
    RETURN jsonb_build_object('ok', false, 'written', 0,
      'error', 'analytics_packs_summary named no collection; the stored copy is left as it was');
  END IF;

  v_ms := (extract(epoch FROM clock_timestamp() - v_t0) * 1000)::integer;
  -- computed_at is now(): the moment the walk STARTED, the same instant the answer carries as `as_of`.
  INSERT INTO public.analytics_packs_summary_store (id, payload, computed_at, compute_ms)
  VALUES (true, v, now(), v_ms)
  ON CONFLICT (id) DO UPDATE
    SET payload = EXCLUDED.payload, computed_at = EXCLUDED.computed_at, compute_ms = EXCLUDED.compute_ms;

  RETURN jsonb_build_object('ok', true, 'written', 1, 'collections', v_keys, 'compute_ms', v_ms);
EXCEPTION WHEN query_canceled OR OTHERS THEN
  -- query_canceled is named: OTHERS alone does not catch a statement-timeout kill (57014), and a
  -- killed walk is the failure this lane is most likely to meet. Nothing follows but the RETURN.
  RETURN jsonb_build_object('ok', false, 'written', 0, 'error', SQLERRM, 'sqlstate', SQLSTATE);
END
$fn$;

REVOKE EXECUTE ON FUNCTION public.refresh_analytics_packs_summary_store() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.refresh_analytics_packs_summary_store() TO postgres;

CREATE FUNCTION public.analytics_packs_summary_stored()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $fn$
DECLARE
  v_payload jsonb;
BEGIN
  SELECT s.payload INTO v_payload
    FROM public.analytics_packs_summary_store s
   WHERE s.id
     AND s.computed_at >= now() - interval '30 minutes';
  IF FOUND THEN
    RETURN v_payload || jsonb_build_object('source', 'stored');
  END IF;
  -- No stored answer young enough (the refresher has not run yet, or has missed two ticks):
  -- answer by the walk, as before, and say so. An old stored answer is never served.
  RETURN public.analytics_packs_summary(NULL) || jsonb_build_object('source', 'walk');
END
$fn$;

REVOKE EXECUTE ON FUNCTION public.analytics_packs_summary_stored() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.analytics_packs_summary_stored() TO postgres, service_role;
-- ── end VERBATIM ──────────────────────────────────────────────────────────────

-- 2 (no row): the reader runs the walk and says so.
SELECT _assert_eq(public.analytics_packs_summary_stored()->>'source', 'walk', 'no stored row: the reader walks');
SELECT _assert_eq(public.walks_t()::text, '1', 'no stored row: exactly one walk');

-- 1: a refresh stores the answer; the reader then answers from it without walking.
SELECT _assert_eq(public.refresh_analytics_packs_summary_store()->>'ok', 'true', 'refresh reports ok');
SELECT _assert_eq(public.walks_t()::text, '2', 'the refresh ran the walk once');
SELECT _assert_eq((SELECT count(*)::text FROM public.analytics_packs_summary_store), '1', 'one stored row');
UPDATE public.walk_switch_t SET marker = 'second';
SELECT _assert_eq(public.analytics_packs_summary_stored()->>'source', 'stored', 'a young stored row is served');
SELECT _assert_eq(public.analytics_packs_summary_stored()->'collections'->'topshot'->>'marker', 'first',
                  'the served answer is the STORED one, not a fresh walk');
SELECT _assert_eq(public.analytics_packs_summary_stored()->'collections'->'allday'->>'packs_tracked', '2',
                  'every collection of the walk is in the stored answer');
SELECT _assert_eq(public.walks_t()::text, '2', 'three reads of a young stored row ran no walk');
SELECT _assert((public.analytics_packs_summary_stored()->>'as_of') IS NOT NULL, 'the stored answer keeps its as_of');

-- 5: a second refresh replaces the row; there is still one.
SELECT _assert_eq(public.refresh_analytics_packs_summary_store()->>'written', '1', 'second refresh writes');
SELECT _assert_eq((SELECT count(*)::text FROM public.analytics_packs_summary_store), '1', 'still one stored row');
SELECT _assert_eq(public.analytics_packs_summary_stored()->'collections'->'topshot'->>'marker', 'second',
                  'the second refresh replaced the stored answer');

-- 3 (raise): the stored row is untouched and the refresh says what failed.
UPDATE public.walk_switch_t SET mode = 'raise', marker = 'third';
CREATE TEMP TABLE before_t AS SELECT payload, computed_at, compute_ms FROM public.analytics_packs_summary_store;
CREATE TEMP TABLE r_raise_t AS SELECT public.refresh_analytics_packs_summary_store() AS r;
SELECT _assert_eq((SELECT r->>'ok' FROM r_raise_t), 'false', 'a walk that raises: ok is false');
SELECT _assert_eq((SELECT r->>'written' FROM r_raise_t), '0', 'a walk that raises: nothing written');
SELECT _assert((SELECT r->>'error' FROM r_raise_t) LIKE '%walk failed on purpose%', 'a walk that raises: the error is recorded');
SELECT _assert((SELECT count(*) = 1 FROM public.analytics_packs_summary_store s, before_t b
                 WHERE s.payload = b.payload AND s.computed_at = b.computed_at AND s.compute_ms = b.compute_ms),
               'a walk that raises leaves the stored row exactly as it was');
SELECT _assert_eq(public.analytics_packs_summary_stored()->'collections'->'topshot'->>'marker', 'second',
                  'after a failed refresh the reader still serves the last good answer');

-- 3 (57014): a statement-timeout kill is recorded the same way. The timeout is armed as its own
-- statement; inside the block it would arm nothing.
UPDATE public.walk_switch_t SET mode = 'stall';
SET LOCAL statement_timeout = '300ms';
CREATE TEMP TABLE r_kill_t AS SELECT public.refresh_analytics_packs_summary_store() AS r;
SET LOCAL statement_timeout = 0;
SELECT _assert_eq((SELECT r->>'ok' FROM r_kill_t), 'false', 'a killed walk: ok is false');
SELECT _assert_eq((SELECT r->>'sqlstate' FROM r_kill_t), '57014', 'a killed walk: the kill is what was recorded');
SELECT _assert((SELECT count(*) = 1 FROM public.analytics_packs_summary_store s, before_t b
                 WHERE s.payload = b.payload AND s.computed_at = b.computed_at),
               'a killed walk leaves the stored row exactly as it was');

-- 4: an answer that is not a summary is never stored.
UPDATE public.walk_switch_t SET mode = 'no_collections';
SELECT _assert_eq(public.refresh_analytics_packs_summary_store()->>'ok', 'false', 'no collections object: ok is false');
SELECT _assert((SELECT public.refresh_analytics_packs_summary_store()->>'error') LIKE '%without a collections object%', 'no collections object: the error names what was missing');
UPDATE public.walk_switch_t SET mode = 'empty';
SELECT _assert_eq(public.refresh_analytics_packs_summary_store()->>'ok', 'false', 'no collection named: ok is false');
SELECT _assert((SELECT public.refresh_analytics_packs_summary_store()->>'error') LIKE '%left as it was%', 'no collection named: the error says the copy was kept');
UPDATE public.walk_switch_t SET mode = 'null';
SELECT _assert_eq(public.refresh_analytics_packs_summary_store()->>'ok', 'false', 'a NULL answer: ok is false');
SELECT _assert((SELECT count(*) = 1 FROM public.analytics_packs_summary_store s, before_t b
                 WHERE s.payload = b.payload AND s.computed_at = b.computed_at),
               'three answers that are not a summary left the stored row exactly as it was');

-- 2 (old row): past 30 minutes the stored row is not served.
UPDATE public.walk_switch_t SET mode = 'ok', marker = 'fresh-walk';
UPDATE public.analytics_packs_summary_store SET computed_at = now() - interval '29 minutes';
SELECT _assert_eq(public.analytics_packs_summary_stored()->>'source', 'stored', 'a 29-minute-old row is still served');
UPDATE public.analytics_packs_summary_store SET computed_at = now() - interval '31 minutes';
CREATE TEMP TABLE walks_before_t AS SELECT public.walks_t() AS n;
CREATE TEMP TABLE r_old_t AS SELECT public.analytics_packs_summary_stored() AS r;
SELECT _assert_eq((SELECT r->>'source' FROM r_old_t), 'walk', 'a 31-minute-old row is not served');
SELECT _assert_eq((SELECT r->'collections'->'topshot'->>'marker' FROM r_old_t), 'fresh-walk',
                  'past 30 minutes the answer is the walk''s, not the old stored one');
SELECT _assert((SELECT public.walks_t() - n = 1 FROM walks_before_t), 'past 30 minutes the reader ran exactly one walk');

-- 6: the browser roles reach none of it.
SELECT _assert(NOT has_function_privilege('anon', 'public.analytics_packs_summary_stored()', 'EXECUTE'), 'anon cannot run the reader');
SELECT _assert(NOT has_function_privilege('authenticated', 'public.analytics_packs_summary_stored()', 'EXECUTE'), 'authenticated cannot run the reader');
SELECT _assert(NOT has_function_privilege('anon', 'public.refresh_analytics_packs_summary_store()', 'EXECUTE'), 'anon cannot run the refresher');
SELECT _assert(NOT has_function_privilege('authenticated', 'public.refresh_analytics_packs_summary_store()', 'EXECUTE'), 'authenticated cannot run the refresher');
SELECT _assert(NOT has_function_privilege('service_role', 'public.refresh_analytics_packs_summary_store()', 'EXECUTE'), 'the service role does not run the refresher either: pg_cron does');
SELECT _assert(has_function_privilege('service_role', 'public.analytics_packs_summary_stored()', 'EXECUTE'), 'the service role can run the reader');
SELECT _assert(NOT has_table_privilege('anon', 'public.analytics_packs_summary_store', 'SELECT'), 'anon cannot read the table');
SELECT _assert(NOT has_table_privilege('authenticated', 'public.analytics_packs_summary_store', 'SELECT'), 'authenticated cannot read the table');
SELECT _assert((SELECT relrowsecurity FROM pg_class WHERE oid = 'public.analytics_packs_summary_store'::regclass), 'row level security is on');

DO $$ BEGIN RAISE NOTICE '✓ analytics_packs_summary_store: stored answer served without a walk; old, failed, killed and empty answers handled; browser roles shut out'; END $$;

ROLLBACK;
