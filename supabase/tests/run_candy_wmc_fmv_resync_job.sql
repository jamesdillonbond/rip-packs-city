-- run_candy_wmc_fmv_resync_job + resync_candy_wmc_fmv_slice + fill_candy_wmc_null_fmv — Candy's wallet-price sync.
--
-- Pins the 2026-12-04 change (migration 20261204151601): the once-a-day full force pass (every wallet row of
-- every priced Candy edition in one statement; killed at 600 s on the 12-04 2:18 AM PT run) became a rotating
-- slice. Each two-hourly run fills the NULL-priced rows, then compares ONE TWELFTH of the priced editions' wallet
-- rows with the edition's latest snapshot. Each step has its own block, so a failed slice keeps the fill.

BEGIN;

CREATE TABLE public.editions (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), collection_id uuid NOT NULL, external_id text NOT NULL,
  UNIQUE (external_id, collection_id));
CREATE TABLE public.fmv_snapshots (edition_id uuid NOT NULL, fmv_usd numeric, confidence text, computed_at timestamptz NOT NULL);
CREATE TABLE public.wallet_moments_cache (
  id bigserial PRIMARY KEY, collection_id uuid NOT NULL, edition_key text, fmv_usd numeric, fmv_confidence text);
CREATE TABLE public.pipeline_runs (
  id bigserial PRIMARY KEY, pipeline text, collection_slug text, started_at timestamptz,
  finished_at timestamptz, rows_found int, rows_written int, rows_skipped int,
  cursor_before text, cursor_after text, ok boolean, error text, extra jsonb);
CREATE FUNCTION public.log_pipeline_run(
  p_pipeline text, p_started_at timestamptz, p_rows_found int DEFAULT 0, p_rows_written int DEFAULT 0,
  p_rows_skipped int DEFAULT 0, p_ok boolean DEFAULT true, p_error text DEFAULT NULL,
  p_collection_slug text DEFAULT NULL, p_cursor_before text DEFAULT NULL, p_cursor_after text DEFAULT NULL,
  p_extra jsonb DEFAULT NULL) RETURNS bigint LANGUAGE sql AS
'INSERT INTO pipeline_runs (pipeline, collection_slug, started_at, finished_at, rows_found, rows_written,
   rows_skipped, cursor_before, cursor_after, ok, error, extra)
 VALUES (p_pipeline, p_collection_slug, p_started_at, clock_timestamp(), p_rows_found, p_rows_written,
   p_rows_skipped, p_cursor_before, p_cursor_after, p_ok, p_error, p_extra) RETURNING id';

CREATE OR REPLACE FUNCTION public.fill_candy_wmc_null_fmv()
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_n integer;
BEGIN
  -- NULL-priced Candy wallet rows of PRICED editions only, driven from the editions (each has its own latest
  -- snapshot) into the partial index idx_wmc_fmv_null. Same value the force pass would write for these rows.
  WITH lf AS MATERIALIZED (
    SELECT e.collection_id, e.external_id, x.fmv_usd, x.confidence
      FROM public.editions e
     CROSS JOIN LATERAL (
       SELECT fs.fmv_usd, fs.confidence FROM public.fmv_snapshots fs
        WHERE fs.edition_id = e.id AND fs.fmv_usd IS NOT NULL
        ORDER BY fs.computed_at DESC LIMIT 1) x
     WHERE e.collection_id = '209ade70-32c5-4470-bc7c-4793d660f713'::uuid
  ), upd AS (
    UPDATE public.wallet_moments_cache w
       SET fmv_usd = lf.fmv_usd, fmv_confidence = lf.confidence
      FROM lf
     WHERE w.collection_id = lf.collection_id AND w.edition_key = lf.external_id
       AND w.fmv_usd IS NULL
    RETURNING 1
  )
  SELECT count(*)::int INTO v_n FROM upd;
  RETURN v_n;
END;
$function$;

CREATE OR REPLACE FUNCTION public.resync_candy_wmc_fmv_slice(p_slot integer, p_slots integer DEFAULT 12)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
 SET lock_timeout TO '5s'
AS $function$
DECLARE
  v_n integer;
