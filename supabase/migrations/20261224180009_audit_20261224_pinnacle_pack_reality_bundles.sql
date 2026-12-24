-- audit_20261224: Disney Pinnacle Pack Reality learns bundles, and names every pull it can (2026-12-24).
--
-- WHY. (1) Since 12-14 the board listed 23 Pin-Mas "Door" pools as if each were a pack on sale, with no price. Nobody
-- buys a door: collectors bought a $10, $50 or $300 calendar. The Holiday 2026 Collector Packs ($20 = 3 Chance Packs +
-- 1 Topper Pack) and Boxes ($500 = 13 sealed packs) would land the same way from 12-29.
-- (2) "Worth today" named a pull only from its mint event. Pin-Mas packs older pins, so 42 % of its pulls had no name
-- and about half its packs no value, while price_pinnacle_pack_opens named them from pinnacle_pull_chain_reads.
-- Measured 12-24: mint events 2,567 of 4,389 Pin-Mas pulls; mint events, else the chain read, 4,207; no disagreement.
-- WHAT. Table pinnacle_pack_bundles (contents and prices from the official rules); pools inside a bundle leave `drops`
-- and are averaged, part by part, into a new `bundles` key. A part counts once 20 of its packs are valued (or all but
-- one of a smaller pool); value_counted says how many of the parts it covers. Older drops read as before.
-- REVERT: re-run the CREATE OR REPLACE FUNCTION of 20261125154732, then remove the table.

