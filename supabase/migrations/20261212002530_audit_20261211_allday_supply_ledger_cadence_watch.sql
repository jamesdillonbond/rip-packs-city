-- 2026-12-11 PT (Cowork cloud): arm the cadence watch for the All Day supply ledger
-- (audit_20261211_allday_supply_ledger, pg_cron 999 rpc-allday-supply-ledger, daily 14:13 UTC).
-- A day with no run = a gap in the ledger that can never be back-filled (badge_editions is overwritten daily).
-- A day logged ok=false = the 4:37 AM PT badge read was stale (laptop runner off), so the ledger skipped it.
-- Revert: DELETE FROM public.pipeline_cadence_watchlist WHERE pipeline = 'allday-supply-ledger';
INSERT INTO public.pipeline_cadence_watchlist (pipeline, max_silent_minutes, severity, notes, is_active, max_minutes_without_success)
VALUES ('allday-supply-ledger', 1560, 'info',
        'pg_cron rpc-allday-supply-ledger (13 14 * * * UTC) since 2026-12-11. Daily NFL All Day supply ledger from the morning badge read (record_allday_supply_daily). Silence = a lost day of burn / pack-open history (not back-fillable). ok=false = stale badge read (laptop runner).',
        true, 3000)
ON CONFLICT (pipeline) DO NOTHING;
