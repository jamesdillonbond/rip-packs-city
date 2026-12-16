-- audit_20261216_candy_offer_spread_board_floor_view_computed_once
-- APPLIED 2026-12-16 12:51 PM PT (Claude Code, attended); in-transaction EXCEPT ALL 0 / 0 and security_invoker asserted; 2,735 rows after.
--
-- Inbox 2026-12-16T1635Z item 2 (daytime monitor): candy_offer_spread_board over its 3,000 ms liveness cap on
-- the last quiet 3:28 AM PT probes (3,349 / 3,701 ms while the 47 other boards averaged ~0.2-0.3 s).
--
-- MEASURED (12-16 ~12:55 PM PT, warm, same statement): the full page read touched 105.7k buffers
-- (504 ms). candy_listing_floor was planned TWICE — once for the floor columns, once inside floor_mint —
-- at ~36k buffers each. It is now computed once in a MATERIALIZED CTE (lf_all, its three used columns;
-- edition_id is its GROUP BY key, so join cardinality is unchanged): 69.6k buffers (-34 %), 290 ms.
-- EQUIVALENCE: new body vs live view, same statement: 2,735 = 2,735 rows, EXCEPT ALL 0 / 0 both ways;
-- re-asserted below at apply.
--
-- PREMISE: md5(pg_get_viewdef) f28fae6af271f3cef3ee207361682ed2 (body from 20261108191456).
-- security_invoker restated (CREATE OR REPLACE VIEW resets reloptions); grants unchanged (service_role/postgres).
-- anon-exec: n/a (no function created or changed)
--
-- REVERT: CREATE OR REPLACE VIEW public.candy_offer_spread_board WITH (security_invoker = on) AS <the body in
--   20261108191456_audit_20261108_candy_board_views_expose_set.sql>.

SET LOCAL lock_timeout = '3s';

DO $pre$
BEGIN
  IF md5(pg_get_viewdef('public.candy_offer_spread_board'::regclass)) <> 'f28fae6af271f3cef3ee207361682ed2' THEN
    RAISE EXCEPTION 'premise: candy_offer_spread_board changed since read';
  END IF;
END $pre$;

CREATE TEMP TABLE _spread_before ON COMMIT DROP AS SELECT * FROM public.candy_offer_spread_board;

CREATE OR REPLACE VIEW public.candy_offer_spread_board WITH (security_invoker = on) AS
 WITH lf_all AS MATERIALIZED (
         -- 2026-12-16: candy_listing_floor is computed ONCE (it was planned twice, ~36k buffers each)
         SELECT clf.edition_id,
            clf.confirmed_floor_usd,
            clf.confirmed_listing_count
           FROM candy_listing_floor clf
        ), top_offer AS (
         SELECT DISTINCT ON (o.edition_id) o.edition_id,
            o.token_mint AS best_offer_mint
           FROM candy_offers o
          WHERE (o.is_active AND ((o.expiry IS NULL) OR (o.expiry > now())))
          ORDER BY o.edition_id, o.price_usd DESC, o.token_mint
        ), floor_mint AS (
         SELECT DISTINCT ON (l.edition_id) l.edition_id,
            l.token_mint AS floor_mint
           FROM (candy_listings l
             JOIN lf_all lf_1 ON (((lf_1.edition_id = l.edition_id) AND (l.price_usd = lf_1.confirmed_floor_usd))))
          WHERE (l.is_active AND (l.last_seen_at > (now() - '12:00:00'::interval)))
          ORDER BY l.edition_id, l.token_mint
        ), floor_copy_bid AS (
         SELECT fm_1.edition_id,
            max(o.price_usd) AS floor_copy_bid_usd
           FROM (floor_mint fm_1
             JOIN candy_offers o ON (((o.token_mint = fm_1.floor_mint) AND o.is_active AND ((o.expiry IS NULL) OR (o.expiry > now())))))
          GROUP BY fm_1.edition_id
        )
 SELECT e.external_id,
    e.player_name,
    e.name AS edition_name,
    (e.tier)::text AS tier,
    candy_is_rainbow(e.badges) AS is_rainbow,
    e.circulation_count,
    lf.confirmed_floor_usd AS floor_usd,
    lf.confirmed_listing_count AS listing_count,
    bo.best_offer_usd,
    bo.distinct_bidders,
    fc.fmv_usd,
    fm.floor_mint,
    t.best_offer_mint,
        CASE
            WHEN ((fm.floor_mint IS NOT NULL) AND (t.best_offer_mint IS NOT NULL)) THEN (fm.floor_mint = t.best_offer_mint)
            ELSE NULL::boolean
        END AS same_copy,
    fcb.floor_copy_bid_usd,
        CASE
            WHEN ((lf.confirmed_floor_usd IS NOT NULL) AND (fcb.floor_copy_bid_usd IS NOT NULL)) THEN round((lf.confirmed_floor_usd - fcb.floor_copy_bid_usd), 2)
            ELSE NULL::numeric
        END AS exec_spread_usd,
        CASE
            WHEN ((lf.confirmed_floor_usd IS NOT NULL) AND (lf.confirmed_floor_usd > (0)::numeric) AND (fcb.floor_copy_bid_usd IS NOT NULL)) THEN round(((100.0 * (lf.confirmed_floor_usd - fcb.floor_copy_bid_usd)) / lf.confirmed_floor_usd), 1)
            ELSE NULL::numeric
        END AS exec_spread_pct,
    e.set_id
   FROM ((((((editions e
     LEFT JOIN lf_all lf ON ((lf.edition_id = e.id)))
     LEFT JOIN candy_best_offers bo ON ((bo.edition_id = e.id)))
     LEFT JOIN candy_fmv_current fc ON ((fc.edition_id = e.id)))
     LEFT JOIN floor_mint fm ON ((fm.edition_id = e.id)))
     LEFT JOIN top_offer t ON ((t.edition_id = e.id)))
     LEFT JOIN floor_copy_bid fcb ON ((fcb.edition_id = e.id)))
  WHERE ((e.collection_id = '209ade70-32c5-4470-bc7c-4793d660f713'::uuid) AND ((lf.confirmed_floor_usd IS NOT NULL) OR (bo.best_offer_usd IS NOT NULL)))
;

DO $post$
DECLARE v_a bigint; v_b bigint;
BEGIN
  SELECT count(*) INTO v_a FROM (SELECT * FROM public.candy_offer_spread_board EXCEPT ALL SELECT * FROM _spread_before) x;
  SELECT count(*) INTO v_b FROM (SELECT * FROM _spread_before EXCEPT ALL SELECT * FROM public.candy_offer_spread_board) y;
  IF v_a <> 0 OR v_b <> 0 THEN
    RAISE EXCEPTION 'post: rewritten view differs from the old one (% / %)', v_a, v_b;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_class WHERE oid = 'public.candy_offer_spread_board'::regclass
                  AND reloptions @> ARRAY['security_invoker=on']) THEN
    RAISE EXCEPTION 'post: security_invoker lost';
  END IF;
END $post$;
