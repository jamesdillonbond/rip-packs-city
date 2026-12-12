-- audit_20261211_sneakerz_trait_rarity
--
-- Trait rarity for every minted Sneaker, as Ballerz got today (20261212002100 / …002128): the sum,
-- over each trait, of (Sneakerz minted ÷ Sneakerz sharing that value). Traits scored: rarity, design,
-- colorway, enhancement, accessory, background, drip factor. Jump is a rating, not a look: left out,
-- as Ballerz ratings are. ⚠ `style` is NOT scored as written: it is "<team> <code>" (e.g. "Sierra
-- Spiders 204"), near-unique per Sneaker, and decided the whole ranking in a dry run (ranks 1–11 all
-- one-off styles). The colorway is the team for a team colorway, else the style.
-- Rank 1 = rarest. Dry run 12-11: Iconic ranks 1–747, Custom 12–13,126, Common 1,376–20,723.
--
-- anon-exec: revoked (refresh_sneakerz_rarity) — new maintenance fn that UPDATEs; REVOKE FROM PUBLIC, anon, authenticated below; postgres/service_role only.
-- anon-exec: unchanged (get_sneaker_profile) — CREATE OR REPLACE of an existing fn, same signature (adds the two columns to its row); ACL preserved, verified has_function_privilege(anon)=false 2026-12-11.
-- Revert: drop function public.refresh_sneakerz_rarity(); alter table public.sneakerz_templates drop column rarity_score, drop column rarity_rank;
--         re-apply get_sneaker_profile from 20261212024649_audit_20261211_sneaker_profile_sales.sql (before dropping the columns).
set local lock_timeout = '3s';

alter table public.sneakerz_templates add column if not exists rarity_score numeric;
alter table public.sneakerz_templates add column if not exists rarity_rank integer;
create index if not exists sneakerz_templates_rarity_rank_idx on public.sneakerz_templates (rarity_rank) where rarity_rank is not null;
comment on column public.sneakerz_templates.rarity_rank is 'Trait rarity rank among minted Sneakerz (1 = rarest), from refresh_sneakerz_rarity(); 2026-12-11.';

create or replace function public.refresh_sneakerz_rarity()
returns integer
language sql
volatile
set search_path = public, pg_temp
as $$
  with b as (
    select template_id, rarity, design, coalesce(team, style) as colorway, enhancement, accessory, background, dripfactor
    from sneakerz_templates where minted > 0
  ), n as (select count(*)::numeric as n from b),
  s as (
    select b.template_id,
           round(
             (select n from n) / count(*) over (partition by b.rarity)
           + (select n from n) / count(*) over (partition by b.design)
           + (select n from n) / count(*) over (partition by b.colorway)
           + (select n from n) / count(*) over (partition by b.enhancement)
           + (select n from n) / count(*) over (partition by b.accessory)
           + (select n from n) / count(*) over (partition by b.background)
           + (select n from n) / count(*) over (partition by b.dripfactor), 2) as score
    from b
  ), r as (
    select template_id, score, rank() over (order by score desc) as rnk from s
  ), upd as (
    update sneakerz_templates t
       set rarity_score = r.score, rarity_rank = r.rnk
      from r
     where t.template_id = r.template_id
       and (t.rarity_score is distinct from r.score or t.rarity_rank is distinct from r.rnk)
    returning 1
  ), clr as (
    update sneakerz_templates t
       set rarity_score = null, rarity_rank = null
     where (t.minted is null or t.minted <= 0)
       and (t.rarity_score is not null or t.rarity_rank is not null)
    returning 1
  )
  select ((select count(*) from upd) + (select count(*) from clr))::integer
$$;
revoke execute on function public.refresh_sneakerz_rarity() from public, anon, authenticated;
grant execute on function public.refresh_sneakerz_rarity() to postgres, service_role;

create or replace function public.get_sneaker_profile(p_template_id bigint)
returns jsonb
language sql stable
set search_path = public, pg_temp
as $$
  with s as (
    select template_id, set_id, sneaker_number, title, rarity, design, style, enhancement, accessory, background, team, dripfactor, jump, image_url, rarity_score, rarity_rank
    from sneakerz_templates where minted > 0
  ), me as (select * from s where template_id = p_template_id),
  nft as (
    select i.nft_id, i.holder_address, i.holder_checked_at
    from flow_items i
    where i.collection_id = '8ea6e910-7755-4130-8372-59693ee9b187' and i.kind = 'sneaker' and i.template_id = p_template_id
    order by i.holder_checked_at desc nulls last limit 1
  )
  select case when not exists (select 1 from me) then null else jsonb_build_object(
    'sneaker', (select to_jsonb(me) from me),
    'total', (select count(*) from s),
    'jump_rank', (select count(*) + 1 from s, me where s.jump > me.jump),
    'counts', (select jsonb_build_object(
      'rarity', (select count(*) from s where s.rarity is not distinct from me.rarity),
      'design', (select count(*) from s where s.design is not distinct from me.design),
      'enhancement', (select count(*) from s where s.enhancement is not distinct from me.enhancement),
      'accessory', (select count(*) from s where s.accessory is not distinct from me.accessory),
      'background', (select count(*) from s where s.background is not distinct from me.background),
      'dripfactor', (select count(*) from s where s.dripfactor is not distinct from me.dripfactor),
      'team', (select count(*) from s where me.team is not null and s.team = me.team)) from me),
    'nft', (select jsonb_build_object(
      'nft_id', nft.nft_id, 'holder_address', nft.holder_address, 'holder_checked_at', nft.holder_checked_at,
      'username', (select u.username from wallet_usernames u where u.wallet_addr = nft.holder_address),
      'label', (select x.label from flowty_excluded_addresses x where lower(x.address) = nft.holder_address)) from nft),
    'sales', (select jsonb_build_object('n', count(*), 'last_price_usd', (array_agg(x.price_usd order by x.sold_at desc))[1], 'last_sold_at', max(x.sold_at), 'last_venue', (array_agg(x.venue order by x.sold_at desc))[1])
              from flow_item_sales x, nft
              where x.collection_id = '8ea6e910-7755-4130-8372-59693ee9b187' and x.kind = 'sneaker' and x.nft_id = nft.nft_id)
  ) end
$$;

select public.refresh_sneakerz_rarity();
