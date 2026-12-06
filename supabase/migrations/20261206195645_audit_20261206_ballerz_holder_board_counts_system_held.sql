-- 2026-12-06 (PT) · get_ballerz_holder_board also returns `system_held`: Ballerz found in a system
-- account (flowty_excluded_addresses — today the BALLERZ project wallet, 23 Ballerz). They stay out
-- of `located` / `holders` / `top` (collectors only), and the page states them separately instead of
-- leaving them uncounted.
--
-- anon-exec: unchanged (get_ballerz_holder_board) — CREATE OR REPLACE of an existing fn; ACL preserved, verified has_function_privilege('anon', oid, 'EXECUTE') = false on 2026-12-06.
-- Base checked: live prosrc md5 (whitespace-normalised) b664608314a721c1a1626135d0cc5c27 = 20261206175744's body.
-- Revert: re-apply get_ballerz_holder_board from 20261206175744_audit_20261206_ballerz_holder_census_and_baller_pages.sql.

create or replace function public.get_ballerz_holder_board(p_limit integer default 25)
returns jsonb
language sql stable
set search_path = public, pg_temp
as $$
  with h as (
    select i.holder_address, i.holder_checked_at, t.overall, t.team
    from flow_items i
    join ballerz_templates t on t.template_id = i.template_id and t.minted > 0
    where i.collection_id = '8ea6e910-7755-4130-8372-59693ee9b187' and i.kind = 'baller' and i.holder_address is not null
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
    'oldest_check', (select min(holder_checked_at) from h),
    'newest_check', (select max(holder_checked_at) from h),
    'top', (select coalesce(jsonb_agg(jsonb_build_object(
              'holder_address', holder_address, 'ballerz', n, 'best_overall', best_overall, 'teams', teams,
              'username', (select u.username from wallet_usernames u where u.wallet_addr = g2.holder_address)) order by n desc, holder_address), '[]'::jsonb)
            from (select * from g order by n desc, holder_address limit greatest(least(p_limit, 100), 1)) g2)
  )
$$;
