-- DB invariant: the 2332 pack model's stored row (2026-12-25; applied 2026-12-26).
--   public.refresh_panini_pack_ev_model_store()  reads the live model once and stores its row
--   public.panini_pack_ev_model                  what panini_pack_ev_board cross-joins
-- Claims they must keep:
--
--   1. The model view answers EXACTLY ONE ROW in every state: no stored row, a young one, an old
--      one. The board cross-joins it, so none would empty the board and two would double it.
--   2. With a stored row at most 35 minutes old the answer is the stored row and the live read is
--      NOT started, even when the board joins the view to 400 packs in the worst join order.
--   3. With no stored row, or one older than 35 minutes, the answer is the live read, and it runs
--      ONCE a statement, not once a pack, in that same worst join order.
--   4. A live read that RAISES leaves the stored row exactly as it was and the refresh says
--      ok = false with the error. A statement-timeout kill (57014) is recorded the same way.
--   5. A live view that answers no row, or two, is not stored (the view was changed).
--   6. NULLs are stored as read: the copy says what the live view said.
--   7. There is one stored row, however many refreshes run.
--   8. Replacing the view keeps today's ten columns, names, order and types (CREATE OR REPLACE
--      VIEW raises 42P16 otherwise, and here it runs against a stand-in with today's columns).
--   9. anon and authenticated reach none of it; the service role reads the view in both states.
--
-- The store, the refresher and the replaced view below are VERBATIM from the committed migration
-- (supabase/migrations/20261226155126_audit_20261225_panini_pack_ev_model_stored_row.sql; lines
-- 136 to 155, 157 to 199 and 212 to 234).
-- __tests__/db-invariants-drift-guard.test.ts fails CI on drift OF THE FUNCTION. It reads functions
-- and procedures only: the store's CREATE TABLE and the replaced view are copies it cannot see.
-- The live view is a stand-in shaped like the real one (one aggregate over a scan), with a
-- counter in the scan so a re-run of it can be seen. The migration's own guard block, its
-- cron.schedule call, its pipeline_cadence_watchlist row and its post-condition block are not
-- run here: no claim above reads them (the post-conditions are asserted below as claims 8 and 9).
--
-- Runs inside a rolled-back transaction so it leaves no residue.

BEGIN;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN CREATE ROLE anon; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN CREATE ROLE authenticated; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN CREATE ROLE service_role; END IF;
END $$;
-- Production's service_role has BYPASSRLS (read 12:20 PM PT 12-25). The store has row level security
-- on and no policy, so a reader WITHOUT it sees no stored row and the view takes the live path:
-- right answer, none of the saving. The last section shows that; here the role is as production's.
ALTER ROLE service_role BYPASSRLS;

-- Stand-in for the live model: one aggregate over a one-row scan. The scan's target list calls
-- live_tick_t(), which counts itself, so every execution of the scan is one count.
-- ⚠ live_tick_t is declared STABLE although it counts (nextval is allowed there). A VOLATILE call
-- would make the planner keep ANY CTE around it materialized, whatever the view says, and the
-- test could then not tell the view's MATERIALIZED from its absence (it could not, on the first
-- run: a planted NOT MATERIALIZED passed). The real live view has no volatile call in it, so
-- without the keyword the planner would inline it into the board's loop.
CREATE SEQUENCE public.live_calls_t;
CREATE TABLE public.live_switch_t (mode text NOT NULL, v numeric);
INSERT INTO public.live_switch_t VALUES ('ok', 72);
CREATE TABLE public.live_cards_t (n integer NOT NULL);
INSERT INTO public.live_cards_t VALUES (1);
CREATE FUNCTION public.live_tick_t() RETURNS numeric
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE s record;
BEGIN
  PERFORM nextval('public.live_calls_t');
  SELECT * INTO s FROM public.live_switch_t;
  IF s.mode = 'raise' THEN RAISE EXCEPTION 'live read failed on purpose'; END IF;
  IF s.mode = 'stall' THEN PERFORM pg_sleep(5); END IF;
  RETURN s.v;
END $$;
CREATE FUNCTION public.lives_t() RETURNS bigint LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp AS
  $$ SELECT CASE WHEN is_called THEN last_value ELSE 0 END FROM public.live_calls_t $$;

