-- audit_20261206_mfl_squad_rank
--
-- Where one wallet's squad stands among the squads RPC found (mfl_wallet_holdings, the daily
-- census). The caller passes the Player count it has just read LIVE from Flow, so a wallet the
-- census has never seen still gets an answer ("would rank"), and a wallet that traded since the
-- census is ranked on what it holds now. The wallet's own census row is left out of the comparison.
--
--  rank        1 + ranked wallets holding MORE Players than p_players. NULL when the wallet is one
--              of MFL's own accounts, an excluded system account, or the account RPC cannot tell
--              from a service account (get_mfl_squad_board's `unranked`) — `ranked` says which.
--  of          ranked wallets holding at least one Player, this wallet included.
--  counted_at  newest census check; NULL = the census has not run (rank is NULL too, not "#1").
-- ⚠ Among wallets RPC knows, not every holder: every reader says "of the squads RPC found".
--
-- anon-exec: revoked (get_mfl_squad_rank) — service_role only; it reads mfl_wallet_holdings, which has no anon policy.
-- Revert: drop function public.get_mfl_squad_rank(text, integer);

set local lock_timeout = '3s';

create or replace function public.get_mfl_squad_rank(p_address text, p_players integer)
returns jsonb
language sql
stable
security invoker
set search_path = public
as $$
  with a as (
    select case when p_address ~* '^0x' then lower(p_address) else p_address end as address
  ), me as (
    select a.address,
           (a.address in ('0xff8d2bbed8164db0', '0x15e71a9f7fe7d53d', '0x6fec8986261ecf49')
            or exists (select 1 from flowty_excluded_addresses x where lower(x.address) = a.address)) as off_board
    from a
  ), c as (
    select w.address, w.players, w.checked_at
    from mfl_wallet_holdings w
    where w.players > 0
      and w.address not in ('0xff8d2bbed8164db0', '0x15e71a9f7fe7d53d', '0x6fec8986261ecf49')
      and not exists (select 1 from flowty_excluded_addresses x where lower(x.address) = w.address)
  ), s as (
    select (select max(checked_at) from c) as counted_at,
           (select count(*) from c, me where c.address <> me.address and c.players > p_players) as above,
           (select count(*) from c, me where c.address <> me.address) as others
  )
  select jsonb_build_object(
    'ranked', not me.off_board and p_players > 0 and s.counted_at is not null,
    'rank', case when me.off_board or p_players <= 0 or s.counted_at is null then null else s.above + 1 end,
    'of', case when s.counted_at is null then null else s.others + case when not me.off_board and p_players > 0 then 1 else 0 end end,
    'counted_at', s.counted_at
  )
  from me, s
$$;

comment on function public.get_mfl_squad_rank(text, integer) is
  'Where a wallet holding p_players MFL Players stands among the squads RPC FOUND (not every holder): rank, of, counted_at. rank NULL for a system / unranked account, an empty squad, or before the first census.';

revoke execute on function public.get_mfl_squad_rank(text, integer) from public, anon, authenticated;
grant execute on function public.get_mfl_squad_rank(text, integer) to service_role;
