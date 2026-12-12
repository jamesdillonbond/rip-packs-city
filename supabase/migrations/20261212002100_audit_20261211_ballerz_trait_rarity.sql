-- audit_20261211_ballerz_trait_rarity
--
-- 2026-12-11 (Trevor: "Keep going and pushing towards rolling out additional features" on BALLERZ).
-- A trait-rarity score and rank for every minted Baller — the measure every PFP collection is
-- browsed by, and the one RPC's Baller pages could not answer (they showed how many Ballerz
-- share each trait, one trait at a time).
--
-- Method (the standard "rarity score"): for each of the six traits Gaia stores on a Baller
-- (team, role, body, hair, jersey, accessories), N / (Ballerz sharing that value), summed;
-- N = minted Ballerz (9,902). Rank 1 = rarest; equal scores share a rank. No trait is null on any
-- minted Baller (read 2026-12-11), so no "missing" value is scored. Ratings are NOT traits here:
-- they have their own ranks on the page.
--
-- ⚠ Stored, not computed per read: the catalog is fixed (the sets are closed). If `minted`
-- ever changes, re-run `select public.refresh_ballerz_rarity();` — it rewrites every row.
--
-- anon-exec: revoked (refresh_ballerz_rarity) — new writer fn; REVOKE FROM PUBLIC, anon, authenticated below; service_role/postgres only.
-- anon-exec: unchanged (get_baller_profile) — CREATE OR REPLACE of an existing fn; ACL preserved, verified has_function_privilege('anon', oid, 'EXECUTE') = false on 2026-12-11.
-- Base checked: live prosrc of get_baller_profile read 2026-12-11 immediately before this file and equal to 20261206195227's body; only the two rarity columns are added to CTE b.
-- Revert: re-apply get_baller_profile from 20261206195227_audit_20261206_ballerz_project_wallet_named.sql;
--         drop function public.refresh_ballerz_rarity();
--         alter table public.ballerz_templates drop column rarity_score, drop column rarity_rank;

set local lock_timeout = '3s';

alter table public.ballerz_templates
  add column if not exists rarity_score numeric,
  add column if not exists rarity_rank integer;

create index if not exists ballerz_templates_rarity_rank_idx on public.ballerz_templates (rarity_rank) where minted > 0;

create or replace function public.refresh_ballerz_rarity()
returns integer
language sql
volatile
set search_path = public, pg_temp
as $$
  with b as (
    select template_id, team, role, body, hair, jersey, accessories
    from ballerz_templates where minted > 0
  ), n as (select count(*)::numeric as n from b),
  s as (
    select b.template_id,
           round(
             (select n from n) / count(*) over (partition by b.team)
           + (select n from n) / count(*) over (partition by b.role)
           + (select n from n) / count(*) over (partition by b.body)
           + (select n from n) / count(*) over (partition by b.hair)
           + (select n from n) / count(*) over (partition by b.jersey)
           + (select n from n) / count(*) over (partition by b.accessories), 2) as score
    from b
  ), r as (
    select template_id, score, rank() over (order by score desc) as rnk from s
  ), upd as (
    update ballerz_templates t
       set rarity_score = r.score, rarity_rank = r.rnk
      from r
     where t.template_id = r.template_id
       and (t.rarity_score is distinct from r.score or t.rarity_rank is distinct from r.rnk)
    returning 1
  ), clr as (
    update ballerz_templates t
       set rarity_score = null, rarity_rank = null
     where t.minted is distinct from null and t.minted <= 0
       and (t.rarity_score is not null or t.rarity_rank is not null)
    returning 1
  )
  select ((select count(*) from upd) + (select count(*) from clr))::integer
$$;

revoke execute on function public.refresh_ballerz_rarity() from public, anon, authenticated;
grant execute on function public.refresh_ballerz_rarity() to postgres, service_role;

select public.refresh_ballerz_rarity();

create or replace function public.get_baller_profile(p_template_id bigint)
returns jsonb
language sql stable
set search_path = public, pg_temp
as $$
  with b as (
    select template_id, set_id, baller_number, title, team, role, body, hair, jersey, accessories, jersey_number,
           shooting, playmaking, defense, dunks, image_url, overall, rarity_score, rarity_rank
    from ballerz_templates where minted > 0
  ), me as (select * from b where template_id = p_template_id),
  nft as (
    select i.nft_id, i.holder_address, i.holder_checked_at
    from flow_items i
    where i.collection_id = '8ea6e910-7755-4130-8372-59693ee9b187' and i.kind = 'baller' and i.template_id = p_template_id
    order by i.holder_checked_at desc nulls last limit 1
  )
  select case when not exists (select 1 from me) then null else jsonb_build_object(
    'baller', (select to_jsonb(me) from me),
    'total', (select count(*) from b),
    'ranks', (select jsonb_build_object(
      'overall', (select count(*) + 1 from b where b.overall > me.overall),
      'shooting', (select count(*) + 1 from b where b.shooting > me.shooting),
      'playmaking', (select count(*) + 1 from b where b.playmaking > me.playmaking),
      'defense', (select count(*) + 1 from b where b.defense > me.defense),
      'dunks', (select count(*) + 1 from b where b.dunks > me.dunks)) from me),
    'counts', (select jsonb_build_object(
      'team', (select count(*) from b where b.team is not distinct from me.team),
      'role', (select count(*) from b where b.role is not distinct from me.role),
      'body', (select count(*) from b where b.body is not distinct from me.body),
      'hair', (select count(*) from b where b.hair is not distinct from me.hair),
      'jersey', (select count(*) from b where b.jersey is not distinct from me.jersey),
      'accessories', (select count(*) from b where b.accessories is not distinct from me.accessories)) from me),
    'team_rank', (select count(*) + 1 from b, me where b.team is not distinct from me.team and b.overall > me.overall),
    'nft', (select jsonb_build_object(
      'nft_id', nft.nft_id, 'holder_address', nft.holder_address, 'holder_checked_at', nft.holder_checked_at,
      'username', (select u.username from wallet_usernames u where u.wallet_addr = nft.holder_address),
      'label', (select x.label from flowty_excluded_addresses x where lower(x.address) = nft.holder_address)) from nft),
    'sales', (select jsonb_build_object('n', count(*), 'last_price_usd', (array_agg(s.price_usd order by s.sold_at desc))[1], 'last_sold_at', max(s.sold_at))
              from flow_item_sales s, nft
              where s.collection_id = '8ea6e910-7755-4130-8372-59693ee9b187' and s.kind = 'baller' and s.nft_id = nft.nft_id)
  ) end
$$;
