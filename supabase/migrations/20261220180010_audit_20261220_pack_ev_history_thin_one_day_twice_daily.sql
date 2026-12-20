-- audit_20261220_pack_ev_history_thin_one_day_twice_daily
--
-- WHY. pg_cron 889 `rpc-pack-ev-history-thin` (daily 5:01 AM PT, runs as postgres, 120 s global
-- statement_timeout) failed at the cap on 12-19 (124 s) and 12-20 (120 s); it had run 15–40 s
-- (inbox 2026-12-20T1635Z item 1).
--
-- CAUSE (measured 12-20 ~10 AM PT). Not contention: `pack_ev_history` went from ~7–8 k rows/day
-- to ~49 k rows/day on 12-06 (12-05 7,176 · 12-06 30,634 · 12-07..12-19 47.6–49.6 k). The job thins
-- a 3-DAY window (now-17d .. now-14d), which reached the post-12-06 days on 12-19. A production-form
-- run in a quiet window (one-shot pg_cron 1055, 9:57 AM PT) took 69.9 s and deleted 73,780 rows over
-- a window only partly post-12-06; a full 3 × 49 k window needs ~2× that, past the 120 s cap even
-- when quiet, every night from now on. The per-chunk DISTINCT step is cheap (0.5 s cold, 962 buffers).
--
-- FIX. A 1-DAY window (now-15d .. now-14d) twice a day, 12 h apart, at 1:01 AM and 1:01 PM PT
-- (`1 9,21 * * *` UTC) — out of the 3–5:30 AM PT IO window. Every row is still covered by TWO runs
-- (it was three), so one failed run is retried 12 h later; each run handles ~1/3 of the old window.
-- Same procedure, same thinning rule (a row is deleted only if identical to both neighbours; slice
-- edges are kept, so a narrower slice can only under-delete).
-- Not a budget raise: a `SET statement_timeout …;` prefix would make the command a transaction block,
-- and this CALL COMMITs per chunk; cron_heavy cannot take it either (a COMMITting procedure cannot be
-- SECURITY DEFINER, so that role would need DELETE on pack_ev_history).
--
-- REVERT: SELECT cron.alter_job(889, schedule := '1 13 * * *',
--   command := $$CALL public.thin_pack_ev_history_all(now() - interval '17 days', now() - interval '14 days', false, 200);$$);

DO $do$
BEGIN
  IF (SELECT command FROM cron.job WHERE jobid = 889)
     IS DISTINCT FROM $c$CALL public.thin_pack_ev_history_all(now() - interval '17 days', now() - interval '14 days', false, 200);$c$
  THEN
    RAISE EXCEPTION 'job 889 command is not the expected 3-day form; re-read it before altering';
  END IF;
END
$do$;

SELECT cron.alter_job(
  889,
  schedule := '1 9,21 * * *',
  command  := $$CALL public.thin_pack_ev_history_all(now() - interval '15 days', now() - interval '14 days', false, 200);$$
);

DO $do$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM cron.job WHERE jobid = 889 AND schedule = '1 9,21 * * *' AND active
                   AND command LIKE '%interval ''15 days''%') THEN
    RAISE EXCEPTION 'post-condition: job 889 did not take the new schedule/window';
  END IF;
END
$do$;
