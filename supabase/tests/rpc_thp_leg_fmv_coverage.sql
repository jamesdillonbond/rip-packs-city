-- DB invariant: public.rpc_thp_leg_fmv_coverage — the per-collection FMV
-- coverage leg of the trust-board precompute, on pg_cron jobid 325
-- (`48 1,7,13,19 * * *`) since the 2026-08-16 8-way split.
--
-- WHY THIS LEG IS WORTH PINNING AT ALL. It writes TWENTY of the board's arms in one
-- statement (`<collection>_fmv_pct_stale_30d` x5, `<collection>_fmv_high_med_share_pct`
-- x5, and since 2026-09-10 `<collection>_fmv_sweep_pct_24h` x5 +
-- `<collection>_fmv_high_med_fresh24h_pct` x5).
-- `v_rpc_trust_health` carries no per-metric age, so a leg that writes a
-- WRONG number is indistinguishable from one that wrote a right one — the only
-- instrument between that and an operator acting on it is the max-age arm, and
-- max-age cannot see a value that is fresh and wrong. The share metric is also
-- the platform's HEADLINE accuracy metric (roadmap-2026-08-03 §3.1).
--
-- ⚠ THE FINDING THIS FILE EXISTS TO RECORD: THE TWO `COALESCE(..., 0)` DEFAULTS
-- POINT IN OPPOSITE DIRECTIONS FOR THE IDENTICAL INPUT. A collection with zero
-- rows in `fmv_snapshots` produces no `agg` row at all, so both LEFT JOINs miss
-- and both metrics publish 0. For `pct_stale_30d`, 0 means "nothing is stale" —
-- it reads as PERFECT, and it is manufactured out of ABSENCE (breach thresholds
-- are upper bounds, so a total FMV outage that also removed the snapshots would
-- publish a green arm). For `high_med_share_pct`, 0 means "no confident price" —
-- it reads as WORST. Same absence, opposite verdicts, one line apart.
--
-- That is the failure-renders-as-data class living inside a trust arm, and it is
-- pinned here as CURRENT BEHAVIOUR, not endorsed. Changing it is a judgement call
-- with real consequences (a NULL would have to be given a meaning by every
-- consumer, and `ufc_fmv_pct_stale_30d` reads 0.0 legitimately today because that
-- market is closed) — so this test locks the behaviour in BOTH directions and
-- names what a future fix would have to decide. Do not "fix" it by making the
-- test expect NULL without changing the function and its consumers together.
--
-- ⚠ CHANGED 2026-08-28 (audit_20260828_r41_fmv_coverage_leg_all_rows_denominator):
-- the 2026-08-04 Top-Shot canonical-only filter is REMOVED per Trevor's R41 decision —
-- the accuracy-gate denominator is ALL ROWS. Both TS metrics changed denominator
-- (share ~55.7 -> ~38.4, stale ~0.0 -> ~31.7 with a ~32.6% structural floor from the
-- 6,426-row non-canonical dead residue; breach_at 50 stands and is MORE sensitive to
-- canonical drift). The editions LEFT JOIN existed only for the filter and is gone;
-- TS orphan snapshots now COUNT, same as every other collection.
--
-- ⚠ RE-POINTED 2026-09-11 (audit_20260910_thp_fmv_coverage_publishes_sweep_completeness…):
-- the leg gained TWO metric families — `*_fmv_sweep_pct_24h` and
-- `*_fmv_high_med_fresh24h_pct` — so it writes **20** arms, not 10. It was caught by
-- `npm run db:pins:check` (live vs pinned copy), NOT by CI: the blocking drift guard
-- compares this file to THE MIGRATION ITS PIN NAMES, and that entry still named the
-- 08-28 migration, so the pin, the test and the guard were all green while this copy
-- described a function that no longer ran anywhere. ⭐ The redefinition landed 23:21Z
-- 09-10, AFTER the last scheduled pin check (12:16Z), so the daily badge had not yet
-- reddened — this was repaired inside that window.
--
-- ⚠ CHANGED 2027-01-01 (20270101200310_audit_20270101_fmv_coverage_leg_probes_the_catalog): the edition list comes from `editions`,
-- one probe each. A snapshot with no edition row cannot exist in production (fmv_snapshots.edition_id REFERENCES editions(id),
-- validated on every partition), so the fixture's former orphans now have edition rows and the R41 counts are unchanged.
--
-- The function DDL below is VERBATIM from the committed migration
-- (supabase/migrations/20260910230812_audit_20260910_thp_fmv_coverage_publishes_sweep_completeness_so_a_leg_can_be_told_from_a_level.sql),
-- verified byte-equal to live prod `pg_get_functiondef` on 2026-09-11 under the pin
-- checker's own normalization (body between dollar tags, whitespace collapsed).
-- __tests__/db-invariants-drift-guard.test.ts fails CI on drift.
--
-- Runs inside a rolled-back transaction so it leaves no residue.

