-- DB invariant (2026-12-28): "new in this binder". Pins:
--   binder_check(): missing and gone against the ids given; a locked All Day row is not gone; another wallet and another
--     collection are not read.
--   record_binder_arrivals(): nothing before a first clean walk, nothing for more than 300 ids; a repeat does not move the
--     time; an id that comes back after a day is new again; rows over 7 days old are removed.
--   get_binder_arrivals(): only what is still held and named, with the LATEST price; an unpriced item is counted as
--     unpriced, never as $0; an item not written yet is `settling`, not missing; a Pinnacle pin is named and priced by render.
-- The function DDL is VERBATIM from supabase/migrations/20261229064328_audit_20261228_new_in_this_binder_hex_guard.sql; __tests__/db-invariants-drift-guard.test.ts fails CI on
-- drift. Runs in a rolled-back transaction.
BEGIN;
CREATE FUNCTION pg_temp._eq(a text, b text, m text) RETURNS void LANGUAGE plpgsql AS $$ BEGIN IF a IS DISTINCT FROM b THEN RAISE EXCEPTION 'ASSERT FAILED: % — got [%], want [%]', m, a, b; END IF; END $$;
CREATE TABLE public.wallet_moments_cache (id uuid DEFAULT gen_random_uuid(), wallet_address text, collection_id uuid, moment_id text, edition_key text, render_id text, serial_number int, player_name text, character_name text, set_name text, tier text, image_url text, is_locked boolean);
CREATE TABLE public.wmc_clean_walks (wallet_address text, collection_id uuid, last_clean_walk_at timestamptz);
CREATE TABLE public.editions (id uuid, collection_id uuid, external_id text, player_name text, name text, set_name text, tier text, thumbnail_url text);
CREATE TABLE public.pinnacle_catalog (render_id text, character_name text, set_name text, variant text, fmv_usd numeric);
CREATE TABLE public.fmv_snapshots (edition_id uuid, fmv_usd numeric, computed_at timestamptz);
CREATE TABLE public.moment_acquisitions (nft_id text, wallet text, collection_id uuid, buy_price numeric, acquisition_method text, created_at timestamptz DEFAULT now());
CREATE TABLE public.binder_arrivals (
  wallet text NOT NULL,
  collection_id uuid NOT NULL,
  moment_id text NOT NULL,
  found_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (wallet, collection_id, moment_id)
);
CREATE INDEX binder_arrivals_found_at_idx ON public.binder_arrivals (found_at);

-- >>> BEGIN verbatim binder_check >>>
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
-- <<< END verbatim binder_check <<<
-- >>> BEGIN verbatim record_binder_arrivals >>>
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
-- <<< END verbatim record_binder_arrivals <<<
-- >>> BEGIN verbatim get_binder_arrivals >>>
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
-- <<< END verbatim get_binder_arrivals <<<

INSERT INTO public.wallet_moments_cache (wallet_address, collection_id, moment_id, edition_key, serial_number, is_locked) VALUES
  ('0xa', '95f28a17-224a-4025-96ad-adf8a4c63bfd', '1', 'e:1', 11, false), ('0xa', '95f28a17-224a-4025-96ad-adf8a4c63bfd', '2', 'e:1', 12, true), ('0xa', 'dee28451-5d62-409e-a1ad-a83f763ac070', '7', 'k', 1, true), ('0xa', 'dee28451-5d62-409e-a1ad-a83f763ac070', '8', 'k', 2, false),
  ('0xb', '95f28a17-224a-4025-96ad-adf8a4c63bfd', '3', 'e:1', 13, false);
