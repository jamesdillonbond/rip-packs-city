-- audit_20261211: Panini products' earliest sale on record (for "Newest products" on the product index).
create table if not exists public.panini_product_first_sales (
  slug text primary key,
  name text not null,
  sport text,
  first_sale_at timestamptz,
  sales_on_record integer not null default 0,
  computed_at timestamptz not null default now()
);
alter table public.panini_product_first_sales enable row level security;
revoke all on public.panini_product_first_sales from anon, authenticated;

create or replace function public.refresh_panini_product_first_sales()
returns integer
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_n integer;
  v_now timestamptz := now();
  v_run timestamptz;
begin
  select max(computed_at) into v_run from panini_product_rollup;
  if v_run is null then
    return 0;
  end if;

  create temp table _pfs_set on commit drop as
    select e.product_set_id, min(s.sold_at) as first_sale_at, count(*)::int as n
      from panini_sales s
      join panini_editions e on e.external_id = s.edition_external_id
     where e.product_set_id is not null
     group by 1;

  -- write first, then delete only what was not written (no empty window for readers)
  insert into panini_product_first_sales (slug, name, sport, first_sale_at, sales_on_record, computed_at)
  select r.slug, r.name, r.sport, min(x.first_sale_at), coalesce(sum(x.n), 0)::int, v_now
    from panini_product_rollup r
    left join _pfs_set x on x.product_set_id = any (r.product_set_ids)
   where r.computed_at = v_run and r.slug is not null and r.name is not null
   group by r.slug, r.name, r.sport
  on conflict (slug) do update
     set name = excluded.name, sport = excluded.sport, first_sale_at = excluded.first_sale_at,
         sales_on_record = excluded.sales_on_record, computed_at = excluded.computed_at;
  get diagnostics v_n = row_count;

  delete from panini_product_first_sales where computed_at < v_now;
  return v_n;
end;
$$;

-- anon-exec: revoked (refresh_panini_product_first_sales) — new SECURITY DEFINER writer; revoked from PUBLIC, anon, authenticated.
revoke execute on function public.refresh_panini_product_first_sales() from public, anon, authenticated;
grant execute on function public.refresh_panini_product_first_sales() to service_role, cron_heavy;

comment on function public.refresh_panini_product_first_sales() is
  'Panini products (2026-12-11): earliest panini_sales row on record per product (newest panini_product_rollup run) into panini_product_first_sales, for "Newest products" on /panini-blockchain/product. ~3 s. pg_cron rpc-panini-product-first-sales (cron_heavy, daily 14:41 UTC).';

set local role cron_heavy;
select cron.schedule('rpc-panini-product-first-sales', '41 14 * * *', $cron$SELECT public.refresh_panini_product_first_sales()$cron$);
reset role;

do $mig$
begin
  if (select count(*) from cron.job where jobname = 'rpc-panini-product-first-sales' and username = 'cron_heavy' and active) <> 1 then
    raise exception 'rpc-panini-product-first-sales not scheduled as cron_heavy';
  end if;
end
$mig$;
