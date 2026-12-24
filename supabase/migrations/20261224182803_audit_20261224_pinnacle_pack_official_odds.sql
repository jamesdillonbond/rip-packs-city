-- audit_20261224: odds Disney Pinnacle published for its one-pin packs (2026-12-24).
--
-- WHY. Two Holiday 2026 Daily Chance Packs ($5, on sale from 12-29) read "Actual EV $10.80" and "$7.31". The EV weighted
-- each pin by its mint count; the same pins are also sold in capsules, in other proportions, and the official rules
-- (section 4d) say what the packs hold: 23 Digital Displays in 700. By the published odds: $8.06 and $5.72, same prices.
-- WHAT. One table, 36 rows: Daily Chance Pack (700), Chance Pack (654) and Topper Pack (218) of each of three drops.
-- READER. Edge function compute-pinnacle-pack-ev v4. Inert until that is deployed.
-- REVERT: redeploy v3 of the function, then remove the table.

CREATE TABLE IF NOT EXISTS public.pinnacle_pack_official_odds (
  dist_id      text NOT NULL,
  edition_type text NOT NULL,
  variant      text NOT NULL,
  packs        integer NOT NULL CHECK (packs > 0),
  source_url   text NOT NULL,
  PRIMARY KEY (dist_id, edition_type, variant)
);
ALTER TABLE public.pinnacle_pack_official_odds ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.pinnacle_pack_official_odds FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.pinnacle_pack_official_odds TO service_role;
COMMENT ON TABLE public.pinnacle_pack_official_odds IS
  'Odds Disney Pinnacle itself published for a one-pin pack (2026-12-24): of all packs in the distribution, how many hold a pin of this edition type and finish. Read by the edge function compute-pinnacle-pack-ev, which weights the pack EV by them instead of by mint counts. Only copy numbers from official rules; every group of the pool must be listed or the pack gets no EV.';

INSERT INTO public.pinnacle_pack_official_odds (dist_id, edition_type, variant, packs, source_url)
SELECT d, o.edition_type, o.variant, o.packs, 'https://disneypinnacle.com/blog/disney-pinnacle-holiday-2026-official-rules'
  FROM (VALUES ('daily', ARRAY['9071','9065','9091']), ('chance', ARRAY['9080','9085','9086']), ('topper', ARRAY['9078','9079','9093'])) p(kind, dists)
  CROSS JOIN LATERAL unnest(p.dists) d
  JOIN (VALUES
    ('daily',  'Limited Edition', 'Standard', 21), ('daily', 'Limited Release', 'Standard', 397), ('daily', 'Limited Release', 'Silver Sparkle', 160),
    ('daily',  'Limited Release', 'Golden', 99),   ('daily', 'Limited Release', 'Digital Display', 23),
    ('chance', 'Limited Edition', 'Standard', 20), ('chance', 'Limited Release', 'Standard', 371), ('chance', 'Limited Release', 'Silver Sparkle', 150),
    ('chance', 'Limited Release', 'Golden', 91),   ('chance', 'Limited Release', 'Digital Display', 22),
    ('topper', 'Limited Release', 'Radiant Glass', 210), ('topper', 'Limited Release', 'Holographic Titanium', 8)
  ) o(kind, edition_type, variant, packs) ON o.kind = p.kind
ON CONFLICT (dist_id, edition_type, variant) DO NOTHING;
