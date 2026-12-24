-- DB invariant: Disney Pinnacle Pack Reality bundles (2026-12-24). get_pinnacle_pack_reality VERBATIM from its latest
-- definition, audit_20261224_pinnacle_pack_reality_bundles.
--
-- THE PROPERTIES:
--   1. A pool inside a bundle is not a drop of its own, and a drop outside every bundle is unaffected.
--   2. A bundle is worth qty x the average valued pack of each part, over the parts it can value; the rest are counted as
--      missing, never as $0. Pools sharing a part are averaged together.
--   3. A pull with no mint event is named by the chain read; one with neither leaves its pack unvalued.
--   4. The ex-best figure drops exactly one pack: the bundle's most valuable.
-- Runs inside a rolled-back transaction.
BEGIN;
CREATE TABLE public.pack_distributions (collection_id uuid, dist_id text, title text, total_minted bigint, metadata jsonb);
CREATE TABLE public.pinnacle_pack_opens (pack_nft_id text, dist_id text, opened_at timestamptz, priced_at timestamptz, pull_value_usd numeric, nft_ids text[]);
CREATE TABLE public.pinnacle_mint_events (nft_id text, render_id text);
CREATE TABLE public.pinnacle_pull_chain_reads (nft_id text, edition_id integer);
CREATE TABLE public.pinnacle_catalog (render_id text, edition_id text, fmv_usd numeric);
CREATE TABLE public.pinnacle_fmv_history (render_id text, fmv_usd numeric, computed_at timestamptz);
CREATE TABLE public.pinnacle_pack_bundles (
  bundle_key  text NOT NULL,
  bundle_name text NOT NULL,
  price_usd   numeric NOT NULL CHECK (price_usd > 0),
  dist_id     text NOT NULL,
  role        text NOT NULL CHECK (role IN ('container', 'component')),
  part        text,
  qty         integer NOT NULL DEFAULT 1 CHECK (qty > 0),
  sort        integer NOT NULL DEFAULT 1,
  source_url  text NOT NULL,
  PRIMARY KEY (bundle_key, dist_id),
  CHECK ((role = 'component') = (part IS NOT NULL))
);

