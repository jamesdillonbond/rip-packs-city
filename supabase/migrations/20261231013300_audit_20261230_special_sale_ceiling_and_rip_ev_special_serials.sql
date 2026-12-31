-- 2026-12-30: two changes to what a thin-market price and a Rip EV count.
--
-- 1. A newer special-serial sale BELOW a STALE or ASK_ONLY price caps it (NBA Top Shot, NFL All Day).
--    Joe Montana Marquee /10 read $9,999 while its last mint sold for $1,312 on 12-05. Backtest, each price against the
--    next ordinary sale after a special sold for less: <= 50 copies, ordinary sale 60+ days old, All Day n 42 (39 closer,
--    3 further, WAPE 3.15 -> 2.07), Top Shot n 52 (38 / 14, 0.93 -> 0.56); against the PUBLISHED ask-only price, Top Shot
--    n 43 (39 / 4), All Day n 7 (7 / 0); over 50 copies, Top Shot n 90 (64 / 26, 0.78 -> 0.41), All Day n 15 (12 / 3,
--    3.74 -> 0.84). STALE alone is thin (n 9: 7 / 2). LOW and MEDIUM prices are sale-based and stay out of scope.
--    Fires after both last-sale caps and before the offer floors (triggers run in name order).
-- 2. Rip EV adds the #1s, jersey matches and last mints still in the packs, from pack_special_serials_left
--    (premium_usd / copies_priced x Moments per pack). Buyers paid a median 1.07-1.95x that model on Top Shot.
--
-- anon-exec: revoked (fmv_snapshots_cap_thin_to_newest_special_sale) — a trigger function.
-- anon-exec: unchanged (refresh_atlas_pack_ev, refresh_allday_pack_copies_left_ev) — CREATE OR REPLACE of existing fns; ACL preserved.
--
-- Revert: DROP TRIGGER fmv_snapshots_cap_thin_to_newest_sale_trg ON fmv_snapshots; restore prices from
-- audit_20261230_special_sale_cap_backup; re-run the two function bodies from 20261020060107 and 20261230154229.

SET LOCAL lock_timeout = '8s';

DO $pre$
BEGIN
  IF (SELECT md5(prosrc) FROM pg_proc WHERE oid = 'public.refresh_atlas_pack_ev()'::regprocedure) <> 'b12d5c300625d0753d4994b4daafebd7'
     OR (SELECT md5(prosrc) FROM pg_proc WHERE oid = 'public.refresh_allday_pack_copies_left_ev()'::regprocedure) <> '58b59ef6864bfa41d02ae1b640204ae3' THEN
    RAISE EXCEPTION 'a pack EV function changed since this was written; re-read it first';
  END IF;
END
$pre$;

CREATE OR REPLACE FUNCTION public.fmv_snapshots_cap_thin_to_newest_special_sale()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  c_topshot constant uuid := '95f28a17-224a-4025-96ad-adf8a4c63bfd';
  c_allday  constant uuid := 'dee28451-5d62-409e-a1ad-a83f763ac070';
  v_circ integer;
  v_jersey integer;
  v_price numeric;
  v_serial integer;
  v_sold timestamptz;
  v_suffix text;
BEGIN
  -- The two last-sale caps skip a SPECIAL serial's sale (#1, jersey match, last mint; serial 25 and under on an edition
  -- over 50 copies) because it can run ABOVE an ordinary copy. When it sold BELOW the price it is still a ceiling: a
  -- special serial is worth at least an ordinary copy. Acts only when that sale is the edition's NEWEST market sale.
  IF NEW.collection_id IN (c_topshot, c_allday)
     AND NEW.confidence IN ('STALE', 'ASK_ONLY')
     AND NEW.fmv_usd > 0
     AND NEW.edition_id IS NOT NULL
  THEN
    SELECT e.circulation_count, NULLIF(e.jersey_number, 0) INTO v_circ, v_jersey
      FROM public.editions e WHERE e.id = NEW.edition_id;
    SELECT y.price_usd, y.serial_number, y.sold_at INTO v_price, v_serial, v_sold
      FROM public.sales_market y
     WHERE y.edition_id = NEW.edition_id AND y.price_usd > 0
     ORDER BY y.sold_at DESC
     LIMIT 1;
    -- A 1-of-1 is left alone: it has no ordinary copy to compare with.
    IF v_price < NEW.fmv_usd AND v_serial IS NOT NULL AND v_circ > 1
       AND ((v_circ <= 50 AND (v_serial = 1 OR v_serial = v_circ OR v_serial IS NOT DISTINCT FROM v_jersey))
            OR (v_circ > 50 AND v_serial <= 25))
    THEN
      v_suffix := CASE WHEN NEW.confidence = 'STALE' THEN '_stalecap'
                       WHEN v_sold > now() - interval '180 days' THEN '_salescap'
                       ELSE '_histcap' END;
      NEW.fmv_usd := round(v_price, 2);
      IF right(COALESCE(NEW.algo_version, ''), length(v_suffix)) <> v_suffix THEN
        NEW.algo_version := COALESCE(NEW.algo_version, '') || v_suffix;
      END IF;
    END IF;
  END IF;
  RETURN NEW;
