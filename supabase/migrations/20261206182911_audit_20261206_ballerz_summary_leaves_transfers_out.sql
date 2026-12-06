-- 2026-12-06 (PT) · get_ballerz_summary leaves one-cent transfers out of the recorded-sales facts.
--
-- Same rule the MFL audit shipped the same morning (audit_20261206_mfl_transfers_out_of_prices,
-- lib/flow-items/registry.ts TRANSFER_MAX_USD = 0.02): a secondary "sale" at a cent or two is a
-- collector moving an item between wallets. Two of the 49 recorded BALLERZ sales are ($0.01 each; the last on
-- 2026-04-08); they are counted in `transfers`, not in n / median / volume (47 sales, median $50).
--
-- anon-exec: unchanged (get_ballerz_summary) — CREATE OR REPLACE of an existing fn; ACL preserved, verified has_function_privilege('anon', oid, 'EXECUTE') = false on 2026-12-06.
-- Revert: re-apply the body in 20261206175744_audit_20261206_ballerz_holder_census_and_baller_pages.sql.

create or replace function public.get_ballerz_summary()
returns jsonb
language sql stable
set search_path = public, pg_temp
as $$
  with s as (
    select price_usd, sold_at, (not is_primary and price_usd <= 0.02) as transfer from flow_item_sales
    where collection_id = '8ea6e910-7755-4130-8372-59693ee9b187' and kind = 'baller'
  ), top as (
    select template_id, set_id, baller_number, title, team, role, shooting, playmaking, defense, dunks, image_url, overall
    from ballerz_templates where minted > 0 order by overall desc, template_id limit 12
  )
  select jsonb_build_object(
    'sales', (select jsonb_build_object(
      'n', count(*) filter (where not transfer),
      'transfers', count(*) filter (where transfer),
      'first_at', min(sold_at) filter (where not transfer), 'last_at', max(sold_at) filter (where not transfer),
      'median_usd', percentile_cont(0.5) within group (order by price_usd) filter (where not transfer),
      'max_usd', max(price_usd) filter (where not transfer), 'volume_usd', sum(price_usd) filter (where not transfer)) from s),
    'top_rated', (select coalesce(jsonb_agg(to_jsonb(top) order by overall desc, template_id), '[]'::jsonb) from top)
  )
$$;
