-- audit_20261224_ballerz_traits_stats_similar_and_evm_held (2026-12-24 PT)
--
-- Trevor, 12-24: "continuing to build out features … for Ballerz" and "Figure out how we can
-- incorporate Ballerz stats and traits".
--
-- 1. ballerz_templates.accessory_list — Gaia stores accessories as one string ("Headband, Glasses");
--    the catalog's accessory filter needs one item at a time. Generated from the string, split on
--    ", " (12-24: 0 of 9,902 rows use any other separator). "Armband Headband" (58 Ballerz, no comma
--    on chain) stays the one item it is written as.
-- 2. get_ballerz_trait_board() — every value of every trait: how many Ballerz have it, how those
--    Ballerz rate, how many RPC has located and in how many wallets; plus the spread of each rating.
-- 3. get_similar_ballerz(template, limit) — look-alikes: the traits two Ballerz share (body, hair,
--    a role other than Player, each accessory), each weighted by how few Ballerz have it. Team is left out (its
--    own section lists teammates), and so is the Home / Away kit.
-- 4. get_ballerz_evm_held() + a partial index — the daily EVM lane listed the Ballerz and Sneakerz
--    it holds as on Flow EVM by reading every flow_items row of the kind (20,953 buffers for 135
--    rows) and died on statement_timeout on 12-13, 12-14, 12-15 and 12-19.
-- 5. event_cursor 'ballerz-evm-logs' — the EVM lane now reads transfers from Flow's own EVM node by
--    block range. Seeded at EVM block 88,960,000, before the lane's last good read (12-20 3:37 AM PT).
--
-- Every function is read-only, service_role only.
--
-- Revert: drop function public.get_ballerz_trait_board(); drop function public.get_similar_ballerz(bigint, integer);
--         drop function public.get_ballerz_evm_held(); drop index public.flow_items_evm_holder_idx;
--         alter table public.ballerz_templates drop column accessory_list;
--         delete from public.event_cursor where id = 'ballerz-evm-logs';
set local lock_timeout = '3s';

create or replace function public.get_ballerz_trait_board()
returns jsonb
language sql stable
set search_path = public, pg_temp
as $$
  with b as materialized (
    select template_id, baller_number, team, role, body, hair, jersey,
           string_to_array(coalesce(accessories, 'None'), ', ') as acc,
           overall, shooting, playmaking, defense, dunks
    from ballerz_templates where minted > 0
  ), h as materialized (
    select i.template_id, min(i.holder_address) as holder
    from flow_items i
    where i.collection_id = '8ea6e910-7755-4130-8372-59693ee9b187' and i.kind = 'baller'
      and i.holder_address is not null and i.template_id is not null
      and not exists (select 1 from flowty_excluded_addresses x where lower(x.address) = i.holder_address)
    group by i.template_id
  ), t as (
    select v.trait, v.value, b.template_id, b.baller_number, b.role, b.overall, b.shooting, b.playmaking, b.defense, b.dunks, h.holder
    from b left join h on h.template_id = b.template_id
    cross join lateral (
      select 'team' as trait, b.team as value
      union all select 'role', b.role
      union all select 'body', b.body
      union all select 'hair', b.hair
      union all select 'jersey', b.jersey
      union all select 'accessory', a from unnest(b.acc) a
    ) v
    where v.value is not null and v.value <> ''
  ), g as (
    select trait, value, count(*) as n,
           round(avg(overall), 1) as overall, round(avg(shooting), 1) as shooting, round(avg(playmaking), 1) as playmaking,
           round(avg(defense), 1) as defense, round(avg(dunks), 1) as dunks,
           max(overall) as best, (array_agg(template_id order by overall desc nulls last, template_id))[1] as best_template,
           (array_agg(baller_number order by overall desc nulls last, template_id))[1] as best_number,
           count(*) filter (where role = 'Captain') as captains,
           count(holder) as located, count(distinct holder) as holders
    from t group by trait, value
  )
  select jsonb_build_object(
    'total', (select count(*) from b),
    'traits', (select coalesce(jsonb_agg(to_jsonb(g) order by trait, n, value), '[]'::jsonb) from g),
    'ratings', (select jsonb_object_agg(r.k, r.v) from (
      select s.k, jsonb_build_object('min', min(s.x), 'p10', percentile_disc(0.1) within group (order by s.x), 'p50', percentile_disc(0.5) within group (order by s.x),
               'p90', percentile_disc(0.9) within group (order by s.x), 'p99', percentile_disc(0.99) within group (order by s.x), 'max', max(s.x),
               'n90', count(*) filter (where s.x >= 90)) as v
      from b cross join lateral (values ('overall', b.overall), ('shooting', b.shooting::numeric), ('playmaking', b.playmaking::numeric), ('defense', b.defense::numeric), ('dunks', b.dunks::numeric)) s(k, x)
      where s.x is not null group by s.k) r)
  )
