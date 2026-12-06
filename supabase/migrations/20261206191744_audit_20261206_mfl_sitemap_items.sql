-- audit_20261206_mfl_sitemap_items
--
-- MFL item pages were indexable but in no sitemap. RPC knows ~150k Players, most of them penny
-- Players whose page is a rating and one $0.50 sale; listing them all would bury the pages worth
-- crawling. This view is the bounded set the sitemap lists (lib/sitemap-data.ts, segment 10):
-- Players with a secondary sale of $10+ and Clubs with one of $1+ in the last 90 days
-- (5,469 Players and 964 Clubs on 2026-12-06), each with its latest such sale as lastModified.
--
-- security_invoker = on; read by the sitemap with the service role only (no anon grant).
-- Revert: drop view public.mfl_sitemap_items;

set local lock_timeout = '3s';

create or replace view public.mfl_sitemap_items
with (security_invoker = on) as
select s.kind, s.nft_id, max(s.sold_at) as last_sale_at
from public.flow_item_sales s
where s.collection_id = '46701f87-dc58-4edd-b38a-7b44d7acf6d4'
  and not s.is_primary
  and s.sold_at >= now() - interval '90 days'
  and ((s.kind = 'player' and s.price_usd >= 10) or (s.kind = 'club' and s.price_usd >= 1))
group by s.kind, s.nft_id;

comment on view public.mfl_sitemap_items is
  'MFL item pages worth a sitemap URL: Players with a secondary sale of $10+ and Clubs with one of $1+ in the last 90 days (one row per item, with its latest such sale). A bounded set - RPC knows ~150k Players, most of them penny Players with thin pages.';

revoke all on public.mfl_sitemap_items from anon, authenticated;
grant select on public.mfl_sitemap_items to service_role;
