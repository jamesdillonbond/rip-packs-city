-- 2026-12-28 — "new in this binder": what just arrived, and what it is worth, on the visit after it arrives.
--
-- Why (Trevor, 10:00 PM PT: "Users want to be able to rip a pack, then come to RPC to see what it's worth a minute later").
-- Measured before: a pack opening is collected every 15 min (median 8 min late), the pulled Moments wait for a wallet walk
-- (12 h), the binder's own live check is refused for 10 min after anything touched the wallet, and nothing says WHICH
-- Moments are new: the table sorts by value, so three $1 pulls land deep in the list.
--
-- 1. binder_check() — the ids the chain lists now against the ids the binder shows. Reads only.
-- 2. binder_arrivals + record_binder_arrivals() — written by whichever reader finds an id first (the visit's check, or any
--    wallet walk). A table, because wallet_moments_cache has no index on created_at: finding a wallet's newest rows there
--    read 31,801 blocks (5.7 s) for a 37,000-Moment wallet.
-- 3. get_binder_arrivals() — those still held, with today's FMV, for /api/wallet/arrivals.
-- Service role only. Rows older than 7 days are removed by the writer.
-- Revert: revert the route and walk commit, then DROP FUNCTION the three and DROP TABLE public.binder_arrivals.

CREATE TABLE public.binder_arrivals (
  wallet text NOT NULL,
  collection_id uuid NOT NULL,
  moment_id text NOT NULL,
  found_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (wallet, collection_id, moment_id)
);
CREATE INDEX binder_arrivals_found_at_idx ON public.binder_arrivals (found_at);
ALTER TABLE public.binder_arrivals ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.binder_arrivals FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.binder_arrivals TO service_role;
COMMENT ON TABLE public.binder_arrivals IS 'Items a chain read found in a wallet that its binder did not list yet (7 days). Service role only.';

CREATE OR REPLACE FUNCTION public.binder_check(p_wallet text, p_collection_id uuid, p_ids text[])
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public', 'pg_temp' AS $f$
  WITH held AS MATERIALIZED (SELECT DISTINCT u.id FROM unnest(p_ids) AS u(id)),
  cached AS MATERIALIZED (
    SELECT w.moment_id AS id FROM public.wallet_moments_cache w
     -- solana-lower: flow-only (every caller is a Flow walk; 20261229* follow-up adds the hex guard)
     WHERE w.wallet_address = lower(p_wallet) AND w.collection_id = p_collection_id
  ), missing AS MATERIALIZED (
    SELECT h.id FROM held h WHERE NOT EXISTS (SELECT 1 FROM cached c WHERE c.id = h.id)
  ), gone AS MATERIALIZED (
    SELECT c.id FROM cached c WHERE NOT EXISTS (SELECT 1 FROM held h WHERE h.id = c.id)
  )
  SELECT jsonb_build_object(
    'cached', (SELECT count(*) FROM cached),
    'missing_count', (SELECT count(*) FROM missing),
    'missing', coalesce((SELECT jsonb_agg(m.id) FROM (SELECT id FROM missing ORDER BY id LIMIT 300) m), '[]'::jsonb),
    -- a locked All Day Moment sits in Dapper's custody, so the wallet's own id list never shows it: not gone
    'gone_count', (SELECT count(*) FROM gone g
                    WHERE p_collection_id <> 'dee28451-5d62-409e-a1ad-a83f763ac070'
                       OR NOT EXISTS (SELECT 1 FROM public.wallet_moments_cache w
                                       -- solana-lower: flow-only (every caller is a Flow walk; 20261229* follow-up adds the hex guard)
                                       WHERE w.wallet_address = lower(p_wallet) AND w.collection_id = p_collection_id
                                         AND w.moment_id = g.id AND w.is_locked)))
$f$;

CREATE OR REPLACE FUNCTION public.record_binder_arrivals(p_wallet text, p_collection_id uuid, p_ids text[])
RETURNS integer LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path TO 'public', 'pg_temp' AS $f$
DECLARE v_n int := 0;
BEGIN
  -- "New" needs a complete list to be new against: before a wallet's first clean walk everything looks new. And over 300 at
  -- once is a catch-up import, not something somebody just opened or bought.
  IF coalesce(cardinality(p_ids), 0) = 0 OR cardinality(p_ids) > 300
     OR NOT EXISTS (SELECT 1 FROM public.wmc_clean_walks k
                     -- solana-lower: flow-only (every caller is a Flow walk; 20261229* follow-up adds the hex guard)
                     WHERE k.wallet_address = lower(p_wallet) AND k.collection_id = p_collection_id) THEN
    RETURN 0;
  END IF;
  INSERT INTO public.binder_arrivals (wallet, collection_id, moment_id)
  SELECT DISTINCT lower(p_wallet), p_collection_id, u.id FROM unnest(p_ids) AS u(id) WHERE u.id IS NOT NULL
  -- back after leaving counts as new again; the same arrival seen twice within a day does not move
  ON CONFLICT (wallet, collection_id, moment_id) DO UPDATE SET found_at = now()
    WHERE binder_arrivals.found_at < now() - interval '1 day';
  GET DIAGNOSTICS v_n = ROW_COUNT;
  DELETE FROM public.binder_arrivals WHERE found_at < now() - interval '7 days';
  RETURN v_n;
