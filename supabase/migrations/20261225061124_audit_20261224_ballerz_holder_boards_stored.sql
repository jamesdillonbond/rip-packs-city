-- audit_20261224_ballerz_holder_boards_stored (2026-12-24 PT)
--
-- The two holder boards behind the BALLERZ overview and every BALLERZ concierge answer were built on every
-- uncached call: get_ballerz_holder_board mean 6.6 s, max 29.9 s (133 calls); get_sneakerz_summary mean
-- 10.1 s, max 29.1 s (56 calls); 0.3 s when the pages are in memory. The reader gives up at 8 s and the
-- concierge's tool at 6 s: a live question about one Baller timed out 12-24 10:09 PM PT. Their inputs
-- change with the daily holder census, so they are stored by it, like the trait board (20261225020022).
--
-- 1. ballerz_board_store: two rows, service_role only (RLS on, no policy).
-- 2. build_ballerz_holder_board / build_sneakerz_summary: the old bodies, unchanged (live prosrc = committed, md5 checked).
-- 3. refresh_ballerz_trait_board(): builds all three, then writes. Any failure keeps yesterday's boards and fails the census run.
-- 4. get_*: the stored board cut to p_limit (at most 100, as before), with built_at; builds on the spot only if none was stored.
--
-- anon-exec: revoked (build_ballerz_holder_board) - new fn; REVOKE below names all three roles.
-- anon-exec: revoked (build_sneakerz_summary) - new fn; REVOKE below names all three roles.
-- anon-exec: unchanged (refresh_ballerz_trait_board) - CREATE OR REPLACE of an existing fn; ACL preserved, revoked in 20261225020022.
-- anon-exec: unchanged (get_ballerz_holder_board) - CREATE OR REPLACE of an existing fn; ACL preserved, verified anon=false.
-- anon-exec: unchanged (get_sneakerz_summary) - CREATE OR REPLACE of an existing fn; ACL preserved, verified anon=false.
--
-- Revert: re-run refresh_ballerz_trait_board() from 20261225020022, get_ballerz_holder_board() from 20261206211953 and
--         get_sneakerz_summary() from 20261212022143; drop the two build_ functions; drop table public.ballerz_board_store;
set local lock_timeout = '3s';

create table public.ballerz_board_store (
  board text primary key check (board in ('ballerz_holders', 'sneakerz_summary')),
  payload jsonb not null,
  built_at timestamptz not null
);
alter table public.ballerz_board_store enable row level security;
revoke all on public.ballerz_board_store from public, anon, authenticated;
grant select, insert, update on public.ballerz_board_store to service_role;

create or replace function public.build_ballerz_holder_board(p_limit integer)
returns jsonb
language sql stable
set search_path = public, pg_temp
as $$
  with h as (
    select i.holder_address, i.holder_checked_at, t.overall, t.team
    from flow_items i
    join ballerz_templates t on t.template_id = i.template_id and t.minted > 0
    where i.collection_id = '8ea6e910-7755-4130-8372-59693ee9b187' and i.kind = 'baller' and i.holder_address is not null
      and length(i.holder_address) = 18
      and not exists (select 1 from flowty_excluded_addresses x where lower(x.address) = i.holder_address)
  ), g as (
    select holder_address, count(*) n, max(overall) best_overall, count(distinct team) teams from h group by holder_address
  )
  select jsonb_build_object(
    'total', (select count(*) from ballerz_templates where minted > 0),
    'located', (select count(*) from h),
    'holders', (select count(*) from g),
    'system_held', (select count(*) from flow_items i
                    join ballerz_templates t on t.template_id = i.template_id and t.minted > 0
                    where i.collection_id = '8ea6e910-7755-4130-8372-59693ee9b187' and i.kind = 'baller' and i.holder_address is not null
                      and exists (select 1 from flowty_excluded_addresses x where lower(x.address) = i.holder_address)),
    'evm_held', (select count(*) from flow_items i
                 join ballerz_templates t on t.template_id = i.template_id and t.minted > 0
                 where i.collection_id = '8ea6e910-7755-4130-8372-59693ee9b187' and i.kind = 'baller' and length(i.holder_address) = 42),
    'evm_wallets', (select count(distinct i.holder_address) from flow_items i
                    join ballerz_templates t on t.template_id = i.template_id and t.minted > 0
                    where i.collection_id = '8ea6e910-7755-4130-8372-59693ee9b187' and i.kind = 'baller' and length(i.holder_address) = 42),
    'oldest_check', (select min(holder_checked_at) from h),
    'newest_check', (select max(holder_checked_at) from h),
    'top', (select coalesce(jsonb_agg(jsonb_build_object(
              'holder_address', holder_address, 'ballerz', n, 'best_overall', best_overall, 'teams', teams,
              'username', (select u.username from wallet_usernames u where u.wallet_addr = g2.holder_address)) order by n desc, holder_address), '[]'::jsonb)
            from (select * from g order by n desc, holder_address limit greatest(least(p_limit, 100), 1)) g2)
  )
$$;
revoke execute on function public.build_ballerz_holder_board(integer) from public, anon, authenticated;
grant execute on function public.build_ballerz_holder_board(integer) to postgres, service_role;