END;
$function$;
REVOKE ALL ON FUNCTION public.fmv_snapshots_cap_thin_to_newest_special_sale() FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.refresh_atlas_pack_ev()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
 SET statement_timeout TO '120s'
AS $function$
DECLARE
  v_cid uuid := '95f28a17-224a-4025-96ad-adf8a4c63bfd';
  r record;
  ev jsonb;
  v_gross numeric;
  v_typical numeric;
  v_written int := 0;
  v_keyed_by_dist int := 0;
  v_with_specials int := 0;
  v_now timestamptz := now();
BEGIN
  -- 2026-10-10 (#188): a dist with no Dapper listing uuid is keyed by its dist_id, the key
  -- live-pack-listings already falls back to (so pack_ask_state carries the same one).
  -- The 48 Atlas dists from 8734 on are absent from Dapper's distribution index altogether
  -- (searchDistributions byIDs: 0 of 48), so no uuid will ever arrive for them; skipping
  -- them left every PDS-era drop (Run It Back: Origins, WNBA Rookie Revelation) with no EV.

  FOR r IN
    SELECT DISTINCT p.dist_id,
           COALESCE(pd.metadata->>'uuid', p.dist_id) AS listing_uuid,
           (pd.metadata->>'uuid' IS NULL) AS keyed_by_dist,
           COALESCE(pd.title, pd.metadata->>'name') AS title,
           GREATEST(COALESCE((pd.metadata->>'number_of_pack_slots')::int, 1), 1) AS slots,
           pas.lowest_ask,
           -- 2026-12-30: what the #1s, jersey matches and last mints still in the packs add per Moment pulled, over an
           -- ordinary copy (pack_special_serials_left). 0 when the drop's flags were never read or are over 7 days old.
           COALESCE(sp.premium_usd / NULLIF(sp.copies_priced, 0), 0) AS special_per_moment,
           -- 2026-10-19: a dist with no minted count was never read -- its counters are column defaults (0 of 1,093 carry a non-zero one), so withhold them
           CASE WHEN COALESCE(pd.total_minted, 0) > 0 THEN pd.total_sealed END AS total_sealed,
           CASE WHEN COALESCE(pd.total_minted, 0) > 0 THEN pd.depletion_pct END AS depletion_pct
    FROM pack_drop_pool p
    JOIN pack_distributions pd ON pd.collection_id = v_cid AND pd.dist_id = p.dist_id
    LEFT JOIN pack_ask_state pas ON pas.collection_slug = 'nba-top-shot' AND pas.dist_id = p.dist_id
                                 AND pas.is_listed IS TRUE AND pas.lowest_ask > 0
    LEFT JOIN pack_special_serials_left sp ON sp.collection_id = v_cid AND sp.dist_id = p.dist_id
                                          AND sp.read_at > now() - interval '7 days'
    WHERE p.collection_id = v_cid AND p.pool_source = 'atlas'
  LOOP
    ev := public.compute_pack_ev_per_edition_weighted(v_cid, r.dist_id, COALESCE(r.lowest_ask, 0), r.slots);
    IF (ev->>'ok')::boolean IS NOT TRUE THEN
      INSERT INTO pack_ev_history (pack_listing_id, collection_id, dist_id, pack_name, pack_price,
        primary_price, secondary_ask, price_source, primary_available, secondary_available,
        gross_ev, typical_ev, pack_ev, is_positive_ev, value_ratio, fmv_coverage_pct, edition_count, total_unopened, depletion_pct, snapshotted_at)
      VALUES (r.listing_uuid, v_cid, r.dist_id, r.title, COALESCE(r.lowest_ask,0),
        NULL, r.lowest_ask, CASE WHEN r.lowest_ask > 0 THEN 'secondary' ELSE 'none' END,
        false, r.lowest_ask > 0, 0, NULL, 0, false, NULL, NULL, 0, 0, 100, v_now);
      v_written := v_written + 1;
      IF r.keyed_by_dist THEN v_keyed_by_dist := v_keyed_by_dist + 1; END IF;
      CONTINUE;
    END IF;
    v_gross := round((ev->>'gross_ev')::numeric + r.special_per_moment * r.slots, 2);
    IF r.special_per_moment > 0 THEN v_with_specials := v_with_specials + 1; END IF;
    v_typical := (ev->>'typical_pull_ev')::numeric;
    INSERT INTO pack_ev_history (pack_listing_id, collection_id, dist_id, pack_name, pack_price,
      primary_price, secondary_ask, price_source, primary_available, secondary_available,
      gross_ev, typical_ev, pack_ev, is_positive_ev, value_ratio, fmv_coverage_pct, edition_count, total_unopened, depletion_pct, snapshotted_at)
    VALUES (
      r.listing_uuid, v_cid, r.dist_id, r.title, COALESCE(r.lowest_ask, 0),
      NULL, r.lowest_ask, CASE WHEN r.lowest_ask > 0 THEN 'secondary' ELSE 'none' END,
      false, r.lowest_ask > 0,
      v_gross, v_typical,
      -- clamped to the column's sane range (as compute_pack_ev_per_edition_weighted clamps
      -- its own): a troll ask ($1,000,000 on two live dists) is otherwise a CHECK violation
      -- that aborts the whole sweep. The flag is computed from the unclamped margin.
      GREATEST(LEAST(round(v_gross - COALESCE(r.lowest_ask, 0), 2), 1000000), -10000),
      -- no ask -> FALSE, never NULL: the live column is NOT NULL (a NULL aborted the sweep)
      COALESCE(r.lowest_ask > 0 AND (v_gross - r.lowest_ask) > 0, false),
      CASE WHEN r.lowest_ask > 0 THEN round(v_gross / r.lowest_ask, 3) ELSE NULL END,
      (ev->>'fmv_coverage_pct')::smallint, LEAST((ev->>'edition_count')::int, 32767), r.total_sealed, r.depletion_pct, v_now);
    v_written := v_written + 1;
    IF r.keyed_by_dist THEN v_keyed_by_dist := v_keyed_by_dist + 1; END IF;
  END LOOP;

  PERFORM public.log_pipeline_run('topshot-atlas-pack-ev', v_now, v_written, v_written, 0, true, NULL,
    'nba-top-shot', NULL, NULL, jsonb_build_object('rows', v_written, 'keyed_by_dist_id', v_keyed_by_dist, 'with_special_serials', v_with_specials));
  RETURN jsonb_build_object('ok', true, 'written', v_written, 'keyed_by_dist_id', v_keyed_by_dist, 'finished_at', now());
