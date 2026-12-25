-- audit_20261224_topshot_store_board_views
--
-- claude.ai cloud chat, 2026-12-24 (Trevor, 9:19 PM PT: "Yes do it all", the board that follows the recorder).
--
-- WHAT: two read-only views behind /insights/topshot-rewards-store.
--   v_insights_topshot_store         = one row per edition sold for Trade Tickets in the last 7 days: the latest ticket price, how
--                                      many sold, and what the Moment is worth today.
--   v_insights_topshot_store_summary = one row: tickets spent, sales, buyers and the middle value of a ticket over those 7
--                                      days, and how much of the catalogue the recorder has read.
-- worth_usd = the LOWER of the lowest ask and the average of the last 10 sales, and only when both exist: a lone high ask on an
--   edition nobody buys is not what it is worth. NULL = not known, never 0.
--
-- anon-read: none - service_role only (the page and the API read through the server client).
-- REVERT: DROP VIEW public.v_insights_topshot_store_summary, public.v_insights_topshot_store;

CREATE OR REPLACE VIEW public.v_insights_topshot_store WITH (security_invoker = on) AS
WITH s AS (
  SELECT t.atlas_edition_id,
         (array_agg(t.price ORDER BY t.sold_at DESC, t.order_id))[1] AS tickets,
         min(t.price) AS tickets_low,
         max(t.price) AS tickets_high,
         count(*)::integer AS sold_7d,
         max(t.sold_at) AS last_sold_at
    FROM public.topshot_store_sales t
   WHERE t.currency = 'tickets' AND t.price > 0 AND t.sold_at > now() - interval '7 days'
   GROUP BY t.atlas_edition_id
)
SELECT e.external_id::text AS external_id,
       e.player_name,
       e.team_name,
       e.set_name,
       COALESCE(e.subedition_name, 'Standard') AS printing,
       e.tier::text AS tier,
       e.series,
       e.circulation_count,
       e.thumbnail_url,
       s.tickets,
       s.tickets_low,
       s.tickets_high,
       s.sold_7d,
       s.last_sold_at,
       NULLIF(be.low_ask, 0) AS low_ask,
       NULLIF(be.avg_sale_price, 0) AS avg_sale,
       be.updated_at AS market_at,
       CASE WHEN be.low_ask > 0 AND be.avg_sale_price > 0 THEN round(LEAST(be.low_ask, be.avg_sale_price), 2) END AS worth_usd,
       CASE WHEN be.low_ask > 0 AND be.avg_sale_price > 0 THEN round(LEAST(be.low_ask, be.avg_sale_price) / s.tickets, 4) END AS usd_per_ticket
  FROM s
  JOIN public.topshot_atlas_edition_map m ON m.atlas_edition_id = s.atlas_edition_id
  JOIN public.editions e ON e.id = m.rpc_edition_id
  LEFT JOIN public.badge_editions be ON be.collection_id = e.collection_id AND be.external_id = e.external_id::text;

CREATE OR REPLACE VIEW public.v_insights_topshot_store_summary WITH (security_invoker = on) AS
SELECT x.sold_7d, x.tickets_7d, x.buyers_7d, x.last_sold_at, v.editions_7d, v.usd_per_ticket_mid, r.editions_read, r.editions_total
  FROM (SELECT count(*)::integer AS sold_7d, COALESCE(sum(t.price), 0)::bigint AS tickets_7d,
               count(DISTINCT t.buyer_address)::integer AS buyers_7d, max(t.sold_at) AS last_sold_at
          FROM public.topshot_store_sales t
         WHERE t.currency = 'tickets' AND t.price > 0 AND t.sold_at > now() - interval '7 days') x
 CROSS JOIN (SELECT count(*)::integer AS editions_7d,
                    round((percentile_cont(0.5) WITHIN GROUP (ORDER BY b.usd_per_ticket))::numeric, 4) AS usd_per_ticket_mid
               FROM public.v_insights_topshot_store b) v
 CROSS JOIN (SELECT count(q.read_at)::integer AS editions_read, count(*)::integer AS editions_total
               FROM public.topshot_store_reads q WHERE q.kind = 'edition') r;

REVOKE ALL ON public.v_insights_topshot_store, public.v_insights_topshot_store_summary FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.v_insights_topshot_store, public.v_insights_topshot_store_summary TO service_role;
COMMENT ON VIEW public.v_insights_topshot_store IS
  'Editions sold for Trade Tickets in Top Shot''s rewards store in the last 7 days: latest ticket price against the lower of lowest ask and last-10 average. Behind /insights/topshot-rewards-store.';
COMMENT ON VIEW public.v_insights_topshot_store_summary IS
  'One row for /insights/topshot-rewards-store: 7-day totals, the median dollars a ticket bought across editions, and how many editions the recorder has read.';