END $f$;

CREATE OR REPLACE FUNCTION public.get_binder_arrivals(p_wallet text, p_collection_id uuid, p_hours integer DEFAULT 24)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public', 'pg_temp' AS $f$
  WITH a AS MATERIALIZED (
    SELECT b.moment_id, b.found_at, w.id AS wmc_id, w.edition_key, w.render_id, w.serial_number, w.player_name,
           w.character_name, w.set_name, w.tier, w.image_url
      FROM public.binder_arrivals b
      LEFT JOIN public.wallet_moments_cache w
        ON w.wallet_address = b.wallet AND w.collection_id = b.collection_id AND w.moment_id = b.moment_id
     -- solana-lower: flow-only (every caller is a Flow walk; 20261229* follow-up adds the hex guard)
     WHERE b.wallet = lower(p_wallet) AND b.collection_id = p_collection_id
       AND b.found_at > now() - make_interval(hours => least(greatest(coalesce(p_hours, 24), 1), 168))
  ), x AS (
    SELECT a.moment_id, a.found_at, a.edition_key, a.render_id, a.serial_number,
           coalesce(pc.character_name, a.player_name, a.character_name, e.player_name, e.name) AS name,
           coalesce(pc.set_name, a.set_name, e.set_name) AS set_name,
           coalesce(pc.variant, a.tier, e.tier::text) AS tier,
           coalesce(a.image_url, e.thumbnail_url) AS image_url,
           CASE WHEN a.render_id IS NOT NULL THEN pc.fmv_usd ELSE f.fmv_usd END AS fmv_usd,
           q.buy_price AS paid_usd, q.acquisition_method AS method
      FROM a
      LEFT JOIN public.editions e ON e.external_id = a.edition_key AND e.collection_id = p_collection_id
      LEFT JOIN public.pinnacle_catalog pc ON pc.render_id = a.render_id
      LEFT JOIN LATERAL (SELECT s.fmv_usd FROM public.fmv_snapshots s
                          WHERE s.edition_id = e.id AND s.computed_at <= now() ORDER BY s.computed_at DESC LIMIT 1) f ON true
      LEFT JOIN LATERAL (SELECT m.buy_price, m.acquisition_method FROM public.moment_acquisitions m
                          -- solana-lower: flow-only (every caller is a Flow walk; 20261229* follow-up adds the hex guard)
                          WHERE m.nft_id = a.moment_id AND m.wallet = lower(p_wallet) AND m.collection_id = p_collection_id
                          ORDER BY m.created_at DESC LIMIT 1) q ON true
     WHERE a.wmc_id IS NOT NULL AND (a.edition_key IS NOT NULL OR a.render_id IS NOT NULL)
  )
  SELECT jsonb_build_object(
    'count', (SELECT count(*) FROM x),
    'total_fmv_usd', (SELECT sum(x.fmv_usd) FROM x),
    'unpriced', (SELECT count(*) FROM x WHERE x.fmv_usd IS NULL),
    -- found minutes ago and not named or not written yet: the reader asks again instead of showing a short list as whole
    'settling', (SELECT count(*) FROM a WHERE a.found_at > now() - interval '10 minutes'
                    AND (a.wmc_id IS NULL OR (a.edition_key IS NULL AND a.render_id IS NULL))),
    'items', coalesce((SELECT jsonb_agg(to_jsonb(i) ORDER BY i.fmv_usd DESC NULLS LAST, i.moment_id)
                         FROM (SELECT * FROM x ORDER BY x.fmv_usd DESC NULLS LAST, x.moment_id LIMIT 60) i), '[]'::jsonb))
$f$;

REVOKE EXECUTE ON FUNCTION public.binder_check(text, uuid, text[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.binder_check(text, uuid, text[]) TO service_role;
REVOKE EXECUTE ON FUNCTION public.record_binder_arrivals(text, uuid, text[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_binder_arrivals(text, uuid, text[]) TO service_role;
REVOKE EXECUTE ON FUNCTION public.get_binder_arrivals(text, uuid, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_binder_arrivals(text, uuid, integer) TO service_role;
