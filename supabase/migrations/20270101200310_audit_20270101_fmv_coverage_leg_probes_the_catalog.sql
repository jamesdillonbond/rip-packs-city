-- The FMV-coverage leg of the trust board probes each catalog edition once (2027-01-01).
--
-- thp-leg-fmv-coverage (1:48, 7:48, 13:48, 19:48 UTC) took 35-45 s on 12-30 and 12-31, then 54, 87, 53 and 119 s once the 2027
-- partition opened. It ran DISTINCT ON over every collection's whole price history (5.0M rows) to report on five collections.
-- Now: one newest-snapshot probe for each catalog edition of those five: 302,854 blocks, 2.1 s.
-- Same rows: compared edition by edition, newest time and confidence, 0 differ either way on Top Shot and on the 10,753
-- editions of All Day, Golazos, UFC and Candy. An edition row always exists (validated foreign key on every partition).
-- anon-exec: unchanged (rpc_thp_leg_fmv_coverage) — CREATE OR REPLACE of the same signature keeps its ACL (postgres, service_role, cron_heavy).
-- Revert: re-apply the rpc_thp_leg_fmv_coverage body from 20260920143959.

SET LOCAL lock_timeout = '3s';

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
