-- DB invariant: v_insights_topshot_store + _summary — what Top Shot's rewards store sold for Trade Tickets in 7 days. Pins:
--   · the ticket price is the LATEST one; points sales and sales over 7 days old are left out;
--   · worth is the lower of lowest ask and last-10 average, and NULL (never 0) when either is missing;
--   · the summary counts every ticket sale, each buyer once, and says how much of the catalogue has been read.
-- The views are VERBATIM from the committed migration (20261225052524_audit_20261224_topshot_store_board_views.sql).
-- Runs inside a rolled-back transaction so it leaves no residue.

BEGIN;
DO $r$ BEGIN CREATE ROLE anon; EXCEPTION WHEN duplicate_object THEN NULL; END $r$;
DO $r$ BEGIN CREATE ROLE authenticated; EXCEPTION WHEN duplicate_object THEN NULL; END $r$;
DO $r$ BEGIN CREATE ROLE service_role; EXCEPTION WHEN duplicate_object THEN NULL; END $r$;
CREATE TABLE public.topshot_store_sales (order_id text, nft_id text, atlas_edition_id text, currency text, price bigint, buyer_address text, sold_at timestamptz);
CREATE TABLE public.topshot_store_reads (kind text, key text, read_at timestamptz);
CREATE TABLE public.topshot_atlas_edition_map (rpc_edition_id int, atlas_edition_id text);
CREATE TABLE public.editions (id int, external_id varchar, collection_id int, player_name text, team_name text, set_name text, subedition_name text, tier text, series smallint, circulation_count int, thumbnail_url text);
CREATE TABLE public.badge_editions (collection_id int, external_id text, low_ask numeric, avg_sale_price numeric, updated_at timestamptz);
INSERT INTO public.topshot_atlas_edition_map VALUES (1, '71'), (2, '72'), (3, '73'), (4, '74');
INSERT INTO public.editions (id, external_id, collection_id, player_name) VALUES (1, '5:1', 9, 'A'), (2, '5:2', 9, 'B'), (3, '5:3', 9, 'C'), (4, '5:4', 9, 'D');
INSERT INTO public.badge_editions VALUES (9, '5:1', 10, 8, now()), (9, '5:2', 2, 4, now()), (9, '5:3', 50, NULL, now()), (8, '5:3', 1, 1, now());
INSERT INTO public.topshot_store_sales VALUES
  ('a', '1', '71', 'tickets', 50, '0x1', now() - interval '3 days'), ('b', '2', '71', 'tickets', 40, '0x1', now() - interval '1 day'),
  ('c', '3', '71', 'points', 9000, '0x2', now()), ('d', '4', '71', 'tickets', 1, '0x3', now() - interval '8 days'),
  ('e', '5', '72', 'tickets', 10, '0x2', now()), ('f', '6', '73', 'tickets', 5, '0x2', now()), ('g', '7', '74', 'tickets', 5, '0x4', now() - interval '9 days');
INSERT INTO public.topshot_store_reads VALUES ('edition', '71', now()), ('edition', '72', NULL), ('moment', '1', now());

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

SELECT _assert((SELECT tickets = 40 AND tickets_low = 40 AND tickets_high = 50 AND sold_7d = 2 AND worth_usd = 8 AND usd_per_ticket = 0.2
                  FROM public.v_insights_topshot_store WHERE external_id = '5:1'), 'V1 latest price, two ticket sales, worth the average when it is lower');
SELECT _assert((SELECT worth_usd = 2 AND usd_per_ticket = 0.2 FROM public.v_insights_topshot_store WHERE external_id = '5:2'), 'V2 worth the ask when it is lower');
SELECT _assert((SELECT low_ask = 50 AND worth_usd IS NULL AND usd_per_ticket IS NULL FROM public.v_insights_topshot_store WHERE external_id = '5:3'), 'V3 one side missing = not known, and no other collection''s row');
SELECT _assert_eq((SELECT count(*)::text FROM public.v_insights_topshot_store), '3', 'V4 nothing older than 7 days');
SELECT _assert((SELECT sold_7d = 4 AND tickets_7d = 105 AND buyers_7d = 2 AND editions_7d = 3 AND usd_per_ticket_mid = 0.2 AND editions_read = 1 AND editions_total = 2
                  FROM public.v_insights_topshot_store_summary), 'V5 the summary');
SELECT _assert(NOT has_table_privilege('anon', 'public.v_insights_topshot_store', 'SELECT') AND NOT has_table_privilege('anon', 'public.v_insights_topshot_store_summary', 'SELECT'), 'V6 server only');
ROLLBACK;