BEGIN;

-- Minimal stand-ins. Only the columns the leg reads.
CREATE TABLE public.rpc_trust_health_precompute (
  metric      text PRIMARY KEY,
  value       numeric,
  computed_at timestamptz,
  duration_ms numeric
);

CREATE TABLE public.editions (
  id            uuid PRIMARY KEY,
  collection_id uuid,
  external_id   text
);

CREATE TABLE public.fmv_snapshots (
  edition_id    uuid,
  collection_id uuid,
  computed_at   timestamptz,
  confidence    text
);

-- >>> BEGIN verbatim rpc_thp_leg_fmv_coverage (byte-identical to the migration/prod) >>>
CREATE OR REPLACE FUNCTION public.rpc_thp_leg_fmv_coverage()
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = 'public, pg_temp'
SET statement_timeout = '240s'
AS $fn$
DECLARE t1 timestamptz := clock_timestamp();
BEGIN
  BEGIN
    -- 2027-01-01: one newest-snapshot probe for each catalog edition of the five collections below, not a DISTINCT ON over
    -- every collection's whole history (5.0M rows, Panini's included, read four times a day to report on these five).
    WITH latest AS (
      SELECT x.collection_id, x.edition_id, x.computed_at, x.confidence
      FROM public.editions e
      CROSS JOIN LATERAL (
        SELECT fs.collection_id, fs.edition_id, fs.computed_at, fs.confidence
        FROM public.fmv_snapshots fs
        WHERE fs.collection_id = e.collection_id AND fs.edition_id = e.id
        ORDER BY fs.computed_at DESC
        LIMIT 1) x
      WHERE e.collection_id IN ('95f28a17-224a-4025-96ad-adf8a4c63bfd'::uuid, 'dee28451-5d62-409e-a1ad-a83f763ac070'::uuid,
                                '06248cc4-b85f-47cd-af67-1855d14acd75'::uuid, '9b4824a8-736d-4a96-b450-8dcc0c46b023'::uuid,
                                '209ade70-32c5-4470-bc7c-4793d660f713'::uuid)
    ),
    elig AS (
      SELECT l.collection_id, l.edition_id, l.computed_at, l.confidence
      FROM latest l
    ),
    agg AS (
      SELECT elig.collection_id,
             round(100.0 * count(*) FILTER (WHERE elig.computed_at < (now() - '30 days'::interval))::numeric
                   / NULLIF(count(*), 0)::numeric, 1) AS pct_stale_30d,
             round(100.0 * count(*) FILTER (WHERE elig.confidence IN ('HIGH','MEDIUM'))::numeric
                   / NULLIF(count(*), 0)::numeric, 1) AS high_med_pct,
             -- Sweep completeness: how much of the estate this reading actually refreshed.
             round(100.0 * count(*) FILTER (WHERE elig.computed_at >= (now() - '24 hours'::interval))::numeric
                   / NULLIF(count(*), 0)::numeric, 1) AS sweep_pct_24h,
             -- The share over a CONSISTENT population. Denominator is the fresh set, so it
             -- is NULL (-> -1 below) when nothing was recomputed, never a spurious 0.
             round(100.0 * count(*) FILTER (WHERE elig.confidence IN ('HIGH','MEDIUM')
                                              AND elig.computed_at >= (now() - '24 hours'::interval))::numeric
                   / NULLIF(count(*) FILTER (WHERE elig.computed_at >= (now() - '24 hours'::interval)), 0)::numeric, 1)
               AS high_med_fresh24h_pct
      FROM elig GROUP BY elig.collection_id
    ),
    want(metric, collection_id) AS (
      VALUES ('topshot_fmv_pct_stale_30d', '95f28a17-224a-4025-96ad-adf8a4c63bfd'::uuid),
             ('allday_fmv_pct_stale_30d',  'dee28451-5d62-409e-a1ad-a83f763ac070'::uuid),
             ('golazos_fmv_pct_stale_30d', '06248cc4-b85f-47cd-af67-1855d14acd75'::uuid),
             ('ufc_fmv_pct_stale_30d',     '9b4824a8-736d-4a96-b450-8dcc0c46b023'::uuid),
             ('candy_fmv_pct_stale_30d',   '209ade70-32c5-4470-bc7c-4793d660f713'::uuid)
    ),
    want_share(metric, collection_id) AS (
      VALUES ('topshot_fmv_high_med_share_pct', '95f28a17-224a-4025-96ad-adf8a4c63bfd'::uuid),
             ('allday_fmv_high_med_share_pct',  'dee28451-5d62-409e-a1ad-a83f763ac070'::uuid),
             ('golazos_fmv_high_med_share_pct', '06248cc4-b85f-47cd-af67-1855d14acd75'::uuid),
             ('ufc_fmv_high_med_share_pct',     '9b4824a8-736d-4a96-b450-8dcc0c46b023'::uuid),
             ('candy_fmv_high_med_share_pct',   '209ade70-32c5-4470-bc7c-4793d660f713'::uuid)
    ),
    want_sweep(metric, collection_id) AS (
      VALUES ('topshot_fmv_sweep_pct_24h', '95f28a17-224a-4025-96ad-adf8a4c63bfd'::uuid),
             ('allday_fmv_sweep_pct_24h',  'dee28451-5d62-409e-a1ad-a83f763ac070'::uuid),
             ('golazos_fmv_sweep_pct_24h', '06248cc4-b85f-47cd-af67-1855d14acd75'::uuid),
             ('ufc_fmv_sweep_pct_24h',     '9b4824a8-736d-4a96-b450-8dcc0c46b023'::uuid),
             ('candy_fmv_sweep_pct_24h',   '209ade70-32c5-4470-bc7c-4793d660f713'::uuid)
    ),
    want_fresh(metric, collection_id) AS (
      VALUES ('topshot_fmv_high_med_fresh24h_pct', '95f28a17-224a-4025-96ad-adf8a4c63bfd'::uuid),
             ('allday_fmv_high_med_fresh24h_pct',  'dee28451-5d62-409e-a1ad-a83f763ac070'::uuid),
             ('golazos_fmv_high_med_fresh24h_pct', '06248cc4-b85f-47cd-af67-1855d14acd75'::uuid),
             ('ufc_fmv_high_med_fresh24h_pct',     '9b4824a8-736d-4a96-b450-8dcc0c46b023'::uuid),
             ('candy_fmv_high_med_fresh24h_pct',   '209ade70-32c5-4470-bc7c-4793d660f713'::uuid)
    ),
    resolved AS (
      SELECT w.metric, COALESCE(a.pct_stale_30d, 0::numeric) AS value
      FROM want w LEFT JOIN agg a ON a.collection_id = w.collection_id
      UNION ALL
      SELECT w.metric, COALESCE(a.high_med_pct, 0::numeric) AS value
      FROM want_share w LEFT JOIN agg a ON a.collection_id = w.collection_id
      UNION ALL
      -- -1, not 0: an absent collection has no denominator, and 0% would be a claim.
      SELECT w.metric, COALESCE(a.sweep_pct_24h, -1::numeric) AS value
      FROM want_sweep w LEFT JOIN agg a ON a.collection_id = w.collection_id
      UNION ALL
      SELECT w.metric, COALESCE(a.high_med_fresh24h_pct, -1::numeric) AS value
      FROM want_fresh w LEFT JOIN agg a ON a.collection_id = w.collection_id
    )
    INSERT INTO public.rpc_trust_health_precompute (metric, value, computed_at, duration_ms)
    SELECT r.metric, r.value, now(),
           round(EXTRACT(epoch FROM clock_timestamp() - t1) * 1000)
    FROM resolved r
    ON CONFLICT (metric) DO UPDATE
      SET value = EXCLUDED.value, computed_at = EXCLUDED.computed_at, duration_ms = EXCLUDED.duration_ms;
  EXCEPTION WHEN query_canceled OR OTHERS THEN
    -- The new families are listed here too. Omitting them would leave them holding a
    -- PREVIOUS value while their siblings read 999 -- a half-failed leg that looks
    -- partly healthy, which is the shape that makes an outage unmeasurable.
    INSERT INTO public.rpc_trust_health_precompute (metric, value, computed_at, duration_ms)
    SELECT m, 999, now(), round(EXTRACT(epoch FROM clock_timestamp() - t1) * 1000)
    FROM unnest(ARRAY['topshot_fmv_pct_stale_30d','allday_fmv_pct_stale_30d','golazos_fmv_pct_stale_30d',
                      'ufc_fmv_pct_stale_30d','candy_fmv_pct_stale_30d',
                      'topshot_fmv_high_med_share_pct','allday_fmv_high_med_share_pct','golazos_fmv_high_med_share_pct',
                      'ufc_fmv_high_med_share_pct','candy_fmv_high_med_share_pct',
                      'topshot_fmv_sweep_pct_24h','allday_fmv_sweep_pct_24h','golazos_fmv_sweep_pct_24h',
                      'ufc_fmv_sweep_pct_24h','candy_fmv_sweep_pct_24h',
                      'topshot_fmv_high_med_fresh24h_pct','allday_fmv_high_med_fresh24h_pct',
                      'golazos_fmv_high_med_fresh24h_pct','ufc_fmv_high_med_fresh24h_pct',
                      'candy_fmv_high_med_fresh24h_pct']) AS m
    ON CONFLICT (metric) DO UPDATE
      SET value = EXCLUDED.value, computed_at = EXCLUDED.computed_at, duration_ms = EXCLUDED.duration_ms;
  END;