create or replace function public.build_sneakerz_summary(p_limit integer)
returns jsonb
language sql stable
set search_path = public, pg_temp
as $$
  with h as (
    select i.holder_address, i.holder_checked_at, t.rarity, t.team
    from flow_items i
    join sneakerz_templates t on t.template_id = i.template_id and t.minted > 0
    where i.collection_id = '8ea6e910-7755-4130-8372-59693ee9b187' and i.kind = 'sneaker' and i.holder_address is not null
      and length(i.holder_address) = 18
      and not exists (select 1 from flowty_excluded_addresses x where lower(x.address) = i.holder_address)
  ), g as (
    select holder_address, count(*) n,
           count(*) filter (where rarity = 'Iconic') iconic,
           count(*) filter (where rarity = 'Legendary') legendary,
           count(*) filter (where team is not null) team_colorways
    from h group by holder_address
  )
  select jsonb_build_object(
    'total', (select count(*) from sneakerz_templates where minted > 0),
    'located', (select count(*) from h),
    'holders', (select count(*) from g),
    'system_held', (select count(*) from flow_items i
                    join sneakerz_templates t on t.template_id = i.template_id and t.minted > 0
                    where i.collection_id = '8ea6e910-7755-4130-8372-59693ee9b187' and i.kind = 'sneaker' and i.holder_address is not null
                      and exists (select 1 from flowty_excluded_addresses x where lower(x.address) = i.holder_address)),
    'oldest_check', (select min(holder_checked_at) from h),
    'evm_held', (select count(*) from flow_items i
                 join sneakerz_templates t on t.template_id = i.template_id and t.minted > 0
                 where i.collection_id = '8ea6e910-7755-4130-8372-59693ee9b187' and i.kind = 'sneaker' and i.holder_address ~ '^0x[0-9a-f]{40}$'),
    'evm_wallets', (select count(distinct i.holder_address) from flow_items i
                 join sneakerz_templates t on t.template_id = i.template_id and t.minted > 0
                 where i.collection_id = '8ea6e910-7755-4130-8372-59693ee9b187' and i.kind = 'sneaker' and i.holder_address ~ '^0x[0-9a-f]{40}$'),
    'by_rarity', (select coalesce(jsonb_agg(jsonb_build_object('rarity', r.rarity, 'n', r.n, 'located', coalesce(l.n, 0)) order by r.n), '[]'::jsonb)
                  from (select rarity, count(*) n from sneakerz_templates where minted > 0 group by 1) r
                  left join (select rarity, count(*) n from h group by 1) l on l.rarity is not distinct from r.rarity),
    'top', (select coalesce(jsonb_agg(jsonb_build_object(
              'holder_address', holder_address, 'sneakerz', n, 'iconic', iconic, 'legendary', legendary, 'team_colorways', team_colorways,
              'username', (select u.username from wallet_usernames u where u.wallet_addr = g2.holder_address)) order by n desc, holder_address), '[]'::jsonb)
            from (select * from g order by n desc, holder_address limit greatest(least(p_limit, 100), 1)) g2)
  )
$$;
revoke execute on function public.build_sneakerz_summary(integer) from public, anon, authenticated;
grant execute on function public.build_sneakerz_summary(integer) to postgres, service_role;

create or replace function public.refresh_ballerz_trait_board()
returns jsonb
language plpgsql volatile
set search_path = public, pg_temp
as $$
declare
  v_board jsonb := public.build_ballerz_trait_board();
  v_holders jsonb := public.build_ballerz_holder_board(100);
  v_sneakerz jsonb := public.build_sneakerz_summary(100);
begin
  if coalesce((v_board->>'total')::int, 0) = 0 or jsonb_array_length(v_board->'traits') = 0 then
    raise exception 'refresh_ballerz_trait_board: built an empty board; the stored one is kept';
  end if;
  if coalesce((v_holders->>'located')::int, 0) = 0 or coalesce((v_sneakerz->>'located')::int, 0) = 0 then
    raise exception 'refresh_ballerz_trait_board: a holder board came back with nobody on it; the stored ones are kept';
  end if;
  insert into ballerz_trait_board_store (only_row, board, built_at) values (true, v_board, clock_timestamp())
  on conflict (only_row) do update set board = excluded.board, built_at = excluded.built_at;
  insert into ballerz_board_store (board, payload, built_at)
  values ('ballerz_holders', v_holders, clock_timestamp()), ('sneakerz_summary', v_sneakerz, clock_timestamp())
  on conflict (board) do update set payload = excluded.payload, built_at = excluded.built_at;
  return jsonb_build_object('total', v_board->'total', 'traits', jsonb_array_length(v_board->'traits'),
                            'ballerz_located', v_holders->'located', 'sneakerz_located', v_sneakerz->'located');
end
$$;

create or replace function public.get_ballerz_holder_board(p_limit integer default 25)
returns jsonb
language sql stable
set search_path = public, pg_temp
as $$
  select coalesce(
    (select s.payload || jsonb_build_object('built_at', s.built_at, 'top', (
       select coalesce(jsonb_agg(t.x order by t.i), '[]'::jsonb) from jsonb_array_elements(s.payload->'top') with ordinality t(x, i) where t.i <= greatest(least(p_limit, 100), 1)))
     from ballerz_board_store s where s.board = 'ballerz_holders'),
    public.build_ballerz_holder_board(p_limit)
  )
$$;

create or replace function public.get_sneakerz_summary(p_limit integer)
returns jsonb
language sql stable
set search_path = public, pg_temp
as $$
  select coalesce(
    (select s.payload || jsonb_build_object('built_at', s.built_at, 'top', (
       select coalesce(jsonb_agg(t.x order by t.i), '[]'::jsonb) from jsonb_array_elements(s.payload->'top') with ordinality t(x, i) where t.i <= greatest(least(p_limit, 100), 1)))
     from ballerz_board_store s where s.board = 'sneakerz_summary'),
    public.build_sneakerz_summary(p_limit)
  )
$$;

select public.refresh_ballerz_trait_board();
