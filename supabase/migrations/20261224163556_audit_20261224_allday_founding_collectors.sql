-- 2026-12-24 (NFL All Day roadmap item 3): Founding Collector on RPC profiles. Dapper gives the badge to anyone holding an
-- NFL All Day Moment on 2026-05-13, the day issuance ended (blog.nflallday.com, 2026-09-11 update; permanent). The roadmap
-- had this waiting on a Dune census. It does not need one: a wallet that acquired a Moment before 05-13 and STILL holds it
-- held it that day. Proof only, never inference:
--   * the arrival is acquisition_confidence = 'verified' (Dapper's own history or a chain read), dated before 05-13 UTC;
--   * the Moment is in the wallet's current holdings;
--   * nobody acquired it later and it has not sold since 05-12, so it did not leave and come back.
-- A wallet without such a Moment is UNKNOWN (it may have held one that day and sold it), and is never told it did not qualify.
-- The day is over, so a proven row is permanent: the job only looks at wallets that have none.
-- anon-exec: revoked (refresh_allday_founding_collectors, get_allday_founding_collector) — service_role / cron only.
-- Revert: SELECT cron.unschedule('rpc-allday-founding-collectors'); DROP FUNCTION public.get_allday_founding_collector(text);
--         DROP FUNCTION public.refresh_allday_founding_collectors(); DROP TABLE public.allday_founding_collectors;
CREATE TABLE public.allday_founding_collectors (
  wallet               text        PRIMARY KEY,
  evidence_nft_id      text        NOT NULL,
  evidence_acquired_at timestamptz NOT NULL,
  first_arrival_at     timestamptz NOT NULL,  -- the wallet's earliest verified All Day arrival on record (sold ones too)
  proven_at            timestamptz NOT NULL DEFAULT now(),
  CHECK (evidence_acquired_at < timestamptz '2026-05-13 00:00:00+00' AND first_arrival_at <= evidence_acquired_at)
);
ALTER TABLE public.allday_founding_collectors ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.allday_founding_collectors FROM anon, authenticated;
GRANT ALL ON public.allday_founding_collectors TO service_role;

CREATE FUNCTION public.refresh_allday_founding_collectors()
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
  c_ad constant uuid := 'dee28451-5d62-409e-a1ad-a83f763ac070';
  c_day constant timestamptz := '2026-05-13 00:00:00+00';
  v_checked int := 0; v_new int := 0; v_total int := 0;
BEGIN
  WITH w AS MATERIALIZED (
    SELECT DISTINCT lower(sw.wallet_addr) AS wallet
      FROM public.saved_wallets sw
     WHERE sw.wallet_addr ~* '^0x[0-9a-f]{16}$'
       AND NOT EXISTS (SELECT 1 FROM public.allday_founding_collectors f WHERE f.wallet = lower(sw.wallet_addr))
  ), ins AS (
    INSERT INTO public.allday_founding_collectors (wallet, evidence_nft_id, evidence_acquired_at, first_arrival_at)
    SELECT w.wallet, e.nft_id, e.acquired_date, fa.first_at
      FROM w
      CROSS JOIN LATERAL (
        SELECT m.nft_id, m.acquired_date
          FROM public.moment_acquisitions m
         WHERE m.wallet = w.wallet AND m.collection_id = c_ad
           AND m.acquisition_confidence = 'verified' AND m.acquired_date < c_day
           AND EXISTS (SELECT 1 FROM public.wallet_moments_cache c
                        WHERE c.wallet_address = w.wallet AND c.collection_id = c_ad AND c.moment_id = m.nft_id)
           AND NOT EXISTS (SELECT 1 FROM public.moment_acquisitions l
                            WHERE l.nft_id = m.nft_id AND l.collection_id = c_ad AND l.acquired_date > m.acquired_date)
           AND NOT EXISTS (SELECT 1 FROM public.sales s
                            WHERE s.nft_id = m.nft_id AND s.collection_id = c_ad AND s.sold_at >= c_day - interval '1 day')
         ORDER BY m.acquired_date, m.nft_id
         LIMIT 1
      ) e
      CROSS JOIN LATERAL (
        SELECT min(m.acquired_date) AS first_at
          FROM public.moment_acquisitions m
         WHERE m.wallet = w.wallet AND m.collection_id = c_ad AND m.acquisition_confidence = 'verified'
      ) fa
    ON CONFLICT (wallet) DO NOTHING
    RETURNING 1
  )
  SELECT (SELECT count(*) FROM w), (SELECT count(*) FROM ins) INTO v_checked, v_new;
  SELECT count(*) INTO v_total FROM public.allday_founding_collectors;
  RETURN jsonb_build_object('ok', true, 'checked', v_checked, 'new', v_new, 'proven_total', v_total);
END;
$$;
REVOKE EXECUTE ON FUNCTION public.refresh_allday_founding_collectors() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.refresh_allday_founding_collectors() TO postgres, service_role, cron_heavy;

-- The profile's read, by RPC username. {"proven": true, "since": …} or {"proven": false}: false is "RPC has no proof", and
-- the page then says nothing at all. No wallet address leaves the function.
CREATE FUNCTION public.get_allday_founding_collector(p_username text)
RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
  SELECT CASE WHEN count(f.wallet) > 0
              THEN jsonb_build_object('proven', true, 'since', min(f.first_arrival_at))
              ELSE jsonb_build_object('proven', false) END
    FROM public.profile_bio b
    JOIN public.saved_wallets sw ON sw.user_id = b.user_id
    JOIN public.allday_founding_collectors f ON f.wallet = lower(sw.wallet_addr)
   WHERE lower(b.username) = lower(trim(p_username));
$$;
REVOKE EXECUTE ON FUNCTION public.get_allday_founding_collector(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_allday_founding_collector(text) TO service_role;

SELECT cron.schedule('rpc-allday-founding-collectors', '39 17 * * *',
  $c$SELECT public.log_pipeline_run('allday-founding-collectors', now(), (x.r->>'checked')::int, (x.r->>'new')::int, 0, (x.r->>'ok')::boolean, NULL, 'nfl_all_day', NULL, NULL, x.r || jsonb_build_object('via', 'pg_cron')) FROM (SELECT public.refresh_allday_founding_collectors() AS r) x;$c$);
INSERT INTO public.pipeline_cadence_watchlist (pipeline, max_silent_minutes, severity, notes, is_active, max_minutes_without_success)
SELECT 'allday-founding-collectors', 3000, 'info',
       'pg_cron rpc-allday-founding-collectors (39 17 * * * UTC) since 2026-12-24. Proves NFL All Day Founding Collector for newly saved wallets (permanent rows). new=0 is the normal day. Silence = a new account waits for its chip, nothing else.',
       true, 4500
WHERE NOT EXISTS (SELECT 1 FROM public.pipeline_cadence_watchlist WHERE pipeline = 'allday-founding-collectors');