END;
$fn$;
-- <<< END verbatim rpc_thp_leg_fmv_coverage <<<

-- ── Fixture ─────────────────────────────────────────────────────────────────
-- Kept byte-identical to the pre-2026-08-28 fixture ON PURPOSE: the rows that the
-- old canonical predicate EXCLUDED (the UUID-keyed edition and the one with no
-- external_id) are exactly what proves the filter is GONE — they must now COUNT.
-- AllDay's non-canonical external_id row proves nothing filters any collection.
-- Golazos/UFC/Candy: NO ROWS AT ALL — the absence-publishes-0 case.
INSERT INTO public.editions (id, collection_id, external_id) VALUES
  ('11111111-1111-1111-1111-111111111111','95f28a17-224a-4025-96ad-adf8a4c63bfd','48:1652'),
  ('22222222-2222-2222-2222-222222222222','95f28a17-224a-4025-96ad-adf8a4c63bfd','121:4255'),
  ('33333333-3333-3333-3333-333333333333','95f28a17-224a-4025-96ad-adf8a4c63bfd','12:34::7'),
  ('44444444-4444-4444-4444-444444444444','95f28a17-224a-4025-96ad-adf8a4c63bfd','55:66'),
  -- non-canonical Top Shot key (the UUID-pair convention) — since R41 it COUNTS
  ('55555555-5555-5555-5555-555555555555','95f28a17-224a-4025-96ad-adf8a4c63bfd','aaaaaaaa-bbbb:cccc-dddd'),
  -- AllDay edition with a non-canonical external_id — counts, as it always did
  ('66666666-6666-6666-6666-666666666666','dee28451-5d62-409e-a1ad-a83f763ac070','not-a-canonical-key'),
  -- editions with no external_id: the old canonical predicate dropped these too; they COUNT
  ('99999999-9999-9999-9999-999999999999','95f28a17-224a-4025-96ad-adf8a4c63bfd',NULL),
  ('88888888-8888-8888-8888-888888888888','dee28451-5d62-409e-a1ad-a83f763ac070',NULL),
  -- an edition with no snapshot yet, and a collection this leg does not report on: neither moves any arm
  ('77777777-7777-7777-7777-777777777777','95f28a17-224a-4025-96ad-adf8a4c63bfd','77:77'),
  ('aaaaaaaa-0000-0000-0000-000000000001','d1a0a7f5-609a-49f4-a1a7-4eaac55b020b','panini');