DO $$
DECLARE r jsonb;
BEGIN
  r := public.binder_check('0xA', '95f28a17-224a-4025-96ad-adf8a4c63bfd', ARRAY['1', '3', '3', '7']);
  PERFORM pg_temp._eq((r->>'cached') || '|' || (r->>'missing_count') || '|' || (r->>'missing') || '|' || (r->>'gone_count'), '2|2|["3", "7"]|1', 'missing and gone, this wallet and this collection only');
  PERFORM pg_temp._eq(public.binder_check('0xa', 'dee28451-5d62-409e-a1ad-a83f763ac070', ARRAY['9'])->>'gone_count', '1', 'a locked All Day row is not gone; an unlocked one is');

  INSERT INTO public.wmc_clean_walks VALUES ('0xb', '95f28a17-224a-4025-96ad-adf8a4c63bfd', now()), ('0xa', 'dee28451-5d62-409e-a1ad-a83f763ac070', now());
  PERFORM pg_temp._eq(public.record_binder_arrivals('0xa', '95f28a17-224a-4025-96ad-adf8a4c63bfd', ARRAY['1'])::text, '0', 'nothing is new before a first complete list');
  INSERT INTO public.wmc_clean_walks VALUES ('0xa', '95f28a17-224a-4025-96ad-adf8a4c63bfd', now()), ('0xa', '7dd9dd11-e8b6-45c4-ac99-71331f959714', now());
  PERFORM pg_temp._eq(public.record_binder_arrivals('0xa', '95f28a17-224a-4025-96ad-adf8a4c63bfd', (SELECT array_agg(g::text) FROM generate_series(1, 301) g))::text, '0', 'over 300 is an import');
  INSERT INTO public.binder_arrivals VALUES ('0xz', '95f28a17-224a-4025-96ad-adf8a4c63bfd', 'old', now() - interval '8 days'), ('0xa', '95f28a17-224a-4025-96ad-adf8a4c63bfd', '2', now() - interval '2 days');
  PERFORM pg_temp._eq(public.record_binder_arrivals('0xA', '95f28a17-224a-4025-96ad-adf8a4c63bfd', ARRAY['1', '1', '2', '4', '5', '6'])::text, '5', 'each id once; one that came back after a day is new again');
  PERFORM pg_temp._eq((SELECT count(*)::text FROM public.binder_arrivals WHERE moment_id = 'old'), '0', 'rows over 7 days old go');
  UPDATE public.binder_arrivals SET found_at = now() - interval '5 hours' WHERE moment_id = '1';
  PERFORM pg_temp._eq(public.record_binder_arrivals('0xa', '95f28a17-224a-4025-96ad-adf8a4c63bfd', ARRAY['1'])::text, '0', 'seen again the same day: the time does not move');
END $$;
INSERT INTO public.editions (id, collection_id, external_id, player_name, set_name, tier) VALUES
  ('00000000-0000-0000-0000-000000000001', '95f28a17-224a-4025-96ad-adf8a4c63bfd', 'e:1', 'Herbert Jones', 'Base Set', 'COMMON'), ('00000000-0000-0000-0000-000000000002', '95f28a17-224a-4025-96ad-adf8a4c63bfd', 'e:2', 'New Rookie', 'Debut', 'RARE');