CREATE VIEW public.panini_pack_ev_model_live WITH (security_invoker = on) AS
 SELECT 2::numeric AS silver_ev, 27::numeric AS base_parallel_ev, 67::numeric AS insert_ev, 69::numeric AS fotl_exclusive_ev,
        max(c.v) AS hobby_actual_ev, 17::double precision AS hobby_typical_ev,
        max(c.v) + 69 AS fotl_actual_ev, 27::double precision AS fotl_typical_ev,
        'stub note'::text AS model_note, 731::bigint AS fotl_remain_indexed
   FROM (SELECT public.live_tick_t() AS v FROM public.live_cards_t OFFSET 0) c;
REVOKE ALL ON TABLE public.panini_pack_ev_model_live FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.panini_pack_ev_model_live TO service_role;
GRANT SELECT ON TABLE public.live_cards_t TO service_role;

-- Today's model view, as the replace finds it: ten columns, read by a board that already exists
-- and that the service role may read (the production ACL).
CREATE VIEW public.panini_pack_ev_model WITH (security_invoker = on) AS
 SELECT l.silver_ev, l.base_parallel_ev, l.insert_ev, l.fotl_exclusive_ev, l.hobby_actual_ev,
        l.hobby_typical_ev, l.fotl_actual_ev, l.fotl_typical_ev, l.model_note, l.fotl_remain_indexed
   FROM public.panini_pack_ev_model_live l;
GRANT SELECT ON TABLE public.panini_pack_ev_model TO service_role;
CREATE TABLE public.pack_state_t (id integer PRIMARY KEY);
INSERT INTO public.pack_state_t SELECT g FROM generate_series(1, 400) g;
GRANT SELECT ON TABLE public.pack_state_t TO service_role;
-- LEFT JOIN ... ON true: the packs are the outer side of the loop whatever the planner would
-- like, so the model view is scanned again for every pack. That is the worst order a board
-- read can take, and with enable_material off nothing stands between the loop and the view.
CREATE VIEW public.board_t WITH (security_invoker = on) AS
 SELECT p.id, m.hobby_actual_ev FROM public.pack_state_t p LEFT JOIN public.panini_pack_ev_model m ON true;
GRANT SELECT ON TABLE public.board_t TO service_role;

-- ── VERBATIM from the migration: the store (lines 136 to 155) ────────────────
CREATE TABLE public.panini_pack_ev_model_store (
  id                  boolean          PRIMARY KEY DEFAULT true CHECK (id),
  silver_ev           numeric,
  base_parallel_ev    numeric,
  insert_ev           numeric,
  fotl_exclusive_ev   numeric,
  hobby_actual_ev     numeric,
  hobby_typical_ev    double precision,
  fotl_actual_ev      numeric,
  fotl_typical_ev     double precision,
  model_note          text,
  fotl_remain_indexed bigint,
  computed_at         timestamptz      NOT NULL,
  compute_ms          integer          NOT NULL
);
COMMENT ON TABLE public.panini_pack_ev_model_store IS
  'One row: the newest answer of panini_pack_ev_model_live and when it was read. Written only by refresh_panini_pack_ev_model_store() (pg_cron rpc-panini-pack-ev-model-store). The ten model columns may be NULL: the live view answers NULL when no card of a family is priced, and the copy says what the live view said.';
ALTER TABLE public.panini_pack_ev_model_store ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.panini_pack_ev_model_store FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.panini_pack_ev_model_store TO service_role;

-- >>> BEGIN verbatim refresh_panini_pack_ev_model_store (keep byte-identical to the migration) >>>
CREATE FUNCTION public.refresh_panini_pack_ev_model_store()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $fn$
DECLARE
  v_t0 timestamptz := clock_timestamp();
  v_ms integer;
  r    record;