INSERT INTO public.fmv_snapshots (edition_id, collection_id, computed_at, confidence) VALUES
  -- TS #1: stale AND high-confidence (proves the two FILTERs are independent)
  ('11111111-1111-1111-1111-111111111111','95f28a17-224a-4025-96ad-adf8a4c63bfd', now() - interval '40 days','HIGH'),
  -- TS #2: fresh, LOW
  ('22222222-2222-2222-2222-222222222222','95f28a17-224a-4025-96ad-adf8a4c63bfd', now() - interval '1 day','LOW'),
  -- TS #3: two snapshots — an OLD HIGH superseded by a NEW LOW. DISTINCT ON must
  -- take the newest, so this edition counts as fresh + not-confident.
  ('33333333-3333-3333-3333-333333333333','95f28a17-224a-4025-96ad-adf8a4c63bfd', now() - interval '60 days','HIGH'),
  ('33333333-3333-3333-3333-333333333333','95f28a17-224a-4025-96ad-adf8a4c63bfd', now() - interval '2 days','LOW'),
  -- TS #4: fresh MEDIUM (MEDIUM must count toward the share alongside HIGH)
  ('44444444-4444-4444-4444-444444444444','95f28a17-224a-4025-96ad-adf8a4c63bfd', now() - interval '3 days','MEDIUM'),
  -- TS non-canonical: stale + HIGH. Since R41 it counts in BOTH TS percentages —
  -- it moves both, so one row asserts the filter's absence twice.
  ('55555555-5555-5555-5555-555555555555','95f28a17-224a-4025-96ad-adf8a4c63bfd', now() - interval '90 days','HIGH'),
  -- TS with no external_id: it COUNTS — identical treatment to every other collection.
  ('99999999-9999-9999-9999-999999999999','95f28a17-224a-4025-96ad-adf8a4c63bfd', now() - interval '90 days','HIGH'),
  -- AllDay: one fresh HIGH + one with no external_id. Both count, as before.
  ('66666666-6666-6666-6666-666666666666','dee28451-5d62-409e-a1ad-a83f763ac070', now() - interval '5 days','HIGH'),
  ('88888888-8888-8888-8888-888888888888','dee28451-5d62-409e-a1ad-a83f763ac070', now() - interval '99 days','NO_DATA'),
  ('aaaaaaaa-0000-0000-0000-000000000001','d1a0a7f5-609a-49f4-a1a7-4eaac55b020b', now() - interval '99 days','HIGH');

