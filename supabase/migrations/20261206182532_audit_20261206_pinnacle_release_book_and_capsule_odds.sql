-- audit_20261206: Disney Pinnacle's OFFICIAL RELEASE BOOK and MYSTERY-CAPSULE ODDS (2026-12-06, Cowork cloud;
-- Trevor: "Do a full audit and QA on everything related to Pinnacle … look for new features … new ideas that make
-- sense for what's going on").
--
-- WHY. disneypinnacle.com/releases embeds the issuer's release book: price, purchase window, units sold, the
-- PackNFT distributions a release sells and, for a mystery-capsule release, the odds of every pin a capsule can
-- reveal (a weight per edition). RPC had no odds for any Pinnacle product and no price or close for a capsule sale
-- (the drops calendar took them from hand-entered corrections). Winnie the Pooh Gingerbread Vol.1 is on sale
-- 12/1 → 1/5 at $4.99 with 60 pins; its stated odds by finish (58.50 / 23.58 / 14.57 / 3.34 %) agree with the
-- 24,123 pins minted so far (57.28 / 24.46 / 14.34 / 3.91 %), so the weights are per-capsule chances.
--
-- WHAT.
--   pinnacle_releases                 one row per release the page has listed (kept after it leaves the page).
--   pinnacle_release_capsule_odds     the odds table of a capsule release: (release, edition) → weight.
--   pinnacle_release_purchase_counts  units sold as the issuer counts them, change-only (sell-through over time).
--   ingest_pinnacle_releases(jsonb)   the writer, called by /api/cron/pinnacle-releases with the parsed page
--                                     (lib/pinnacle/releases-page.ts). One transaction. Odds are WRITTEN first and
--                                     only then are a release's rows the page no longer lists removed, and only
--                                     for a release offered WITH its capsuleEditions key — a read that carries no
--                                     odds for a release can never empty that release's table. An empty offer raises.
--   get_pinnacle_capsule_ev(text)     the reader: per capsule release, each pin's chance, the average capsule's
--                                     value at RPC's per-pin FMV, the share of capsules worth at least the price,
--                                     and per finish the chance and the cost to buy one of every design. The
--                                     value figures are NULL unless pins carrying >= 98 % of the chance are priced
--                                     (an unpriced pin is unknown, not $0); the cost follows the checklist rule
--                                     (live ask within 3x FMV, else FMV, no FMV → counted unpriced). No FMV
--                                     confidence is returned (internal only).
--
-- All three tables: RLS on, no anon / authenticated grants (server reads only, through the service role).
-- anon-exec: revoked (ingest_pinnacle_releases) — new SECURITY DEFINER writer; REVOKE FROM PUBLIC, anon, authenticated; GRANT to postgres, service_role.
-- anon-exec: revoked (get_pinnacle_capsule_ev) — new SECURITY DEFINER reader served by server routes only; REVOKE FROM PUBLIC, anon, authenticated; GRANT to postgres, service_role.
--
-- REVERT: DROP FUNCTION public.get_pinnacle_capsule_ev(text); DROP FUNCTION public.ingest_pinnacle_releases(jsonb);
--         DROP TABLE public.pinnacle_release_purchase_counts; DROP TABLE public.pinnacle_release_capsule_odds;
--         DROP TABLE public.pinnacle_releases;   (new objects only; nothing else reads them before the code ships)