BEGIN
  -- The live view is one aggregate over the cards, so it answers exactly one row. STRICT raises on
  -- none or on two (the view was changed); the handler below reports it and the stored row stays.
  -- One read, not a count and then a read: each costs about 25,500 blocks.
  SELECT * INTO STRICT r FROM public.panini_pack_ev_model_live;

  v_ms := (extract(epoch FROM clock_timestamp() - v_t0) * 1000)::integer;
  -- computed_at is now(): the moment this read STARTED. The values are stored as read, NULLs included.
  INSERT INTO public.panini_pack_ev_model_store
    (id, silver_ev, base_parallel_ev, insert_ev, fotl_exclusive_ev, hobby_actual_ev, hobby_typical_ev,
     fotl_actual_ev, fotl_typical_ev, model_note, fotl_remain_indexed, computed_at, compute_ms)
  VALUES
    (true, r.silver_ev, r.base_parallel_ev, r.insert_ev, r.fotl_exclusive_ev, r.hobby_actual_ev, r.hobby_typical_ev,
     r.fotl_actual_ev, r.fotl_typical_ev, r.model_note, r.fotl_remain_indexed, now(), v_ms)
  ON CONFLICT (id) DO UPDATE SET
    silver_ev = EXCLUDED.silver_ev, base_parallel_ev = EXCLUDED.base_parallel_ev, insert_ev = EXCLUDED.insert_ev,
    fotl_exclusive_ev = EXCLUDED.fotl_exclusive_ev, hobby_actual_ev = EXCLUDED.hobby_actual_ev,
    hobby_typical_ev = EXCLUDED.hobby_typical_ev, fotl_actual_ev = EXCLUDED.fotl_actual_ev,
    fotl_typical_ev = EXCLUDED.fotl_typical_ev, model_note = EXCLUDED.model_note,
    fotl_remain_indexed = EXCLUDED.fotl_remain_indexed, computed_at = EXCLUDED.computed_at,
    compute_ms = EXCLUDED.compute_ms;

  RETURN jsonb_build_object('ok', true, 'written', 1, 'compute_ms', v_ms,
    'hobby_actual_ev', r.hobby_actual_ev, 'fotl_actual_ev', r.fotl_actual_ev);
EXCEPTION WHEN query_canceled OR OTHERS THEN
  -- query_canceled is named: OTHERS alone does not catch a statement-timeout kill (57014).
  -- Nothing follows but the RETURN.
  RETURN jsonb_build_object('ok', false, 'written', 0, 'error', SQLERRM, 'sqlstate', SQLSTATE);
END
$fn$;
-- <<< END verbatim refresh_panini_pack_ev_model_store <<<

REVOKE EXECUTE ON FUNCTION public.refresh_panini_pack_ev_model_store() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.refresh_panini_pack_ev_model_store() TO postgres;

-- ── VERBATIM from the migration: the replaced view (lines 212 to 234) ────────
CREATE OR REPLACE VIEW public.panini_pack_ev_model WITH (security_invoker = on) AS
 WITH live AS MATERIALIZED (
   -- MATERIALIZED on purpose: the board cross-joins this view to every pack, and a materialized
   -- CTE is computed at most once a statement whatever join order the planner picks. The live read
   -- is not started at all when the stored row is young (the NOT EXISTS is tested once, first).
   SELECT l.silver_ev, l.base_parallel_ev, l.insert_ev, l.fotl_exclusive_ev, l.hobby_actual_ev,
          l.hobby_typical_ev, l.fotl_actual_ev, l.fotl_typical_ev, l.model_note, l.fotl_remain_indexed
     FROM public.panini_pack_ev_model_live l
    WHERE NOT EXISTS (SELECT 1
                        FROM public.panini_pack_ev_model_store s2
                       WHERE s2.id
                         AND s2.computed_at >= now() - interval '35 minutes')
 )
 SELECT s.silver_ev, s.base_parallel_ev, s.insert_ev, s.fotl_exclusive_ev, s.hobby_actual_ev,
        s.hobby_typical_ev, s.fotl_actual_ev, s.fotl_typical_ev, s.model_note, s.fotl_remain_indexed
   FROM public.panini_pack_ev_model_store s
  WHERE s.id
    AND s.computed_at >= now() - interval '35 minutes'
 UNION ALL
 SELECT live.silver_ev, live.base_parallel_ev, live.insert_ev, live.fotl_exclusive_ev, live.hobby_actual_ev,
        live.hobby_typical_ev, live.fotl_actual_ev, live.fotl_typical_ev, live.model_note, live.fotl_remain_indexed
   FROM live;
ALTER VIEW public.panini_pack_ev_model SET (security_invoker = on);
-- ── end VERBATIM ──────────────────────────────────────────────────────────────

SET LOCAL enable_material = off;
SET LOCAL enable_hashjoin = off;
SET LOCAL enable_mergejoin = off;
SET LOCAL enable_memoize = off;

-- 8: the replace kept the ten columns.
SELECT _assert_eq((SELECT string_agg(a.attname || ' ' || format_type(a.atttypid, a.atttypmod), ', ' ORDER BY a.attnum)
                     FROM pg_attribute a WHERE a.attrelid = 'public.panini_pack_ev_model'::regclass AND a.attnum > 0 AND NOT a.attisdropped),
                  'silver_ev numeric, base_parallel_ev numeric, insert_ev numeric, fotl_exclusive_ev numeric, hobby_actual_ev numeric, hobby_typical_ev double precision, fotl_actual_ev numeric, fotl_typical_ev double precision, model_note text, fotl_remain_indexed bigint', 'the replaced view has today''s ten columns');
