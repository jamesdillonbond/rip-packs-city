-- audit_20261216_fast_break_atlas_lane_old_host
--
-- Follow-up to 20261217032212, the same evening (2026-12-16 ~7:45 PM PT). The two new lanes called the
-- builder-documented mount, nbatopshot.com/api/atlas/public. pg_net sends every request of a tick at the
-- same moment, and that mount does not take concurrency well:
--   paced one a second (12-16, 208 calls of three kinds):   3 timeouts, 0 other failures;
--   sent together (two bursts of 12, then this lane's first seven ticks with 4 to 10 requests
--   in flight; 51 calls):                                   2 plain-text 404s and 8 timeouts
--                                                           (5 of them in DNS).
-- The host RPC's other 28 Atlas functions use, api.production.atlas.dapperlabs.com/public, answered the
-- same three methods with the same payloads and took an unpaced burst of 20 with 20 x 200. So both
-- lanes move to that host. The User-Agent naming RPC stays. timeout_milliseconds drops 15000 -> 10000:
-- a timed-out pg_net request holds the requests queued behind it for its whole timeout
-- (inbox 2026-12-17T0345Z).
--
-- HOW: an md5-premised splice of each live body (two string replacements), so the 16 KB function is not
-- retyped. It refuses to run if either body is not the one 20261217032212 created, and asserts the
-- result. Replaying it over an already-spliced body is a no-op.
--   fast_break_atlas_tick              816b58d8dd7cb8215005d520b191dd42 -> 24a5008381405140641182cf3910a4d1
--   topshot_market_summary_check_tick  bb6b7ad42d8b64b1d648f4fba8b4912d -> 24fae4a63168b898b920fa2f32a74ad7
--
-- REVERT: the same splice with the two strings swapped (and the md5 pairs reversed).
--
-- anon-exec: unchanged (fast_break_atlas_tick) — body splice through the function's own definition, same signature; ACL preserved, verified anon=false.
-- anon-exec: unchanged (topshot_market_summary_check_tick) — body splice through the function's own definition, same signature; ACL preserved, verified anon=false.
DO $splice$
DECLARE
  c_old constant text := 'https://nbatopshot.com/api/atlas/public/atlas.v1.';
  c_new constant text := 'https://api.production.atlas.dapperlabs.com/public/atlas.v1.';
  c_t_old constant text := 'timeout_milliseconds := 15000';
  c_t_new constant text := 'timeout_milliseconds := 10000';
  r     record;
  v_def text;
  v_md5 text;
BEGIN
  FOR r IN
    SELECT * FROM (VALUES
      ('public.fast_break_atlas_tick()', '816b58d8dd7cb8215005d520b191dd42', 4, '24a5008381405140641182cf3910a4d1'),
      ('public.topshot_market_summary_check_tick()', 'bb6b7ad42d8b64b1d648f4fba8b4912d', 1, '24fae4a63168b898b920fa2f32a74ad7')
    ) AS v(fn, old_md5, n_timeouts, new_md5)
  LOOP
    SELECT md5(p.prosrc), pg_get_functiondef(p.oid) INTO v_md5, v_def
      FROM pg_proc p WHERE p.oid = r.fn::regprocedure;
    IF v_md5 = r.new_md5 THEN
      CONTINUE;
    END IF;
    IF v_md5 <> r.old_md5 THEN
      RAISE EXCEPTION '% is not the body 20261217032212 created (prosrc md5 %, expected %)', r.fn, v_md5, r.old_md5;
    END IF;
    IF (length(v_def) - length(replace(v_def, c_old, ''))) / length(c_old) <> 1
       OR (length(v_def) - length(replace(v_def, c_t_old, ''))) / length(c_t_old) <> r.n_timeouts THEN
      RAISE EXCEPTION '% does not hold the expected strings (host once, timeout % times)', r.fn, r.n_timeouts;
    END IF;
    EXECUTE replace(replace(v_def, c_old, c_new), c_t_old, c_t_new);
    SELECT md5(p.prosrc) INTO v_md5 FROM pg_proc p WHERE p.oid = r.fn::regprocedure;
    IF v_md5 <> r.new_md5 THEN
      RAISE EXCEPTION '% spliced to md5 %, expected %', r.fn, v_md5, r.new_md5;
    END IF;
  END LOOP;
END
$splice$;