$$;
revoke execute on function public.get_ballerz_trait_board() from public, anon, authenticated;
grant execute on function public.get_ballerz_trait_board() to postgres, service_role;

create or replace function public.get_similar_ballerz(p_template_id bigint, p_limit integer default 6)
returns jsonb
language sql stable
set search_path = public, pg_temp
as $$
  with b as materialized (
    select template_id, body, hair, role, overall, string_to_array(coalesce(accessories, 'None'), ', ') as acc
    from ballerz_templates where minted > 0
  ), n as (select count(*)::numeric as n from b),
  me as (select * from b where template_id = p_template_id),
  mine as (
    select 'body' as trait, body as value from me where body is not null
    union all select 'hair', hair from me where hair is not null
    union all select 'role', role from me where role is not null and role <> 'Player'
    union all select 'accessory', a from me, unnest(me.acc) a where a <> 'None'
  ), shared as (
    select m.trait, m.value, b.template_id
    from mine m join b on b.template_id <> p_template_id and (
         (m.trait = 'body' and b.body = m.value)
      or (m.trait = 'hair' and b.hair = m.value)
      or (m.trait = 'role' and b.role = m.value)
      or (m.trait = 'accessory' and m.value = any (b.acc)))
  ), w as (
    select trait, value, (select n from n) / (count(*) + 1) as weight from shared group by trait, value
  ), scored as (
    select s.template_id, sum(w.weight) as score,
           jsonb_agg(jsonb_build_object('trait', s.trait, 'value', s.value) order by w.weight desc, s.value) as shared
    from shared s join w using (trait, value) group by s.template_id
  ), top as (
    select s.template_id, round(s.score, 1) as score, s.shared
    from scored s join b on b.template_id = s.template_id cross join me
    order by s.score desc, abs(b.overall - me.overall), s.template_id
    limit least(greatest(coalesce(p_limit, 6), 1), 24)
  )
  select coalesce(jsonb_agg(jsonb_build_object('template_id', template_id, 'score', score, 'shared', shared) order by score desc, template_id), '[]'::jsonb) from top
$$;
revoke execute on function public.get_similar_ballerz(bigint, integer) from public, anon, authenticated;
grant execute on function public.get_similar_ballerz(bigint, integer) to postgres, service_role;

create or replace function public.get_ballerz_evm_held()
returns table (kind text, nft_id bigint, holder_address text)
language sql stable
set search_path = public, pg_temp
as $$
  select i.kind, i.nft_id::bigint, i.holder_address
  from flow_items i
  where i.collection_id = '8ea6e910-7755-4130-8372-59693ee9b187'
    and i.kind in ('baller', 'sneaker')
    and i.holder_address like '0x________________________________________'
  order by i.kind, i.nft_id
$$;
revoke execute on function public.get_ballerz_evm_held() from public, anon, authenticated;
grant execute on function public.get_ballerz_evm_held() to postgres, service_role;

insert into public.event_cursor (id, last_processed_block, updated_at)
values ('ballerz-evm-logs', 88960000, now())
on conflict (id) do nothing;

alter table public.ballerz_templates
  add column if not exists accessory_list text[] generated always as (string_to_array(coalesce(accessories, 'None'), ', ')) stored;

create index if not exists flow_items_evm_holder_idx
  on public.flow_items (collection_id, kind, nft_id)
  where holder_address like '0x________________________________________';