CREATE TABLE IF NOT EXISTS public.pinnacle_releases (
  release_id uuid PRIMARY KEY,
  title text NOT NULL,
  render_id text,
  set_key text,
  price_usd numeric(10,2) NOT NULL CHECK (price_usd >= 0),
  max_per_purchase integer,
  is_purchasable boolean,
  purchase_start timestamptz,
  purchase_end timestamptz,
  total_purchase_count bigint,
  max_total bigint,
  dist_ids text[] NOT NULL DEFAULT '{}',
  first_seen_at timestamptz NOT NULL DEFAULT now(),
  last_seen_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.pinnacle_releases ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.pinnacle_releases FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.pinnacle_releases TO postgres, service_role;
COMMENT ON TABLE public.pinnacle_releases IS
  'Disney Pinnacle releases as listed on disneypinnacle.com/releases (the issuer''s release book). Written by ingest_pinnacle_releases via /api/cron/pinnacle-releases. last_seen_at = the last read that listed the release, not a change stamp.';

CREATE TABLE IF NOT EXISTS public.pinnacle_release_capsule_odds (
  release_id uuid NOT NULL REFERENCES public.pinnacle_releases(release_id) ON DELETE CASCADE,
  edition_id text NOT NULL,
  odds_weight bigint NOT NULL CHECK (odds_weight > 0),
  sort_order integer,
  PRIMARY KEY (release_id, edition_id)
);
ALTER TABLE public.pinnacle_release_capsule_odds ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.pinnacle_release_capsule_odds FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.pinnacle_release_capsule_odds TO postgres, service_role;
COMMENT ON TABLE public.pinnacle_release_capsule_odds IS
  'Official mystery-capsule odds: a weight per edition (pinnacle_catalog.edition_id); a pin''s chance is its weight over the release''s total weight.';

CREATE TABLE IF NOT EXISTS public.pinnacle_release_purchase_counts (
  release_id uuid NOT NULL REFERENCES public.pinnacle_releases(release_id) ON DELETE CASCADE,
  observed_at timestamptz NOT NULL DEFAULT now(),
  total_purchase_count bigint NOT NULL,
  PRIMARY KEY (release_id, observed_at)
);
ALTER TABLE public.pinnacle_release_purchase_counts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.pinnacle_release_purchase_counts FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.pinnacle_release_purchase_counts TO postgres, service_role;
COMMENT ON TABLE public.pinnacle_release_purchase_counts IS
  'Units sold per Disney Pinnacle release as the issuer counts them, one row per CHANGE (not per read).';

CREATE OR REPLACE FUNCTION public.ingest_pinnacle_releases(p_releases jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_releases integer := 0;
  v_odds integer := 0;
  v_odds_removed integer := 0;
  v_counts integer := 0;
BEGIN
  IF p_releases IS NULL OR jsonb_typeof(p_releases) <> 'array' OR jsonb_array_length(p_releases) = 0 THEN
    RAISE EXCEPTION 'ingest_pinnacle_releases: no releases offered' USING ERRCODE = '22023';
  END IF;

  INSERT INTO pinnacle_releases AS pr (
    release_id, title, render_id, set_key, price_usd, max_per_purchase, is_purchasable,
    purchase_start, purchase_end, total_purchase_count, max_total, dist_ids, last_seen_at)
  SELECT (x->>'releaseId')::uuid, x->>'title', x->>'renderId', x->>'setKey', (x->>'priceUsd')::numeric,
         (x->>'maxPerPurchase')::integer, (x->>'isPurchasable')::boolean,
         (x->>'purchaseStart')::timestamptz, (x->>'purchaseEnd')::timestamptz,
         (x->>'totalPurchaseCount')::bigint, (x->>'maxTotal')::bigint,
         COALESCE(ARRAY(SELECT jsonb_array_elements_text(CASE WHEN jsonb_typeof(x->'distIds') = 'array' THEN x->'distIds' ELSE '[]'::jsonb END)), '{}'::text[]),
         now()
  FROM jsonb_array_elements(p_releases) x
  ON CONFLICT (release_id) DO UPDATE SET
    title = EXCLUDED.title,
    render_id = EXCLUDED.render_id,
    set_key = EXCLUDED.set_key,
    price_usd = EXCLUDED.price_usd,
    max_per_purchase = EXCLUDED.max_per_purchase,
    is_purchasable = EXCLUDED.is_purchasable,
    purchase_start = EXCLUDED.purchase_start,
    purchase_end = EXCLUDED.purchase_end,
    total_purchase_count = COALESCE(EXCLUDED.total_purchase_count, pr.total_purchase_count),
    max_total = COALESCE(EXCLUDED.max_total, pr.max_total),
    dist_ids = EXCLUDED.dist_ids,
    last_seen_at = now();
  GET DIAGNOSTICS v_releases = ROW_COUNT;

  -- Odds: write first …
  INSERT INTO pinnacle_release_capsule_odds (release_id, edition_id, odds_weight, sort_order)
  SELECT (x->>'releaseId')::uuid, c->>'editionId', (c->>'odds')::bigint, (c->>'sortOrder')::integer
  FROM jsonb_array_elements(p_releases) x
  CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(x->'capsuleEditions') = 'array' THEN x->'capsuleEditions' ELSE '[]'::jsonb END) c
  ON CONFLICT (release_id, edition_id) DO UPDATE SET
    odds_weight = EXCLUDED.odds_weight,
    sort_order = EXCLUDED.sort_order;
  GET DIAGNOSTICS v_odds = ROW_COUNT;

  -- … then remove only what this read no longer lists, and only for a release offered WITH a non-empty odds table.
  DELETE FROM pinnacle_release_capsule_odds o
  USING jsonb_array_elements(p_releases) x
  WHERE o.release_id = (x->>'releaseId')::uuid
    AND jsonb_typeof(x->'capsuleEditions') = 'array'
    AND jsonb_array_length(x->'capsuleEditions') > 0
    AND NOT EXISTS (
      SELECT 1 FROM jsonb_array_elements(x->'capsuleEditions') c WHERE c->>'editionId' = o.edition_id);
  GET DIAGNOSTICS v_odds_removed = ROW_COUNT;

  INSERT INTO pinnacle_release_purchase_counts (release_id, observed_at, total_purchase_count)
  SELECT n.rid, clock_timestamp(), n.cnt
  FROM (SELECT (x->>'releaseId')::uuid AS rid, (x->>'totalPurchaseCount')::bigint AS cnt
        FROM jsonb_array_elements(p_releases) x) n
  WHERE n.cnt IS NOT NULL
    AND n.cnt IS DISTINCT FROM (
      SELECT p.total_purchase_count FROM pinnacle_release_purchase_counts p
      WHERE p.release_id = n.rid ORDER BY p.observed_at DESC LIMIT 1);
  GET DIAGNOSTICS v_counts = ROW_COUNT;

  RETURN jsonb_build_object(
    'releases', v_releases, 'odds_rows', v_odds, 'odds_removed', v_odds_removed, 'purchase_counts', v_counts);
END;
$function$;

REVOKE EXECUTE ON FUNCTION public.ingest_pinnacle_releases(jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ingest_pinnacle_releases(jsonb) TO postgres, service_role;

CREATE OR REPLACE FUNCTION public.get_pinnacle_capsule_ev(p_set_name text DEFAULT NULL)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
  WITH o AS (
    SELECT r.release_id, r.title, r.set_key, r.price_usd, r.purchase_start, r.purchase_end, r.is_purchasable,
           r.total_purchase_count, r.last_seen_at,
           co.edition_id, co.sort_order,
           co.odds_weight::numeric / sum(co.odds_weight) OVER (PARTITION BY r.release_id) AS p,
           c.render_id, c.character_name, c.variant, c.set_name, c.fmv_usd,
           -- the checklist rule: a live ask within 3x FMV, else FMV; no FMV → unpriced
           CASE WHEN c.fmv_usd IS NULL THEN NULL
                WHEN c.floor_ask IS NOT NULL AND c.floor_ask <= 3 * c.fmv_usd THEN c.floor_ask
                ELSE c.fmv_usd END AS buy_usd,
           (c.fmv_usd IS NOT NULL AND c.floor_ask IS NOT NULL AND c.floor_ask <= 3 * c.fmv_usd) AS buy_at_ask
    FROM pinnacle_releases r
    JOIN pinnacle_release_capsule_odds co ON co.release_id = r.release_id
    LEFT JOIN pinnacle_catalog c ON c.edition_id = co.edition_id
  ),
  wanted AS (
    SELECT DISTINCT release_id FROM o WHERE p_set_name IS NULL OR set_name = p_set_name
  ),
  rel AS (
    SELECT o.release_id,
           count(*) AS n_pins,
           count(o.render_id) AS n_matched,
           count(o.fmv_usd) AS n_priced,
           COALESCE(sum(o.p) FILTER (WHERE o.fmv_usd IS NOT NULL), 0) AS priced_p,
           sum(o.p * o.fmv_usd) AS ev_raw,
           COALESCE(sum(o.p) FILTER (WHERE o.fmv_usd >= o.price_usd), 0) AS ge_p
    FROM o JOIN wanted w USING (release_id)
    GROUP BY o.release_id
  ),
  fin AS (
    SELECT o.release_id, COALESCE(o.variant, 'Unknown') AS variant,
           count(*) AS n_pins,
           sum(o.p) AS p,
           avg(o.fmv_usd) AS avg_fmv,
           sum(o.buy_usd) AS cost_usd,
           count(*) FILTER (WHERE o.buy_at_ask) AS n_at_ask,
           count(*) FILTER (WHERE o.buy_usd IS NOT NULL AND NOT o.buy_at_ask) AS n_at_fmv,
           count(*) FILTER (WHERE o.buy_usd IS NULL) AS n_unpriced
    FROM o JOIN wanted w USING (release_id)
    GROUP BY o.release_id, COALESCE(o.variant, 'Unknown')
  )
  SELECT COALESCE(jsonb_agg(x.obj ORDER BY x.purchase_start DESC NULLS LAST, x.title), '[]'::jsonb)
  FROM (
    SELECT r.purchase_start, r.title,
      jsonb_build_object(
        'release_id', r.release_id,
        'title', r.title,
        'set_key', r.set_key,
        'price_usd', r.price_usd,
        'purchase_start', r.purchase_start,
        'purchase_end', r.purchase_end,
        'is_purchasable', r.is_purchasable,
        'total_purchase_count', r.total_purchase_count,
        'odds_seen_at', r.last_seen_at,
        'n_pins', rel.n_pins,
        'n_matched', rel.n_matched,
        'n_priced', rel.n_priced,
        'priced_chance_pct', round(rel.priced_p * 100, 2),
        'ev_usd', CASE WHEN rel.priced_p >= 0.98 THEN round(rel.ev_raw / rel.priced_p, 2) END,
        'pct_worth_price', CASE WHEN rel.priced_p >= 0.98 THEN round(rel.ge_p / rel.priced_p * 100, 1) END,
        'finishes', (
          SELECT jsonb_agg(jsonb_build_object(
                   'variant', f.variant,
                   'n_pins', f.n_pins,
                   'chance_pct', round(f.p * 100, 2),
                   'avg_fmv_usd', round(f.avg_fmv, 2),
                   'cost_usd', round(f.cost_usd, 2),
                   'n_at_ask', f.n_at_ask,
                   'n_at_fmv', f.n_at_fmv,
                   'n_unpriced', f.n_unpriced) ORDER BY f.p DESC, f.variant)
          FROM fin f WHERE f.release_id = r.release_id),
        'pins', (
          SELECT jsonb_agg(jsonb_build_object(
                   'edition_id', o.edition_id,
                   'render_id', o.render_id,
                   'name', o.character_name,
                   'variant', o.variant,
                   'chance_pct', round(o.p * 100, 3),
                   'fmv_usd', o.fmv_usd) ORDER BY o.sort_order NULLS LAST, o.edition_id)
          FROM o WHERE o.release_id = r.release_id)
      ) AS obj
    FROM pinnacle_releases r
    JOIN rel ON rel.release_id = r.release_id
  ) x;
$function$;

REVOKE EXECUTE ON FUNCTION public.get_pinnacle_capsule_ev(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_pinnacle_capsule_ev(text) TO postgres, service_role;