CREATE OR REPLACE FUNCTION public.get_pinnacle_pack_reality(
  p_since timestamptz DEFAULT '2026-09-01 00:00:00-07',
  p_min_opens integer DEFAULT 25
)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO 'public', 'pg_temp'
AS $function$
  WITH d AS (
    SELECT pd.dist_id::text AS dist_id,
           pd.title,
           NULLIF((pd.metadata ->> 'retail_price_usd')::numeric, 0) AS price_usd,
           COALESCE((regexp_match(pd.title, '^(.*Standard) - (.+)$'))[1], pd.title) AS drop_name
      FROM public.pack_distributions pd
     WHERE pd.collection_id = '7dd9dd11-e8b6-45c4-ac99-71331f959714'::uuid
       AND pd.title IS NOT NULL
       AND pd.title !~ '^\[OLD\]'
       AND pd.title NOT IN ('Internal Test', 'Distribution Mock Test')
       AND pd.dist_id::text <> '8922'
       -- 2026-12-24: a pool that only ships inside a calendar, Collector Pack or Collector Box is not a product a
       -- buyer can pick; it is counted in `bundles` below, as part of the thing that has the price.
       AND NOT EXISTS (SELECT 1 FROM public.pinnacle_pack_bundles pb WHERE pb.dist_id = pd.dist_id::text)
  ), o0 AS (
    SELECT o.pack_nft_id, o.dist_id, o.opened_at,
           CASE WHEN o.priced_at IS NOT NULL AND o.priced_at <= o.opened_at + interval '3 days'
                THEN o.pull_value_usd END AS stored_at_open,
           o.nft_ids
      FROM public.pinnacle_pack_opens o
     WHERE o.opened_at >= p_since
       AND o.dist_id IN (SELECT dist_id FROM d)
  ), rebuilt AS (
    -- 2026-11-25: an open priced LATE (> 3 days) has no stored value at open, but RPC did price its pins then:
    -- each pin's render FMV from pinnacle_fmv_history — the last one at or before the open, else the first within
    -- 3 days after it. A pack with ANY pin unpriced that way stays unknown, never summed as 0.
    SELECT o0.pack_nft_id,
           CASE WHEN count(*) > 0 AND count(h.fmv_usd) = count(*) THEN sum(h.fmv_usd) END AS value
      FROM o0
      CROSS JOIN LATERAL unnest(o0.nft_ids) u(nft)
      LEFT JOIN public.pinnacle_mint_events mt ON mt.nft_id = u.nft
      LEFT JOIN public.pinnacle_pull_chain_reads cr ON cr.nft_id = u.nft AND mt.nft_id IS NULL
      LEFT JOIN public.pinnacle_catalog ce ON ce.edition_id = cr.edition_id::text
      LEFT JOIN LATERAL (
        SELECT COALESCE(
                 (SELECT h1.fmv_usd FROM public.pinnacle_fmv_history h1
                   WHERE h1.render_id = COALESCE(mt.render_id, ce.render_id) AND h1.computed_at <= o0.opened_at AND h1.fmv_usd > 0
                   ORDER BY h1.computed_at DESC LIMIT 1),
                 (SELECT h2.fmv_usd FROM public.pinnacle_fmv_history h2
                   WHERE h2.render_id = COALESCE(mt.render_id, ce.render_id) AND h2.computed_at > o0.opened_at
                     AND h2.computed_at <= o0.opened_at + interval '3 days' AND h2.fmv_usd > 0
                   ORDER BY h2.computed_at LIMIT 1)) AS fmv_usd
      ) h ON true
     WHERE o0.stored_at_open IS NULL
     GROUP BY o0.pack_nft_id
  ), o AS (
    SELECT o0.pack_nft_id, o0.dist_id, o0.opened_at,
           COALESCE(o0.stored_at_open, r.value) AS value_at_open,
           (o0.stored_at_open IS NULL AND r.value IS NOT NULL) AS at_open_rebuilt,
           o0.nft_ids
      FROM o0
      LEFT JOIN rebuilt r ON r.pack_nft_id = o0.pack_nft_id
  ), pulls AS (
    SELECT o.pack_nft_id, count(*) AS n, count(pc.fmv_usd) FILTER (WHERE pc.fmv_usd > 0) AS n_priced,
           sum(pc.fmv_usd) FILTER (WHERE pc.fmv_usd > 0) AS value_today
      FROM o
      CROSS JOIN LATERAL unnest(o.nft_ids) u(nft)
      LEFT JOIN public.pinnacle_mint_events mt ON mt.nft_id = u.nft
      LEFT JOIN public.pinnacle_pull_chain_reads cr ON cr.nft_id = u.nft AND mt.nft_id IS NULL
      LEFT JOIN public.pinnacle_catalog ce ON ce.edition_id = cr.edition_id::text
      LEFT JOIN public.pinnacle_catalog pc ON pc.render_id = COALESCE(mt.render_id, ce.render_id)
     GROUP BY o.pack_nft_id
  ), per_pack AS (
    SELECT d.drop_name, d.price_usd, d.dist_id, o.opened_at, o.value_at_open, o.at_open_rebuilt,
           CASE WHEN p.n > 0 AND p.n = p.n_priced THEN p.value_today END AS value_today
      FROM o
      JOIN d ON d.dist_id = o.dist_id
      LEFT JOIN pulls p ON p.pack_nft_id = o.pack_nft_id
  ), drops AS (
    SELECT drop_name, price_usd,
           array_agg(DISTINCT dist_id ORDER BY dist_id)                    AS dist_ids,
           count(*)::int                                                   AS packs_opened,
           min(opened_at)                                                  AS first_open_at,
           max(opened_at)                                                  AS last_open_at,
           count(value_at_open)::int                                       AS n_at_open,
           count(*) FILTER (WHERE at_open_rebuilt)::int                    AS n_at_open_rebuilt,
           round(avg(value_at_open), 2)                                    AS avg_value_at_open,
           count(value_today)::int                                         AS n_today,
           round(avg(value_today), 2)                                      AS avg_value_today,
           round((percentile_cont(0.5) WITHIN GROUP (ORDER BY value_today))::numeric, 2) AS median_value_today,
           round(max(value_today), 2)                                      AS best_pull_today,
           CASE WHEN price_usd IS NULL OR count(value_today) = 0 THEN NULL
                ELSE round(100.0 * count(*) FILTER (WHERE value_today >= price_usd) / count(value_today), 1)
           END                                                             AS pct_today_at_or_above_price
      FROM per_pack
     GROUP BY drop_name, price_usd
    HAVING count(*) >= GREATEST(COALESCE(p_min_opens, 25), 1)
  ), bpack AS (
    -- One row per opened pack of every pool that ships inside a bundle, valued like `per_pack`.
    SELECT o.dist_id::text AS dist_id, o.pack_nft_id,
           CASE WHEN count(*) > 0 AND count(*) = count(pc.fmv_usd) FILTER (WHERE pc.fmv_usd > 0)
                THEN sum(pc.fmv_usd) END AS v
      FROM public.pinnacle_pack_opens o
      CROSS JOIN LATERAL unnest(o.nft_ids) u(nft)
      LEFT JOIN public.pinnacle_mint_events mt ON mt.nft_id = u.nft
      LEFT JOIN public.pinnacle_pull_chain_reads cr ON cr.nft_id = u.nft AND mt.nft_id IS NULL
      LEFT JOIN public.pinnacle_catalog ce ON ce.edition_id = cr.edition_id::text
      LEFT JOIN public.pinnacle_catalog pc ON pc.render_id = COALESCE(mt.render_id, ce.render_id)
     WHERE o.opened_at >= p_since
       AND o.dist_id::text IN (SELECT dist_id FROM public.pinnacle_pack_bundles WHERE role = 'component')
     GROUP BY 1, 2
  ), bpart AS (
    -- A part is one slot of the bundle. Pools that share a part are alternatives (the three finale covers), so their
    -- packs are averaged together. supply = how many of that part exist, for the coverage floor.
    SELECT b.bundle_key, b.part, min(b.sort) AS sort, max(b.qty) AS qty,
           count(p.pack_nft_id)::int AS opened, count(p.v)::int AS valued,
           avg(p.v) AS avg_v, max(p.v) AS max_v,
           CASE WHEN count(p.v) > 1 THEN (sum(p.v) - max(p.v)) / (count(p.v) - 1) END AS avg_ex_best,
           max(s.supply) AS supply
      FROM public.pinnacle_pack_bundles b
      LEFT JOIN bpack p ON p.dist_id = b.dist_id
      LEFT JOIN LATERAL (
        SELECT sum(pd.total_minted) AS supply
          FROM public.pinnacle_pack_bundles b2
          JOIN public.pack_distributions pd ON pd.dist_id::text = b2.dist_id
           AND pd.collection_id = '7dd9dd11-e8b6-45c4-ac99-71331f959714'::uuid
         WHERE b2.bundle_key = b.bundle_key AND b2.part = b.part
      ) s ON true
     WHERE b.role = 'component'
     GROUP BY b.bundle_key, b.part
  ), bused AS (
    -- A part's average is used once 20 of its packs are valued, or all but one of a pool smaller than that.
    SELECT bpart.*, (valued >= LEAST(20, GREATEST(1, COALESCE(supply, 20) - 1))) AS usable FROM bpart
  ), bgood AS (
    SELECT bused.*,
           max(max_v) FILTER (WHERE usable) OVER (PARTITION BY bundle_key) AS best_v,
           row_number() OVER (PARTITION BY bundle_key ORDER BY usable DESC, max_v DESC NULLS LAST, sort) AS best_rank
      FROM bused
  ), bundles AS (
    SELECT h.bundle_key, h.bundle_name, h.price_usd, h.source_url,
           count(*)::int AS parts,
           count(*) FILTER (WHERE g.usable)::int AS parts_valued,
           max(g.opened)::int AS packs_opened_max,
           round(sum(g.qty * g.avg_v) FILTER (WHERE g.usable), 2) AS value_counted,
           round(sum(g.qty * CASE WHEN g.best_rank = 1 THEN COALESCE(g.avg_ex_best, g.avg_v) ELSE g.avg_v END)
                 FILTER (WHERE g.usable), 2) AS value_counted_ex_best,
           round(max(g.best_v), 2) AS best_pack_today,
           jsonb_agg(jsonb_build_object('part', g.part, 'qty', g.qty, 'opened', g.opened, 'valued', g.valued,
                                        'usable', g.usable, 'avg_value_today', round(g.avg_v, 2)) ORDER BY g.sort) AS detail
      FROM bgood g
      JOIN (SELECT DISTINCT ON (bundle_key) bundle_key, bundle_name, price_usd, source_url
              FROM public.pinnacle_pack_bundles ORDER BY bundle_key, sort) h ON h.bundle_key = g.bundle_key
     GROUP BY h.bundle_key, h.bundle_name, h.price_usd, h.source_url
    HAVING sum(g.opened) > 0
  )
  SELECT jsonb_build_object(
    'since', p_since,
    'min_opens', GREATEST(COALESCE(p_min_opens, 25), 1),
    'drops', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
               'drop_name', drop_name, 'price_usd', price_usd, 'dist_ids', to_jsonb(dist_ids),
               'packs_opened', packs_opened, 'first_open_at', first_open_at, 'last_open_at', last_open_at,
               'n_at_open', n_at_open, 'n_at_open_rebuilt', n_at_open_rebuilt, 'avg_value_at_open', avg_value_at_open,
               'n_today', n_today, 'avg_value_today', avg_value_today,
               'median_value_today', median_value_today, 'best_pull_today', best_pull_today,
               'pct_today_at_or_above_price', pct_today_at_or_above_price)
             ORDER BY first_open_at DESC, drop_name)
        FROM drops), '[]'::jsonb),
    'bundles', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
               'bundle_key', bundle_key, 'bundle_name', bundle_name, 'price_usd', price_usd, 'source_url', source_url,
               'parts', parts, 'parts_valued', parts_valued, 'packs_opened_max', packs_opened_max,
               'value_counted', value_counted, 'value_counted_ex_best', value_counted_ex_best,
               'best_pack_today', best_pack_today, 'detail', detail)
             ORDER BY price_usd, bundle_name)
        FROM bundles), '[]'::jsonb)
  )
