-- audit_20261205_rearm_three_logging_lanes_on_the_cadence_watchlist
--
-- WHY (2026-12-04 ~7:20 PM PT, Cowork cloud autonomous pass; Trevor: "audit … pipelines … make sure
-- everything is cohesive"). Three pipeline_cadence_watchlist rows were parked (is_active = false) on
-- reasons that are no longer true, so a lane that is live and logging every run had NO silence alarm:
--   * analytics-smoke     — parked 05-14 "route does not call log_pipeline_run". It does now: 146 runs
--                           in 73 h, 0 failures, max gap 30 min.
--   * drain-fmv-cold-tail — same 05-14 reason; 146 runs in 73 h (11 failed), max gap 30 min, max gap
--                           between ok runs 60 min.
--   * evm-transfers-ingest — muted 07-25 when the Beezie/Base plane retired. The lane now walks Flow EVM
--                           (chain 747, Top Shot's EVM contract): 437 runs in 73 h, 0 failures, caught_up,
--                           max gap 20 min.
-- Thresholds: max_silent_minutes kept as stored (150 / 90 / 120, each ≥ 4× the measured max gap);
-- max_minutes_without_success seeded by the 09-04 recipe GREATEST(3 × max ok-gap, 2 × max_silent).
--
-- REVERT: update public.pipeline_cadence_watchlist set is_active = false, max_minutes_without_success = null
--         where pipeline in ('analytics-smoke','drain-fmv-cold-tail','evm-transfers-ingest');
do $$
declare n int;
begin
  update public.pipeline_cadence_watchlist w
     set is_active = true,
         max_minutes_without_success = v.mws,
         notes = w.notes || ' | RE-ARMED 2026-12-04 ~7:20 PM PT (audit_20261205_rearm_three_logging_lanes_on_the_cadence_watchlist): the lane logs every run now (' || v.why || '), so the parked reason no longer holds.'
    from (values ('analytics-smoke', 180, '146 runs/73 h, max gap 30 min'),
                 ('drain-fmv-cold-tail', 240, '146 runs/73 h, max ok-gap 60 min'),
                 ('evm-transfers-ingest', 300, 'Flow EVM chain 747, 437 runs/73 h, max gap 20 min')) v(pipeline, mws, why)
   where w.pipeline = v.pipeline and w.is_active = false;
  get diagnostics n = row_count;
  if n <> 3 then raise exception 'expected 3 parked rows, updated %', n; end if;
end $$;
