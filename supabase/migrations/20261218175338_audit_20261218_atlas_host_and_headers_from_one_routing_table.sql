-- audit_20261218_atlas_host_and_headers_from_one_routing_table
--
-- 2026-12-18 ~10:00 AM PT (claude.ai cloud chat; Trevor 9:27 AM PT: "Keep going. Don't stop until nothing is left
-- open. Make decisions based upon what's best for our users and for RPC long term").
--
-- WHAT. 24 Top Shot functions each carried the Atlas host as a string literal, and every one sent a Chrome
-- browser User-Agent with nbatopshot.com as origin and referer. Top Shot now documents a public mount for
-- builders (nbatopshot.com/api/atlas/public) and asks for a User-Agent that names the tool. This migration
-- puts both decisions in ONE place so a lane can be moved, and moved back, with a one-row write:
--
--   public.atlas_host_routing (lane, product) -> base_url, named_ua
--   public.atlas_public_base(product, lane)   the lane's base; the ORIGINAL host when no row says otherwise
--   public.atlas_named_ua(product)            the ('*', product) row's named_ua; false when absent
--   public.atlas_market_headers(product)      unchanged output unless atlas_named_ua(product) is true
--
-- NO BEHAVIOUR CHANGE ON APPLY: every seeded row holds the original host and named_ua = false, the helpers
-- fall back to the original host / browser headers on a missing row, and the asserts at the end compare the
-- helpers' answers with the literals they replace. Lanes are moved afterwards, row by row, and each move is
-- its own ledger entry.
--
-- WHY NOW (dated sample, 24 h to 12-18 9:45 AM PT): 6-7 % of requests on the original host are answered 403
-- on every lane (editions 390 of 5,752; market:nba 294 of 5,078; pack summaries 170 of 2,496), while the three
-- lanes already on the documented mount had 0 x 403 in the same window, and a paced A/B inside a 403 spell on
-- 12-16 read 2 of 20 on the original host against 20 of 20 on the mount, with either User-Agent.
--
-- HOW. All 24 functions are spliced in place (md5 premise on the live body, an exact occurrence count for every
-- replaced string, md5 of the resulting body asserted). Six of them have a DB pin; their resulting definitions
-- are in the unapplied snapshot 20261218180000_audit_20261218_snapshot_atlas_routed_pinned_functions
-- (docs/reference/database.md, "Re-pinning a stale DB-invariant pin"), which their pins now name. Functions on
-- other products only (All Day, Pinnacle, Golazos) are not touched. base_url is CHECKed to the two known bases,
-- so a typo cannot send a lane elsewhere.
--
-- anon-exec: revoked (atlas_public_base) — new fn; EXECUTE for postgres, service_role, cron_heavy.
-- anon-exec: revoked (atlas_named_ua) — new fn; EXECUTE for postgres, service_role, cron_heavy.
-- anon-exec: unchanged (atlas_market_headers) — CREATE OR REPLACE of an existing INVOKER fn, same signature; ACL preserved.
--
-- Revert: UPDATE public.atlas_host_routing SET base_url = 'https://api.production.atlas.dapperlabs.com/public/atlas.v1.', named_ua = false;
--   puts every lane back on the original host and headers at once (no DDL). To remove the indirection itself,
--   re-apply each function from the migration that last defined it; the helpers and the table can stay.

CREATE TABLE public.atlas_host_routing (
  lane       text        NOT NULL,
  product    text        NOT NULL,
  base_url   text        NOT NULL CHECK (base_url IN ('https://api.production.atlas.dapperlabs.com/public/atlas.v1.', 'https://nbatopshot.com/api/atlas/public/atlas.v1.')),
  named_ua   boolean     NOT NULL DEFAULT false,
  note       text,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (lane, product)
);
COMMENT ON TABLE public.atlas_host_routing IS
  'Which Atlas base each pg_net lane calls (lane = the dispatching function''s name), and on the (''*'', product) row whether that product''s requests carry the named RipPacksCity User-Agent. A missing row means the original host and browser headers. Read by atlas_public_base / atlas_named_ua.';
ALTER TABLE public.atlas_host_routing ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.atlas_host_routing FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.atlas_host_routing TO service_role;

CREATE OR REPLACE FUNCTION public.atlas_public_base(p_product text, p_lane text)
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT COALESCE(
    (SELECT r.base_url FROM public.atlas_host_routing r WHERE r.lane = p_lane AND r.product = p_product),
    'https://api.production.atlas.dapperlabs.com/public/atlas.v1.');
$function$;
REVOKE EXECUTE ON FUNCTION public.atlas_public_base(text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.atlas_public_base(text, text) TO postgres, service_role, cron_heavy;

CREATE OR REPLACE FUNCTION public.atlas_named_ua(p_product text)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT COALESCE(
    (SELECT r.named_ua FROM public.atlas_host_routing r WHERE r.lane = '*' AND r.product = p_product),
    false);
$function$;
REVOKE EXECUTE ON FUNCTION public.atlas_named_ua(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.atlas_named_ua(text) TO postgres, service_role, cron_heavy;

CREATE OR REPLACE FUNCTION public.atlas_market_headers(p_product text)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT CASE WHEN public.atlas_named_ua(p_product) THEN
    jsonb_build_object(
      'content-type', 'application/json',
      'connect-protocol-version', '1',
      'user-agent', 'RipPacksCity/1.0 (+https://www.rippackscity.com)')
  ELSE
    jsonb_build_object(
      'content-type', 'application/json',
      'connect-protocol-version', '1',
      'origin',  CASE WHEN p_product = 'nfl' THEN 'https://nflallday.com' ELSE 'https://nbatopshot.com' END,
      'referer', CASE WHEN p_product = 'nfl' THEN 'https://nflallday.com/' ELSE 'https://nbatopshot.com/' END,
      'user-agent', 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0 Safari/537.36')
  END
$function$;

INSERT INTO public.atlas_host_routing (lane, product, base_url, named_ua, note) VALUES
  ('*', 'nba', 'https://api.production.atlas.dapperlabs.com/public/atlas.v1.', false, 'named_ua on this row decides the User-Agent of every nba request; base_url here is not read');
INSERT INTO public.atlas_host_routing (lane, product, base_url)
SELECT lane, 'nba', 'https://api.production.atlas.dapperlabs.com/public/atlas.v1.' FROM unnest(ARRAY[
  'alert_candidate_verify_dispatch',
  'atlas_edition_verify_dispatch',
  'atlas_edition_verify_dispatch_undercut',
  'atlas_listing_verify_dispatch',
  'atlas_resolve_username_begin',
  'atlas_verify_listing_begin',
  'close_sold_topshot_listings_and_floors',
  'ingest_topshot_challenges_atlas_begin',
  'queue_top_collector_usernames',
  'resolve_member_wallet_usernames_via_atlas',
  'resolve_topshot_misattrib_via_atlas',
  'run_big_spender_usernames',
  'run_sold_pack_opener_names',
  'topshot_resolve_unmapped_via_atlas',
  'atlas_editions_dispatch',
  'topshot_pack_supply_tick',
  'atlas_market_dispatch',
  'atlas_pack_dispatch',
  'atlas_wallet_pack_counts_begin',
  'autograph_sweep_tick',
  'run_atlas_ownership_stage_lane',
  'run_atlas_pack_sales_lane',
  'atlas_pack_market_request_page',
  'atlas_supply_request_page'
]) AS lane;

-- ── the 24 functions: spliced in place ─────────────────────────────────────────────────────────
CREATE TYPE pg_temp._atlas_splice_pair AS (old text, new text, n integer);

CREATE FUNCTION pg_temp._atlas_splice(p_fn text, p_old_md5 text, p_new_md5 text, p_product_expr text, p_host_n integer,
                                      p_extra pg_temp._atlas_splice_pair[] DEFAULT '{}')
RETURNS void LANGUAGE plpgsql AS $splice$
DECLARE
  c_host constant text := $h$'https://api.production.atlas.dapperlabs.com/public/atlas.v1.$h$;
  v_oid oid; v_def text; v_src text; v_n integer; pr pg_temp._atlas_splice_pair; v_cnt integer;
BEGIN
  SELECT count(*) INTO v_n FROM pg_proc WHERE pronamespace = 'public'::regnamespace AND proname = p_fn;
  IF v_n <> 1 THEN RAISE EXCEPTION 'atlas splice: % has % definitions, expected 1', p_fn, v_n; END IF;
  SELECT oid, prosrc INTO v_oid, v_src FROM pg_proc WHERE pronamespace = 'public'::regnamespace AND proname = p_fn;
  IF md5(v_src) <> p_old_md5 THEN
    RAISE EXCEPTION 'atlas splice: % is not the body this migration was written against (live md5 %, expected %)', p_fn, md5(v_src), p_old_md5;
  END IF;
  v_def := pg_get_functiondef(v_oid);
  -- The host literal opens a quoted string, so its replacement ends by re-opening one.
  v_cnt := (length(v_def) - length(replace(v_def, c_host, ''))) / length(c_host);
  IF v_cnt <> p_host_n THEN RAISE EXCEPTION 'atlas splice: % holds % copies of the host literal, expected %', p_fn, v_cnt, p_host_n; END IF;
  v_def := replace(v_def, c_host, format($f$public.atlas_public_base(%s, %L) || '$f$, p_product_expr, p_fn));
  FOREACH pr IN ARRAY p_extra LOOP
    v_cnt := (length(v_def) - length(replace(v_def, pr.old, ''))) / length(pr.old);
    IF v_cnt <> pr.n THEN RAISE EXCEPTION 'atlas splice: % holds % copies of a replaced string, expected %', p_fn, v_cnt, pr.n; END IF;
    v_def := replace(v_def, pr.old, pr.new);
  END LOOP;
  EXECUTE v_def;
  SELECT prosrc INTO v_src FROM pg_proc WHERE oid = v_oid;
  IF md5(v_src) <> p_new_md5 THEN
    RAISE EXCEPTION 'atlas splice: % came out as md5 %, expected %', p_fn, md5(v_src), p_new_md5;
  END IF;
END $splice$;

DO $mig$
BEGIN
    PERFORM pg_temp._atlas_splice('alert_candidate_verify_dispatch', 'a8264de4fa337c762ab3a1f54484565f', '1b92cdf901486afc953d6ed31c39befb', $q$'nba'$q$, 1);
    PERFORM pg_temp._atlas_splice('atlas_edition_verify_dispatch', 'f8372aa04c0d11d04b4589637fe20f83', '017857741ca0a543185ac5b3e5e000d5', $q$'nba'$q$, 1);
    PERFORM pg_temp._atlas_splice('atlas_edition_verify_dispatch_undercut', '19e3f9fe427b729edcd33a49cd42e586', 'eedba4dc88f73d14783917a367aaff1e', $q$'nba'$q$, 1);
    PERFORM pg_temp._atlas_splice('atlas_listing_verify_dispatch', 'd37bd2514eaea561d1740a1bdfc97b75', '4c9f6c18e8aaf33ad2cd7c3e8fc98cf1', $q$'nba'$q$, 1);
    PERFORM pg_temp._atlas_splice('atlas_resolve_username_begin', '316358d679d62234da29abc12efee2af', '1e21d14d753e72e78e96eaf23dc6ebb4', $q$'nba'$q$, 1);
    PERFORM pg_temp._atlas_splice('atlas_verify_listing_begin', '076c34d1b62c002535cd3ada20f96455', '5cf21879bc8b81b071042e3e09aedfc5', $q$'nba'$q$, 1);
    PERFORM pg_temp._atlas_splice('close_sold_topshot_listings_and_floors', '75a8520410e8bea42cc5e3816b2fa7bc', '5128217f12d2409d3793d3206fabdb46', $q$'nba'$q$, 1);
    PERFORM pg_temp._atlas_splice('ingest_topshot_challenges_atlas_begin', '7ed370f2f04216e6ce431b59f33e97aa', 'ea6c6f3f36d0c834ae84cff4d57de647', $q$'nba'$q$, 1);
    PERFORM pg_temp._atlas_splice('queue_top_collector_usernames', '6dde1eb0d676ec2ca544472a7f877ef5', '367f1575c9a09bea95a0ef2146117eeb', $q$'nba'$q$, 1);
    PERFORM pg_temp._atlas_splice('resolve_member_wallet_usernames_via_atlas', 'e66d8e64dd41c816c811e4b8e9dcc1d6', 'd037c5f4fa3c89d27690d339e4c31ceb', $q$'nba'$q$, 1);
    PERFORM pg_temp._atlas_splice('resolve_topshot_misattrib_via_atlas', '444f7e337dd10dcc4c9009b185aa8bcb', '67bca29aa75704f7f98014b4355f0b14', $q$'nba'$q$, 1);
    PERFORM pg_temp._atlas_splice('run_big_spender_usernames', '6b6605dd3154b9a0257fe1cb9dc2bbfd', 'bc9f59b008d20553af882381cec43440', $q$'nba'$q$, 1);
    PERFORM pg_temp._atlas_splice('run_sold_pack_opener_names', '98f75fad0ba840cec112997880ca4181', '2d4211a25e9f42b99d58d891be2996c2', $q$'nba'$q$, 1);
    PERFORM pg_temp._atlas_splice('topshot_resolve_unmapped_via_atlas', 'f0098e13e55c6fb7a7f4ea35aee1901b', '56aba4b0bd4c64109d18d519c7ac2a7b', $q$'nba'$q$, 1);
    PERFORM pg_temp._atlas_splice('atlas_editions_dispatch', '073dfd645494cbcb42b6229f7dc4cb62', 'ab3b578485a05bff4d96481e29d562fe', $q$'nba'$q$, 1, ARRAY[ROW($q$'{"content-type":"application/json","connect-protocol-version":"1","origin":"https://nbatopshot.com","referer":"https://nbatopshot.com/","user-agent":"Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0 Safari/537.36"}'$q$, $q$public.atlas_market_headers('nba')$q$, 1)::pg_temp._atlas_splice_pair]);
    PERFORM pg_temp._atlas_splice('topshot_pack_supply_tick', '4873f9b0df9ec441ca77df3e3b5c50b8', '6ac8b92ff5e9e2094df74be613836a94', $q$'nba'$q$, 1, ARRAY[ROW($q$'{"content-type":"application/json","connect-protocol-version":"1","origin":"https://nbatopshot.com","referer":"https://nbatopshot.com/","user-agent":"Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0 Safari/537.36"}'$q$, $q$public.atlas_market_headers('nba')$q$, 1)::pg_temp._atlas_splice_pair]);
    PERFORM pg_temp._atlas_splice('atlas_market_dispatch', '12467ba9ddd0876f410fef643268f3e2', '98a45281778d784050f0f5fa26850979', $q$p$q$, 1);
    PERFORM pg_temp._atlas_splice('atlas_pack_dispatch', 'c5269825a01024bf7524579decf1e0d1', 'e2ec23ea79f6ee1cf3bb1c8f6fea89f7', $q$p_product$q$, 1);
    PERFORM pg_temp._atlas_splice('atlas_wallet_pack_counts_begin', '68bad51c570da489db85bd0b3814797d', 'b7424635eb1982547648c7bf112422da', $q$p_product$q$, 1);
    PERFORM pg_temp._atlas_splice('autograph_sweep_tick', 'f01220c13feebcc24683856238351f5d', '49176c316d607f2e8c1455a2fc74516e', $q$s.product$q$, 1);
    PERFORM pg_temp._atlas_splice('run_atlas_ownership_stage_lane', '9410dc182e55ea38ea6ae6f27245d96b', 'f865153cb7220aee9f5a190673b0d47f', $q$r.product$q$, 1);
    PERFORM pg_temp._atlas_splice('run_atlas_pack_sales_lane', 'e671e962d3f827771338c005d84fd399', '887db8f9193dbef372fac46265f3ef58', $q$s.product$q$, 2);
    PERFORM pg_temp._atlas_splice('atlas_pack_market_request_page', '0c52db8fe9c1c66d6f8eb9d06becde63', '513653aded441289548ef4aed75cceeb', $q$p_product$q$, 1, ARRAY[ROW($q$jsonb_build_object('content-type', 'application/json', 'connect-protocol-version', '1',
                 'origin', v_site, 'referer', v_site || '/',
                 'user-agent', 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0 Safari/537.36')$q$, $q$public.atlas_market_headers(p_product)$q$, 1)::pg_temp._atlas_splice_pair]);
    PERFORM pg_temp._atlas_splice('atlas_supply_request_page', '9691bb38c60c82891ac35e0c32b312e3', 'e89e785a0876b2507a96940bc77c4911', $q$p_product$q$, 1, ARRAY[ROW($q$'{"content-type":"application/json","connect-protocol-version":"1","origin":"https://nbatopshot.com","referer":"https://nbatopshot.com/","user-agent":"Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0 Safari/537.36"}'$q$, $q$CASE WHEN p_product = 'nba' THEN public.atlas_market_headers('nba') ELSE '{"content-type":"application/json","connect-protocol-version":"1","origin":"https://nbatopshot.com","referer":"https://nbatopshot.com/","user-agent":"Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0 Safari/537.36"}'::jsonb END$q$, 1)::pg_temp._atlas_splice_pair]);
END $mig$;

DROP FUNCTION pg_temp._atlas_splice(text, text, text, text, integer, pg_temp._atlas_splice_pair[]);
DROP TYPE pg_temp._atlas_splice_pair;

-- ── nothing changed: the helpers answer exactly what the literals said ──────────────────────────────────────────
DO $check$
DECLARE v_bad text; v_n integer;
BEGIN
  IF public.atlas_public_base('nba', 'atlas_market_dispatch') <> 'https://api.production.atlas.dapperlabs.com/public/atlas.v1.'
     OR public.atlas_public_base('nfl', 'atlas_market_dispatch') <> 'https://api.production.atlas.dapperlabs.com/public/atlas.v1.'
     OR public.atlas_public_base('nba', 'no-such-lane') <> 'https://api.production.atlas.dapperlabs.com/public/atlas.v1.' THEN
    RAISE EXCEPTION 'atlas_public_base does not answer the original host on apply';
  END IF;
  IF public.atlas_market_headers('nba') <> '{"content-type":"application/json","connect-protocol-version":"1","origin":"https://nbatopshot.com","referer":"https://nbatopshot.com/","user-agent":"Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0 Safari/537.36"}'::jsonb
     OR public.atlas_market_headers('nfl') ->> 'origin' <> 'https://nflallday.com'
     OR public.atlas_market_headers('disney') <> public.atlas_market_headers('nba') THEN
    RAISE EXCEPTION 'atlas_market_headers changed its answer on apply';
  END IF;
  -- every seeded lane is a function that now reads its base from the helper and carries no host literal
  SELECT string_agg(r.lane, ', '), count(*) INTO v_bad, v_n
    FROM public.atlas_host_routing r
    LEFT JOIN pg_proc p ON p.pronamespace = 'public'::regnamespace AND p.proname = r.lane
   WHERE r.lane <> '*'
     AND (p.oid IS NULL OR strpos(p.prosrc, 'public.atlas_public_base(') = 0
          OR strpos(p.prosrc, 'api.production.atlas.dapperlabs.com') > 0);
  IF v_n > 0 THEN RAISE EXCEPTION 'not routed through atlas_public_base: %', v_bad; END IF;
  IF (SELECT count(*) FROM public.atlas_host_routing WHERE lane <> '*') <> 24 THEN
    RAISE EXCEPTION 'expected 24 routed lanes';
  END IF;
  IF has_function_privilege('anon', 'public.atlas_public_base(text, text)', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.atlas_named_ua(text)', 'EXECUTE') THEN
    RAISE EXCEPTION 'a routing helper is executable by anon/authenticated';
  END IF;
END $check$;