SELECT _assert('security_invoker=on' = ANY (SELECT unnest(reloptions) FROM pg_class WHERE oid = 'public.panini_pack_ev_model'::regclass),
               'the replaced view is still security_invoker');

-- 1 + 3 (no stored row): one row, from the live read, which runs once for 400 packs.
SELECT _assert_eq((SELECT count(*)::text FROM public.panini_pack_ev_model), '1', 'no stored row: exactly one row');
SELECT _assert_eq(public.lives_t()::text, '1', 'no stored row: that read ran the live model once');
CREATE TEMP TABLE b0_t AS SELECT count(*) AS n, count(*) FILTER (WHERE hobby_actual_ev = 72) AS live_n FROM public.board_t;
SELECT _assert_eq((SELECT n || '/' || live_n FROM b0_t), '400/400', 'no stored row: the board has 400 rows, all with the live value');
SELECT _assert_eq(public.lives_t()::text, '2', 'no stored row: 400 packs in the worst join order ran the live model ONCE');

-- 2: a refresh stores the row; the view then answers from it and the live read is not started.
CREATE TEMP TABLE r1_t AS SELECT public.refresh_panini_pack_ev_model_store() AS r;
SELECT _assert_eq((SELECT r->>'ok' FROM r1_t), 'true', 'refresh reports ok');
SELECT _assert_eq((SELECT r->>'written' FROM r1_t), '1', 'refresh reports one row written');
SELECT _assert_eq(public.lives_t()::text, '3', 'the refresh read the live model once');
SELECT _assert_eq((SELECT count(*)::text FROM public.panini_pack_ev_model_store), '1', 'one stored row');
UPDATE public.live_switch_t SET v = 99;   -- the live model has moved on; the stored row has not
SELECT _assert_eq((SELECT count(*) || '/' || max(hobby_actual_ev) || '/' || max(fotl_actual_ev) || '/' || max(model_note) || '/' || max(fotl_remain_indexed)
                     FROM public.panini_pack_ev_model), '1/72/141/stub note/731', 'a young stored row: one row, the stored values');
CREATE TEMP TABLE b1_t AS SELECT count(*) AS n, count(*) FILTER (WHERE hobby_actual_ev = 72) AS stored_n FROM public.board_t;
SELECT _assert_eq((SELECT n || '/' || stored_n FROM b1_t), '400/400', 'a young stored row: the board has 400 rows, all with the stored value');
SELECT _assert_eq(public.lives_t()::text, '3', 'a young stored row: neither read started the live model');
UPDATE public.panini_pack_ev_model_store SET computed_at = now() - interval '34 minutes';
SELECT _assert_eq((SELECT max(hobby_actual_ev)::text FROM public.panini_pack_ev_model), '72', '34 minutes old is still served');
SELECT _assert_eq(public.lives_t()::text, '3', '34 minutes old: the live model was not started');

-- 9 (first half): the service role reads the view and the board from the stored row.
SET LOCAL ROLE service_role;
SELECT _assert_eq((SELECT count(*) || '/' || max(hobby_actual_ev) FROM public.panini_pack_ev_model), '1/72', 'service role reads the stored row through the view');
SELECT _assert_eq((SELECT count(*)::text FROM public.board_t), '400', 'service role reads the board');
RESET ROLE;

-- 1 + 3 (an old row): never served; the live read answers, once.
UPDATE public.panini_pack_ev_model_store SET computed_at = now() - interval '36 minutes';
SELECT _assert_eq((SELECT count(*) || '/' || max(hobby_actual_ev) FROM public.panini_pack_ev_model), '1/99', '36 minutes old: one row, the live value, not the stored one');
SELECT _assert_eq(public.lives_t()::text, '4', '36 minutes old: that read ran the live model once');
CREATE TEMP TABLE b2_t AS SELECT count(*) AS n, count(*) FILTER (WHERE hobby_actual_ev = 99) AS live_n FROM public.board_t;
SELECT _assert_eq((SELECT n || '/' || live_n FROM b2_t), '400/400', '36 minutes old: the board has 400 rows, all with the live value');
SELECT _assert_eq(public.lives_t()::text, '5', '36 minutes old: 400 packs in the worst join order ran the live model ONCE');
SET LOCAL ROLE service_role;
SELECT _assert_eq((SELECT count(*) || '/' || max(hobby_actual_ev) FROM public.panini_pack_ev_model), '1/99', 'service role reads the live value through the view');
RESET ROLE;

