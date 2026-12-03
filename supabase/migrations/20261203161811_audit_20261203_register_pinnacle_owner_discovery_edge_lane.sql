-- audit_20261203_register_pinnacle_owner_discovery_edge_lane
--
-- 2026-12-03 ~9:00 AM PT (Cowork cron audit). The sentinel has read WARN every hour since 12-02
-- evening on "Edge Lane Observability: 1 UNREGISTERED edge lane(s) — nothing observes them:
-- rpc-pinnacle-owner-discovery". pg_cron job 975 (9,29,49 * * * *) was moved off GitHub on 12-02
-- (20261203014606) without an edge_lane_watch row. Its function writes pipeline_runs as
-- `pinnacle-owner-discovery` (45 runs in the 24 h before this, 0 failures), so it is registered the
-- way every other pipeline_runs-covered lane is.
-- Revert: DELETE FROM public.edge_lane_watch WHERE jobname = 'rpc-pinnacle-owner-discovery';

INSERT INTO public.edge_lane_watch (jobname, fn_name, observed_via, pipeline_name, severity, is_active, note)
VALUES ('rpc-pinnacle-owner-discovery', 'pinnacle-owner-discovery', 'pipeline_runs', 'pinnacle-owner-discovery', 'warn', true,
        'Covered by the sentinel pipeline arms. pg_cron job 975 (9,29,49), moved off GitHub 2026-12-02 (20261203014606); registered 2026-12-03. Unschedule the job (and deactivate this row) when its runs go ok=false at the access-node floor (~mid-Dec).')
ON CONFLICT DO NOTHING;

DO $$
BEGIN
  IF (public.check_edge_lane_observability()->>'unregistered_count')::int <> 0 THEN
    RAISE EXCEPTION 'still unregistered: %', public.check_edge_lane_observability()->'unregistered';
  END IF;
END $$;
