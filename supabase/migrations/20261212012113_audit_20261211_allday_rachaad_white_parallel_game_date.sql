-- 2026-12-11 PT (Cowork cloud; Trevor: "Keep going") — known-issue #262 residue, read from All Day's own records.
--
-- The 12 series-9 ("2025 Season") All Day editions with no game_date were re-read from nflallday.com/edition/<id>
-- in Trevor's Chrome at ~5:25 PM PT 12-11 (runbook: database.md "NFL All Day — series names and placeholder plays").
--   * 4643 / 4644 / 4645 (Rachaad White, Ground Greatness (Parallel), play 4357): All Day lists 10/05/2025,
--     Seattle Seahawks vs Tampa Bay Buccaneers, 35–38, week 5. Our rows already carry those two teams (and the
--     edition's team, Tampa Bay, is one of them); only the date was missing. Written here.
--   * 4201, 4206, 4215, 4224, 4229, 4235, 4237, 4238 (Rookie Debut: Signature Edition): All Day lists the
--     player's own team on both sides — not a game. Left NULL (the 11-25 rule).
--   * 4214 (Matthew Golden): All Day's own date reads "Invalid date". Left NULL.
-- So #262's remaining placeholder set is now only plays All Day itself has not filled in.
--
-- Backup: audit_20261211_allday_parallel_game_date_backup.
-- Revert: UPDATE editions e SET game_date = b.game_date FROM audit_20261211_allday_parallel_game_date_backup b
--         WHERE e.id = b.id; DROP TABLE audit_20261211_allday_parallel_game_date_backup;

CREATE TABLE IF NOT EXISTS public.audit_20261211_allday_parallel_game_date_backup AS
SELECT id, external_id, game_date, home_team, away_team
  FROM public.editions
 WHERE collection_id = 'dee28451-5d62-409e-a1ad-a83f763ac070' AND external_id IN ('4643', '4644', '4645');
ALTER TABLE public.audit_20261211_allday_parallel_game_date_backup ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.audit_20261211_allday_parallel_game_date_backup FROM anon, authenticated;

UPDATE public.editions
   SET game_date = DATE '2025-10-05'
 WHERE collection_id = 'dee28451-5d62-409e-a1ad-a83f763ac070'
   AND external_id IN ('4643', '4644', '4645')
   AND game_date IS NULL
   AND home_team = 'Seattle Seahawks' AND away_team = 'Tampa Bay Buccaneers';
