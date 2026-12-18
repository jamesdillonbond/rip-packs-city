-- audit_20261218_topshot_listed_count_from_the_editions_page_already_read
--
-- 2026-12-18 ~1:25 PM PT (claude.ai cloud chat; Trevor 1:13 PM PT: "Keep going").
--
-- WHAT. Top Shot's own count of copies listed for sale, per edition, kept from a response RPC already
-- downloads. The edition catalogue walk (atlas_editions_dispatch / atlas_editions_drain) reads
-- EditionService/SearchEditions for every Top Shot set about every 75 minutes. Each edition in that
-- response carries `numListed`. The drain kept lowAskCents, highestOfferCents, numOwned, numLocked and
-- numHiddenInPacks from it, and dropped numListed.
--
-- WHY. Known issue #149 (2026-09-26): RPC's own listing table is a 24-hour re-observation window over a
-- feed that re-reports CHANGED listings only, so a count from it is a lower bound. Since then
-- get_edition_market_bundle answers a Top Shot listed count only for an edition with no open listing older
-- than 24 hours, and NULL (an em-dash on the page) otherwise. Measured 12-18 1:16 PM PT on one set (set 4,
-- 60 editions): RPC answered for 1 of 60, and said 0 where Top Shot said 2; Top Shot's numListed summed
-- to 445 across the 60.
--
-- THIS MIGRATION ONLY STORES THE COUNT. No reader changes here. The reader moves in its own migration
-- once a rotation of counts has been compared with what RPC's verification lane counts
-- (topshot_atlas_edition_verified.open_listings) for editions both read within the same half hour.
--
--   public.topshot_atlas_edition_listed   atlas_edition_id -> num_listed, low_ask_cents, latest_listed_at,
--                                         seen_at (when the page was READ, written on every read: a
--                                         last-CHECKED stamp), changed_at (when num_listed last changed)
--
-- HOW. atlas_editions_drain is spliced in place (md5 premise on the live body, one anchor that must occur
-- exactly once, the result must name the new table). The new statement sits in its own block: an error in
-- it is noted on the set's last_error and the badge lane carries on.
--
-- anon-exec: unchanged (atlas_editions_drain) — in-place splice of an existing fn, same signature; ACL preserved (anon EXECUTE false before and after, asserted below).
--
-- Revert: re-apply atlas_editions_drain without the block between the two marker comments
--   ("-- 2026-12-18: Top Shot's own count" … its END;), e.g. by the inverse replace on
--   pg_get_functiondef, then DROP TABLE public.topshot_atlas_edition_listed;
--   Nothing reads the table yet, so dropping the block alone is also a complete revert.

SET LOCAL lock_timeout = '3s';

CREATE TABLE public.topshot_atlas_edition_listed (
  atlas_edition_id text        PRIMARY KEY CHECK (atlas_edition_id ~ '^[0-9]+$'),
  num_listed       integer     NOT NULL CHECK (num_listed >= 0),
  low_ask_cents    bigint,
  latest_listed_at timestamptz,
  seen_at          timestamptz NOT NULL DEFAULT now(),
  changed_at       timestamptz NOT NULL DEFAULT now()
) WITH (fillfactor = 70);
ALTER TABLE public.topshot_atlas_edition_listed ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.topshot_atlas_edition_listed FROM PUBLIC, anon, authenticated;
COMMENT ON TABLE public.topshot_atlas_edition_listed IS
  'Top Shot''s own count of copies listed for sale per edition (Atlas EditionService/SearchEditions numListed), written by atlas_editions_drain from the page it already reads, about every 75 minutes per set. Keyed by ATLAS edition id (join topshot_atlas_edition_map for the RPC edition). seen_at = when the page was READ and is written on every read (a last-checked stamp); changed_at = when num_listed last changed. low_ask_cents NULL = nothing listed. A reader must gate on seen_at. 2026-12-18.';

DO $mig$
DECLARE
  c_old_md5 constant text := '14d138acd0d0edef5b23c75d2df50ebc';
  c_anchor  constant text := $a$      -- Atlas also carries the moment prose and the CDN media that the
$a$;
  c_block   constant text := $snip$      -- 2026-12-18: Top Shot's own count of copies listed for sale (numListed), from the page this
      -- lane already reads, kept per Atlas edition id with the time it was read (#149).
      -- when-others-timeout-blind: intentional (a loop handler; it must never take the badge lane down)
      BEGIN
        INSERT INTO public.topshot_atlas_edition_listed AS t
               (atlas_edition_id, num_listed, low_ask_cents, latest_listed_at, seen_at, changed_at)
        SELECT DISTINCT ON (ed->>'id')
               ed->>'id', (ed->>'numListed')::int, NULLIF(NULLIF(ed->>'lowAskCents', ''), '0')::numeric::bigint,
               NULLIF(ed->>'latestListedAt', '')::timestamptz, now(), now()
          FROM jsonb_array_elements(v_body->'editions') ed
         WHERE (ed->>'id') ~ '^[0-9]+$' AND (ed->>'numListed') ~ '^[0-9]+$'
         ORDER BY ed->>'id'
        ON CONFLICT (atlas_edition_id) DO UPDATE SET
          num_listed = EXCLUDED.num_listed, low_ask_cents = EXCLUDED.low_ask_cents,
          latest_listed_at = EXCLUDED.latest_listed_at, seen_at = EXCLUDED.seen_at,
          changed_at = CASE WHEN t.num_listed IS DISTINCT FROM EXCLUDED.num_listed
                            THEN EXCLUDED.changed_at ELSE t.changed_at END;
      EXCEPTION WHEN OTHERS THEN
        UPDATE public.atlas_set_refresh_state
           SET last_error = left('listed-counts: ' || SQLERRM, 300)
         WHERE set_id_onchain = q.set_id_onchain;
      END;

$snip$;
  v_oid oid; v_src text; v_def text; v_n integer;
BEGIN
  SELECT count(*) INTO v_n FROM pg_proc WHERE pronamespace = 'public'::regnamespace AND proname = 'atlas_editions_drain';
  IF v_n <> 1 THEN RAISE EXCEPTION 'atlas_editions_drain has % definitions, expected 1', v_n; END IF;
  SELECT oid, prosrc INTO v_oid, v_src FROM pg_proc WHERE pronamespace = 'public'::regnamespace AND proname = 'atlas_editions_drain';
  IF md5(v_src) <> c_old_md5 THEN
    RAISE EXCEPTION 'atlas_editions_drain is not the body this migration was written against (live md5 %, expected %)', md5(v_src), c_old_md5;
  END IF;
  v_def := pg_get_functiondef(v_oid);
  v_n := (length(v_def) - length(replace(v_def, c_anchor, ''))) / length(c_anchor);
  IF v_n <> 1 THEN RAISE EXCEPTION 'the anchor occurs % times in atlas_editions_drain, expected 1', v_n; END IF;
  EXECUTE replace(v_def, c_anchor, c_block || c_anchor);
  SELECT prosrc INTO v_src FROM pg_proc WHERE oid = v_oid;
  IF strpos(v_src, 'public.topshot_atlas_edition_listed') = 0 OR strpos(v_src, c_anchor) = 0 THEN
    RAISE EXCEPTION 'atlas_editions_drain did not take the splice';
  END IF;
  IF has_function_privilege('anon', v_oid, 'EXECUTE') OR has_function_privilege('authenticated', v_oid, 'EXECUTE') THEN
    RAISE EXCEPTION 'atlas_editions_drain is executable by anon/authenticated';
  END IF;
END $mig$;