SELECT public.rpc_thp_leg_fmv_coverage();

-- ── All ten arms are written every run ──────────────────────────────────────
-- A leg that silently wrote fewer would leave the missing arms frozen at their
-- previous value, which no consumer can distinguish from a fresh reading.
SELECT _assert_eq((SELECT count(*)::text FROM public.rpc_trust_health_precompute), '20',
  'the leg writes all TWENTY arms in one statement (5 stale + 5 share + 5 sweep + 5 fresh24h)');

-- ── Top Shot: the arithmetic, on ALL SIX latest-FMV rows (R41, 2026-08-28) ───
-- 6 eligible: #1 stale/HIGH, #2 fresh/LOW, #3 fresh/LOW (newest wins),
-- #4 fresh/MEDIUM, #5 non-canonical stale/HIGH, no-external_id stale/HIGH.
SELECT _assert_eq((SELECT value::text FROM public.rpc_trust_health_precompute
                    WHERE metric='topshot_fmv_pct_stale_30d'), '50.0',
  'TS stale% counts ALL rows: 3 of 6 older than 30d (incl. the non-canonical row '
  'and the no-external_id row the pre-R41 predicate excluded)');
SELECT _assert_eq((SELECT value::text FROM public.rpc_trust_health_precompute
                    WHERE metric='topshot_fmv_high_med_share_pct'), '66.7',
  'TS share counts HIGH and MEDIUM over ALL rows: 4 of 6');

-- ⚠ These exact values are what the OLD pin predicted for "the filter is gone"
-- (its comment: "if the orphan leaked in too, 50.0 and 66.7"). If a canonical
-- filter is ever REINTRODUCED, these read 25.0/50.0 and this pin reddens —
-- the R41 decision (all-rows denominator) is what this asserts, in both directions.

-- ── NO collection is filtered by external_id ─────────────────────────────────
-- AllDay has 2 rows (one non-canonical external_id, one with none). Both count — same treatment Top Shot now gets.
SELECT _assert_eq((SELECT value::text FROM public.rpc_trust_health_precompute
                    WHERE metric='allday_fmv_pct_stale_30d'), '50.0',
  'a non-Top-Shot collection is NOT filtered by external_id (1 of 2 stale)');
SELECT _assert_eq((SELECT value::text FROM public.rpc_trust_health_precompute
                    WHERE metric='allday_fmv_high_med_share_pct'), '50.0',
  'AllDay share: the HIGH row counts, the NO_DATA row does not');