BEGIN
  IF p_slots IS NULL OR p_slots < 1 OR p_slot IS NULL OR p_slot < 0 OR p_slot >= p_slots THEN
    RAISE EXCEPTION 'resync_candy_wmc_fmv_slice: slot % of % is out of range', p_slot, p_slots;
  END IF;
  -- One slice of Candy's PRICED editions (those whose hash falls in p_slot of p_slots), each with its own latest
  -- snapshot, compared with every wallet row of that edition. Any row whose price or confidence differs takes the
  -- snapshot's. Same rows and same values as populate_wmc_fmv_from_snapshots(candy, true) for those editions; the
  -- difference is that one call reads one slice of the wallet rows instead of all of them.
  -- The hash is masked to 31 bits, not abs(): abs(hashtext()) raises on the one value that has no positive twin.
  -- Rows are locked first, skipping any another writer holds (the 11-10 deadlock rule): a skipped row waits for
  -- this slot's next turn.
  WITH lf AS MATERIALIZED (
    SELECT e.collection_id, e.external_id, x.fmv_usd, x.confidence
      FROM public.editions e
     CROSS JOIN LATERAL (
       SELECT fs.fmv_usd, fs.confidence FROM public.fmv_snapshots fs
        WHERE fs.edition_id = e.id AND fs.fmv_usd IS NOT NULL
        ORDER BY fs.computed_at DESC LIMIT 1) x
     WHERE e.collection_id = '209ade70-32c5-4470-bc7c-4793d660f713'::uuid
       AND (hashtext(e.external_id::text) & 2147483647) % p_slots = p_slot
  ), tgt AS MATERIALIZED (
    SELECT w.id, lf.fmv_usd, lf.confidence
      FROM public.wallet_moments_cache w
      JOIN lf ON w.collection_id = lf.collection_id AND w.edition_key = lf.external_id
     WHERE (w.fmv_usd IS DISTINCT FROM lf.fmv_usd OR w.fmv_confidence IS DISTINCT FROM lf.confidence)
       FOR UPDATE OF w SKIP LOCKED
  ), upd AS (
    UPDATE public.wallet_moments_cache w
       SET fmv_usd = tgt.fmv_usd, fmv_confidence = tgt.confidence
      FROM tgt
     WHERE w.id = tgt.id
    RETURNING 1
  )
  SELECT count(*)::int INTO v_n FROM upd;
  RETURN v_n;
END;
$function$;

CREATE OR REPLACE FUNCTION public.run_candy_wmc_fmv_resync_job()
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_started timestamptz := clock_timestamp();
  v_ok      boolean := true;
  v_err     text := NULL;
  v_filled  int := NULL;
  v_sliced  int := NULL;
  v_killed  boolean := false;
  c_slots   constant int := 12;
  -- The job runs every 2 hours (18 */2, UTC), so the UTC hour halved names each of the 12 slices once a day.
  v_slot    int := (extract(hour from now() AT TIME ZONE 'UTC')::int / 2) % 12;