$function$;

INSERT INTO pack_distributions SELECT '7dd9dd11-e8b6-45c4-ac99-71331f959714'::uuid, d, t, m, jsonb_build_object('retail_price_usd', p)
  FROM (VALUES ('1','Plain drop',100,10::numeric), ('2','Cal Door 1',40,NULL), ('3','Cal Finale A',30,NULL), ('4','Cal Finale B',30,NULL),
               ('5','Cal Topper',5,NULL), ('6','Calendar',40,NULL), ('7','Cal Door 2',40,NULL)) v(d,t,m,p);
INSERT INTO pinnacle_catalog VALUES ('R1','101',4), ('R2','102',10), ('RBIG','103',400), ('RNONE','104',NULL);
INSERT INTO pinnacle_pack_bundles VALUES
  ('cal','Calendar',50,'2','component','Door 1',2,1,'u'), ('cal','Calendar',50,'3','component','Finale',1,2,'u'),
  ('cal','Calendar',50,'4','component','Finale',1,2,'u'), ('cal','Calendar',50,'5','component','Topper',1,3,'u'),
  ('cal','Calendar',50,'7','component','Door 2',1,4,'u'), ('cal','Calendar',50,'6','container',NULL,1,90,'u');
-- Plain drop: 25 packs of R1 ($4). Door 1: 21 packs, 20 at $4 by CHAIN READ only and one RBIG ($400); a 22nd has a pull nobody names.
INSERT INTO pinnacle_pack_opens SELECT 'p'||g,'1','2026-12-20',NULL,NULL,ARRAY['a'||g] FROM generate_series(1,25) g;
INSERT INTO pinnacle_mint_events SELECT 'a'||g,'R1' FROM generate_series(1,25) g;
INSERT INTO pinnacle_pack_opens SELECT 'd'||g,'2','2026-12-20',NULL,NULL,ARRAY['b'||g] FROM generate_series(1,22) g;
INSERT INTO pinnacle_pull_chain_reads SELECT 'b'||g, 101 FROM generate_series(1,20) g;
INSERT INTO pinnacle_mint_events VALUES ('b21','RBIG');
-- Finale: 10 of cover A at $4, 10 of cover B at $10: average $7 across both. Topper: 4 of a pool of 5 at $10. Door 2: 3 packs only.
INSERT INTO pinnacle_pack_opens SELECT 'f'||g, CASE WHEN g <= 10 THEN '3' ELSE '4' END,'2026-12-20',NULL,NULL,ARRAY['c'||g] FROM generate_series(1,20) g;
INSERT INTO pinnacle_mint_events SELECT 'c'||g, CASE WHEN g <= 10 THEN 'R1' ELSE 'R2' END FROM generate_series(1,20) g;
INSERT INTO pinnacle_pack_opens SELECT 't'||g,'5','2026-12-20',NULL,NULL,ARRAY['t'||g] FROM generate_series(1,4) g;
INSERT INTO pinnacle_mint_events SELECT 't'||g,'R2' FROM generate_series(1,4) g;
INSERT INTO pinnacle_pack_opens SELECT 'e'||g,'7','2026-12-20',NULL,NULL,ARRAY['e'||g] FROM generate_series(1,3) g;
INSERT INTO pinnacle_mint_events SELECT 'e'||g,'RNONE' FROM generate_series(1,3) g;

