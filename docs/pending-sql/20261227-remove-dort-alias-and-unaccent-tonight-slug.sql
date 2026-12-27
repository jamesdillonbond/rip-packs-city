-- NOT APPLIED. Two small corrections to 20261227200817 (audit_20261227_tonight_moments_and_followed_new_editions).
-- The apply was tried 2026-12-27 ~12:15 PM PT and stopped: a DELETE needs Trevor's yes in the chat, and none came in time.
--
-- 1. That migration added a nba_player_aliases row by mistake ('luguentzdort' -> the "Lu Dort" row, last synced
--    2026-05-06). The ESPN feed already carries him as "Luguentz Dort" (espn_id 4397020, Atlanta). It changes no answer
--    meanwhile: every reader takes the direct name match first (12 functions read 2026-12-27). It should still go.
-- 2. get_tonight_players_held builds "nikola-joki-" for "Nikola Jokić"; the canonical page is "nikola-jokic". Both open
--    (200, read 2026-12-27), so this is tidiness: replace the slug line with
--      regexp_replace(lower(btrim(extensions.unaccent((array_agg(...))[1]))), '[^a-z0-9]+', '-', 'g')
--    in a full CREATE OR REPLACE built from the live body.

delete from public.nba_player_aliases a
 using public.nba_players np
 where a.alias_normalized = 'luguentzdort'
   and a.nba_player_id = np.id
   and np.full_name_normalized = 'ludort';
