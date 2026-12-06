-- audit_20261206_mfl_rating_rarity
--
-- How many Players share a rating or beat it — the scarcity fact an MFL Player page lacked (every
-- other collection shows a serial or a circulation count). Counted over flow_items, which the
-- 12-06 catalog walk fills with every minted Player's traits (mfl_player_catalog_apply), in one
-- index-only pass of flow_items_overall_idx.
-- ⚠ "of the Players RPC has read": until the catalog walk has covered the id space this is not the
--   whole supply, and `players_read` is returned so the reader can say so.
--
-- anon-exec: revoked (get_mfl_rating_rarity) — service_role only, like every other flow_items reader.
-- Revert: drop function public.get_mfl_rating_rarity(integer);

set local lock_timeout = '3s';

create or replace function public.get_mfl_rating_rarity(p_overall integer)
returns jsonb
language sql
stable
security invoker
set search_path = public
as $$
  select jsonb_build_object(
    'overall', p_overall,
    'players_read', count(*),
    'at_or_above', count(*) filter (where f.overall >= p_overall),
    'same', count(*) filter (where f.overall = p_overall))
  from flow_items f
  where f.collection_id = '46701f87-dc58-4edd-b38a-7b44d7acf6d4' and f.kind = 'player' and f.overall is not null
$$;

comment on function public.get_mfl_rating_rarity(integer) is
  'MFL Players rated p_overall or higher, and exactly p_overall, among the Players RPC has read from the chain (players_read).';

revoke execute on function public.get_mfl_rating_rarity(integer) from public, anon, authenticated;
grant execute on function public.get_mfl_rating_rarity(integer) to service_role;