DO $$
DECLARE r jsonb := get_pinnacle_pack_reality('2026-12-01', 3); b jsonb := r->'bundles'->0; d1 numeric := (20*4+400)/21.0;
BEGIN
  IF jsonb_array_length(r->'drops') <> 1 OR r->'drops'->0->>'drop_name' <> 'Plain drop' THEN RAISE EXCEPTION 'drops: %', r->'drops'; END IF;
  IF (r->'drops'->0->>'avg_value_today')::numeric <> 4 OR (r->'drops'->0->>'n_today')::int <> 25 THEN RAISE EXCEPTION 'plain drop changed: %', r->'drops'; END IF;
  IF jsonb_array_length(r->'bundles') <> 1 THEN RAISE EXCEPTION 'bundles: %', r->'bundles'; END IF;
  IF (b->>'parts')::int <> 4 OR (b->>'parts_valued')::int <> 3 THEN RAISE EXCEPTION 'parts: %', b; END IF;
  IF (b->>'value_counted')::numeric <> round(2*d1 + 7 + 10, 2) THEN RAISE EXCEPTION 'value: %', b; END IF;
  IF (b->>'value_counted_ex_best')::numeric <> 2*4 + 7 + 10 THEN RAISE EXCEPTION 'ex best: %', b; END IF;
  IF (b->>'best_pack_today')::numeric <> 400 THEN RAISE EXCEPTION 'best: %', b; END IF;
  IF (b->'detail'->0->>'opened')::int <> 22 OR (b->'detail'->0->>'valued')::int <> 21 THEN RAISE EXCEPTION 'an unnamed pull was valued: %', b; END IF;
  IF (b->'detail'->3->>'usable')::boolean OR b->'detail'->3->>'avg_value_today' IS NOT NULL THEN RAISE EXCEPTION 'an unvalued part was counted: %', b; END IF;
END $$;
SELECT ' ✓ pinnacle pack reality: bundles by part, chain-read names, missing parts said, one best pack out' AS ok;
ROLLBACK;