-- ── ⚠ THE HEADLINE: ABSENCE PUBLISHES 0 FOR BOTH, MEANING OPPOSITE THINGS ────
-- Golazos, UFC and Candy have no snapshot rows whatsoever. Neither metric is
-- withheld and neither is NULL; both are a hard 0.
SELECT _assert_eq((SELECT value::text FROM public.rpc_trust_health_precompute
                    WHERE metric='golazos_fmv_pct_stale_30d'), '0',
  'a collection with NO FMV rows publishes 0% stale — which reads as PERFECTLY FRESH. '
  'This is manufactured out of absence: the breach threshold is an upper bound, so a '
  'total FMV outage that also removed the snapshots would show a GREEN arm.');
SELECT _assert_eq((SELECT value::text FROM public.rpc_trust_health_precompute
                    WHERE metric='golazos_fmv_high_med_share_pct'), '0',
  'the SAME absence publishes 0% high/med share — which reads as the WORST possible '
  'reading. One line apart, one COALESCE(...,0) each, opposite verdicts from identical input.');
SELECT _assert_eq((SELECT count(*)::text FROM public.rpc_trust_health_precompute
                    WHERE metric IN ('ufc_fmv_pct_stale_30d','candy_fmv_pct_stale_30d',
                                     'ufc_fmv_high_med_share_pct','candy_fmv_high_med_share_pct')
                      AND value = 0), '4',
  'every zero-row collection takes the same path — this is the shape, not a Golazos quirk');

-- ── ⚠ THE NEW FAMILIES ANSWER THE SAME ABSENCE WITH -1, NOT 0 (2026-09-11) ───
-- `*_fmv_sweep_pct_24h` and `*_fmv_high_med_fresh24h_pct` were added
-- 2026-09-10 so a LEG reading could be told from a LEVEL. They COALESCE the same
-- missing `agg` row to **-1**, not 0, and the migration says why: "an absent
-- collection has no denominator, and 0% would be a claim."
--
-- ⭐ So this fixture now pins THREE verdicts for ONE input. Golazos/UFC/Candy have
-- no snapshot rows at all, and that identical absence publishes:
--     *_fmv_pct_stale_30d        = 0   → reads PERFECT
--     *_fmv_high_med_share_pct   = 0   → reads WORST
--     *_fmv_sweep_pct_24h        = -1  → reads NOT MEASURED
--     *_fmv_high_med_fresh24h_pct= -1  → reads NOT MEASURED
-- The -1 pair is the honest shape and the 0 pair is the one this file has always
-- flagged. Pinned in BOTH directions: if the new families ever start publishing 0
-- for an absent collection they join the defect, and this assertion reddens.
SELECT _assert_eq((SELECT count(*)::text FROM public.rpc_trust_health_precompute
                    WHERE metric IN ('golazos_fmv_sweep_pct_24h','ufc_fmv_sweep_pct_24h','candy_fmv_sweep_pct_24h',
                                     'golazos_fmv_high_med_fresh24h_pct','ufc_fmv_high_med_fresh24h_pct',
                                     'candy_fmv_high_med_fresh24h_pct')
                      AND value = -1), '6',
  'a collection with NO FMV rows publishes -1 (not measured) for BOTH new families — '
  'the deliberate opposite of the 0 its two older siblings publish for the same absence');
SELECT _assert_eq((SELECT count(*)::text FROM public.rpc_trust_health_precompute
                    WHERE metric IN ('golazos_fmv_sweep_pct_24h','ufc_fmv_sweep_pct_24h','candy_fmv_sweep_pct_24h',
                                     'golazos_fmv_high_med_fresh24h_pct','ufc_fmv_high_med_fresh24h_pct',
                                     'candy_fmv_high_med_fresh24h_pct')
                      AND value = 0), '0',
  'and NONE of them publishes 0 — the control for the assertion above, so it cannot '
  'pass by the metrics simply being absent');

-- ── Idempotent: the arms are keyed, not appended ────────────────────────────
-- `trust_precompute_max_age_hours` reads max(computed_at) over this table, so a
-- re-run must REFRESH the timestamp in place. An append would grow the table
-- unboundedly and a non-refresh would make a healthy leg look stalled.
UPDATE public.rpc_trust_health_precompute SET computed_at = now() - interval '20 hours';
SELECT public.rpc_thp_leg_fmv_coverage();
SELECT _assert_eq((SELECT count(*)::text FROM public.rpc_trust_health_precompute), '20',
  're-running the leg updates in place (ON CONFLICT), it does not append');