BEGIN
  -- 2026-11-28: every run fills the NULL-priced rows of priced editions (what actually drifts: new holdings).
  -- 2026-12-04: the once-a-day full force pass is gone. It compared every wallet row of every priced edition in
  --   one statement (about 780k rows, one heap page each, ~390k disk reads when cold) and was killed at 600 s on
  --   the 12-04 2:18 AM PT run. Every run now checks ONE TWELFTH of the priced editions the same way, so each
  --   wallet row is still compared with its edition's latest snapshot once a day. Each step has its own block:
  --   a failed slice no longer rolls back the fill.
  BEGIN
    v_filled := public.fill_candy_wmc_null_fmv();
  EXCEPTION WHEN query_canceled OR OTHERS THEN
    v_ok := false;
    v_err := 'fill: ' || SQLSTATE || ': ' || SQLERRM;
    v_filled := NULL;
    -- After a statement_timeout kill the timer is not re-armed, so nothing unbounded may run: the slice is skipped.
    v_killed := (SQLSTATE = '57014');
  END;
  IF NOT v_killed THEN
    BEGIN
      v_sliced := public.resync_candy_wmc_fmv_slice(v_slot, c_slots);
    EXCEPTION WHEN query_canceled OR OTHERS THEN
      v_ok := false;
      v_err := coalesce(v_err || ' | ', '') || 'slice: ' || SQLSTATE || ': ' || SQLERRM;
      v_sliced := NULL;
    END;
  END IF;
  -- rows_written is what stayed written: a step that failed rolled back alone and adds nothing; NULL only when
  -- no step finished.
  PERFORM public.log_pipeline_run('candy-wmc-fmv-resync', v_started, NULL,
                                  CASE WHEN v_filled IS NULL AND v_sliced IS NULL THEN NULL
                                       ELSE coalesce(v_filled, 0) + coalesce(v_sliced, 0) END,
                                  NULL, v_ok, v_err, 'candy_mlb', NULL, NULL,
                                  jsonb_build_object('duration_ms', (extract(epoch from clock_timestamp() - v_started) * 1000)::int,
                                                     'via', CASE WHEN session_user = 'cron_heavy' THEN 'pg_cron' ELSE 'manual:' || session_user END,
                                                     'mode', 'targeted+slice',
                                                     'null_filled', v_filled,
                                                     'slot', v_slot, 'slots', c_slots,
                                                     'slice_updated', v_sliced,
                                                     'slice_skipped', v_killed,
                                                     'issue', '#141'));
END
$function$;

-- ── Fixtures ─────────────────────────────────────────────────────────────────────────────────────
-- Candy: 240 priced editions ed-1 … ed-240 (latest price 100 + i, HIGH) and 20 unpriced ones. Another
-- collection reuses the key 'ed-1' at another price: an edition key is unique only within a collection.
INSERT INTO editions (collection_id, external_id)
  SELECT '209ade70-32c5-4470-bc7c-4793d660f713', 'ed-' || i FROM generate_series(1, 240) i;
INSERT INTO editions (collection_id, external_id)
  SELECT '209ade70-32c5-4470-bc7c-4793d660f713', 'un-' || i FROM generate_series(1, 20) i;
INSERT INTO editions (collection_id, external_id) VALUES ('eeeeeeee-0000-0000-0000-000000000009', 'ed-1');
INSERT INTO fmv_snapshots
  SELECT e.id, 5, 'LOW', now() - interval '2 days' FROM editions e WHERE e.external_id LIKE 'ed-%';      -- an older price
INSERT INTO fmv_snapshots
  SELECT e.id, 100 + substr(e.external_id, 4)::int, 'HIGH', now() - interval '1 hour' FROM editions e
   WHERE e.external_id LIKE 'ed-%' AND e.collection_id = '209ade70-32c5-4470-bc7c-4793d660f713';         -- the latest price
INSERT INTO fmv_snapshots
  SELECT e.id, NULL, 'NO_DATA', now() - interval '1 minute' FROM editions e
   WHERE e.external_id LIKE 'ed-%' AND substr(e.external_id, 4)::int % 10 = 0;                           -- newer, but no price: not a price
INSERT INTO fmv_snapshots
  SELECT e.id, NULL, 'NO_DATA', now() - interval '1 hour' FROM editions e WHERE e.external_id LIKE 'un-%' AND substr(e.external_id, 4)::int % 2 = 0;
INSERT INTO fmv_snapshots
  SELECT e.id, 999, 'HIGH', now() - interval '1 hour' FROM editions e WHERE e.collection_id = 'eeeeeeee-0000-0000-0000-000000000009';

-- The slot of each priced edition, stated WITHOUT the function's own expression (a non-negative remainder
-- modulo 2^31, then modulo 12), so a body that hashes or masks differently disagrees with this table.
CREATE TEMP TABLE _slot AS
  SELECT e.external_id AS ek,
         ((((hashtext(e.external_id)::bigint % 2147483648) + 2147483648) % 2147483648) % 12)::int AS slot
    FROM editions e
   WHERE e.collection_id = '209ade70-32c5-4470-bc7c-4793d660f713' AND e.external_id LIKE 'ed-%';
SELECT _assert_eq((SELECT count(DISTINCT slot)::text FROM _slot), '12', 'fixture: every one of the 12 slots holds a priced edition');
CREATE TEMP TABLE _now AS SELECT ((extract(hour from now() AT TIME ZONE 'UTC')::int / 2) % 12)::int AS slot;