EXCEPTION WHEN query_canceled OR OTHERS THEN
  -- a failed sweep LOGS (it used to return silently, leaving no pipeline_runs row); the
  -- rows it wrote roll back with it, so rows_written is 0
  PERFORM public.log_pipeline_run('topshot-atlas-pack-ev', v_now, v_written, 0, 0, false, left(SQLERRM, 300),
    'nba-top-shot', NULL, NULL, jsonb_build_object('rows', 0, 'reached', v_written));
  RETURN jsonb_build_object('ok', false, 'error', SQLERRM, 'written', 0);
END;
$function$;

CREATE OR REPLACE FUNCTION public.refresh_allday_pack_copies_left_ev()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_cid constant uuid := 'dee28451-5d62-409e-a1ad-a83f763ac070';
  v_started timestamptz := clock_timestamp();
  v_pools int;
  v_priced int;
  v_written int;
  v_retired int;
  v_extra jsonb;
BEGIN
  -- Mean value of a copy still in an unopened pack x Moments per pack. An edition with no price is left out of the mean
  -- (as in compute_pack_ev_per_edition_weighted) and shows up in priced_share_pct instead. A pool the walk has not
  -- re-read for 7 days is not "what is left" any more, so its row is retired and the circulation estimate returns.
  CREATE TEMP TABLE _cl ON COMMIT DROP AS
  SELECT p.dist_id,
         -- 2026-12-30: plus what the #1s, jersey matches and last mints still in the packs are worth over an ordinary copy
         round((sum(p.drop_weight * f.fmv_usd) / NULLIF(sum(p.drop_weight) FILTER (WHERE f.fmv_usd IS NOT NULL), 0)
                + COALESCE(max(sp.premium_usd / NULLIF(sp.copies_priced, 0)), 0)) * max(s.slots), 2) AS gross_ev,
         count(*)::int AS pool_editions,
         count(f.fmv_usd)::int AS priced_editions,
         round(100 * COALESCE(sum(p.drop_weight) FILTER (WHERE f.fmv_usd IS NOT NULL), 0) / sum(p.drop_weight), 1) AS priced_share_pct,
         round(100 * COALESCE(sum(p.drop_weight * f.fmv_usd) FILTER (WHERE f.confidence::text IN ('STALE', 'NO_DATA')), 0)
               / NULLIF(sum(p.drop_weight * f.fmv_usd), 0), 1) AS stale_value_share_pct,
         max(p.last_refreshed_at) AS pool_read_at
    FROM pack_drop_pool p
    JOIN allday_pack_supply s ON s.dist_id = p.dist_id AND s.slots > 0
    LEFT JOIN pack_special_serials_left sp ON sp.collection_id = v_cid AND sp.dist_id = p.dist_id
                                          AND sp.read_at > now() - interval '7 days'
    LEFT JOIN edition_fmv_current f ON f.edition_id = p.edition_id AND f.collection_id = p.collection_id
   WHERE p.collection_id = v_cid AND p.pool_source = 'atlas_remaining' AND p.drop_weight > 0
     AND p.last_refreshed_at > now() - interval '7 days'
   GROUP BY p.dist_id;
  SELECT count(*), count(gross_ev) INTO v_pools, v_priced FROM _cl;

  INSERT INTO allday_pack_copies_left_ev AS t
         (dist_id, gross_ev, pool_editions, priced_editions, priced_share_pct, stale_value_share_pct, pool_read_at, updated_at)
  SELECT dist_id, gross_ev, pool_editions, priced_editions, priced_share_pct, stale_value_share_pct, pool_read_at, now()
    FROM _cl WHERE gross_ev IS NOT NULL
  ON CONFLICT (dist_id) DO UPDATE
     SET gross_ev = EXCLUDED.gross_ev, pool_editions = EXCLUDED.pool_editions, priced_editions = EXCLUDED.priced_editions,
         priced_share_pct = EXCLUDED.priced_share_pct, stale_value_share_pct = EXCLUDED.stale_value_share_pct,
         pool_read_at = EXCLUDED.pool_read_at, updated_at = now()
   WHERE (t.gross_ev, t.pool_editions, t.priced_editions, t.priced_share_pct, t.stale_value_share_pct, t.pool_read_at)
         IS DISTINCT FROM
         (EXCLUDED.gross_ev, EXCLUDED.pool_editions, EXCLUDED.priced_editions, EXCLUDED.priced_share_pct,
          EXCLUDED.stale_value_share_pct, EXCLUDED.pool_read_at);
  GET DIAGNOSTICS v_written = ROW_COUNT;

  DELETE FROM allday_pack_copies_left_ev t
   WHERE NOT EXISTS (SELECT 1 FROM _cl c WHERE c.dist_id = t.dist_id AND c.gross_ev IS NOT NULL);
  GET DIAGNOSTICS v_retired = ROW_COUNT;
  DROP TABLE _cl;

  v_extra := jsonb_build_object('pools', v_pools, 'priced', v_priced, 'written', v_written, 'retired', v_retired,
                                'ms', round(extract(epoch FROM clock_timestamp() - v_started) * 1000));
  PERFORM public.log_pipeline_run('allday-pack-copies-left-ev', v_started, v_pools, v_written, v_pools - v_priced, true, NULL,
                                  'nfl-all-day', NULL, NULL, v_extra);
  RETURN v_extra;
