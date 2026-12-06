-- audit_20261206_mfl_api_sync_watchlist_staged
--
-- Stages (INACTIVE) the cadence watch for the MFL API reader: a scheduled task runs it in Trevor's
-- Chrome at 3:47 PM and 9:47 PM PT and each finished run logs one `mfl-api-sync` row
-- (ok = the 3-day listings census completed). Inactive until the first scheduled runs land - an
-- armed watch on a lane that has never run on its schedule would only page about its own birth.
-- Revert: delete from public.pipeline_cadence_watchlist where pipeline = 'mfl-api-sync';
-- No function is created in this file.

insert into public.pipeline_cadence_watchlist (pipeline, severity, is_active, max_silent_minutes, max_minutes_without_success, notes)
values ('mfl-api-sync', 'medium', false, 1200, 1800,
        'Staged INACTIVE 2026-12-06: MFL API reader run in Trevor''s Chrome by a scheduled task at 3:47 PM and 9:47 PM PT (one row per finished run; ok = the 3-day listings census completed). 1,800 min without success = the 30 h after which /mfl/market stops showing listings. Arm after the first scheduled runs land.')
on conflict (pipeline) do nothing;
