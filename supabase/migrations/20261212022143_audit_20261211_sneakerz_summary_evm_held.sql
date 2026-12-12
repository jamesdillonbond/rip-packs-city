-- audit_20261211_sneakerz_summary_evm_held
-- Sneakerz bridged to Flow EVM (written by the EVM lane from 2026-12-11) are counted apart, as the
-- Ballerz holder board does: evm_held + evm_wallets. located / holders / top already excluded them
-- (length(holder_address) = 18), so nothing else changes.
-- anon-exec: unchanged (get_sneakerz_summary) — CREATE OR REPLACE of an existing fn, same signature; ACL preserved, verified has_function_privilege(anon)=false 2026-12-11.
-- Revert: re-apply the get_sneakerz_summary body from 20261212010444_audit_20261211_sneakerz_catalog.sql.
set local lock_timeout = '3s';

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