END;
$function$;

-- One-time: the rows already published above such a sale. An open Top Shot offer under 3x the sale still floors the price
-- (All Day's own UPDATE trigger does that). Backed up, logged, and pushed to wallet holdings, which an in-place edit of a
-- snapshot does not reach by itself.
CREATE TABLE IF NOT EXISTS public.audit_20261230_special_sale_cap_backup (
  edition_id uuid PRIMARY KEY,
  collection_id uuid NOT NULL,
  external_id text NOT NULL,
  snapshot_id uuid NOT NULL,
  computed_at timestamptz NOT NULL,
  confidence text NOT NULL,
  old_fmv_usd numeric NOT NULL,
  new_fmv_usd numeric NOT NULL,
  old_algo_version text,
  sale_serial integer NOT NULL,
  sold_at timestamptz NOT NULL,
  capped_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.audit_20261230_special_sale_cap_backup ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.audit_20261230_special_sale_cap_backup FROM PUBLIC, anon, authenticated;

WITH cur AS MATERIALIZED (
  SELECT c.edition_id, c.collection_id, e.external_id, e.circulation_count AS circ, NULLIF(e.jersey_number, 0)::int AS jersey
    FROM public.edition_fmv_current c
    JOIN public.editions e ON e.id = c.edition_id
   WHERE c.collection_id IN ('95f28a17-224a-4025-96ad-adf8a4c63bfd', 'dee28451-5d62-409e-a1ad-a83f763ac070')
     AND c.confidence IN ('STALE', 'ASK_ONLY') AND c.fmv_usd > 0 AND e.circulation_count > 1
), sale AS MATERIALIZED (
  SELECT cur.*, s.price_usd, s.serial_number, s.sold_at
    FROM cur CROSS JOIN LATERAL (
      SELECT y.price_usd, y.serial_number, y.sold_at FROM public.sales_market y
       WHERE y.edition_id = cur.edition_id AND y.price_usd > 0
       ORDER BY y.sold_at DESC LIMIT 1) s
   WHERE CASE WHEN cur.circ <= 50 THEN s.serial_number = 1 OR s.serial_number = cur.circ OR s.serial_number = cur.jersey
              ELSE s.serial_number <= 25 END
), snap AS MATERIALIZED (
  SELECT sale.*, f.id, f.computed_at, f.confidence::text AS confidence, f.fmv_usd, f.algo_version,
         (SELECT max(o.offer_amount_usd) FROM public.offers o
           WHERE o.collection_id = '95f28a17-224a-4025-96ad-adf8a4c63bfd' AND o.edition_id = sale.edition_id
             AND o.collection_id = sale.collection_id AND o.status = 'open' AND o.offer_type = 'edition'
             AND (o.expires_at IS NULL OR o.expires_at > now())) AS bid
    FROM sale CROSS JOIN LATERAL (
      SELECT fs.id, fs.computed_at, fs.confidence, fs.fmv_usd, fs.algo_version FROM public.fmv_snapshots fs
       WHERE fs.edition_id = sale.edition_id AND fs.collection_id = sale.collection_id
       ORDER BY fs.computed_at DESC LIMIT 1) f
   WHERE f.confidence IN ('STALE', 'ASK_ONLY') AND f.fmv_usd > sale.price_usd
), priced AS (
  SELECT snap.*, round(CASE WHEN bid > price_usd AND bid <= 3 * price_usd THEN LEAST(bid, fmv_usd) ELSE price_usd END, 2) AS new_fmv FROM snap
)
INSERT INTO public.audit_20261230_special_sale_cap_backup
       (edition_id, collection_id, external_id, snapshot_id, computed_at, confidence, old_fmv_usd, new_fmv_usd, old_algo_version, sale_serial, sold_at)
SELECT edition_id, collection_id, external_id, id, computed_at, confidence, fmv_usd, new_fmv, algo_version, serial_number, sold_at
  FROM priced WHERE new_fmv < fmv_usd
ON CONFLICT (edition_id) DO NOTHING;

UPDATE public.fmv_snapshots fs
   SET fmv_usd = b.new_fmv_usd,
       algo_version = COALESCE(fs.algo_version, '') || CASE WHEN right(COALESCE(fs.algo_version, ''), length(x.suffix)) = x.suffix THEN '' ELSE x.suffix END
  FROM public.audit_20261230_special_sale_cap_backup b
 CROSS JOIN LATERAL (SELECT CASE WHEN b.confidence = 'STALE' THEN '_stalecap'
                                 WHEN b.sold_at > now() - interval '180 days' THEN '_salescap' ELSE '_histcap' END AS suffix) x
 WHERE fs.id = b.snapshot_id AND fs.computed_at = b.computed_at AND fs.collection_id = b.collection_id AND fs.fmv_usd = b.old_fmv_usd;

-- what the row now holds (the All Day offer floor can settle above the sale)
UPDATE public.audit_20261230_special_sale_cap_backup b
   SET new_fmv_usd = fs.fmv_usd
  FROM public.fmv_snapshots fs
 WHERE fs.id = b.snapshot_id AND fs.computed_at = b.computed_at AND fs.collection_id = b.collection_id AND fs.fmv_usd <> b.new_fmv_usd;

UPDATE public.edition_fmv_current c
   SET fmv_usd = b.new_fmv_usd, refreshed_at = now()
  FROM public.audit_20261230_special_sale_cap_backup b
 WHERE c.edition_id = b.edition_id AND c.confidence::text = b.confidence AND c.computed_at <= b.computed_at;

INSERT INTO public.fmv_restatements (source, collection_slug, ext_id, old_fmv_usd, new_fmv_usd, restated_at)
SELECT 'audit_20261230_special_sale_cap', c.slug, b.external_id, b.old_fmv_usd, b.new_fmv_usd, now()
  FROM public.audit_20261230_special_sale_cap_backup b
  JOIN public.collections c ON c.id = b.collection_id
 WHERE b.new_fmv_usd <> b.old_fmv_usd
ON CONFLICT (source, collection_slug, ext_id) DO NOTHING;

UPDATE public.wallet_moments_cache w
   SET fmv_usd = b.new_fmv_usd, fmv_confidence = fs.confidence
  FROM public.audit_20261230_special_sale_cap_backup b
  JOIN public.fmv_snapshots fs ON fs.id = b.snapshot_id AND fs.computed_at = b.computed_at AND fs.collection_id = b.collection_id
 WHERE w.collection_id = b.collection_id AND w.edition_key = b.external_id
   AND w.fmv_usd IS DISTINCT FROM b.new_fmv_usd;

INSERT INTO public.rwfc_applied (edition_id, fmv_usd, confidence, applied_at)
SELECT b.edition_id, fs.fmv_usd, fs.confidence, now()
  FROM public.audit_20261230_special_sale_cap_backup b
  JOIN public.fmv_snapshots fs ON fs.id = b.snapshot_id AND fs.computed_at = b.computed_at AND fs.collection_id = b.collection_id
ON CONFLICT (edition_id) DO UPDATE SET fmv_usd = EXCLUDED.fmv_usd, confidence = EXCLUDED.confidence, applied_at = EXCLUDED.applied_at;

DO $post$
DECLARE n int;
BEGIN
  SELECT count(*) INTO n FROM public.audit_20261230_special_sale_cap_backup;
  IF n < 60 OR n > 260 THEN
    RAISE EXCEPTION 'special-sale cap bound % rows; expected about 150 (measured 2026-12-30)', n;
  END IF;
END
$post$;

-- Last, so its lock on fmv_snapshots is held for milliseconds.
SET LOCAL lock_timeout = '3s';
CREATE TRIGGER fmv_snapshots_cap_thin_to_newest_sale_trg
  BEFORE INSERT ON public.fmv_snapshots
  FOR EACH ROW EXECUTE FUNCTION public.fmv_snapshots_cap_thin_to_newest_special_sale();