-- 4: a live read that raises leaves the stored row as it was.
SELECT _assert_eq(public.refresh_panini_pack_ev_model_store()->>'ok', 'true', 'second refresh ok');
CREATE TEMP TABLE before_t AS SELECT * FROM public.panini_pack_ev_model_store;
SELECT _assert_eq((SELECT hobby_actual_ev::text FROM before_t), '99', 'the second refresh stored the newer value');
UPDATE public.live_switch_t SET mode = 'raise';
CREATE TEMP TABLE r_fail_t AS SELECT public.refresh_panini_pack_ev_model_store() AS r;
SELECT _assert_eq((SELECT r->>'ok' FROM r_fail_t), 'false', 'a failed live read: ok is false');
SELECT _assert_eq((SELECT r->>'written' FROM r_fail_t), '0', 'a failed live read: nothing written');
SELECT _assert((SELECT r->>'error' LIKE '%failed on purpose%' FROM r_fail_t), 'a failed live read: the error is the one raised');
SELECT _assert((SELECT count(*) = 1 FROM public.panini_pack_ev_model_store s, before_t b
                 WHERE s.hobby_actual_ev = b.hobby_actual_ev AND s.computed_at = b.computed_at AND s.compute_ms = b.compute_ms),
               'a failed live read leaves the stored row exactly as it was');
SELECT _assert_eq((SELECT count(*) || '/' || max(hobby_actual_ev) FROM public.panini_pack_ev_model), '1/99', 'after a failed refresh the view still serves the last good row');

-- 4 (57014): the timeout is armed as its own statement; inside the block it would arm nothing.
UPDATE public.live_switch_t SET mode = 'stall';
SET LOCAL statement_timeout = '300ms';
CREATE TEMP TABLE r_kill_t AS SELECT public.refresh_panini_pack_ev_model_store() AS r;
SET LOCAL statement_timeout = 0;
SELECT _assert_eq((SELECT r->>'ok' FROM r_kill_t), 'false', 'a killed live read: ok is false');
SELECT _assert_eq((SELECT r->>'sqlstate' FROM r_kill_t), '57014', 'a killed live read: the kill is what was recorded');
SELECT _assert((SELECT count(*) = 1 FROM public.panini_pack_ev_model_store s, before_t b
                 WHERE s.hobby_actual_ev = b.hobby_actual_ev AND s.computed_at = b.computed_at),
               'a killed live read leaves the stored row exactly as it was');

-- 6: NULLs are stored as read.
UPDATE public.live_switch_t SET mode = 'ok', v = NULL;
SELECT _assert_eq(public.refresh_panini_pack_ev_model_store()->>'ok', 'true', 'a live answer of NULL is still an answer');
SELECT _assert((SELECT hobby_actual_ev IS NULL AND fotl_actual_ev IS NULL AND silver_ev = 2 FROM public.panini_pack_ev_model_store),
               'NULL is stored as NULL, beside the values that were read');
SELECT _assert((SELECT count(*) = 1 AND bool_and(hobby_actual_ev IS NULL) FROM public.panini_pack_ev_model), 'and the view answers one row with that NULL');

-- 5: a live view that answers two rows, or none, is not stored.
UPDATE public.live_switch_t SET v = 55;
SELECT _assert_eq(public.refresh_panini_pack_ev_model_store()->>'ok', 'true', 'back to a value');
DROP TABLE before_t;
CREATE TEMP TABLE before_t AS SELECT * FROM public.panini_pack_ev_model_store;
CREATE OR REPLACE VIEW public.panini_pack_ev_model_live WITH (security_invoker = on) AS
 SELECT 2::numeric AS silver_ev, 27::numeric AS base_parallel_ev, 67::numeric AS insert_ev, 69::numeric AS fotl_exclusive_ev,
        c.v AS hobby_actual_ev, 17::double precision AS hobby_typical_ev,
        c.v + 69 AS fotl_actual_ev, 27::double precision AS fotl_typical_ev,
        'stub note'::text AS model_note, 731::bigint AS fotl_remain_indexed
   FROM (SELECT public.live_tick_t() AS v FROM public.live_cards_t OFFSET 0) c;
