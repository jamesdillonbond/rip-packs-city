-- 2026-12-06 (PT) · get_ballerz_team_summary(team): the header of a BALLERZ team's catalog page.
--
-- Team size, average and best overall, and — from the holder census — how many of the team's
-- Ballerz RPC has located and which collectors hold the most of them (system accounts in
-- flowty_excluded_addresses left out). Unknown team → NULL. Read-only, service_role only.
--
-- Revert: drop function public.get_ballerz_team_summary(text);

create or replace function public.get_ballerz_team_summary(p_team text)
returns jsonb
language sql stable
set search_path = public, pg_temp
as $$
  with b as (
    select template_id, baller_number, overall from ballerz_templates where minted > 0 and team = p_team
  ), h as (
    select i.holder_address
    from flow_items i join b on b.template_id = i.template_id
    where i.collection_id = '8ea6e910-7755-4130-8372-59693ee9b187' and i.kind = 'baller' and i.holder_address is not null
      and not exists (select 1 from flowty_excluded_addresses x where lower(x.address) = i.holder_address)
  ), g as (select holder_address, count(*) n from h group by holder_address)
  select case when not exists (select 1 from b) then null else jsonb_build_object(
    'team', p_team,
    'ballerz', (select count(*) from b),
    'avg_overall', (select round(avg(overall), 1) from b),
    'best_overall', (select max(overall) from b),
    'located', (select count(*) from h),
    'holders', (select count(*) from g),
    'top', (select coalesce(jsonb_agg(jsonb_build_object('holder_address', holder_address, 'ballerz', n,
              'username', (select u.username from wallet_usernames u where u.wallet_addr = g2.holder_address)) order by n desc, holder_address), '[]'::jsonb)
            from (select * from g order by n desc, holder_address limit 5) g2)
  ) end
$$;
revoke execute on function public.get_ballerz_team_summary(text) from public, anon, authenticated;
grant execute on function public.get_ballerz_team_summary(text) to postgres, service_role;