CREATE FUNCTION _seed() RETURNS void LANGUAGE sql AS $s$
  TRUNCATE public.wallet_moments_cache RESTART IDENTITY;
  INSERT INTO public.wallet_moments_cache (collection_id, edition_key, fmv_usd, fmv_confidence)
    SELECT '209ade70-32c5-4470-bc7c-4793d660f713', 'ed-' || i, v.fmv, v.conf
      FROM generate_series(1, 240) i
     CROSS JOIN LATERAL (VALUES (1, (100 + i)::numeric, 'HIGH'),   -- already right
                                (2, 1::numeric,         'LOW'),    -- stale: wrong price
                                (3, (100 + i)::numeric, 'LOW'),    -- stale: right price, wrong confidence
                                (4, NULL::numeric,      NULL)      -- never priced (only on every 40th edition)
                        ) v(k, fmv, conf)
     WHERE v.k < 4 OR i % 40 = 0
     ORDER BY i, v.k;
  INSERT INTO public.wallet_moments_cache (collection_id, edition_key, fmv_usd, fmv_confidence)
    SELECT '209ade70-32c5-4470-bc7c-4793d660f713', 'un-' || i, v.fmv, v.conf
      FROM generate_series(1, 20) i CROSS JOIN (VALUES (NULL::numeric, NULL), (3::numeric, 'LOW')) v(fmv, conf);
  INSERT INTO public.wallet_moments_cache (collection_id, edition_key, fmv_usd, fmv_confidence) VALUES
    ('eeeeeeee-0000-0000-0000-000000000009', 'ed-1', 7, 'LOW'),
    ('209ade70-32c5-4470-bc7c-4793d660f713', NULL, 4, 'LOW');
$s$;
-- What a finished sync leaves: every row of a priced Candy edition at (100 + i, HIGH), everything else as seeded.
CREATE FUNCTION _wrong_rows() RETURNS bigint LANGUAGE sql AS $s$
  SELECT count(*) FROM public.wallet_moments_cache w
   WHERE w.collection_id = '209ade70-32c5-4470-bc7c-4793d660f713' AND w.edition_key LIKE 'ed-%'
     AND (w.fmv_usd IS DISTINCT FROM 100 + substr(w.edition_key, 4)::int OR w.fmv_confidence IS DISTINCT FROM 'HIGH');
$s$;
CREATE FUNCTION _bystanders() RETURNS text LANGUAGE sql AS $s$
  SELECT count(*) || ' rows, ' || count(*) FILTER (WHERE fmv_usd IS NULL) || ' unpriced, sum ' || coalesce(sum(fmv_usd), 0)
    FROM public.wallet_moments_cache w
   WHERE NOT (w.collection_id = '209ade70-32c5-4470-bc7c-4793d660f713' AND w.edition_key LIKE 'ed-%');
$s$;
CREATE TEMP TABLE _n (label text PRIMARY KEY, n int);

-- ── 1. The slice refuses a slot that does not exist ──────────────────────────────────────────────
DO $t$
DECLARE v_bad text[] := '{}';
BEGIN
  BEGIN PERFORM resync_candy_wmc_fmv_slice(12, 12); v_bad := array_append(v_bad, 'slot = slots'::text); EXCEPTION WHEN raise_exception THEN NULL; END;
  BEGIN PERFORM resync_candy_wmc_fmv_slice(-1, 12); v_bad := array_append(v_bad, 'negative slot'::text); EXCEPTION WHEN raise_exception THEN NULL; END;
  BEGIN PERFORM resync_candy_wmc_fmv_slice(0, 0);   v_bad := array_append(v_bad, 'zero slots'::text);    EXCEPTION WHEN raise_exception THEN NULL; END;
  BEGIN PERFORM resync_candy_wmc_fmv_slice(NULL, 12); v_bad := array_append(v_bad, 'null slot'::text);   EXCEPTION WHEN raise_exception THEN NULL; END;
  PERFORM _assert(cardinality(v_bad) = 0, 'slice: an out-of-range slot must raise, accepted: ' || array_to_string(v_bad, ', '));
