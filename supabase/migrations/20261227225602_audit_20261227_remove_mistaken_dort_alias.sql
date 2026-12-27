-- audit_20261227_remove_mistaken_dort_alias
--
-- Removes the one nba_player_aliases row 20261227200817 added by mistake ('luguentzdort' -> the "Lu Dort" row, last
-- synced 2026-05-06). The ESPN feed carries him as "Luguentz Dort" (espn_id 4397020, Atlanta). It changed no answer:
-- the readers take the direct name match first. Approved by Trevor 2026-12-27 2:53 PM PT ("Do it all").
--
-- Revert: none wanted; the row should not return.

delete from public.nba_player_aliases a
 using public.nba_players np
 where a.alias_normalized = 'luguentzdort'
   and a.nba_player_id = np.id
   and np.full_name_normalized = 'ludort';
