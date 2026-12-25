-- audit_20261224_ballerz_faces (2026-12-24 PT)
--
-- Two things Ballerz pages could not say:
--   1. A Baller's FACE (Gold Grillz, Tongue Out, Blue Lipstick ...). Gaia's metadata has no such field; the
--      project's own MIT-licensed dataset does, and every label was checked against the art at the chain's
--      own image addresses. Source, checks and the 23 left empty: docs/reference/ballerz-faces/README.md.
--   2. Which of all 20,735 Sneakerz adds most to a Baller. get_sneakerz_gear_groups() groups them by what
--      the Streetball contract looks at (jump step, rarity, enhancement, drip step, team), so the app can
--      try every kind of Sneaker without reading 20,735 rows. The boost rules stay in one place,
--      lib/flow-items/streetball-gear.ts.
--
-- Data load, after the column exists (docs/reference/ballerz-faces/faces.json is { face: [template ids] }):
--   update ballerz_templates t set face = f.key from jsonb_each(<faces.json>) f, jsonb_array_elements_text(f.value) i(id)
--   where t.template_id = i.id::bigint; then select refresh_ballerz_trait_board();
--
-- The catalog sync upserts named columns without face, so it never clears it.
--
-- anon-exec: unchanged (build_ballerz_trait_board) - CREATE OR REPLACE of an existing fn; ACL preserved, revoked in 20261225020022.
-- anon-exec: unchanged (get_similar_ballerz) - CREATE OR REPLACE of an existing fn; ACL preserved, revoked in 20261224155321.
-- anon-exec: revoked (get_sneakerz_gear_groups) - new fn; REVOKE below names all three roles.
--
-- Revert: re-run the two function blocks from the files named above; drop function public.get_sneakerz_gear_groups();
--         alter table public.ballerz_templates drop column face;
set local lock_timeout = '3s';

create or replace function public.get_sneakerz_gear_groups()
returns jsonb
language sql stable
set search_path = public, pg_temp
as $$
  with g as (
    select rarity, enhancement, team, min(jump) as jump, min(dripfactor) as dripfactor, count(*) as n,
           (array_agg(template_id order by sneaker_number nulls last, template_id))[1:3] as ids,
           (array_agg(sneaker_number order by sneaker_number nulls last, template_id))[1:3] as numbers
    from sneakerz_templates where minted > 0
    group by rarity, enhancement, team, greatest(coalesce(jump, 0) - 60, 0) / 13,
             case when coalesce(dripfactor, 0) < 0 then -1 else coalesce(dripfactor, 0) / 2 end
  )
  select jsonb_build_object('total', (select coalesce(sum(n), 0) from g), 'groups', (select coalesce(jsonb_agg(to_jsonb(g)), '[]'::jsonb) from g))
$$;
revoke execute on function public.get_sneakerz_gear_groups() from public, anon, authenticated;
grant execute on function public.get_sneakerz_gear_groups() to postgres, service_role;

alter table public.ballerz_templates add column if not exists face text;

create or replace function public.build_ballerz_trait_board()
returns jsonb
language sql stable
set search_path = public, pg_temp
as $$
  with b as materialized (
    select template_id, baller_number, team, role, body, hair, face, jersey,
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
      union all select 'face', b.face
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

create or replace function public.get_similar_ballerz(p_template_id bigint, p_limit integer default 6)
returns jsonb
language sql stable
set search_path = public, pg_temp
as $$
  with b as materialized (
    select template_id, body, hair, face, role, overall, string_to_array(coalesce(accessories, 'None'), ', ') as acc
    from ballerz_templates where minted > 0
  ), n as (select count(*)::numeric as n from b),
  me as (select * from b where template_id = p_template_id),
  mine as (
    select 'body' as trait, body as value from me where body is not null
    union all select 'hair', hair from me where hair is not null
    union all select 'face', face from me where face is not null and face <> 'None'
    union all select 'role', role from me where role is not null and role <> 'Player'
    union all select 'accessory', a from me, unnest(me.acc) a where a <> 'None'
  ), shared as (
    select m.trait, m.value, b.template_id
    from mine m join b on b.template_id <> p_template_id and (
         (m.trait = 'body' and b.body = m.value)
      or (m.trait = 'hair' and b.hair = m.value)
      or (m.trait = 'face' and b.face = m.value)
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
