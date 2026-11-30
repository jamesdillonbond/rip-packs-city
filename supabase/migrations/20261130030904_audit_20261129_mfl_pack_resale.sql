-- audit_20261129_mfl_pack_resale
--
-- "What MFL Packs returned" shows MFL's own price only for packs MFL sells; reward packs (Common /
-- Limited / Uncommon / Rare Player, Common 50-54, …) never sell from MFL but their SEALED packs resell
-- actively. get_mfl_pack_resale(p_days) gives, per pack type (re-released products merged under the
-- lowest template id, as in refresh_mfl_pack_returns), the count and median of secondary sales of
-- sealed packs in the window. The page shows the median only at ≥ 5 resales.
--
-- anon-exec: granted (get_mfl_pack_resale) — SECURITY INVOKER read over anon-readable flow_item_sales, mfl_pack_mints, mfl_pack_templates.
-- Revert: drop function public.get_mfl_pack_resale(integer);

set local lock_timeout = '3s';

create or replace function public.get_mfl_pack_resale(p_days integer default 30)
returns table(template_id bigint, resales bigint, median_usd numeric, last_sale_at timestamp with time zone)
language sql
stable
security invoker
set search_path = public
as $$
  with tpl as (
    select t.id, min(t.id) over (partition by t.name, coalesce(t.slots, '[]'::jsonb)) as canon_id
    from mfl_pack_templates t
  )
  select coalesce(t.canon_id, m.template_id) as template_id,
         count(*) as resales,
         round((percentile_cont(0.5) within group (order by s.price_usd))::numeric, 2) as median_usd,
         max(s.sold_at) as last_sale_at
  from flow_item_sales s
  join mfl_pack_mints m on m.pack_id = s.nft_id
  left join tpl t on t.id = m.template_id
  where s.collection_id = '46701f87-dc58-4edd-b38a-7b44d7acf6d4'
    and s.kind = 'pack'
    and not s.is_primary
    and s.price_usd >= 1
    and s.sold_at >= now() - make_interval(days => greatest(1, least(p_days, 365)))
  group by 1
$$;

comment on function public.get_mfl_pack_resale(integer) is 'Secondary sales of sealed MFL packs per pack type (re-releases merged), last p_days. Shown beside "What MFL Packs returned" at >= 5 resales.';

revoke execute on function public.get_mfl_pack_resale(integer) from public, anon, authenticated;
grant execute on function public.get_mfl_pack_resale(integer) to anon, authenticated, service_role;
