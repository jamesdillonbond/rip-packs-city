-- 2026-12-18 · pg_net DNS stalls are recorded per hour, so the rate has a history longer than pg_net's ~6 h.
-- anon-exec: revoked (record_pg_net_dns_hourly) — new fn; pg_cron (postgres) + service_role only, asserted below.
--
-- WHY: inbox 2026-12-17T0345Z measured ~1.4 % of all pg_net requests dying in DNS (timed out with the
-- whole budget spent resolving), each holding its batch for its full timeout. Its step 1 was "sample the
-- rate hourly for a few days before changing anything"; net._http_response keeps only ~6 h, so no one could
-- say whether the rate is new, steady or growing. First five complete hours recorded at apply (12-18,
-- 1–5 AM PT): 83 / 112 / 58 / 60 / 37 DNS stalls = 4.4 / 5.8 / 1.6 / 2.2 / 1.6 % of responses, holding
-- 2,010 / 2,770 / 1,370 / 1,480 / 790 request-seconds.
--
-- A DNS STALL = timed_out AND the "DNS time" in error_msg is >= 1,000 ms (every pg_net timeout message
-- carries a DNS time, so `LIKE '%DNS time%'` alone counts every timeout). Only hours wholly inside
-- retention are recorded (5 h back to the last full hour): a partly aged-out hour would undercount and read
-- as an improvement. Re-recording an hour overwrites it with the same counts; nothing is summed.
--
-- New objects only: table (RLS on, no policy; service_role SELECT), SECURITY DEFINER sql fn, pg_cron
-- rpc-pg-net-dns-hourly at :17 (one ~15k-row scan of net._http_response an hour).
--
-- REVERT:
--   SELECT cron.unschedule('rpc-pg-net-dns-hourly');
--   DROP FUNCTION public.record_pg_net_dns_hourly();
--   DROP TABLE public.pg_net_dns_hourly;

CREATE TABLE IF NOT EXISTS public.pg_net_dns_hourly (
  hour          timestamptz PRIMARY KEY,
  responses     integer NOT NULL,
  timed_out     integer NOT NULL,
  dns_stalls    integer NOT NULL,
  dns_stall_s   integer NOT NULL,
  recorded_at   timestamptz NOT NULL DEFAULT now()
);
COMMENT ON TABLE public.pg_net_dns_hourly IS
  'Per UTC hour: pg_net responses, timeouts, and DNS stalls (timed out with DNS time >= 1 s) with the seconds they held. net._http_response keeps ~6 h; this keeps the history. Writer: record_pg_net_dns_hourly() via pg_cron rpc-pg-net-dns-hourly. Inbox 2026-12-17T0345Z.';
ALTER TABLE public.pg_net_dns_hourly ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.pg_net_dns_hourly FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.pg_net_dns_hourly TO service_role;

CREATE OR REPLACE FUNCTION public.record_pg_net_dns_hourly()
RETURNS integer
LANGUAGE sql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $fn$
  -- Only COMPLETE hours that lie wholly inside pg_net's ~6 h retention: from 5 h back to the last
  -- full hour. An hour partly aged out would undercount and read as an improvement. Each run
  -- re-records up to 5 hours (same counts); the row is the measurement, re-derived, never summed.
  WITH r AS (
    SELECT date_trunc('hour', created) AS hour,
           timed_out,
           substring(error_msg FROM 'DNS time: ([0-9.]+) ms')::numeric   AS dns_ms,
           substring(error_msg FROM 'Total time: ([0-9.]+) ms')::numeric AS total_ms
    FROM net._http_response
    WHERE created >= date_trunc('hour', now() - interval '5 hours')
      AND created <  date_trunc('hour', now())
  ), agg AS (
    SELECT hour,
           count(*)::int AS responses,
           count(*) FILTER (WHERE timed_out)::int AS timed_out,
           count(*) FILTER (WHERE timed_out AND dns_ms >= 1000)::int AS dns_stalls,
           coalesce(round(sum(total_ms) FILTER (WHERE timed_out AND dns_ms >= 1000) / 1000), 0)::int AS dns_stall_s
    FROM r GROUP BY hour
  ), up AS (
    INSERT INTO public.pg_net_dns_hourly AS t (hour, responses, timed_out, dns_stalls, dns_stall_s, recorded_at)
    SELECT hour, responses, timed_out, dns_stalls, dns_stall_s, now() FROM agg
    ON CONFLICT (hour) DO UPDATE
      SET responses = EXCLUDED.responses, timed_out = EXCLUDED.timed_out,
          dns_stalls = EXCLUDED.dns_stalls, dns_stall_s = EXCLUDED.dns_stall_s,
          recorded_at = EXCLUDED.recorded_at
    RETURNING 1
  )
  SELECT count(*)::int FROM up;
$fn$;
REVOKE EXECUTE ON FUNCTION public.record_pg_net_dns_hourly() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_pg_net_dns_hourly() TO postgres, service_role;

SELECT cron.schedule('rpc-pg-net-dns-hourly', '17 * * * *', $c$SELECT public.record_pg_net_dns_hourly()$c$);

DO $post$
DECLARE v int;
BEGIN
  v := public.record_pg_net_dns_hourly();
  IF v < 1 THEN RAISE EXCEPTION 'post: first record wrote % hours', v; END IF;
  IF has_function_privilege('anon', 'public.record_pg_net_dns_hourly()', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.record_pg_net_dns_hourly()', 'EXECUTE') THEN
    RAISE EXCEPTION 'post: anon/authenticated can execute the recorder';
  END IF;
  IF has_table_privilege('anon', 'public.pg_net_dns_hourly', 'SELECT') THEN
    RAISE EXCEPTION 'post: anon can read pg_net_dns_hourly';
  END IF;
END
$post$;