END $t$;

-- ── 2. ONE slot fixes exactly that slot's stale rows and nothing else ─────────────────────────────
SELECT _seed();
CREATE TEMP TABLE _before AS SELECT id, collection_id, edition_key, fmv_usd, fmv_confidence FROM wallet_moments_cache;
CREATE TEMP TABLE _bystanders_before AS SELECT _bystanders() AS b;
CREATE TEMP TABLE _s0 AS SELECT slot FROM _slot WHERE ek = 'ed-1';
INSERT INTO _n SELECT 'one', resync_candy_wmc_fmv_slice((SELECT slot FROM _s0), 12);
SELECT _assert_eq(
  (SELECT n::text FROM _n WHERE label = 'one'),
  (SELECT count(*)::text FROM _before b JOIN _slot s ON s.ek = b.edition_key
    WHERE b.collection_id = '209ade70-32c5-4470-bc7c-4793d660f713' AND s.slot = (SELECT slot FROM _s0)
      AND (b.fmv_usd IS DISTINCT FROM 100 + substr(b.edition_key, 4)::int OR b.fmv_confidence IS DISTINCT FROM 'HIGH')),
  'one slot: the count is that slot''s stale rows (wrong price, wrong confidence, never priced)');
SELECT _assert((SELECT n > 0 FROM _n WHERE label = 'one'), 'one slot: it had stale rows to fix');
SELECT _assert_eq(
  (SELECT count(*)::text FROM wallet_moments_cache w JOIN _slot s ON s.ek = w.edition_key
    WHERE w.collection_id = '209ade70-32c5-4470-bc7c-4793d660f713' AND s.slot = (SELECT slot FROM _s0)
      AND (w.fmv_usd IS DISTINCT FROM 100 + substr(w.edition_key, 4)::int OR w.fmv_confidence IS DISTINCT FROM 'HIGH')),
  '0', 'one slot: every row of that slot now carries the LATEST priced snapshot (not the older price, not the newer unpriced one)');
SELECT _assert_eq(
  (SELECT count(*)::text FROM wallet_moments_cache w JOIN _before b USING (id)
     LEFT JOIN _slot s ON s.ek = w.edition_key AND w.collection_id = '209ade70-32c5-4470-bc7c-4793d660f713'
    WHERE s.slot IS DISTINCT FROM (SELECT slot FROM _s0)
      AND (w.fmv_usd IS DISTINCT FROM b.fmv_usd OR w.fmv_confidence IS DISTINCT FROM b.fmv_confidence)),
  '0', 'one slot: no row outside the slot was written');
SELECT _assert((SELECT _wrong_rows() > 0), 'one slot: the other slots still hold stale rows (the slot is a slice, not the whole)');

-- ── 3. The other eleven finish it: every stale row fixed once, bystanders untouched ───────────────
INSERT INTO _n SELECT 'rest', sum(resync_candy_wmc_fmv_slice(g, 12))::int FROM generate_series(0, 11) g WHERE g <> (SELECT slot FROM _s0);
SELECT _assert_eq((SELECT sum(n)::text FROM _n WHERE label IN ('one', 'rest')), (2 * 240 + 6)::text,
  'twelve slots: together they fix every stale row exactly once (2 per edition + the 6 never-priced rows)');
SELECT _assert_eq((SELECT _wrong_rows()::text), '0', 'twelve slots: no stale row is left');
SELECT _assert_eq((SELECT _bystanders()), (SELECT b FROM _bystanders_before),
  'twelve slots: unpriced editions, the other collection''s same-keyed row and the keyless row are untouched');
SELECT _assert_eq((SELECT fmv_usd::text || '/' || fmv_confidence FROM wallet_moments_cache WHERE collection_id = 'eeeeeeee-0000-0000-0000-000000000009'),
  '7/LOW', 'twelve slots: the other collection''s ed-1 keeps its own price');
INSERT INTO _n SELECT 'again', sum(resync_candy_wmc_fmv_slice(g, 12))::int FROM generate_series(0, 11) g;
SELECT _assert_eq((SELECT n::text FROM _n WHERE label = 'again'), '0', 'twelve slots again: nothing left to write');