INSERT INTO public.fmv_snapshots VALUES ('00000000-0000-0000-0000-000000000001', 9, now() - interval '1 day'), ('00000000-0000-0000-0000-000000000001', 1.25, now());
-- 4: held, no price yet. 5: a stub with no name yet. 6: recorded, not written yet. 2: sold since (row gone).
INSERT INTO public.wallet_moments_cache (wallet_address, collection_id, moment_id, edition_key, serial_number) VALUES ('0xa', '95f28a17-224a-4025-96ad-adf8a4c63bfd', '4', 'e:2', 5), ('0xa', '95f28a17-224a-4025-96ad-adf8a4c63bfd', '5', NULL, NULL);
DELETE FROM public.wallet_moments_cache WHERE wallet_address = '0xa' AND moment_id = '2';
UPDATE public.binder_arrivals SET found_at = now() - interval '3 hours' WHERE moment_id = '2';
INSERT INTO public.moment_acquisitions (nft_id, wallet, collection_id, buy_price, acquisition_method, created_at) VALUES ('1', '0xa', '95f28a17-224a-4025-96ad-adf8a4c63bfd', 0.33, 'marketplace', now() - interval '1 hour'), ('1', '0xa', 'dee28451-5d62-409e-a1ad-a83f763ac070', 99, 'marketplace', now());
INSERT INTO public.pinnacle_catalog VALUES ('r1', 'Moana', 'Walt Disney', 'Radiant', 4.5);
INSERT INTO public.wallet_moments_cache (wallet_address, collection_id, moment_id, edition_key, render_id, player_name) VALUES ('0xa', '7dd9dd11-e8b6-45c4-ac99-71331f959714', 'p', 'SET:KEY', 'r1', 'wrong name');
DO $$
DECLARE r jsonb;
BEGIN
  r := public.get_binder_arrivals('0xA', '95f28a17-224a-4025-96ad-adf8a4c63bfd');
  PERFORM pg_temp._eq((r->>'count') || '|' || (r->>'total_fmv_usd') || '|' || (r->>'unpriced') || '|' || (r->>'settling'), '2|1.25|1|2', 'held and named only; latest price; unpriced counted apart; two still settling');
  PERFORM pg_temp._eq((SELECT string_agg((i->>'moment_id') || ':' || (i->>'name') || ':' || coalesce(i->>'fmv_usd', 'none') || ':' || coalesce(i->>'paid_usd', '-'), ' ') FROM jsonb_array_elements(r->'items') i),
    '1:Herbert Jones:1.25:0.33 4:New Rookie:none:-', 'best first; an unpriced item says so; paid is this collection''s');
  PERFORM pg_temp._eq(public.get_binder_arrivals('0xa', '95f28a17-224a-4025-96ad-adf8a4c63bfd', 4)->>'count', '1', 'the window is honoured');
  PERFORM public.record_binder_arrivals('0xa', '7dd9dd11-e8b6-45c4-ac99-71331f959714', ARRAY['p']);
  PERFORM pg_temp._eq((SELECT (i->>'name') || ':' || (i->>'fmv_usd') || ':' || (i->>'tier') FROM jsonb_array_elements(public.get_binder_arrivals('0xa', '7dd9dd11-e8b6-45c4-ac99-71331f959714')->'items') i), 'Moana:4.5:Radiant', 'a pin is named and priced by its render');
  PERFORM pg_temp._eq(public.get_binder_arrivals('0xb', '95f28a17-224a-4025-96ad-adf8a4c63bfd')->>'items', '[]', 'no arrivals is an empty list');
  -- a Solana wallet is case-sensitive: kept as written, never lowercased
  INSERT INTO public.wmc_clean_walks VALUES ('So1Ab', '95f28a17-224a-4025-96ad-adf8a4c63bfd', now());
  INSERT INTO public.wallet_moments_cache (wallet_address, collection_id, moment_id, edition_key) VALUES ('So1Ab', '95f28a17-224a-4025-96ad-adf8a4c63bfd', 's', 'e:1');
  INSERT INTO public.moment_acquisitions (nft_id, wallet, collection_id, buy_price) VALUES ('s', 'So1Ab', '95f28a17-224a-4025-96ad-adf8a4c63bfd', 7);
  PERFORM pg_temp._eq(public.binder_check('So1Ab', '95f28a17-224a-4025-96ad-adf8a4c63bfd', ARRAY['s'])->>'missing_count', '0', 'a Solana binder is read');
  PERFORM public.record_binder_arrivals('So1Ab', '95f28a17-224a-4025-96ad-adf8a4c63bfd', ARRAY['s']);
  PERFORM pg_temp._eq(public.get_binder_arrivals('So1Ab', '95f28a17-224a-4025-96ad-adf8a4c63bfd')->'items'->0->>'paid_usd', '7', 'a Solana arrival is listed');
  RAISE NOTICE '✓ new in this binder';
END $$;
ROLLBACK;
