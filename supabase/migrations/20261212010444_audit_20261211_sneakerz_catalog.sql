-- audit_20261211_sneakerz_catalog
--
-- 2026-12-11 (Trevor: "Keep going" on the BALLERZ roadmap). Sneakerz — Gaia set 7, "the
-- preeminent collection of digital basketball footwear, reserved only for the most stylish and
-- skilled Ballerz" — join the BALLERZ section. The holder census already reads every Gaia NFT in
-- the wallets RPC knows and dropped Sneakerz (16,505 seen 12-06); now it keeps them.
--
-- Read from Gaia 2026-12-11: set 7 holds 20,735 templates, every one minted (3 numbers carry two
-- templates); 6 official rarities (Common 8,600 · Uncommon 5,400 · Rare 4,002 · Legendary 1,500 ·
-- Custom 732 · Iconic 501), 7 designs, 5 enhancements, 133 accessories, 21 backgrounds; 5,242 are a
-- team colorway (`teamcolor` Yes; the team is `style` without its trailing code). Jump 60-99.
-- In Streetball a Sneaker worn by a Baller of the same team is a "team match".
--
-- * public.sneakerz_templates — one row per set-7 template (anon SELECT, as ballerz_templates).
-- * flow_items / flow_item_sales kind CHECK gain 'sneaker' in the next two migrations (NOT VALID,
--   then VALIDATE), so no full-table scan runs under ACCESS EXCLUSIVE.
-- * get_sneakerz_summary(int), get_sneaker_profile(bigint), get_sneakerz_facets() — readers,
--   service_role only.
--
-- anon-exec: revoked (get_sneakerz_summary) — new reader; REVOKE FROM PUBLIC, anon, authenticated below; service_role/postgres only.
-- anon-exec: revoked (get_sneaker_profile) — new reader; REVOKE FROM PUBLIC, anon, authenticated below; service_role/postgres only.
-- anon-exec: revoked (get_sneakerz_facets) — new reader; REVOKE FROM PUBLIC, anon, authenticated below; service_role/postgres only.
-- Revert: drop function public.get_sneakerz_summary(integer), public.get_sneaker_profile(bigint), public.get_sneakerz_facets();
--         delete from public.flow_items where collection_id = '8ea6e910-7755-4130-8372-59693ee9b187' and kind = 'sneaker';
--         restore both kind CHECKs to ('player','club','pack','baller'); drop table public.sneakerz_templates;

set local lock_timeout = '3s';

create table if not exists public.sneakerz_templates (
  template_id bigint primary key,
  set_id bigint not null default 7,
  sneaker_number integer,
  title text,
  rarity text,
  design text,
  style text,
  enhancement text,
  accessory text,
  background text,
  team text,
  dripfactor integer,
  jump integer,
  image_url text,
  metadata jsonb,
  minted integer,
  read_at timestamptz not null default now()
);
comment on table public.sneakerz_templates is 'BALLERZ Sneakerz (Gaia set 7) catalog, one row per template; team = style without its trailing code when metadata.teamcolor = Yes. Written by the flow-items-indexer catalog step; 2026-12-11.';
create index if not exists sneakerz_templates_number_idx on public.sneakerz_templates (sneaker_number);
create index if not exists sneakerz_templates_rarity_idx on public.sneakerz_templates (rarity);
create index if not exists sneakerz_templates_team_idx on public.sneakerz_templates (team) where team is not null;
alter table public.sneakerz_templates enable row level security;
revoke all on public.sneakerz_templates from anon, authenticated;
grant select on public.sneakerz_templates to anon, authenticated;
drop policy if exists sneakerz_templates_read on public.sneakerz_templates;
create policy sneakerz_templates_read on public.sneakerz_templates for select to anon, authenticated using (true);


create or replace function public.get_sneakerz_facets()
returns jsonb
language sql stable
set search_path = public, pg_temp
as $$
  with s as (select * from sneakerz_templates where minted > 0)
  select jsonb_build_object(
    'total', (select count(*) from s),
    'nfts', (select coalesce(sum(minted), 0) from s),
    'rarities', (select coalesce(jsonb_agg(jsonb_build_object('v', rarity, 'n', n) order by n desc), '[]'::jsonb) from (select rarity, count(*) n from s where rarity is not null group by 1) x),
    'designs', (select coalesce(jsonb_agg(jsonb_build_object('v', design, 'n', n) order by n desc), '[]'::jsonb) from (select design, count(*) n from s where design is not null and design <> 'None' group by 1) x),
    'enhancements', (select coalesce(jsonb_agg(jsonb_build_object('v', enhancement, 'n', n) order by n desc), '[]'::jsonb) from (select enhancement, count(*) n from s where enhancement is not null group by 1) x),
    'teams', (select coalesce(jsonb_agg(jsonb_build_object('v', team, 'n', n) order by team), '[]'::jsonb) from (select team, count(*) n from s where team is not null group by 1) x)
  )
$$;

create or replace function public.get_sneaker_profile(p_template_id bigint)
returns jsonb
language sql stable
set search_path = public, pg_temp
as $$
  with s as (
    select template_id, set_id, sneaker_number, title, rarity, design, style, enhancement, accessory, background, team, dripfactor, jump, image_url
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
      'label', (select x.label from flowty_excluded_addresses x where lower(x.address) = nft.holder_address)) from nft)
  ) end
$$;

create or replace function public.get_sneakerz_summary(p_limit integer)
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
    'by_rarity', (select coalesce(jsonb_agg(jsonb_build_object('rarity', r.rarity, 'n', r.n, 'located', coalesce(l.n, 0)) order by r.n), '[]'::jsonb)
                  from (select rarity, count(*) n from sneakerz_templates where minted > 0 group by 1) r
                  left join (select rarity, count(*) n from h group by 1) l on l.rarity is not distinct from r.rarity),
    'top', (select coalesce(jsonb_agg(jsonb_build_object(
              'holder_address', holder_address, 'sneakerz', n, 'iconic', iconic, 'legendary', legendary, 'team_colorways', team_colorways,
              'username', (select u.username from wallet_usernames u where u.wallet_addr = g2.holder_address)) order by n desc, holder_address), '[]'::jsonb)
            from (select * from g order by n desc, holder_address limit greatest(least(p_limit, 100), 1)) g2)
  )
$$;

revoke execute on function public.get_sneakerz_facets() from public, anon, authenticated;
revoke execute on function public.get_sneaker_profile(bigint) from public, anon, authenticated;
revoke execute on function public.get_sneakerz_summary(integer) from public, anon, authenticated;
grant execute on function public.get_sneakerz_facets() to postgres, service_role;
grant execute on function public.get_sneaker_profile(bigint) to postgres, service_role;
grant execute on function public.get_sneakerz_summary(integer) to postgres, service_role;