-- ── 4. The job, clean: fill + the current slot, logged with both counts ──────────────────────────
SELECT _seed();
SELECT run_candy_wmc_fmv_resync_job();
CREATE TEMP TABLE _slot_stale AS   -- the current slot's stale rows that the fill does not take (they carry a price)
  SELECT count(*)::int AS n FROM _before b JOIN _slot s ON s.ek = b.edition_key
   WHERE b.collection_id = '209ade70-32c5-4470-bc7c-4793d660f713' AND s.slot = (SELECT slot FROM _now) AND b.fmv_usd IS NOT NULL
     AND (b.fmv_usd IS DISTINCT FROM 100 + substr(b.edition_key, 4)::int OR b.fmv_confidence IS DISTINCT FROM 'HIGH');
SELECT _assert((SELECT n > 0 FROM _slot_stale), 'job fixture: the current slot has priced-but-stale rows');
SELECT _assert_eq(
  (SELECT ok::text || ' ' || rows_written || ' ' || (extra->>'null_filled') || ' ' || (extra->>'slice_updated') || ' ' || (extra->>'slot') || '/' || (extra->>'slots')
          || ' ' || (extra->>'mode') || ' ' || (extra->>'slice_skipped') || ' ' || coalesce(error, '∅')
     FROM pipeline_runs WHERE pipeline = 'candy-wmc-fmv-resync' ORDER BY id DESC LIMIT 1),
  (SELECT 'true ' || (6 + n) || ' 6 ' || n || ' ' || (SELECT slot FROM _now) || '/12 targeted+slice false ∅' FROM _slot_stale),
  'job, clean: ok, rows_written = filled + sliced, the slot is the UTC hour halved');
SELECT _assert_eq((SELECT _wrong_rows()::text), (SELECT (2 * 240 + 6 - 6 - n)::text FROM _slot_stale),
  'job, clean: exactly the never-priced rows and the current slot''s stale rows were fixed');

-- ── 5. A statement_timeout kill in the SLICE keeps the fill ───────────────────────────────────────
CREATE FUNCTION _slow() RETURNS trigger LANGUAGE plpgsql AS $sl$
BEGIN
  IF (OLD.fmv_usd IS NULL) = (current_setting('pin.slow_null') = 'on') THEN PERFORM pg_sleep(3); END IF;
  RETURN NEW;
END $sl$;
CREATE TRIGGER _slow BEFORE UPDATE ON wallet_moments_cache FOR EACH ROW EXECUTE FUNCTION _slow();
SELECT _seed();
SET LOCAL pin.slow_null = 'off';           -- slow only the rows that already carry a price: the slice's rows
SET LOCAL statement_timeout = '800ms';
SELECT run_candy_wmc_fmv_resync_job();
SET LOCAL statement_timeout = 0;
SELECT _assert_eq(
  (SELECT ok::text || ' ' || rows_written || ' ' || (extra->>'null_filled') || ' ' || coalesce(extra->>'slice_updated', '∅') || ' ' || (extra->>'slice_skipped')
     FROM pipeline_runs WHERE pipeline = 'candy-wmc-fmv-resync' ORDER BY id DESC LIMIT 1),
  'false 6 6 ∅ false', 'slice killed: ok=false, rows_written is the fill''s 6 rows that stayed, the slice count is unknown');
SELECT _assert((SELECT error LIKE 'slice: 57014:%statement timeout%' FROM pipeline_runs ORDER BY id DESC LIMIT 1),
  'slice killed: the error names the step and the cancel');
SELECT _assert_eq((SELECT count(*)::text FROM wallet_moments_cache WHERE collection_id = '209ade70-32c5-4470-bc7c-4793d660f713' AND edition_key LIKE 'ed-%' AND fmv_usd IS NULL),
  '0', 'slice killed: the fill''s rows stayed written');
SELECT _assert_eq((SELECT _wrong_rows()::text), (2 * 240)::text, 'slice killed: the slice''s own rows were rolled back, none half-written');