INSERT INTO public.live_cards_t VALUES (2);
CREATE TEMP TABLE r_two_t AS SELECT public.refresh_panini_pack_ev_model_store() AS r;
SELECT _assert_eq((SELECT r->>'ok' FROM r_two_t), 'false', 'two live rows: ok is false');
SELECT _assert_eq((SELECT r->>'sqlstate' FROM r_two_t), 'P0003', 'two live rows: too many rows is what was recorded');
DELETE FROM public.live_cards_t;
CREATE TEMP TABLE r_none_t AS SELECT public.refresh_panini_pack_ev_model_store() AS r;
SELECT _assert_eq((SELECT r->>'ok' FROM r_none_t), 'false', 'no live row: ok is false');
SELECT _assert_eq((SELECT r->>'sqlstate' FROM r_none_t), 'P0002', 'no live row: no data found is what was recorded');
SELECT _assert((SELECT count(*) = 1 FROM public.panini_pack_ev_model_store s, before_t b
                 WHERE s.hobby_actual_ev = b.hobby_actual_ev AND s.computed_at = b.computed_at),
               'neither is stored: the row is exactly as it was');

-- 9 (a reader that cannot bypass row level security): it is answered by the live read, never by
-- nothing. One aggregate row again, and the stored row made young.
CREATE OR REPLACE VIEW public.panini_pack_ev_model_live WITH (security_invoker = on) AS
 SELECT 2::numeric AS silver_ev, 27::numeric AS base_parallel_ev, 67::numeric AS insert_ev, 69::numeric AS fotl_exclusive_ev,
        max(c.v) AS hobby_actual_ev, 17::double precision AS hobby_typical_ev,
        max(c.v) + 69 AS fotl_actual_ev, 27::double precision AS fotl_typical_ev,
        'stub note'::text AS model_note, 731::bigint AS fotl_remain_indexed
   FROM (SELECT public.live_tick_t() AS v FROM public.live_cards_t OFFSET 0) c;
INSERT INTO public.live_cards_t VALUES (1);
UPDATE public.live_switch_t SET v = 123;
UPDATE public.panini_pack_ev_model_store SET computed_at = now();
SELECT _assert_eq((SELECT count(*) || '/' || max(hobby_actual_ev) FROM public.panini_pack_ev_model), '1/55', 'the owner reads the young stored row');
ALTER ROLE service_role NOBYPASSRLS;
SET LOCAL ROLE service_role;
SELECT _assert_eq((SELECT count(*) || '/' || max(hobby_actual_ev) FROM public.panini_pack_ev_model), '1/123', 'a reader without BYPASSRLS gets one row, from the live read');
RESET ROLE;

-- 7: one row, however many refreshes ran (seven above).
SELECT _assert_eq((SELECT count(*)::text FROM public.panini_pack_ev_model_store), '1', 'one stored row after every refresh');

-- 9: the browser roles reach none of it.
SELECT _assert(NOT has_function_privilege('anon', 'public.refresh_panini_pack_ev_model_store()', 'EXECUTE'), 'anon cannot run the refresher');
SELECT _assert(NOT has_function_privilege('authenticated', 'public.refresh_panini_pack_ev_model_store()', 'EXECUTE'), 'authenticated cannot run the refresher');
SELECT _assert(NOT has_function_privilege('service_role', 'public.refresh_panini_pack_ev_model_store()', 'EXECUTE'), 'the service role does not run the refresher either: pg_cron does');
SELECT _assert(NOT has_table_privilege('anon', 'public.panini_pack_ev_model_store', 'SELECT'), 'anon cannot read the store');
SELECT _assert(NOT has_table_privilege('authenticated', 'public.panini_pack_ev_model_store', 'SELECT'), 'authenticated cannot read the store');
SELECT _assert(NOT has_table_privilege('anon', 'public.panini_pack_ev_model_live', 'SELECT'), 'anon cannot read the live view');
SELECT _assert(NOT has_table_privilege('authenticated', 'public.panini_pack_ev_model_live', 'SELECT'), 'authenticated cannot read the live view');
SELECT _assert(NOT has_table_privilege('service_role', 'public.panini_pack_ev_model_store', 'INSERT'), 'the service role cannot write the store');
SELECT _assert((SELECT relrowsecurity FROM pg_class WHERE oid = 'public.panini_pack_ev_model_store'::regclass), 'row level security is on');

DO $$ BEGIN RAISE NOTICE '✓ panini_pack_ev_model_store: one row in every state; a young stored row served without the live read; the live read once a statement in the worst join order; failed, killed, empty and doubled reads not stored; browser roles shut out'; END $$;

ROLLBACK;
