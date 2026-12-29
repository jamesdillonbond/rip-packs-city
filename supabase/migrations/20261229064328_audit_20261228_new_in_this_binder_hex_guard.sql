-- 2026-12-28 — the three "new in this binder" functions lowercase only a hex address.
--
-- Why: 20261229060938 matched every wallet through a bare lower(). A Flow address does not care; a Solana (Candy) one is
-- case-sensitive and would match nothing. Every caller today is a Flow walk, so no answer was wrong; this keeps it so when
-- a Candy reader records arrivals. Found by __tests__/new-migrations-do-not-lowercase-a-solana-wallet.test.ts. Bodies are
-- otherwise unchanged; CREATE OR REPLACE keeps the grants.
-- Revert: re-run the three bodies from 20261229060938.
-- (comment added after applying: anon is refused on all three, read back live; the revoke is in 20261229060938 and stands)
-- anon-exec: revoked in 20261229060938 (binder_check)
-- anon-exec: revoked in 20261229060938 (record_binder_arrivals)
-- anon-exec: revoked in 20261229060938 (get_binder_arrivals)

CREATE OR REPLACE FUNCTION public.binder_check(p_wallet text, p_collection_id uuid, p_ids text[])
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public', 'pg_temp' AS $f$
  WITH held AS MATERIALIZED (SELECT DISTINCT u.id FROM unnest(p_ids) AS u(id)),
  cached AS MATERIALIZED (
    SELECT w.moment_id AS id FROM public.wallet_moments_cache w
     WHERE w.wallet_address = CASE WHEN p_wallet ~* '^0x' THEN lower(p_wallet) ELSE p_wallet END AND w.collection_id = p_collection_id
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
                                       WHERE w.wallet_address = CASE WHEN p_wallet ~* '^0x' THEN lower(p_wallet) ELSE p_wallet END AND w.collection_id = p_collection_id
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
                     WHERE k.wallet_address = CASE WHEN p_wallet ~* '^0x' THEN lower(p_wallet) ELSE p_wallet END AND k.collection_id = p_collection_id) THEN
    RETURN 0;
  END IF;
  INSERT INTO public.binder_arrivals (wallet, collection_id, moment_id)
  SELECT DISTINCT CASE WHEN p_wallet ~* '^0x' THEN lower(p_wallet) ELSE p_wallet END, p_collection_id, u.id FROM unnest(p_ids) AS u(id) WHERE u.id IS NOT NULL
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
     WHERE b.wallet = CASE WHEN p_wallet ~* '^0x' THEN lower(p_wallet) ELSE p_wallet END AND b.collection_id = p_collection_id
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
                          WHERE m.nft_id = a.moment_id AND m.wallet = CASE WHEN p_wallet ~* '^0x' THEN lower(p_wallet) ELSE p_wallet END AND m.collection_id = p_collection_id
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