-- ── 6. A statement_timeout kill in the FILL: nothing else runs (the timer is not re-armed) ───────
SELECT _seed();
SET LOCAL pin.slow_null = 'on';            -- slow only the never-priced rows: the fill's rows
SET LOCAL statement_timeout = '800ms';
SELECT run_candy_wmc_fmv_resync_job();
SET LOCAL statement_timeout = 0;
SELECT _assert_eq(
  (SELECT ok::text || ' ' || coalesce(rows_written::text, '∅') || ' ' || coalesce(extra->>'null_filled', '∅') || ' ' || coalesce(extra->>'slice_updated', '∅') || ' ' || (extra->>'slice_skipped')
     FROM pipeline_runs WHERE pipeline = 'candy-wmc-fmv-resync' ORDER BY id DESC LIMIT 1),
  'false ∅ ∅ ∅ true', 'fill killed: ok=false, nothing is known written, the slice is recorded as skipped');
SELECT _assert((SELECT error LIKE 'fill: 57014:%statement timeout%' AND error NOT LIKE '%slice:%' FROM pipeline_runs ORDER BY id DESC LIMIT 1),
  'fill killed: the error names the fill and only the fill');
SELECT _assert_eq((SELECT _wrong_rows()::text), (2 * 240 + 6)::text, 'fill killed: no row was written by either step');
DROP TRIGGER _slow ON wallet_moments_cache;

-- ── 7. The fill fails for another reason: the slice still runs, and its rows are counted ─────────
-- A never-priced row OUTSIDE the current slot refuses its update, so the fill fails and the slice never meets it.
CREATE TEMP TABLE _poison AS
  SELECT s.ek FROM _slot s WHERE substr(s.ek, 4)::int % 40 = 0 AND s.slot <> (SELECT slot FROM _now) ORDER BY s.ek LIMIT 1;
SELECT _assert_eq((SELECT count(*)::text FROM _poison), '1', 'fixture: a never-priced edition exists outside the current slot');
CREATE FUNCTION _refuse() RETURNS trigger LANGUAGE plpgsql AS $rf$
BEGIN
  IF OLD.fmv_usd IS NULL AND OLD.edition_key = (SELECT ek FROM _poison) THEN RAISE EXCEPTION 'refused by the pin'; END IF;
  RETURN NEW;
END $rf$;
CREATE TRIGGER _refuse BEFORE UPDATE ON wallet_moments_cache FOR EACH ROW EXECUTE FUNCTION _refuse();
SELECT _seed();
SELECT run_candy_wmc_fmv_resync_job();
CREATE TEMP TABLE _slot_all AS     -- with no fill, the slice takes ALL of its slot's stale rows, never-priced ones too
  SELECT count(*)::int AS n FROM _before b JOIN _slot s ON s.ek = b.edition_key
   WHERE b.collection_id = '209ade70-32c5-4470-bc7c-4793d660f713' AND s.slot = (SELECT slot FROM _now)
     AND (b.fmv_usd IS DISTINCT FROM 100 + substr(b.edition_key, 4)::int OR b.fmv_confidence IS DISTINCT FROM 'HIGH');
SELECT _assert_eq(
  (SELECT ok::text || ' ' || rows_written || ' ' || coalesce(extra->>'null_filled', '∅') || ' ' || (extra->>'slice_updated') || ' ' || (extra->>'slice_skipped')
     FROM pipeline_runs WHERE pipeline = 'candy-wmc-fmv-resync' ORDER BY id DESC LIMIT 1),
  (SELECT 'false ' || n || ' ∅ ' || n || ' false' FROM _slot_all),
  'fill failed, not killed: the slice ran and rows_written is the slice''s rows');
SELECT _assert((SELECT error LIKE 'fill: P0001: refused by the pin' FROM pipeline_runs ORDER BY id DESC LIMIT 1),
  'fill failed, not killed: the error is the fill''s alone');
SELECT _assert_eq((SELECT _wrong_rows()::text), (SELECT (2 * 240 + 6 - n)::text FROM _slot_all),
  'fill failed, not killed: the slice''s rows stayed written');

DO $$ BEGIN RAISE NOTICE '✓ candy wmc fmv resync: rotating slice, one block per step, kills recorded, counts mean rows written'; END $$;

ROLLBACK;