SELECT _assert((SELECT max(now() - computed_at) FROM public.rpc_trust_health_precompute)
                 < interval '1 minute',
  're-running refreshes computed_at — the max-age arm is the only freshness instrument');

-- ── The 999 sentinel DOES fire on an ordinary error ─────────────────────────
-- Dropping a source table is the cheapest faithful stand-in for "the query could
-- not run": SQLSTATE 42P01, an ordinary error, which WHEN OTHERS catches.
SAVEPOINT before_generic_error;
DROP TABLE public.fmv_snapshots;
SELECT public.rpc_thp_leg_fmv_coverage();
SELECT _assert_eq((SELECT count(*)::text FROM public.rpc_trust_health_precompute WHERE value = 999), '20',
  'an ordinary error flips ALL TWENTY arms to the loud 999 sentinel — 999 is above every '
  'breach threshold, so a failed leg pages instead of publishing a stale value as current');
ROLLBACK TO SAVEPOINT before_generic_error;

-- ── ✅ THE SENTINEL IS NOW REACHABLE ON A STATEMENT TIMEOUT (R118, 2026-09-20) ──
-- PostgreSQL: "the special condition name OTHERS matches every error type except
-- QUERY_CANCELED and ASSERT_FAILURE" — a statement_timeout raises query_canceled
-- (57014), so until 2026-09-20 every leg's `WHEN OTHERS` handler was structurally
-- blind to the one failure this instance produces, and `WHERE value = 999` had
-- returned zero rows, ever. Catching the cancel was first shipped and reverted on
-- 2026-08-15 (`255e7d24`) because the legs then ran INSIDE ONE orchestrator CALL:
-- a caught cancel in leg N let legs N+1..8 run with the timer already spent. The
-- 2026-08-16 8-way cron split removed that objection — each leg is its own
-- top-level statement under run_thp_leg_logged, and after a caught cancel the only
-- remaining work is this INSERT and one log_pipeline_run row. Re-derived and
-- re-pointed 2026-09-20 (migration 20260920143959): `WHEN query_canceled OR OTHERS`.
-- Live control the same morning: a leg killed under a 3 s prefix budget wrote its
-- terminal thp-leg-* row ok=false '57014: …' (before: only the heartbeat row).
--
-- If a future change makes the sentinel UNREACHABLE again, THIS TEST MUST FAIL.
CREATE FUNCTION public._cancel() RETURNS TABLE(edition_id uuid, collection_id uuid,
                                               computed_at timestamptz, confidence text)
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION SQLSTATE '57014' USING MESSAGE = 'canceling statement due to statement timeout';
END $$;

SAVEPOINT before_cancel;
DROP TABLE public.fmv_snapshots;
CREATE VIEW public.fmv_snapshots AS SELECT * FROM public._cancel();
-- Mark every arm so a sentinel write would be unmistakable.
-- ⚠ THE MARKER WAS -1 UNTIL 2026-09-11 AND IS NO LONGER SAFE AS ONE: the leg now
-- writes -1 ITSELF for any collection absent from `agg` (the sweep/fresh24h
-- families COALESCE to -1 deliberately, so an absent denominator is never reported
-- as a 0% claim). A marker a function can legitimately produce cannot prove the
-- function did not run. -424242 is outside every path in the leg.
UPDATE public.rpc_trust_health_precompute SET value = -424242;

DO $$
DECLARE caught boolean := false;
BEGIN
  BEGIN
    PERFORM public.rpc_thp_leg_fmv_coverage();
  EXCEPTION WHEN query_canceled THEN
    caught := true;
  END;
  PERFORM _assert(NOT caught,
    'a statement timeout (57014) is CAUGHT inside the leg (WHEN query_canceled OR OTHERS, '
    'R118 2026-09-20) — the handler runs and nothing escapes');
END $$;

SELECT _assert_eq((SELECT count(*)::text FROM public.rpc_trust_health_precompute WHERE value = 999), '20',
  'and therefore ALL twenty arms get the 999 sentinel on the one failure mode this '
  'instance actually produces — no arm keeps a frozen value and publishes it as current');
SELECT _assert_eq((SELECT count(*)::text FROM public.rpc_trust_health_precompute WHERE value = -424242), '0',
  'no arm is left as it was: the marker is gone from every row the leg owns');
ROLLBACK TO SAVEPOINT before_cancel;

SELECT '✓ rpc_thp_leg_fmv_coverage invariants pass' AS result;

ROLLBACK;