CREATE TABLE IF NOT EXISTS public.pinnacle_pack_bundles (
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
ALTER TABLE public.pinnacle_pack_bundles ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.pinnacle_pack_bundles FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.pinnacle_pack_bundles TO service_role;
CREATE INDEX IF NOT EXISTS pinnacle_pack_bundles_dist_idx ON public.pinnacle_pack_bundles (dist_id);
COMMENT ON TABLE public.pinnacle_pack_bundles IS
  'Disney Pinnacle products that hold sealed packs instead of pins (2026-12-24): Pin-Mas calendars, Holiday 2026 Collector Packs and Collector Boxes. One row per distribution: container = what is bought and opened first, component = a sealed pack inside it, qty per bundle; pools sharing a part are alternatives. Contents and prices are the issuer''s official rules, never inferred. Read by get_pinnacle_pack_reality.';

INSERT INTO public.pinnacle_pack_bundles (bundle_key, bundle_name, price_usd, dist_id, role, part, qty, sort, source_url) VALUES
  ('pinmas-stocking', 'Pin-Mas Stocking Stuffer', 10, '9042', 'component', 'Stocking Stuffer', 1, 1, 'https://disneypinnacle.com/news/pin-mas-holiday-advent-calendars'),
  ('pinmas-stocking', 'Pin-Mas Stocking Stuffer', 10, '9054', 'component', 'Bonus Stocking Stuffer', 1, 2, 'https://disneypinnacle.com/news/pin-mas-holiday-advent-calendars'),
  ('pinmas-holiday', 'Pin-Mas Holiday Collection', 50, '9029', 'component', 'Door 1', 1, 1, 'https://disneypinnacle.com/news/pin-mas-holiday-advent-calendars'),
  ('pinmas-holiday', 'Pin-Mas Holiday Collection', 50, '9028', 'component', 'Door 2', 1, 2, 'https://disneypinnacle.com/news/pin-mas-holiday-advent-calendars'),
  ('pinmas-holiday', 'Pin-Mas Holiday Collection', 50, '9023', 'component', 'Door 3', 1, 3, 'https://disneypinnacle.com/news/pin-mas-holiday-advent-calendars'),
  ('pinmas-holiday', 'Pin-Mas Holiday Collection', 50, '9022', 'component', 'Door 4', 1, 4, 'https://disneypinnacle.com/news/pin-mas-holiday-advent-calendars'),
  ('pinmas-holiday', 'Pin-Mas Holiday Collection', 50, '9024', 'component', 'Door 5', 1, 5, 'https://disneypinnacle.com/news/pin-mas-holiday-advent-calendars'),
  ('pinmas-holiday', 'Pin-Mas Holiday Collection', 50, '9025', 'component', 'Door 6', 1, 6, 'https://disneypinnacle.com/news/pin-mas-holiday-advent-calendars'),
  ('pinmas-holiday', 'Pin-Mas Holiday Collection', 50, '9026', 'component', 'Door 7', 1, 7, 'https://disneypinnacle.com/news/pin-mas-holiday-advent-calendars'),
  ('pinmas-holiday', 'Pin-Mas Holiday Collection', 50, '9027', 'component', 'Door 8', 1, 8, 'https://disneypinnacle.com/news/pin-mas-holiday-advent-calendars'),
  ('pinmas-holiday', 'Pin-Mas Holiday Collection', 50, '9030', 'component', 'Door 9', 1, 9, 'https://disneypinnacle.com/news/pin-mas-holiday-advent-calendars'),
  ('pinmas-holiday', 'Pin-Mas Holiday Collection', 50, '9031', 'component', 'Door 10', 1, 10, 'https://disneypinnacle.com/news/pin-mas-holiday-advent-calendars'),
  ('pinmas-holiday', 'Pin-Mas Holiday Collection', 50, '9032', 'component', 'Door 11', 1, 11, 'https://disneypinnacle.com/news/pin-mas-holiday-advent-calendars'),
  ('pinmas-holiday', 'Pin-Mas Holiday Collection', 50, '9016', 'component', 'Finale door', 1, 12, 'https://disneypinnacle.com/news/pin-mas-holiday-advent-calendars'),
  ('pinmas-holiday', 'Pin-Mas Holiday Collection', 50, '9017', 'component', 'Finale door', 1, 12, 'https://disneypinnacle.com/news/pin-mas-holiday-advent-calendars'),
  ('pinmas-holiday', 'Pin-Mas Holiday Collection', 50, '9018', 'component', 'Finale door', 1, 12, 'https://disneypinnacle.com/news/pin-mas-holiday-advent-calendars'),
  ('pinmas-holiday', 'Pin-Mas Holiday Collection', 50, '9019', 'container', NULL, 1, 90, 'https://disneypinnacle.com/news/pin-mas-holiday-advent-calendars'),
  ('pinmas-holiday', 'Pin-Mas Holiday Collection', 50, '9020', 'container', NULL, 1, 90, 'https://disneypinnacle.com/news/pin-mas-holiday-advent-calendars'),
  ('pinmas-holiday', 'Pin-Mas Holiday Collection', 50, '9021', 'container', NULL, 1, 90, 'https://disneypinnacle.com/news/pin-mas-holiday-advent-calendars'),
  ('pinmas-reserve', 'Pin-Mas Pinnacle Reserve', 300, '9035', 'component', 'Door 1', 1, 1, 'https://disneypinnacle.com/news/pin-mas-holiday-advent-calendars'),
  ('pinmas-reserve', 'Pin-Mas Pinnacle Reserve', 300, '9038', 'component', 'Door 2', 1, 2, 'https://disneypinnacle.com/news/pin-mas-holiday-advent-calendars'),
  ('pinmas-reserve', 'Pin-Mas Pinnacle Reserve', 300, '9034', 'component', 'Door 3', 1, 3, 'https://disneypinnacle.com/news/pin-mas-holiday-advent-calendars'),
  ('pinmas-reserve', 'Pin-Mas Pinnacle Reserve', 300, '9039', 'component', 'Door 4', 1, 4, 'https://disneypinnacle.com/news/pin-mas-holiday-advent-calendars'),
  ('pinmas-reserve', 'Pin-Mas Pinnacle Reserve', 300, '9043', 'component', 'Door 5', 1, 5, 'https://disneypinnacle.com/news/pin-mas-holiday-advent-calendars'),
  ('pinmas-reserve', 'Pin-Mas Pinnacle Reserve', 300, '9040', 'component', 'Door 6', 1, 6, 'https://disneypinnacle.com/news/pin-mas-holiday-advent-calendars'),
  ('pinmas-reserve', 'Pin-Mas Pinnacle Reserve', 300, '9041', 'component', 'Door 7', 1, 7, 'https://disneypinnacle.com/news/pin-mas-holiday-advent-calendars'),
  ('pinmas-reserve', 'Pin-Mas Pinnacle Reserve', 300, '9047', 'component', 'Door 8', 1, 8, 'https://disneypinnacle.com/news/pin-mas-holiday-advent-calendars'),
  ('pinmas-reserve', 'Pin-Mas Pinnacle Reserve', 300, '9045', 'component', 'Door 9', 1, 9, 'https://disneypinnacle.com/news/pin-mas-holiday-advent-calendars'),
  ('pinmas-reserve', 'Pin-Mas Pinnacle Reserve', 300, '9044', 'component', 'Door 10', 1, 10, 'https://disneypinnacle.com/news/pin-mas-holiday-advent-calendars'),
  ('pinmas-reserve', 'Pin-Mas Pinnacle Reserve', 300, '9046', 'component', 'Door 11', 1, 11, 'https://disneypinnacle.com/news/pin-mas-holiday-advent-calendars'),
  ('pinmas-reserve', 'Pin-Mas Pinnacle Reserve', 300, '9016', 'component', 'Finale door', 1, 12, 'https://disneypinnacle.com/news/pin-mas-holiday-advent-calendars'),
  ('pinmas-reserve', 'Pin-Mas Pinnacle Reserve', 300, '9017', 'component', 'Finale door', 1, 12, 'https://disneypinnacle.com/news/pin-mas-holiday-advent-calendars'),
  ('pinmas-reserve', 'Pin-Mas Pinnacle Reserve', 300, '9018', 'component', 'Finale door', 1, 12, 'https://disneypinnacle.com/news/pin-mas-holiday-advent-calendars'),
  ('pinmas-reserve', 'Pin-Mas Pinnacle Reserve', 300, '9036', 'container', NULL, 1, 90, 'https://disneypinnacle.com/news/pin-mas-holiday-advent-calendars'),
  ('pinmas-reserve', 'Pin-Mas Pinnacle Reserve', 300, '9037', 'container', NULL, 1, 90, 'https://disneypinnacle.com/news/pin-mas-holiday-advent-calendars'),
  ('pinmas-reserve', 'Pin-Mas Pinnacle Reserve', 300, '9033', 'container', NULL, 1, 90, 'https://disneypinnacle.com/news/pin-mas-holiday-advent-calendars'),
  ('princess-collector-pack', 'Disney Princess Gingerbread Vol.1 Collector Pack', 20, '9080', 'component', 'Chance Pack', 3, 1, 'https://disneypinnacle.com/blog/disney-pinnacle-holiday-2026-official-rules'),
  ('princess-collector-pack', 'Disney Princess Gingerbread Vol.1 Collector Pack', 20, '9078', 'component', 'Topper Pack', 1, 2, 'https://disneypinnacle.com/blog/disney-pinnacle-holiday-2026-official-rules'),
  ('princess-collector-pack', 'Disney Princess Gingerbread Vol.1 Collector Pack', 20, '9069', 'container', NULL, 1, 90, 'https://disneypinnacle.com/blog/disney-pinnacle-holiday-2026-official-rules'),
  ('princess-collector-pack', 'Disney Princess Gingerbread Vol.1 Collector Pack', 20, '9082', 'container', NULL, 1, 90, 'https://disneypinnacle.com/blog/disney-pinnacle-holiday-2026-official-rules'),
  ('princess-collector-box', 'Disney Princess Gingerbread Vol.1 Collector Box', 500, '9080', 'component', 'Chance Pack', 30, 1, 'https://disneypinnacle.com/blog/disney-pinnacle-holiday-2026-official-rules'),
  ('princess-collector-box', 'Disney Princess Gingerbread Vol.1 Collector Box', 500, '9078', 'component', 'Topper Pack', 10, 2, 'https://disneypinnacle.com/blog/disney-pinnacle-holiday-2026-official-rules'),
  ('princess-collector-box', 'Disney Princess Gingerbread Vol.1 Collector Box', 500, '9081', 'component', 'Box Pack', 2, 3, 'https://disneypinnacle.com/blog/disney-pinnacle-holiday-2026-official-rules'),
  ('princess-collector-box', 'Disney Princess Gingerbread Vol.1 Collector Box', 500, '9075', 'component', 'Box Topper Pack', 1, 4, 'https://disneypinnacle.com/blog/disney-pinnacle-holiday-2026-official-rules'),
  ('princess-collector-box', 'Disney Princess Gingerbread Vol.1 Collector Box', 500, '9070', 'container', NULL, 1, 90, 'https://disneypinnacle.com/blog/disney-pinnacle-holiday-2026-official-rules'),
  ('princess-collector-box', 'Disney Princess Gingerbread Vol.1 Collector Box', 500, '9074', 'container', NULL, 1, 90, 'https://disneypinnacle.com/blog/disney-pinnacle-holiday-2026-official-rules'),
  ('pixar-collector-pack', 'Pixar Gingerbread Vol.1 Collector Pack', 20, '9085', 'component', 'Chance Pack', 3, 1, 'https://disneypinnacle.com/blog/disney-pinnacle-holiday-2026-official-rules'),
  ('pixar-collector-pack', 'Pixar Gingerbread Vol.1 Collector Pack', 20, '9079', 'component', 'Topper Pack', 1, 2, 'https://disneypinnacle.com/blog/disney-pinnacle-holiday-2026-official-rules'),
  ('pixar-collector-pack', 'Pixar Gingerbread Vol.1 Collector Pack', 20, '9066', 'container', NULL, 1, 90, 'https://disneypinnacle.com/blog/disney-pinnacle-holiday-2026-official-rules'),
  ('pixar-collector-pack', 'Pixar Gingerbread Vol.1 Collector Pack', 20, '9084', 'container', NULL, 1, 90, 'https://disneypinnacle.com/blog/disney-pinnacle-holiday-2026-official-rules'),
  ('pixar-collector-box', 'Pixar Gingerbread Vol.1 Collector Box', 500, '9085', 'component', 'Chance Pack', 30, 1, 'https://disneypinnacle.com/blog/disney-pinnacle-holiday-2026-official-rules'),
  ('pixar-collector-box', 'Pixar Gingerbread Vol.1 Collector Box', 500, '9079', 'component', 'Topper Pack', 10, 2, 'https://disneypinnacle.com/blog/disney-pinnacle-holiday-2026-official-rules'),
  ('pixar-collector-box', 'Pixar Gingerbread Vol.1 Collector Box', 500, '9077', 'component', 'Box Pack', 2, 3, 'https://disneypinnacle.com/blog/disney-pinnacle-holiday-2026-official-rules'),
  ('pixar-collector-box', 'Pixar Gingerbread Vol.1 Collector Box', 500, '9083', 'component', 'Box Topper Pack', 1, 4, 'https://disneypinnacle.com/blog/disney-pinnacle-holiday-2026-official-rules'),
  ('pixar-collector-box', 'Pixar Gingerbread Vol.1 Collector Box', 500, '9067', 'container', NULL, 1, 90, 'https://disneypinnacle.com/blog/disney-pinnacle-holiday-2026-official-rules'),
  ('pixar-collector-box', 'Pixar Gingerbread Vol.1 Collector Box', 500, '9076', 'container', NULL, 1, 90, 'https://disneypinnacle.com/blog/disney-pinnacle-holiday-2026-official-rules'),
  ('muppets-collector-pack', 'The Muppets Vol.1 Collector Pack', 20, '9086', 'component', 'Chance Pack', 3, 1, 'https://disneypinnacle.com/blog/disney-pinnacle-holiday-2026-official-rules'),
  ('muppets-collector-pack', 'The Muppets Vol.1 Collector Pack', 20, '9093', 'component', 'Topper Pack', 1, 2, 'https://disneypinnacle.com/blog/disney-pinnacle-holiday-2026-official-rules'),
  ('muppets-collector-pack', 'The Muppets Vol.1 Collector Pack', 20, '9089', 'container', NULL, 1, 90, 'https://disneypinnacle.com/blog/disney-pinnacle-holiday-2026-official-rules'),
  ('muppets-collector-box', 'The Muppets Vol.1 Collector Box', 500, '9086', 'component', 'Chance Pack', 30, 1, 'https://disneypinnacle.com/blog/disney-pinnacle-holiday-2026-official-rules'),
  ('muppets-collector-box', 'The Muppets Vol.1 Collector Box', 500, '9093', 'component', 'Topper Pack', 10, 2, 'https://disneypinnacle.com/blog/disney-pinnacle-holiday-2026-official-rules'),
  ('muppets-collector-box', 'The Muppets Vol.1 Collector Box', 500, '9090', 'component', 'Box Pack', 2, 3, 'https://disneypinnacle.com/blog/disney-pinnacle-holiday-2026-official-rules'),
  ('muppets-collector-box', 'The Muppets Vol.1 Collector Box', 500, '9092', 'component', 'Box Topper Pack', 1, 4, 'https://disneypinnacle.com/blog/disney-pinnacle-holiday-2026-official-rules'),
  ('muppets-collector-box', 'The Muppets Vol.1 Collector Box', 500, '9087', 'container', NULL, 1, 90, 'https://disneypinnacle.com/blog/disney-pinnacle-holiday-2026-official-rules')
ON CONFLICT (bundle_key, dist_id) DO NOTHING;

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

REVOKE ALL ON FUNCTION public.get_pinnacle_pack_reality(timestamptz, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_pinnacle_pack_reality(timestamptz, integer) TO postgres, service_role;
