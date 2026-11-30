-- DB invariant: public.collect_wallet_pack_pulls — prices every pack a saved
-- wallet opened from the exact moments Dapper's index says it yielded
-- (searchPackNft.nfts), added 2026-09-26 for "pull value should be filled for
-- every ripped pack" (Trevor). Claims it must keep:
--
--   1. The pull list is Dapper's `nfts` for OPENED packs only, one row per
--      (collection, pack, moment); a Sealed pack or an unknown pack type adds
--      nothing.
--   2. Editions resolve from what we hold, COLLECTION-SCOPED (a moment id is
--      unique only within a collection): a Top Shot `moments` row with the same
--      id never names an All Day pull.
--   3. WHOLE-PACK, ALL-OR-NOTHING: pull_value_usd is the sum of current FMV only
--      when every pull is priced. A partial sum is never published, and an FMV
--      of 0 is "unpriced", so a pack never reads $0 for "unknown".
--   4. An unnamed All Day pull is looked up in Dapper's index (searchAllDayNft,
--      id IN [...]); the answer names it and the pack is repriced.
--   5. A failed page ends the walk WITH an error and ok=false; a page with a
--      next page dispatches it and does NOT mark the walk complete.
--   6. (2026-09-26) A Top Shot pull that left the wallet is named from a
--      recorded sale / the ownership walk / nft_edition_map / a STANDARD Atlas
--      market event -- only when every source that answers agrees, never from an
--      Atlas parallel, never across collections (an All Day pull is not named by
--      a Top Shot sale; an 'nfl' Atlas event never names a Top Shot pull).
--   7. (2026-10-10, #188) Each NEW inner pack a box yields is queued for the pack-nft-identity
--      lane unless the index already names it; a re-collected box queues nothing again.
--
-- The function DDL below is VERBATIM from the committed migration
-- (supabase/migrations/20261119123000_audit_20261119_a_cloudflare_challenge_is_a_retry_not_a_failed_run.sql).
-- __tests__/db-invariants-drift-guard.test.ts fails CI on drift.
--
-- Runs inside a rolled-back transaction so it leaves no residue.

BEGIN;

CREATE TABLE public.collections (id uuid PRIMARY KEY, slug text UNIQUE, name text);
CREATE TABLE public.editions (id uuid PRIMARY KEY, collection_id uuid, external_id text);
CREATE TABLE public.moments (nft_id text, collection_id uuid, edition_id uuid);
CREATE TABLE public.allday_pack_pull (pack_nft_id text, moment_nft_id text, edition_id uuid);
CREATE TABLE public.golazos_pack_open_pulls (nft_id text PRIMARY KEY, pack_nft_id text, edition_external_id text);
CREATE TABLE public.wallet_moments_cache (wallet_address text, moment_id text, collection_id uuid, edition_key text);
CREATE TABLE public.sales (nft_id text, collection_id uuid, edition_id uuid);
CREATE TABLE public.topshot_ownership (nft_id text PRIMARY KEY, edition_external_id text, owner_address text);
CREATE TABLE public.nft_edition_map (collection_id uuid, nft_id text, edition_external_id text, PRIMARY KEY (collection_id, nft_id));
CREATE TABLE public.topshot_atlas_market_events (nft_id text, product text, atlas_edition_id text, parallel text);
CREATE TABLE public.topshot_atlas_edition_map (atlas_edition_id text, rpc_edition_id uuid, parallel text);
CREATE TABLE public.fmv_snapshots (collection_id uuid, edition_id uuid, fmv_usd numeric, computed_at timestamptz);
CREATE TABLE public.pipeline_runs_stub (pipeline text, ok boolean, extra jsonb);
CREATE TABLE public.pack_purchases (collection_id uuid, pack_nft_id text, buyer_address text, event_kind text);
CREATE FUNCTION public.log_pipeline_run(p_pipeline text, p_started_at timestamptz, p_rows_found int, p_rows_written int,
  p_rows_skipped int, p_ok boolean, p_error text, p_collection_slug text, p_cursor_before text, p_cursor_after text, p_extra jsonb)
RETURNS bigint LANGUAGE sql AS $$ INSERT INTO public.pipeline_runs_stub VALUES (p_pipeline, p_ok, p_extra) RETURNING 1::bigint $$;

-- pg_net stand-in: http_post records the call and returns an id; responses are
-- planted into net._http_response by the test.
CREATE SCHEMA net;
CREATE TABLE net._http_response (id bigint PRIMARY KEY, status_code int, content text, error_msg text);
CREATE SEQUENCE net.req_seq START 1000;
CREATE TABLE net.calls (id bigint, body jsonb);
CREATE FUNCTION net.http_post(url text, body jsonb, headers jsonb, timeout_milliseconds int)
RETURNS bigint LANGUAGE plpgsql AS $$
DECLARE v bigint := nextval('net.req_seq');
BEGIN INSERT INTO net.calls VALUES (v, body); RETURN v; END $$;

-- the lane's own tables, as the migration creates them
CREATE TABLE public.pack_open_pulls (
  collection_id uuid NOT NULL, pack_nft_id text NOT NULL, nft_id text NOT NULL, opener_address text NOT NULL,
  edition_id uuid, resolved_via text, resolved_at timestamptz, local_checked_at timestamptz,
  api_attempts int NOT NULL DEFAULT 0, api_checked_at timestamptz, first_seen_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (collection_id, pack_nft_id, nft_id));
CREATE TABLE public.pack_open_pull_values (
  collection_id uuid NOT NULL, pack_nft_id text NOT NULL, opener_address text NOT NULL,
  n_pulls int NOT NULL, n_resolved int NOT NULL, n_priced int NOT NULL, pull_value_usd numeric(14,2),
  priced_at timestamptz NOT NULL, PRIMARY KEY (collection_id, pack_nft_id),
  CONSTRAINT pack_open_pull_values_whole_pack CHECK (pull_value_usd IS NULL OR n_priced = n_pulls));
CREATE TABLE public.pack_box_contents (collection_id uuid NOT NULL, box_pack_nft_id text NOT NULL, pack_nft_id text NOT NULL,
  opener_address text NOT NULL, first_seen_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY (collection_id, box_pack_nft_id, pack_nft_id));
-- 2026-10-10 (#188): new inner packs the index does not name are queued for the identity lane
CREATE TABLE public.pack_nft_identity (collection_id uuid, pack_nft_id text, dist_id text, PRIMARY KEY (collection_id, pack_nft_id));
CREATE TABLE public.pack_nft_identity_queue (collection_id uuid, pack_nft_id text, last_seen_at timestamptz,
  enqueued_at timestamptz DEFAULT now(), attempts int DEFAULT 0, PRIMARY KEY (collection_id, pack_nft_id));
CREATE TABLE public.pack_pull_wallet_state (
  wallet text PRIMARY KEY, requested_at timestamptz, completed_at timestamptz,
  pages int NOT NULL DEFAULT 0, packs int NOT NULL DEFAULT 0, pulls int NOT NULL DEFAULT 0, last_error text);
CREATE TABLE public.pack_pull_requests (
  request_id bigint PRIMARY KEY, kind text NOT NULL CHECK (kind IN ('wallet', 'editions')), wallet text,
  collection_id uuid, nft_ids text[] NOT NULL DEFAULT '{}', after_cursor text, page int,
  dispatched_at timestamptz NOT NULL DEFAULT now(), collected_at timestamptz, status_code int, outcome text, n_returned int,
  product text);  -- 2026-11-18 (#218): NULL = a Studio-era request, else the Atlas product


-- 2026-11-18 (#218): the Atlas helpers the body calls, verbatim from the same migration, and a
-- stand-in for public.atlas_market_headers (production's builds the Dapper headers).
CREATE FUNCTION public.atlas_market_headers(p_product text) RETURNS jsonb LANGUAGE sql IMMUTABLE AS $$ SELECT '{}'::jsonb $$;

CREATE OR REPLACE FUNCTION public.atlas_moment_token_prefix(p_product text)
RETURNS text LANGUAGE sql IMMUTABLE SET search_path TO 'public', 'pg_temp' AS $f$
  SELECT CASE p_product
           WHEN 'nba'    THEN 'A.0b2a3299cc857e29.TopShot.'
           WHEN 'nfl'    THEN 'A.e4cf4bdc1751c65d.AllDay.'
           WHEN 'laliga' THEN 'A.87ca73a41bb50ad5.Golazos.'
         END
$f$;

-- The product a wallet walk moves to after p_product's pages run out (NULL = done).
-- 'sync' (pack_wallet_sync: every pack a wallet holds, for identity): nba -> nfl -> laliga.
-- 'pulls' (pack_open_pulls): nfl -> laliga. Top Shot is skipped there because Atlas
-- returns "0" for every Top Shot pulled-moment id (measured 2026-11-18: 50 of 50).
CREATE OR REPLACE FUNCTION public.atlas_next_pack_product(p_lane text, p_product text)
RETURNS text LANGUAGE sql IMMUTABLE SET search_path TO 'public', 'pg_temp' AS $f$
  SELECT CASE
           WHEN p_product IS NULL THEN NULL
           WHEN p_lane = 'sync'  AND p_product = 'nba' THEN 'nfl'
           WHEN p_lane = 'sync'  AND p_product = 'nfl' THEN 'laliga'
           WHEN p_lane = 'pulls' AND p_product = 'nfl' THEN 'laliga'
         END
$f$;

-- One Atlas PackService / NFTService call through pg_net. Returns the request id.
--   'resolve' : PackService/ResolvePackDistribution {packId}           (one pack)
--   'owner'   : PackService/GetPacksByOwner {owner, limit 200, offset}  (Atlas clamps limit at 200)
--   'nfts'    : NFTService/GetNFTs {nftIds}                              (batch)
CREATE OR REPLACE FUNCTION public.atlas_pack_dispatch(p_kind text, p_product text, p_wallet text, p_offset bigint, p_ids text[])
RETURNS bigint LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path TO 'public', 'net', 'pg_temp' AS $f$
DECLARE
  v_base constant text := 'https://api.production.atlas.dapperlabs.com/public/atlas.v1.';
  v_url text;
  v_body jsonb;
BEGIN
  IF p_product NOT IN ('nba', 'nfl', 'laliga', 'disney') THEN
    RAISE EXCEPTION 'atlas_pack_dispatch: unknown product %', p_product;
  END IF;
  IF p_kind = 'resolve' THEN
    IF p_ids IS NULL OR cardinality(p_ids) <> 1 THEN RAISE EXCEPTION 'atlas_pack_dispatch resolve: exactly one id'; END IF;
    v_url := v_base || 'PackService/ResolvePackDistribution';
    v_body := jsonb_build_object('product', p_product, 'packId', p_ids[1]);
  ELSIF p_kind = 'owner' THEN
    IF p_wallet !~ '^0x[0-9a-f]{16}$' THEN RAISE EXCEPTION 'atlas_pack_dispatch owner: not a Flow address'; END IF;
    v_url := v_base || 'PackService/GetPacksByOwner';
    v_body := jsonb_build_object('product', p_product, 'owner', substr(p_wallet, 3), 'limit', 200, 'offset', coalesce(p_offset, 0));
  ELSIF p_kind = 'nfts' THEN
    IF p_ids IS NULL OR cardinality(p_ids) = 0 THEN RAISE EXCEPTION 'atlas_pack_dispatch nfts: no ids'; END IF;
    v_url := v_base || 'NFTService/GetNFTs';
    v_body := jsonb_build_object('product', p_product, 'nftIds', to_jsonb(p_ids));
  ELSE
    RAISE EXCEPTION 'atlas_pack_dispatch: unknown kind %', p_kind;
  END IF;
  RETURN net.http_post(url := v_url, body := v_body, headers := public.atlas_market_headers(p_product),
                       timeout_milliseconds := 20000);
END
$f$;

CREATE OR REPLACE FUNCTION public.atlas_pack_type_name(p_product text)
RETURNS text LANGUAGE sql IMMUTABLE SET search_path TO 'public', 'pg_temp' AS $f$
  SELECT CASE p_product
           WHEN 'nba'    THEN 'A.0b2a3299cc857e29.PackNFT.NFT'
           WHEN 'nfl'    THEN 'A.e4cf4bdc1751c65d.PackNFT.NFT'
           WHEN 'laliga' THEN 'A.87ca73a41bb50ad5.PackNFT.NFT'
           WHEN 'disney' THEN 'A.edf9df96c92f4595.PackNFT.NFT'
         END
$f$;

-- Translate one Atlas PackService response into the Studio searchPackNft shape the
-- collectors already parse. Returns NULL when the response is not decodable, so the
-- collector's existing "undecodable" branch handles it. A 404 not_found is a valid
-- answer ("no such pack") and becomes an empty edge list with HTTP 200 semantics.
-- ⚠ Atlas returns "0" for every pulled moment id of a Top Shot (nba) pack: those
-- are UNKNOWN, never moment 0, so they are dropped here.
CREATE OR REPLACE FUNCTION public.atlas_pack_to_studio(p_product text, p_status integer, p_content text, p_ids text[])
RETURNS jsonb LANGUAGE plpgsql IMMUTABLE SET search_path TO 'public', 'pg_temp' AS $f$
DECLARE
  j jsonb;
  v_type text := public.atlas_pack_type_name(p_product);
  v_edges jsonb;
  v_next text;
  v_more boolean;
BEGIN
  IF p_status = 404 AND p_content LIKE '%"not_found"%' THEN
    RETURN jsonb_build_object('data', jsonb_build_object('searchPackNft', jsonb_build_object(
      'edges', '[]'::jsonb, 'pageInfo', jsonb_build_object('hasNextPage', false, 'endCursor', NULL))));
  END IF;
  IF p_status IS DISTINCT FROM 200 THEN
    RETURN NULL;
  END IF;
  BEGIN
    j := p_content::jsonb;
  EXCEPTION WHEN others THEN
    RETURN NULL;
  END;

  IF j ? 'distributionId' THEN  -- ResolvePackDistribution: one pack, the one we asked for
    IF p_ids IS NULL OR cardinality(p_ids) <> 1 THEN RETURN NULL; END IF;
    v_edges := jsonb_build_array(jsonb_build_object('node', jsonb_build_object(
      'id', p_ids[1],
      'dist_id', NULLIF(j->>'distributionId', ''),
      'status', NULL,
      'owner_address', NULL,
      'type_name', v_type,
      'distribution', jsonb_build_object(
        'title', j->'distribution'->>'title',
        'tier', j->'distribution'->>'tier',
        'image_urls', CASE WHEN j->'distribution'->>'imageUrl' IS NULL THEN '[]'::jsonb
                           ELSE jsonb_build_array(j->'distribution'->>'imageUrl') END))));
    v_more := false;
    v_next := NULL;
  ELSIF jsonb_typeof(j->'nfts') = 'array' THEN  -- NFTService/GetNFTs: id -> edition + serial
    SELECT coalesce(jsonb_agg(jsonb_build_object('node', jsonb_build_object(
             'id', n->>'id',
             'serial_number', n->>'serialNumber',
             'edition', jsonb_build_object('id', n->>'editionId')))), '[]'::jsonb)
      INTO v_edges
      FROM jsonb_array_elements(j->'nfts') n
     WHERE n->>'id' IS NOT NULL AND NULLIF(n->>'editionId', '0') IS NOT NULL;
    -- Same key the collector already reads for the All Day / Golazos edition lookup.
    RETURN jsonb_build_object('data', jsonb_build_object('searchAllDayNft', jsonb_build_object('edges', v_edges)));
  ELSIF jsonb_typeof(j->'packs') = 'array' THEN  -- GetPacksByOwner: one page
    SELECT coalesce(jsonb_agg(jsonb_build_object('node', jsonb_build_object(
             'id', p->>'id',
             'dist_id', NULLIF(p->>'distributionId', ''),
             'status', CASE WHEN p->>'status' IS NULL OR p->>'status' ~ 'UNSPECIFIED' THEN 'unknown'
                            ELSE initcap(lower(regexp_replace(p->>'status', '^PACK_NFT_STATUS_', ''))) END,
             'owner_address', p->>'ownerAddress',
             'type_name', v_type,
             -- Studio sent nfts as ONE comma-separated string of "A.<addr>.<Contract>.<id>"
             -- tokens and the pulls collector parses exactly that. Atlas sends bare ids, so
             -- each becomes a token of the pack's OWN collection's moment contract (a pack
             -- only yields its own collection). Box packs (which yield PackNFTs) exist only
             -- for Top Shot, whose ids Atlas never exposes (every one reads "0").
             'nfts', (SELECT string_agg(public.atlas_moment_token_prefix(p_product) || x, ', ')
                        FROM jsonb_array_elements_text(CASE WHEN jsonb_typeof(p->'nfts') = 'array' THEN p->'nfts' ELSE '[]'::jsonb END) x
                       WHERE x ~ '^[0-9]+$' AND x <> '0' AND public.atlas_moment_token_prefix(p_product) IS NOT NULL),
             'distribution', NULL))), '[]'::jsonb)
      INTO v_edges
      FROM jsonb_array_elements(j->'packs') p;
    v_more := coalesce((j->'pagination'->>'hasMore')::boolean, false);
    -- Advance by the page LIMIT, not the rows returned: an empty page that still says hasMore
    -- must not re-request the same offset for ever (the page caps bound the walk either way).
    v_next := (coalesce((j->'pagination'->>'offset')::bigint, 0)
               + coalesce(NULLIF((j->'pagination'->>'limit')::bigint, 0), jsonb_array_length(j->'packs')))::text;
  ELSE
    RETURN NULL;
  END IF;

  RETURN jsonb_build_object('data', jsonb_build_object('searchPackNft', jsonb_build_object(
    'edges', v_edges,
    'pageInfo', jsonb_build_object('hasNextPage', v_more, 'endCursor', CASE WHEN v_more THEN v_next END))));
END
$f$;

-- >>> BEGIN verbatim collect_wallet_pack_pulls (body byte-identical to the migration) >>>
CREATE OR REPLACE FUNCTION public.collect_wallet_pack_pulls()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
SET statement_timeout TO '110s'
AS $function$
DECLARE
  v_started timestamptz := clock_timestamp();
  v_ts uuid; v_ad uuid; v_gz uuid;
  r record;
  v_body jsonb;
  v_edges jsonb;
  v_n int;
  v_next bigint;
  v_requests int := 0; v_ok int := 0; v_failed int := 0; v_challenged int := 0; v_expired int := 0;
  v_pages int := 0; v_wallets_done int := 0;
  v_pulls_new int := 0; v_api_named int := 0; v_local_named int := 0;
  v_lookups int := 0; v_priced_packs int := 0; v_valued_packs int := 0;
  v_last_error text := NULL;
  v_touched_packs text[] := '{}';
  b record;
BEGIN
  IF NOT pg_try_advisory_xact_lock(hashtext('collect_wallet_pack_pulls')) THEN
    RETURN jsonb_build_object('ok', true, 'skipped', 'another collector holds the lock');
  END IF;

  SELECT id INTO v_ts FROM public.collections WHERE slug = 'nba_top_shot';
  SELECT id INTO v_ad FROM public.collections WHERE slug = 'nfl_all_day';
  SELECT id INTO v_gz FROM public.collections WHERE slug = 'laliga_golazos';

  -- (1) Collect every landed request.
  FOR r IN
    -- 2026-11-18 (#218): an Atlas request (q.product set) is translated into the Studio shape
    -- here (searchPackNft for wallet pages, searchAllDayNft for edition lookups), so the parsing
    -- below is unchanged. Anything untranslatable keeps its raw status and fails as before.
    SELECT q.*,
           CASE WHEN q.product IS NOT NULL
                 AND public.atlas_pack_to_studio(q.product, h.status_code, h.content, q.nft_ids) IS NOT NULL
                THEN 200 ELSE h.status_code END AS h_status,
           CASE WHEN q.product IS NULL THEN h.content
                ELSE coalesce(public.atlas_pack_to_studio(q.product, h.status_code, h.content, q.nft_ids)::text, h.content)
           END AS h_content,
           h.error_msg AS h_error,
           (h.id IS NOT NULL) AS landed
    FROM public.pack_pull_requests q
    LEFT JOIN net._http_response h ON h.id = q.request_id
    WHERE q.collected_at IS NULL
    ORDER BY q.dispatched_at
  LOOP
    v_requests := v_requests + 1;

    IF NOT r.landed THEN
      IF r.dispatched_at < now() - interval '2 hours' THEN
        UPDATE public.pack_pull_requests SET collected_at = now(), outcome = 'no_response'
         WHERE request_id = r.request_id;
        v_expired := v_expired + 1;
        IF r.kind = 'wallet' THEN
          UPDATE public.pack_pull_wallet_state
             SET completed_at = now(), last_error = 'no_response on page ' || coalesce(r.page, 1)
           WHERE wallet = r.wallet AND completed_at IS NULL;
        END IF;
      END IF;
      CONTINUE;
    END IF;

    v_body := CASE WHEN r.h_status = 200 AND pg_input_is_valid(r.h_content, 'jsonb')
                   THEN r.h_content::jsonb END;
    v_edges := CASE r.kind
                 WHEN 'wallet' THEN v_body->'data'->'searchPackNft'->'edges'
                 ELSE coalesce(v_body->'data'->'searchAllDayNft'->'edges',
                               v_body->'data'->'searchGolazosNft'->'edges')
               END;

    IF v_body IS NULL OR jsonb_typeof(v_edges) IS DISTINCT FROM 'array' THEN
      -- 2026-11-19: a Cloudflare challenge (403/429, ~5-15 pct of Atlas calls from this egress) is retried
      -- (ids re-queued / the wallet re-synced next time) -- a retry, not a lane failure; the 4xx arm
      -- pages HIGH if no 200 lands for 2 h. Anything else still fails the run.
      IF r.h_status IN (403, 429) THEN v_challenged := v_challenged + 1; ELSE v_failed := v_failed + 1; END IF;
      v_last_error := left(coalesce(v_body->'errors'->0->>'message', r.h_error, r.h_content, 'http ' || r.h_status), 200);
      UPDATE public.pack_pull_requests
         SET collected_at = now(), status_code = r.h_status,
             outcome = CASE WHEN r.h_status IS DISTINCT FROM 200 THEN 'http_' || coalesce(r.h_status::text, 'null')
                            WHEN v_body ? 'errors' THEN 'graphql_error' ELSE 'undecodable' END
       WHERE request_id = r.request_id;
      IF r.kind = 'wallet' THEN
        UPDATE public.pack_pull_wallet_state
           SET completed_at = now(), last_error = 'page ' || coalesce(r.page, 1) || ': ' || v_last_error
         WHERE wallet = r.wallet AND completed_at IS NULL;
      END IF;
      CONTINUE;
    END IF;

    IF r.kind = 'wallet' THEN
      -- 2026-09-29: a BOX yields packs, not moments ("A.<addr>.PackNFT.<id>",
      -- e.g. "2026 NBA Finals Box" -> 8 PackNFTs). Those go to
      -- pack_box_contents; before, each was stored as an unnamed moment and the
      -- box read "0 of 8 priced" for ever (430 Top Shot boxes, 12 wallets).
      -- 2026-10-10 (#188): ... and each NEW inner pack the index does not name yet is queued for
      -- the pack-nft-identity lane. The per-owner sync cannot see one the opener sold or sent on
      -- sealed (1,516 of 3,404 had no identity row), so its dist was never learned.
      WITH box_ins AS (
      INSERT INTO public.pack_box_contents (collection_id, box_pack_nft_id, pack_nft_id, opener_address)
      SELECT DISTINCT
             CASE e->'node'->>'type_name'
               WHEN 'A.0b2a3299cc857e29.PackNFT.NFT' THEN v_ts
               WHEN 'A.e4cf4bdc1751c65d.PackNFT.NFT' THEN v_ad
               WHEN 'A.87ca73a41bb50ad5.PackNFT.NFT' THEN v_gz
             END,
             e->'node'->>'id',
             split_part(t.tok, '.', 4),
             r.wallet
      FROM jsonb_array_elements(v_edges) e
      CROSS JOIN LATERAL regexp_split_to_table(coalesce(e->'node'->>'nfts', ''), '\s*,\s*') AS t(tok)
      WHERE (e->'node'->>'status' = 'Opened'
             -- 2026-10-19: a Top Shot pack Dapper left at 'Revealed' WAS opened (see header)
             OR (e->'node'->>'status' = 'Revealed' AND e->'node'->>'type_name' = 'A.0b2a3299cc857e29.PackNFT.NFT'))
        AND e->'node'->>'id' IS NOT NULL
        AND e->'node'->>'type_name' IN ('A.0b2a3299cc857e29.PackNFT.NFT', 'A.e4cf4bdc1751c65d.PackNFT.NFT', 'A.87ca73a41bb50ad5.PackNFT.NFT')
        AND t.tok ~ '^A\.[0-9a-f]+\.PackNFT\.[0-9]+$'
        -- 2026-10-19: a Revealed box's nfts can name a pack that was never this wallet's -- the open
        -- stalled because one assigned pack had already been sold to someone else (37 of 37 Revealed
        -- boxes: 45 of 259 listed packs first withdrawn by a third party; 0 of 3,404 on Opened boxes).
        -- Keep it out when a primary withdraw sent it to anyone but this wallet or the PDS contract.
        AND NOT (e->'node'->>'status' = 'Revealed' AND EXISTS (
              SELECT 1 FROM public.pack_purchases pp
               WHERE pp.pack_nft_id = split_part(t.tok, '.', 4)
                 AND pp.collection_id = v_ts
                 AND pp.event_kind = 'primary_withdraw'
                 AND pp.buyer_address NOT IN (r.wallet, '0xb6f2481eba4df97b')))
      ON CONFLICT (collection_id, box_pack_nft_id, pack_nft_id) DO NOTHING
      RETURNING collection_id, pack_nft_id
      )
      INSERT INTO public.pack_nft_identity_queue (collection_id, pack_nft_id, last_seen_at)
      SELECT DISTINCT bi.collection_id, bi.pack_nft_id, now()
      FROM box_ins bi
      WHERE bi.collection_id IS NOT NULL
        AND NOT EXISTS (SELECT 1 FROM public.pack_nft_identity pi
                         WHERE pi.collection_id = bi.collection_id AND pi.pack_nft_id = bi.pack_nft_id)
      ON CONFLICT (collection_id, pack_nft_id) DO NOTHING;

      -- "A.<addr>.<Contract>.<id>" per pulled moment; the collection is the
      -- PACK's contract (a pack only ever yields its own collection's moments).
      WITH ins AS (
        INSERT INTO public.pack_open_pulls (collection_id, pack_nft_id, nft_id, opener_address)
        SELECT DISTINCT
               CASE e->'node'->>'type_name'
                 WHEN 'A.0b2a3299cc857e29.PackNFT.NFT' THEN v_ts
                 WHEN 'A.e4cf4bdc1751c65d.PackNFT.NFT' THEN v_ad
                 WHEN 'A.87ca73a41bb50ad5.PackNFT.NFT' THEN v_gz
               END,
               e->'node'->>'id',
               split_part(t.tok, '.', 4),
               r.wallet
        FROM jsonb_array_elements(v_edges) e
        CROSS JOIN LATERAL regexp_split_to_table(coalesce(e->'node'->>'nfts', ''), '\s*,\s*') AS t(tok)
        WHERE (e->'node'->>'status' = 'Opened'
             -- 2026-10-19: a Top Shot pack Dapper left at 'Revealed' WAS opened (see header)
             OR (e->'node'->>'status' = 'Revealed' AND e->'node'->>'type_name' = 'A.0b2a3299cc857e29.PackNFT.NFT'))
          AND e->'node'->>'id' IS NOT NULL
          AND e->'node'->>'type_name' IN ('A.0b2a3299cc857e29.PackNFT.NFT', 'A.e4cf4bdc1751c65d.PackNFT.NFT', 'A.87ca73a41bb50ad5.PackNFT.NFT')
          AND t.tok ~ '^A\.[0-9a-f]+\.[A-Za-z]+\.[0-9]+$'
          AND split_part(t.tok, '.', 3) <> 'PackNFT'
        ON CONFLICT (collection_id, pack_nft_id, nft_id) DO NOTHING
        RETURNING pack_nft_id
      )
      SELECT count(*), coalesce(array_agg(DISTINCT pack_nft_id), '{}') INTO v_n, v_touched_packs FROM ins;
      v_pulls_new := v_pulls_new + v_n;

      UPDATE public.pack_pull_requests
         SET collected_at = now(), status_code = 200, outcome = 'ok', n_returned = jsonb_array_length(v_edges)
       WHERE request_id = r.request_id;
      v_ok := v_ok + 1;
      v_pages := v_pages + 1;

      UPDATE public.pack_pull_wallet_state s
         SET pages = s.pages + 1,
             packs = s.packs + jsonb_array_length(v_edges),
             pulls = (SELECT count(*) FROM public.pack_open_pulls p WHERE p.opener_address = r.wallet)
       WHERE s.wallet = r.wallet;

      -- Three outcomes; only the first two END the walk. A next page already
      -- in flight is "still walking", never "done".
      IF NOT (coalesce((v_body->'data'->'searchPackNft'->'pageInfo'->>'hasNextPage')::boolean, false)
              AND v_body->'data'->'searchPackNft'->'pageInfo'->>'endCursor' IS NOT NULL)
         AND public.atlas_next_pack_product('pulls', r.product) IS NOT NULL THEN
        -- Atlas walks one product at a time: this one is done, start the next at offset 0.
        v_next := public.atlas_pack_dispatch('owner', public.atlas_next_pack_product('pulls', r.product), r.wallet, 0, NULL);
        INSERT INTO public.pack_pull_requests (request_id, kind, wallet, after_cursor, page, product)
        VALUES (v_next, 'wallet', r.wallet, NULL, coalesce(r.page, 1) + 1, public.atlas_next_pack_product('pulls', r.product));
      ELSIF NOT (coalesce((v_body->'data'->'searchPackNft'->'pageInfo'->>'hasNextPage')::boolean, false)
              AND v_body->'data'->'searchPackNft'->'pageInfo'->>'endCursor' IS NOT NULL) THEN
        UPDATE public.pack_pull_wallet_state SET completed_at = now(), last_error = NULL WHERE wallet = r.wallet;
        v_wallets_done := v_wallets_done + 1;
      ELSIF r.product IS NULL THEN
        -- A walk started on Studio carries a Studio cursor, not an Atlas offset: it cannot be
        -- continued. End it with the reason; the next sweep restarts the wallet on Atlas.
        UPDATE public.pack_pull_wallet_state
           SET completed_at = now(), last_error = 'page ' || coalesce(r.page, 1) || ': a Studio walk cannot continue on Atlas (#218); the next sweep restarts it'
         WHERE wallet = r.wallet;
        v_wallets_done := v_wallets_done + 1;
      ELSIF coalesce(r.page, 1) >= 100 THEN
        UPDATE public.pack_pull_wallet_state
           SET completed_at = now(), last_error = 'page cap 100 reached (Atlas pages hold 200 packs); packs beyond it not walked'
         WHERE wallet = r.wallet;
        v_wallets_done := v_wallets_done + 1;
      ELSIF NOT EXISTS (SELECT 1 FROM public.pack_pull_requests d
                         WHERE d.kind = 'wallet' AND d.wallet = r.wallet
                           AND d.after_cursor = v_body->'data'->'searchPackNft'->'pageInfo'->>'endCursor'
                           AND d.collected_at IS NULL) THEN
        v_next := public.atlas_pack_dispatch('owner', coalesce(r.product, 'nfl'), r.wallet,
                    (v_body->'data'->'searchPackNft'->'pageInfo'->>'endCursor')::bigint, NULL);
        INSERT INTO public.pack_pull_requests (request_id, kind, wallet, after_cursor, page, product)
        VALUES (v_next, 'wallet', r.wallet, v_body->'data'->'searchPackNft'->'pageInfo'->>'endCursor', coalesce(r.page, 1) + 1, coalesce(r.product, 'nfl'));
      END IF;

    ELSE
      -- edition lookup: node.edition.id is the collection's on-chain edition id,
      -- which is editions.external_id for All Day and Golazos.
      WITH named AS (
        UPDATE public.pack_open_pulls p
           SET edition_id = ed.id, resolved_via = CASE WHEN r.product IS NOT NULL THEN 'atlas_api' ELSE 'studio_api' END, resolved_at = now()
          FROM jsonb_array_elements(v_edges) e
          JOIN public.editions ed
            ON ed.collection_id = r.collection_id
           AND ed.external_id = e->'node'->'edition'->>'id'
         WHERE p.collection_id = r.collection_id
           AND p.nft_id = e->'node'->>'id'
           AND p.edition_id IS NULL
        RETURNING p.pack_nft_id
      )
      SELECT count(*), coalesce(array_agg(DISTINCT pack_nft_id), '{}')
        INTO v_n, v_touched_packs FROM named;
      v_api_named := v_api_named + v_n;

      UPDATE public.pack_pull_requests
         SET collected_at = now(), status_code = 200, outcome = 'ok', n_returned = jsonb_array_length(v_edges)
       WHERE request_id = r.request_id;
      v_ok := v_ok + 1;
    END IF;

    -- packs whose inputs changed this tick are repriced below
    IF cardinality(v_touched_packs) > 0 THEN
      UPDATE public.pack_open_pull_values SET priced_at = '-infinity'
       WHERE pack_nft_id = ANY (v_touched_packs);
      INSERT INTO public.pack_open_pull_values (collection_id, pack_nft_id, opener_address, n_pulls, n_resolved, n_priced, pull_value_usd, priced_at)
      SELECT DISTINCT ON (p.collection_id, p.pack_nft_id) p.collection_id, p.pack_nft_id, p.opener_address, 0, 0, 0, NULL, '-infinity'
        FROM public.pack_open_pulls p WHERE p.pack_nft_id = ANY (v_touched_packs)
      ON CONFLICT (collection_id, pack_nft_id) DO NOTHING;
    END IF;
  END LOOP;

  -- (2) Resolve editions from what we already hold. Oldest-checked first, stamped
  -- with clock_timestamp() so an unresolvable row rotates to the back instead of
  -- re-occupying the head every tick. moment ids are unique only WITHIN a
  -- collection, so every probe is collection-scoped.
  WITH cand AS MATERIALIZED (
    SELECT p.collection_id, p.pack_nft_id, p.nft_id
    FROM public.pack_open_pulls p
    WHERE p.edition_id IS NULL
      -- 2026-11-30: re-probe a pull at most hourly (the whole 3,900-row pool was re-probed every 5 min for ~7 names/day)
      AND (p.local_checked_at IS NULL OR p.local_checked_at < now() - interval '1 hour')
    ORDER BY p.local_checked_at NULLS FIRST
    LIMIT 4000
  ), found AS (
    SELECT c.*, coalesce(m.edition_id, ap.edition_id, gz.id, wm.id,
                         CASE WHEN tx.n_named = 1 THEN tx.edition_id END) AS edition_id,
           CASE WHEN m.edition_id IS NOT NULL THEN 'moments'
                WHEN ap.edition_id IS NOT NULL THEN 'allday_pack_pull'
                WHEN gz.id IS NOT NULL THEN 'golazos_pack_open_pulls'
                WHEN wm.id IS NOT NULL THEN 'wallet_moments_cache'
                WHEN tx.n_named = 1 THEN tx.via END AS via
    FROM cand c
    LEFT JOIN LATERAL (
      SELECT mo.edition_id FROM public.moments mo
       WHERE mo.nft_id = c.nft_id AND mo.collection_id = c.collection_id AND mo.edition_id IS NOT NULL
       LIMIT 1
    ) m ON true
    LEFT JOIN LATERAL (
      SELECT a.edition_id FROM public.allday_pack_pull a
       WHERE c.collection_id = v_ad AND a.pack_nft_id = c.pack_nft_id AND a.moment_nft_id = c.nft_id
         AND a.edition_id IS NOT NULL
       LIMIT 1
    ) ap ON true
    LEFT JOIN LATERAL (
      SELECT ed.id FROM public.golazos_pack_open_pulls g
        JOIN public.editions ed ON ed.collection_id = v_gz AND ed.external_id = g.edition_external_id
       WHERE c.collection_id = v_gz AND g.nft_id = c.nft_id
       LIMIT 1
    ) gz ON true
    LEFT JOIN LATERAL (
      SELECT ed.id FROM public.wallet_moments_cache w
        JOIN public.editions ed ON ed.collection_id = w.collection_id AND ed.external_id = w.edition_key
       WHERE w.moment_id = c.nft_id AND w.collection_id = c.collection_id AND w.edition_key IS NOT NULL
       LIMIT 1
    ) wm ON true
    -- 2026-09-26: a Top Shot moment that has LEFT the wallet is in neither
    -- moments nor the wallet cache, and Dapper's Top Shot index answers nothing
    -- -- 31,128 pulls sat unnamed. Four records we already hold name one by its
    -- id: a recorded sale, the on-chain ownership walk, the nft->edition map, and
    -- a Standard Atlas market event (parallels there matched 92 %, Standard
    -- 99.9 %, so parallels are not used). Named only when every source that
    -- answers agrees; a conflict stays unnamed. Top Shot only, product 'nba'.
    LEFT JOIN LATERAL (
      SELECT count(DISTINCT o.edition_id) AS n_named,
             min(o.edition_id::text)::uuid AS edition_id,
             string_agg(DISTINCT o.via, '+' ORDER BY o.via) AS via
      FROM (
        SELECT s.edition_id, 'sales'::text AS via FROM public.sales s
         WHERE c.collection_id = v_ts AND s.collection_id = v_ts AND s.nft_id = c.nft_id
           AND s.edition_id IS NOT NULL
        UNION ALL
        SELECT ed.id, 'topshot_ownership' FROM public.topshot_ownership t
          JOIN public.editions ed ON ed.collection_id = v_ts AND ed.external_id = t.edition_external_id
         WHERE c.collection_id = v_ts AND t.nft_id = c.nft_id
        UNION ALL
        SELECT ed.id, 'nft_edition_map' FROM public.nft_edition_map n
          JOIN public.editions ed ON ed.collection_id = v_ts AND ed.external_id = n.edition_external_id
         WHERE c.collection_id = v_ts AND n.collection_id = v_ts AND n.nft_id = c.nft_id
        UNION ALL
        SELECT ed.id, 'atlas_market_events' FROM public.topshot_atlas_market_events a
          JOIN public.topshot_atlas_edition_map am ON am.atlas_edition_id = a.atlas_edition_id
          JOIN public.editions ed ON ed.id = am.rpc_edition_id AND ed.collection_id = v_ts
         WHERE c.collection_id = v_ts AND a.product = 'nba' AND a.nft_id = c.nft_id
           AND a.parallel = 'Standard' AND am.parallel = 'Standard'
      ) o
    ) tx ON true
  ), upd AS (
    UPDATE public.pack_open_pulls p
       SET edition_id = f.edition_id,
           resolved_via = f.via,
           resolved_at = CASE WHEN f.edition_id IS NOT NULL THEN now() END,
           local_checked_at = clock_timestamp()
      FROM found f
     WHERE p.collection_id = f.collection_id AND p.pack_nft_id = f.pack_nft_id AND p.nft_id = f.nft_id
    RETURNING p.collection_id, p.pack_nft_id, (f.edition_id IS NOT NULL) AS named
  ), bump AS (
    UPDATE public.pack_open_pull_values v SET priced_at = '-infinity'
      FROM (SELECT DISTINCT collection_id, pack_nft_id FROM upd WHERE named) u
     WHERE v.collection_id = u.collection_id AND v.pack_nft_id = u.pack_nft_id
    RETURNING 1
  )
  SELECT count(*) FILTER (WHERE named) INTO v_local_named FROM upd;

  -- (3) Ask Dapper's index for what is still unnamed (All Day, Golazos only --
  -- its Top Shot index returns nothing). 100 ids a request (Atlas GetNFTs caps nft_ids at 100 --
  -- 2026-11-27: every 200-id request since 11-18 was HTTP 400), 10 requests a tick,
  -- each id at most 5 times, at least 6 h apart.
  FOR b IN
    WITH pend AS (
      SELECT p.collection_id, p.nft_id,
             row_number() OVER (PARTITION BY p.collection_id ORDER BY p.api_checked_at NULLS FIRST, p.nft_id) AS rn
      FROM public.pack_open_pulls p
      WHERE p.edition_id IS NULL
        AND p.collection_id IN (v_ad, v_gz)
        AND p.local_checked_at IS NOT NULL
        AND p.api_attempts < 5
        AND (p.api_checked_at IS NULL OR p.api_checked_at < now() - interval '6 hours')
        AND NOT EXISTS (SELECT 1 FROM public.pack_pull_requests q
                         WHERE q.kind = 'editions' AND q.collected_at IS NULL AND p.nft_id = ANY (q.nft_ids))
    )
    SELECT collection_id, array_agg(DISTINCT nft_id) AS ids
    FROM pend
    WHERE rn <= 1000
    GROUP BY collection_id, (rn - 1) / 100
    ORDER BY collection_id, min(rn)
    LIMIT 10
  LOOP
    -- 2026-11-18 (#218): Atlas NFTService/GetNFTs (id -> edition + serial; verified against
    -- Studio's answer: All Day 5840678 -> edition 2387 both). Studio is HTTP 530.
    v_next := public.atlas_pack_dispatch('nfts', CASE WHEN b.collection_id = v_ad THEN 'nfl' ELSE 'laliga' END, NULL, NULL, b.ids);
    INSERT INTO public.pack_pull_requests (request_id, kind, collection_id, nft_ids, product)
    VALUES (v_next, 'editions', b.collection_id, b.ids, CASE WHEN b.collection_id = v_ad THEN 'nfl' ELSE 'laliga' END);
    UPDATE public.pack_open_pulls
       SET api_attempts = api_attempts + 1, api_checked_at = now()
     WHERE collection_id = b.collection_id AND nft_id = ANY (b.ids) AND edition_id IS NULL;
    v_lookups := v_lookups + 1;
  END LOOP;

  -- (4) (Re)price: packs whose inputs changed (priced_at = -infinity), then the
  -- stalest older than 24 h so the value tracks current FMV. Whole-pack,
  -- all-or-nothing; fmv_usd must be > 0 to count as priced.
  INSERT INTO public.pack_open_pull_values (collection_id, pack_nft_id, opener_address, n_pulls, n_resolved, n_priced, pull_value_usd, priced_at)
  SELECT DISTINCT ON (p.collection_id, p.pack_nft_id) p.collection_id, p.pack_nft_id, p.opener_address, 0, 0, 0, NULL, '-infinity'
    FROM public.pack_open_pulls p
   WHERE NOT EXISTS (SELECT 1 FROM public.pack_open_pull_values v
                      WHERE v.collection_id = p.collection_id AND v.pack_nft_id = p.pack_nft_id)
  ON CONFLICT (collection_id, pack_nft_id) DO NOTHING;

  WITH pk AS MATERIALIZED (
    SELECT v.collection_id, v.pack_nft_id
    FROM public.pack_open_pull_values v
    WHERE v.priced_at < now() - interval '24 hours'
    ORDER BY v.priced_at
    LIMIT 1500
  ), agg AS (
    SELECT p.collection_id, p.pack_nft_id,
           count(*)                              AS n_pulls,
           count(p.edition_id)                   AS n_resolved,
           count(f.fmv_usd)                      AS n_priced,
           sum(f.fmv_usd)                        AS total
    FROM pk
    JOIN public.pack_open_pulls p ON p.collection_id = pk.collection_id AND p.pack_nft_id = pk.pack_nft_id
    LEFT JOIN LATERAL (
      SELECT s.fmv_usd FROM public.fmv_snapshots s
       WHERE p.edition_id IS NOT NULL
         AND s.collection_id = p.collection_id AND s.edition_id = p.edition_id
       ORDER BY s.computed_at DESC
       LIMIT 1
    ) f0 ON true
    CROSS JOIN LATERAL (SELECT CASE WHEN f0.fmv_usd > 0 THEN f0.fmv_usd END AS fmv_usd) f
    GROUP BY p.collection_id, p.pack_nft_id
  ), upd AS (
    UPDATE public.pack_open_pull_values v
       SET n_pulls = a.n_pulls, n_resolved = a.n_resolved, n_priced = a.n_priced,
           pull_value_usd = CASE WHEN a.n_priced = a.n_pulls THEN round(a.total, 2) END,
           priced_at = clock_timestamp()
      FROM agg a
     WHERE v.collection_id = a.collection_id AND v.pack_nft_id = a.pack_nft_id
    RETURNING v.pull_value_usd
  )
  SELECT count(*), count(pull_value_usd) INTO v_priced_packs, v_valued_packs FROM upd;

  PERFORM public.log_pipeline_run(
    'wallet-pack-pulls', v_started,
    v_requests, v_pulls_new + v_api_named + v_local_named + v_priced_packs, 0,
    (v_failed = 0), v_last_error,
    NULL, NULL, NULL,
    jsonb_build_object('requests_ok', v_ok, 'requests_failed', v_failed, 'requests_challenged', v_challenged, 'requests_expired', v_expired,
                       'wallet_pages', v_pages, 'wallets_done', v_wallets_done,
                       'pulls_new', v_pulls_new, 'editions_named_local', v_local_named,
                       'editions_named_api', v_api_named, 'edition_lookups_dispatched', v_lookups,
                       'packs_priced', v_priced_packs, 'packs_valued', v_valued_packs)
  );

  RETURN jsonb_build_object('ok', v_failed = 0, 'requests', v_requests, 'requests_ok', v_ok,
                            'requests_failed', v_failed, 'requests_challenged', v_challenged, 'requests_expired', v_expired,
                            'wallet_pages', v_pages, 'wallets_done', v_wallets_done,
                            'pulls_new', v_pulls_new, 'editions_named_local', v_local_named,
                            'editions_named_api', v_api_named, 'edition_lookups_dispatched', v_lookups,
                            'packs_priced', v_priced_packs, 'packs_valued', v_valued_packs,
                            'last_error', v_last_error);
END;
$function$;
-- <<< END verbatim <<<

INSERT INTO public.collections VALUES
  ('95f28a17-224a-4025-96ad-adf8a4c63bfd', 'nba_top_shot', 'NBA Top Shot'),
  ('dee28451-5d62-409e-a1ad-a83f763ac070', 'nfl_all_day', 'NFL All Day'),
  ('06248cc4-b85f-47cd-af67-1855d14acd75', 'laliga_golazos', 'LaLiga Golazos');
INSERT INTO public.editions VALUES
  ('00000000-0000-0000-0000-0000000000a1', '95f28a17-224a-4025-96ad-adf8a4c63bfd', '1:1'),
  ('00000000-0000-0000-0000-0000000000a2', '95f28a17-224a-4025-96ad-adf8a4c63bfd', '1:2'),
  ('00000000-0000-0000-0000-0000000000a3', '95f28a17-224a-4025-96ad-adf8a4c63bfd', '1:3'),
  ('00000000-0000-0000-0000-0000000000a9', '95f28a17-224a-4025-96ad-adf8a4c63bfd', '9:9'),
  ('00000000-0000-0000-0000-0000000000b1', 'dee28451-5d62-409e-a1ad-a83f763ac070', '4080'),
  ('00000000-0000-0000-0000-0000000000b2', 'dee28451-5d62-409e-a1ad-a83f763ac070', '4090'),
  ('00000000-0000-0000-0000-0000000000c1', '06248cc4-b85f-47cd-af67-1855d14acd75', '572');
-- Top Shot 101 via moments; 102 via wallet_moments_cache (another wallet's row);
-- 103's edition has FMV 0. A Top Shot moments row with id 202 must NOT name the
-- All Day pull 202 (claim 2).
INSERT INTO public.moments VALUES
  ('101', '95f28a17-224a-4025-96ad-adf8a4c63bfd', '00000000-0000-0000-0000-0000000000a1'),
  ('103', '95f28a17-224a-4025-96ad-adf8a4c63bfd', '00000000-0000-0000-0000-0000000000a3'),
  ('202', '95f28a17-224a-4025-96ad-adf8a4c63bfd', '00000000-0000-0000-0000-0000000000a9');
INSERT INTO public.wallet_moments_cache VALUES
  ('0xsomeoneelse00000', '102', '95f28a17-224a-4025-96ad-adf8a4c63bfd', '1:2');
INSERT INTO public.allday_pack_pull VALUES ('A1', '201', '00000000-0000-0000-0000-0000000000b1');
INSERT INTO public.golazos_pack_open_pulls VALUES ('301', 'G1', '572');
INSERT INTO public.fmv_snapshots VALUES
  ('95f28a17-224a-4025-96ad-adf8a4c63bfd', '00000000-0000-0000-0000-0000000000a1', 1.00, now() - interval '2 days'),
  ('95f28a17-224a-4025-96ad-adf8a4c63bfd', '00000000-0000-0000-0000-0000000000a1', 5.00, now() - interval '1 hour'),
  ('95f28a17-224a-4025-96ad-adf8a4c63bfd', '00000000-0000-0000-0000-0000000000a2', 7.25, now()),
  ('95f28a17-224a-4025-96ad-adf8a4c63bfd', '00000000-0000-0000-0000-0000000000a3', 0,    now()),
  ('95f28a17-224a-4025-96ad-adf8a4c63bfd', '00000000-0000-0000-0000-0000000000a9', 99,   now()),
  ('dee28451-5d62-409e-a1ad-a83f763ac070', '00000000-0000-0000-0000-0000000000b1', 2.00, now()),
  ('dee28451-5d62-409e-a1ad-a83f763ac070', '00000000-0000-0000-0000-0000000000b2', 3.50, now()),
  ('06248cc4-b85f-47cd-af67-1855d14acd75', '00000000-0000-0000-0000-0000000000c1', 4.00, now());

-- Page 1 of the wallet walk, landed.
INSERT INTO public.pack_pull_wallet_state (wallet, requested_at) VALUES ('0xbd94cade097e50ac', now());
INSERT INTO public.pack_pull_requests (request_id, kind, wallet, page) VALUES (1, 'wallet', '0xbd94cade097e50ac', 1);
INSERT INTO net._http_response VALUES (1, 200, $j${"data":{"searchPackNft":{"totalCount":6,"pageInfo":{"endCursor":"c1","hasNextPage":false},"edges":[
  {"node":{"id":"T1","type_name":"A.0b2a3299cc857e29.PackNFT.NFT","status":"Opened","nfts":"A.0b2a3299cc857e29.TopShot.101,A.0b2a3299cc857e29.TopShot.102"}},
  {"node":{"id":"T2","type_name":"A.0b2a3299cc857e29.PackNFT.NFT","status":"Opened","nfts":"A.0b2a3299cc857e29.TopShot.103"}},
  {"node":{"id":"A1","type_name":"A.e4cf4bdc1751c65d.PackNFT.NFT","status":"Opened","nfts":"A.e4cf4bdc1751c65d.AllDay.201,A.e4cf4bdc1751c65d.AllDay.202"}},
  {"node":{"id":"G1","type_name":"A.87ca73a41bb50ad5.PackNFT.NFT","status":"Opened","nfts":"A.87ca73a41bb50ad5.Golazos.301"}},
  {"node":{"id":"S1","type_name":"A.0b2a3299cc857e29.PackNFT.NFT","status":"Sealed","nfts":"A.0b2a3299cc857e29.TopShot.999"}},
  {"node":{"id":"X1","type_name":"A.ffffffffffffffff.PackNFT.NFT","status":"Opened","nfts":"A.ffffffffffffffff.Other.1"}}
]}}}$j$, NULL);

DO $$
DECLARE v jsonb; n int;
BEGIN
  v := public.collect_wallet_pack_pulls();
  PERFORM _assert((v->>'ok')::boolean, 'clean page -> ok');

  -- claim 1
  SELECT count(*) INTO n FROM public.pack_open_pulls;
  PERFORM _assert_eq(n::text, '6', 'six pulls from four opened packs; sealed + unknown type add nothing');
  PERFORM _assert(NOT EXISTS (SELECT 1 FROM public.pack_open_pulls WHERE pack_nft_id IN ('S1', 'X1')), 'no sealed/unknown-type rows');
  PERFORM _assert((SELECT completed_at IS NOT NULL AND last_error IS NULL AND packs = 6 AND pulls = 6
                     FROM public.pack_pull_wallet_state), 'last page -> walk complete, counts recorded');

  -- claim 2
  PERFORM _assert((SELECT edition_id IS NULL FROM public.pack_open_pulls WHERE nft_id = '202'),
                  'a Top Shot moments row never names an All Day pull with the same id');
  PERFORM _assert_eq((SELECT resolved_via FROM public.pack_open_pulls WHERE nft_id = '102'), 'wallet_moments_cache', '102 via wmc');
  PERFORM _assert_eq((SELECT resolved_via FROM public.pack_open_pulls WHERE nft_id = '201'), 'allday_pack_pull', '201 via allday_pack_pull');
  PERFORM _assert_eq((SELECT resolved_via FROM public.pack_open_pulls WHERE nft_id = '301'), 'golazos_pack_open_pulls', '301 via golazos pulls');

  -- claim 3
  PERFORM _assert_eq((SELECT pull_value_usd::text FROM public.pack_open_pull_values WHERE pack_nft_id = 'T1'), '12.25',
                     'T1 = latest FMV 5.00 (not the older 1.00) + 7.25');
  PERFORM _assert((SELECT pull_value_usd IS NULL AND n_pulls = 1 AND n_priced = 0 FROM public.pack_open_pull_values WHERE pack_nft_id = 'T2'),
                  'an FMV of 0 is unpriced: T2 is NULL, never $0');
  PERFORM _assert((SELECT pull_value_usd IS NULL AND n_pulls = 2 AND n_priced = 1 FROM public.pack_open_pull_values WHERE pack_nft_id = 'A1'),
                  'a half-priced pack publishes NO partial sum');
  PERFORM _assert_eq((SELECT pull_value_usd::text FROM public.pack_open_pull_values WHERE pack_nft_id = 'G1'), '4.00', 'G1 priced');

  -- claim 4: the unnamed All Day pull went to Dapper's index
  PERFORM _assert((SELECT nft_ids = ARRAY['202'] AND collection_id = 'dee28451-5d62-409e-a1ad-a83f763ac070'
                     FROM public.pack_pull_requests WHERE kind = 'editions'), 'one All Day lookup for 202');
  -- 2026-11-18 (#218): the lookup is Atlas NFTService/GetNFTs (Studio is HTTP 530).
  PERFORM _assert((SELECT body->>'product' = 'nfl' AND body->'nftIds' ? '202' FROM net.calls ORDER BY id DESC LIMIT 1),
                  'lookup asks Atlas GetNFTs for 202 as nfl');
END $$;

-- Dapper answers the lookup.
INSERT INTO net._http_response
SELECT request_id, 200, '{"nfts":[{"id":"202","editionId":"4090","serialNumber":"5","ownerAddress":"bd94cade097e50ac","packNftId":"0"}]}', NULL
  FROM public.pack_pull_requests WHERE kind = 'editions';

DO $$
DECLARE v jsonb;
BEGIN
  v := public.collect_wallet_pack_pulls();
  PERFORM _assert_eq(v->>'editions_named_api', '1', 'the lookup named 202');
  PERFORM _assert_eq((SELECT resolved_via FROM public.pack_open_pulls WHERE nft_id = '202'), 'atlas_api', 'named by Atlas, and says so');
  PERFORM _assert_eq((SELECT pull_value_usd::text FROM public.pack_open_pull_values WHERE pack_nft_id = 'A1'), '5.50',
                     'A1 repriced once every pull is named: 2.00 + 3.50');
  PERFORM _assert((SELECT count(*) = 0 FROM public.pack_pull_requests WHERE collected_at IS NULL), 'nothing left in flight');
END $$;

-- claim 3, at the table: a partial sum cannot be stored at all.
DO $$
BEGIN
  BEGIN
    INSERT INTO public.pack_open_pull_values VALUES
      ('95f28a17-224a-4025-96ad-adf8a4c63bfd', 'Z1', '0xw', 3, 3, 2, 10.00, now());
    PERFORM _assert(false, 'CHECK must refuse a value on a partly priced pack');
  EXCEPTION WHEN check_violation THEN
    PERFORM _assert(true, 'CHECK refuses a partial sum');
  END;
END $$;

-- claim 5: a page with a next page keeps the walk open and dispatches page 2;
-- a failed page ends it with an error and ok=false.
INSERT INTO public.pack_pull_wallet_state (wallet, requested_at) VALUES ('0x1111111111111111', now()), ('0x2222222222222222', now());
INSERT INTO public.pack_pull_requests (request_id, kind, wallet, page, product) VALUES (2, 'wallet', '0x1111111111111111', 1, 'nfl'), (3, 'wallet', '0x2222222222222222', 1, 'nfl');
INSERT INTO net._http_response VALUES
  (2, 200, '{"packs":[],"pagination":{"totalCount":"1500","limit":"200","offset":"0","hasMore":true}}', NULL),
  (3, 503, 'upstream unavailable', NULL);

DO $$
DECLARE v jsonb;
BEGIN
  v := public.collect_wallet_pack_pulls();
  PERFORM _assert(NOT (v->>'ok')::boolean, 'a failed page -> ok=false');
  PERFORM _assert((SELECT completed_at IS NULL FROM public.pack_pull_wallet_state WHERE wallet = '0x1111111111111111'),
                  'a page with a next page is NOT a completed walk');
  PERFORM _assert((SELECT count(*) = 1 FROM public.pack_pull_requests
                    WHERE wallet = '0x1111111111111111' AND page = 2 AND after_cursor = '200' AND product = 'nfl' AND collected_at IS NULL),
                  'page 2 dispatched at the next offset (an empty page still advances by the limit)');
  PERFORM _assert((SELECT body->>'offset' = '200' AND body->>'owner' = '1111111111111111' FROM net.calls ORDER BY id DESC LIMIT 1),
                  'the Atlas call carries the offset and the bare owner address');
  PERFORM _assert((SELECT completed_at IS NOT NULL AND last_error LIKE 'page 1:%' FROM public.pack_pull_wallet_state WHERE wallet = '0x2222222222222222'),
                  'a failed page ends the walk WITH its error');
  PERFORM _assert((SELECT ok = false FROM public.pipeline_runs_stub ORDER BY ctid DESC LIMIT 1), 'the pipeline row says ok=false');
END $$;

-- claim 5b (2026-11-19): a Cloudflare CHALLENGE (403/429) still ends that wallet's walk with its error (the wallet
-- is re-synced next time), but it is a RETRY, not a failed run: ok stays true and the run reports
-- requests_challenged. (A 503 above still fails the run.)
INSERT INTO public.pack_pull_wallet_state (wallet, requested_at) VALUES ('0x3a3a3a3a3a3a3a3a', now());
INSERT INTO public.pack_pull_requests (request_id, kind, wallet, page, product) VALUES (4040, 'wallet', '0x3a3a3a3a3a3a3a3a', 1, 'nfl');
INSERT INTO net._http_response VALUES (4040, 403, '<!DOCTYPE html><title>Just a moment...</title>', NULL);
DO $$
DECLARE v jsonb;
BEGIN
  v := public.collect_wallet_pack_pulls();
  PERFORM _assert((v->>'ok')::boolean, 'a challenged page alone -> ok=true (a retry, not a failure)');
  PERFORM _assert((SELECT ok FROM public.pipeline_runs_stub ORDER BY ctid DESC LIMIT 1), 'the pipeline row says ok=true');
  PERFORM _assert_eq((SELECT extra->>'requests_challenged' FROM public.pipeline_runs_stub ORDER BY ctid DESC LIMIT 1), '1', 'and counts the challenge');
  PERFORM _assert((SELECT completed_at IS NOT NULL AND last_error LIKE 'page 1:%' FROM public.pack_pull_wallet_state WHERE wallet = '0x3a3a3a3a3a3a3a3a'),
                  'the challenged walk still ends WITH its error, so the wallet is re-synced');
END $$;

-- claim 6: pulls that LEFT the wallet (no moments / wallet-cache row).
--   401 sales only -> a1 · 402 sales + ownership agree -> a2 · 403 sales a1 vs a
--   Standard Atlas event a2 -> conflict, unnamed · 404 an Atlas PARALLEL only ->
--   unnamed · 405 an All Day pull beside a Top Shot sale with that id -> unnamed
--   · 406 a Top Shot pull beside an ALL DAY sale with that id -> unnamed · 407 an
--   'nfl' Atlas event -> unnamed · 408 nft_edition_map only -> a3 · 409 a
--   Standard Atlas event only -> a9.
INSERT INTO public.sales VALUES
  ('401', '95f28a17-224a-4025-96ad-adf8a4c63bfd', '00000000-0000-0000-0000-0000000000a1'),
  ('402', '95f28a17-224a-4025-96ad-adf8a4c63bfd', '00000000-0000-0000-0000-0000000000a2'),
  ('402', '95f28a17-224a-4025-96ad-adf8a4c63bfd', '00000000-0000-0000-0000-0000000000a2'),
  ('403', '95f28a17-224a-4025-96ad-adf8a4c63bfd', '00000000-0000-0000-0000-0000000000a1'),
  ('405', '95f28a17-224a-4025-96ad-adf8a4c63bfd', '00000000-0000-0000-0000-0000000000a1'),
  ('406', 'dee28451-5d62-409e-a1ad-a83f763ac070', '00000000-0000-0000-0000-0000000000b1');
INSERT INTO public.topshot_ownership VALUES ('402', '1:2', '0xsomeoneelse00000');
INSERT INTO public.nft_edition_map VALUES ('95f28a17-224a-4025-96ad-adf8a4c63bfd', '408', '1:3');
INSERT INTO public.topshot_atlas_edition_map VALUES
  ('atl-a2', '00000000-0000-0000-0000-0000000000a2', 'Standard'),
  ('atl-a9', '00000000-0000-0000-0000-0000000000a9', 'Standard'),
  ('atl-par', '00000000-0000-0000-0000-0000000000a1', 'Blockchain');
INSERT INTO public.topshot_atlas_market_events VALUES
  ('403', 'nba', 'atl-a2', 'Standard'),
  ('404', 'nba', 'atl-par', 'Blockchain'),
  ('407', 'nfl', 'atl-a9', 'Standard'),
  ('409', 'nba', 'atl-a9', 'Standard');
INSERT INTO public.pack_open_pulls (collection_id, pack_nft_id, nft_id, opener_address) VALUES
  ('95f28a17-224a-4025-96ad-adf8a4c63bfd', 'T3', '401', '0xbd94cade097e50ac'),
  ('95f28a17-224a-4025-96ad-adf8a4c63bfd', 'T3', '402', '0xbd94cade097e50ac'),
  ('95f28a17-224a-4025-96ad-adf8a4c63bfd', 'T4', '403', '0xbd94cade097e50ac'),
  ('95f28a17-224a-4025-96ad-adf8a4c63bfd', 'T4', '404', '0xbd94cade097e50ac'),
  ('dee28451-5d62-409e-a1ad-a83f763ac070', 'A2', '405', '0xbd94cade097e50ac'),
  ('95f28a17-224a-4025-96ad-adf8a4c63bfd', 'T5', '406', '0xbd94cade097e50ac'),
  ('95f28a17-224a-4025-96ad-adf8a4c63bfd', 'T5', '407', '0xbd94cade097e50ac'),
  ('95f28a17-224a-4025-96ad-adf8a4c63bfd', 'T6', '408', '0xbd94cade097e50ac'),
  ('95f28a17-224a-4025-96ad-adf8a4c63bfd', 'T6', '409', '0xbd94cade097e50ac');
INSERT INTO public.pack_open_pull_values VALUES
  ('95f28a17-224a-4025-96ad-adf8a4c63bfd', 'T3', '0xbd94cade097e50ac', 2, 0, 0, NULL, now());

DO $$
DECLARE v jsonb;
BEGIN
  v := public.collect_wallet_pack_pulls();
  PERFORM _assert_eq((SELECT edition_id::text || ' ' || resolved_via FROM public.pack_open_pulls WHERE nft_id = '401'),
                     '00000000-0000-0000-0000-0000000000a1 sales', '401 named by its recorded sale');
  PERFORM _assert_eq((SELECT edition_id::text || ' ' || resolved_via FROM public.pack_open_pulls WHERE nft_id = '402'),
                     '00000000-0000-0000-0000-0000000000a2 sales+topshot_ownership', '402: two agreeing sources, both recorded');
  PERFORM _assert((SELECT edition_id IS NULL FROM public.pack_open_pulls WHERE nft_id = '403'), 'sources that disagree name nothing');
  PERFORM _assert((SELECT edition_id IS NULL FROM public.pack_open_pulls WHERE nft_id = '404'), 'an Atlas parallel never names a pull');
  PERFORM _assert((SELECT edition_id IS NULL FROM public.pack_open_pulls WHERE nft_id = '405'), 'a Top Shot sale never names an All Day pull');
  PERFORM _assert((SELECT edition_id IS NULL FROM public.pack_open_pulls WHERE nft_id = '406'), 'an All Day sale never names a Top Shot pull');
  PERFORM _assert((SELECT edition_id IS NULL FROM public.pack_open_pulls WHERE nft_id = '407'), 'an nfl Atlas event never names a Top Shot pull');
  PERFORM _assert_eq((SELECT resolved_via FROM public.pack_open_pulls WHERE nft_id = '408'), 'nft_edition_map', '408 via nft_edition_map');
  PERFORM _assert_eq((SELECT edition_id::text || ' ' || resolved_via FROM public.pack_open_pulls WHERE nft_id = '409'),
                     '00000000-0000-0000-0000-0000000000a9 atlas_market_events', '409 via a Standard Atlas event');
  PERFORM _assert_eq((SELECT pull_value_usd::text FROM public.pack_open_pull_values WHERE pack_nft_id = 'T3'), '12.25',
                     'T3 repriced once both departed pulls are named: 5.00 + 7.25');
END $$;

-- 2026-09-29: a BOX yields PACKS. Its PackNFT tokens go to pack_box_contents,
-- never pack_open_pulls; a mixed pack keeps its moments as pulls.
INSERT INTO public.pack_pull_wallet_state (wallet, requested_at) VALUES ('0xboxer', now());
INSERT INTO public.pack_pull_requests (request_id, kind, wallet, page) VALUES (77, 'wallet', '0xboxer', 1);
INSERT INTO public.pack_nft_identity VALUES ((SELECT id FROM public.collections WHERE slug = 'nba_top_shot'), '15393165469487', '8547');
INSERT INTO net._http_response VALUES (77, 200, $j${"data":{"searchPackNft":{"totalCount":2,"pageInfo":{"endCursor":"b1","hasNextPage":false},"edges":[
  {"node":{"id":"BOX1","type_name":"A.0b2a3299cc857e29.PackNFT.NFT","status":"Opened","nfts":"A.0b2a3299cc857e29.PackNFT.14293653849969,A.0b2a3299cc857e29.PackNFT.15393165469487"}},
  {"node":{"id":"MIX1","type_name":"A.0b2a3299cc857e29.PackNFT.NFT","status":"Opened","nfts":"A.0b2a3299cc857e29.PackNFT.48378514315134,A.0b2a3299cc857e29.TopShot.101"}}
]}}}$j$, NULL);
DO $$
BEGIN
  PERFORM public.collect_wallet_pack_pulls();
  PERFORM _assert_eq((SELECT count(*)::text FROM public.pack_box_contents WHERE opener_address = '0xboxer'), '3', 'three inner packs recorded as packs');
  PERFORM _assert(NOT EXISTS (SELECT 1 FROM public.pack_open_pulls WHERE pack_nft_id = 'BOX1'), 'a box''s inner packs are never moment pulls');
  PERFORM _assert_eq((SELECT string_agg(nft_id, ',') FROM public.pack_open_pulls WHERE pack_nft_id = 'MIX1'), '101', 'a mixed pack keeps its moment, drops its pack');
  PERFORM _assert(NOT EXISTS (SELECT 1 FROM public.pack_open_pull_values WHERE pack_nft_id = 'BOX1'), 'a box gets no moment pull value (never "0 of 2 priced", never $0)');
  -- #188: the two inner packs the index does not name are queued; the named one is not
  PERFORM _assert_eq((SELECT string_agg(pack_nft_id, ',' ORDER BY pack_nft_id) FROM public.pack_nft_identity_queue),
                     '14293653849969,48378514315134', 'unnamed inner packs queued for identity, the named one not');
END $$;
-- a second page carrying the same box adds no contents and queues nothing again
DELETE FROM public.pack_nft_identity_queue;
UPDATE public.pack_pull_wallet_state SET completed_at = NULL WHERE wallet = '0xboxer';
INSERT INTO public.pack_pull_requests (request_id, kind, wallet, page) VALUES (78, 'wallet', '0xboxer', 1);
INSERT INTO net._http_response VALUES (78, 200, $j${"data":{"searchPackNft":{"totalCount":1,"pageInfo":{"endCursor":"b2","hasNextPage":false},"edges":[
  {"node":{"id":"BOX1","type_name":"A.0b2a3299cc857e29.PackNFT.NFT","status":"Opened","nfts":"A.0b2a3299cc857e29.PackNFT.14293653849969,A.0b2a3299cc857e29.PackNFT.15393165469487"}}
]}}}$j$, NULL);
DO $$
BEGIN
  PERFORM public.collect_wallet_pack_pulls();
  PERFORM _assert_eq((SELECT count(*)::text FROM public.pack_box_contents WHERE opener_address = '0xboxer'), '3', 'a re-collected box adds no contents');
  PERFORM _assert_eq((SELECT count(*)::text FROM public.pack_nft_identity_queue), '0', 'a re-collected box queues nothing again');
END $$;

-- 2026-10-19: a TOP SHOT pack Dapper left at 'Revealed' WAS opened (37 of 37 Revealed boxes: all
-- 259 inner packs exist), so its nfts are recorded like an Opened pack's. An All Day 'Revealed' is
-- unmeasured and Pinnacle's points at a placeholder contract: not read (RVAD1 is the control).
INSERT INTO public.pack_pull_wallet_state (wallet, requested_at) VALUES ('0xrevealer', now());
INSERT INTO public.pack_pull_requests (request_id, kind, wallet, page) VALUES (79, 'wallet', '0xrevealer', 1);
-- RVBOX1 lists three packs: one the PDS contract delivered, one with no withdraw row yet, and one a
-- reseller had already withdrawn at the drop -- never this wallet's (the stalled-open signature).
-- OBOX2 is an OPENED box listing a pack with the same third-party withdraw: Opened is untouched.
INSERT INTO public.pack_purchases VALUES
  ((SELECT id FROM public.collections WHERE slug = 'nba_top_shot'), '17592188683480', '0xb6f2481eba4df97b', 'primary_withdraw'),
  ((SELECT id FROM public.collections WHERE slug = 'nba_top_shot'), '40681932859804', '0xd4d19490bd4f4c4d', 'primary_withdraw'),
  ((SELECT id FROM public.collections WHERE slug = 'nba_top_shot'), '40681932859804', '0xec7774dc824d092c', 'secondary_sale'),
  ((SELECT id FROM public.collections WHERE slug = 'nba_top_shot'), '50000000000001', '0xd4d19490bd4f4c4d', 'primary_withdraw');
INSERT INTO net._http_response VALUES (79, 200, $j${"data":{"searchPackNft":{"totalCount":4,"pageInfo":{"endCursor":"r1","hasNextPage":false},"edges":[
  {"node":{"id":"RVBOX1","type_name":"A.0b2a3299cc857e29.PackNFT.NFT","status":"Revealed","nfts":"A.0b2a3299cc857e29.PackNFT.17592188683480,A.0b2a3299cc857e29.PackNFT.39582421234969,A.0b2a3299cc857e29.PackNFT.40681932859804"}},
  {"node":{"id":"OBOX2","type_name":"A.0b2a3299cc857e29.PackNFT.NFT","status":"Opened","nfts":"A.0b2a3299cc857e29.PackNFT.50000000000001"}},
  {"node":{"id":"RVPK1","type_name":"A.0b2a3299cc857e29.PackNFT.NFT","status":"Revealed","nfts":"A.0b2a3299cc857e29.TopShot.41663287"}},
  {"node":{"id":"RVAD1","type_name":"A.e4cf4bdc1751c65d.PackNFT.NFT","status":"Revealed","nfts":"A.e4cf4bdc1751c65d.AllDay.555"}}
]}}}$j$, NULL);
DO $$
BEGIN
  PERFORM public.collect_wallet_pack_pulls();
  PERFORM _assert_eq((SELECT string_agg(pack_nft_id, ',' ORDER BY pack_nft_id) FROM public.pack_box_contents WHERE box_pack_nft_id = 'RVBOX1'),
                     '17592188683480,39582421234969', 'a Top Shot Revealed box records its inner packs, never one a third party withdrew');
  PERFORM _assert_eq((SELECT string_agg(pack_nft_id, ',') FROM public.pack_box_contents WHERE box_pack_nft_id = 'OBOX2'),
                     '50000000000001', 'an Opened box keeps every listed pack (the third-party rule is Revealed-only)');
  PERFORM _assert_eq((SELECT string_agg(nft_id, ',') FROM public.pack_open_pulls WHERE pack_nft_id = 'RVPK1'), '41663287', 'a Top Shot Revealed pack records its moment');
  PERFORM _assert(NOT EXISTS (SELECT 1 FROM public.pack_open_pulls WHERE pack_nft_id = 'RVAD1'), 'an All Day Revealed pack is not read as an open (control)');
END $$;


-- 2026-11-18 (#218): Atlas pages. A product's last page hands the walk to the next product;
-- "0" ids (Atlas never names Top Shot pulls) are dropped, never stored as moment 0; the pull is a
-- token of the PACK's own collection; a Studio-era walk with a next page ends with its reason.
INSERT INTO public.pack_pull_wallet_state (wallet, requested_at) VALUES ('0x4444444444444444', now()), ('0x3333333333333333', now());
INSERT INTO public.pack_pull_requests (request_id, kind, wallet, page, product) VALUES (90, 'wallet', '0x4444444444444444', 1, 'nfl');
INSERT INTO public.pack_pull_requests (request_id, kind, wallet, page) VALUES (91, 'wallet', '0x3333333333333333', 1);
INSERT INTO net._http_response VALUES
  (90, 200, '{"packs":[{"id":"AP1","distributionId":"1277","ownerAddress":"4444444444444444","status":"PACK_NFT_STATUS_OPENED","nfts":["0","55"]},{"id":"AP2","distributionId":"1277","ownerAddress":"4444444444444444","status":"PACK_NFT_STATUS_SEALED","nfts":[]}],"pagination":{"totalCount":"2","limit":"200","offset":"0","hasMore":false}}', NULL),
  (91, 200, '{"data":{"searchPackNft":{"totalCount":1500,"pageInfo":{"endCursor":"studio-cursor","hasNextPage":true},"edges":[]}}}', NULL);

DO $$
DECLARE v jsonb;
BEGIN
  v := public.collect_wallet_pack_pulls();
  PERFORM _assert((SELECT count(*) = 1 FROM public.pack_open_pulls WHERE pack_nft_id = 'AP1' AND nft_id = '55'
                     AND collection_id = 'dee28451-5d62-409e-a1ad-a83f763ac070'), 'an Atlas pull lands as an All Day moment of the pack''s collection');
  PERFORM _assert(NOT EXISTS (SELECT 1 FROM public.pack_open_pulls WHERE nft_id = '0'), 'a "0" id is never stored as moment 0');
  PERFORM _assert(NOT EXISTS (SELECT 1 FROM public.pack_open_pulls WHERE pack_nft_id = 'AP2'), 'a sealed Atlas pack adds nothing');
  PERFORM _assert((SELECT completed_at IS NULL FROM public.pack_pull_wallet_state WHERE wallet = '0x4444444444444444'),
                  'the All Day walk ending is NOT the end: Golazos is next');
  PERFORM _assert((SELECT count(*) = 1 FROM public.pack_pull_requests WHERE wallet = '0x4444444444444444'
                     AND product = 'laliga' AND page = 2 AND after_cursor IS NULL AND collected_at IS NULL),
                  'Golazos page 1 dispatched as the walk''s page 2');
  PERFORM _assert((SELECT completed_at IS NOT NULL AND last_error LIKE 'page 1: a Studio walk cannot continue on Atlas%'
                     FROM public.pack_pull_wallet_state WHERE wallet = '0x3333333333333333'),
                  'a Studio-era walk with a next page ends with its reason (its cursor is not an offset)');
  PERFORM _assert(NOT EXISTS (SELECT 1 FROM public.pack_pull_requests WHERE wallet = '0x3333333333333333' AND collected_at IS NULL),
                  '... and nothing is dispatched from a Studio cursor');
END $$;

INSERT INTO net._http_response
SELECT request_id, 200, '{"packs":[],"pagination":{"totalCount":"0","limit":"200","offset":"0","hasMore":false}}', NULL
  FROM public.pack_pull_requests WHERE wallet = '0x4444444444444444' AND product = 'laliga';

DO $$
BEGIN
  PERFORM public.collect_wallet_pack_pulls();
  PERFORM _assert((SELECT completed_at IS NOT NULL AND last_error IS NULL FROM public.pack_pull_wallet_state WHERE wallet = '0x4444444444444444'),
                  'the last product''s last page completes the walk');
  PERFORM _assert(NOT EXISTS (SELECT 1 FROM public.pack_pull_requests WHERE wallet = '0x4444444444444444' AND product = 'nba'),
                  'Top Shot is never walked for pulls (Atlas has no Top Shot pull ids)');
END $$;

-- 2026-11-27: Atlas NFTService/GetNFTs refuses more than 100 nft_ids (HTTP 400 "nft_ids may contain at
-- most 100 entries"); every 200-id lookup since 11-18 failed. 250 unnamed All Day pulls must go out as
-- requests of at most 100 ids, every id asked once.
INSERT INTO public.pack_open_pulls (collection_id, pack_nft_id, nft_id, opener_address, local_checked_at)
SELECT (SELECT id FROM public.collections WHERE slug = 'nfl_all_day'), '990001', (900000 + g)::text,
       '0x5555555555555555', now()
  FROM generate_series(1, 250) g;

DO $$
BEGIN
  PERFORM public.collect_wallet_pack_pulls();
  PERFORM _assert(NOT EXISTS (SELECT 1 FROM public.pack_pull_requests
                               WHERE kind = 'editions' AND cardinality(nft_ids) > 100),
                  'no GetNFTs lookup carries more than 100 ids');
  PERFORM _assert((SELECT count(DISTINCT u) = 250 FROM public.pack_pull_requests q, unnest(q.nft_ids) u
                    WHERE q.kind = 'editions' AND u::bigint BETWEEN 900001 AND 900250),
                  'all 250 unnamed ids are asked');
END $$;


-- 2026-11-30: step (2) re-probes an unresolved pull at most HOURLY (20261130161217). The whole unresolved pool
-- (3,900) used to be re-probed every 5-minute tick for ~7 names a day. Three Top Shot pulls whose moment the
-- `moments` table names: one never checked (named on its first tick), one checked 2 h ago (due again -> named),
-- one checked 10 min ago (NOT re-probed this tick -> stays unnamed, its check stamp untouched).
INSERT INTO public.moments VALUES
  ('880001', '95f28a17-224a-4025-96ad-adf8a4c63bfd', '00000000-0000-0000-0000-0000000000a2'),
  ('880002', '95f28a17-224a-4025-96ad-adf8a4c63bfd', '00000000-0000-0000-0000-0000000000a2'),
  ('880003', '95f28a17-224a-4025-96ad-adf8a4c63bfd', '00000000-0000-0000-0000-0000000000a2');
INSERT INTO public.pack_open_pulls (collection_id, pack_nft_id, nft_id, opener_address, local_checked_at) VALUES
  ('95f28a17-224a-4025-96ad-adf8a4c63bfd', '880000', '880001', '0x6666666666666666', NULL),
  ('95f28a17-224a-4025-96ad-adf8a4c63bfd', '880000', '880002', '0x6666666666666666', now() - interval '2 hours'),
  ('95f28a17-224a-4025-96ad-adf8a4c63bfd', '880000', '880003', '0x6666666666666666', now() - interval '10 minutes');

DO $$
BEGIN
  PERFORM public.collect_wallet_pack_pulls();
  PERFORM _assert((SELECT edition_id = '00000000-0000-0000-0000-0000000000a2' FROM public.pack_open_pulls WHERE nft_id = '880001'),
                  'a NEVER-checked unresolved pull is probed on its first tick and named');
  PERFORM _assert((SELECT edition_id = '00000000-0000-0000-0000-0000000000a2' FROM public.pack_open_pulls WHERE nft_id = '880002'),
                  'a pull last checked over an hour ago is probed again and named');
  PERFORM _assert((SELECT edition_id IS NULL AND local_checked_at < now() - interval '9 minutes'
                     FROM public.pack_open_pulls WHERE nft_id = '880003'),
                  'a pull checked 10 min ago is NOT re-probed this tick (stays unnamed, stamp untouched)');
END $$;

ROLLBACK;
