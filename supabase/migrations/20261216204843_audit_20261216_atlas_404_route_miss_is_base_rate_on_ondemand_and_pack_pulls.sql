-- audit_20261216_atlas_404_route_miss_is_base_rate_on_ondemand_and_pack_pulls
-- APPLIED 2026-12-16 12:48 PM PT (Claude Code cloud, attended; Trevor: "Keep going").
-- Inbox 2026-12-16T1635Z item 1 + 2026-12-16T1940Z item 1 (daytime monitor).
--
-- WHY: check_edge_fn_http_failures() graded the atlas-ondemand and pack-pulls arms "any 4xx other than
-- 403/429 -> high". Atlas answers a base-rate `404 page not found` on a small share of reads (every other
-- Atlas lane already files it at info: editions 0.6 %, market 0.2 %, pack-book 0.4 %, pack-supply 1.4 %),
-- so the arms paged HIGH while delivering: 24 h at apply time — on-demand 22 x 404 beside ~600 x 200
-- (all `pack-sales:{nba,nfl}:head`, scheduled callers, not user lookups); pack-pulls 2 x 404 beside ~90 x 200.
--
-- WHAT: in those two arms only, a 404 whose body starts `404 page not found` follows the 403/429 rule —
-- info, unless in the window the lane got no 200 and 3+ 4xx (blocked) — and the row text says so (the
-- on-demand text also names the scheduled callers that log to atlas_ondemand_requests). Any other 404
-- body, and every other 4xx, still pages high. md5-premised splice of the live body
-- (b7bbcf4e288a1b531e2421fef89ab1fb -> 875af14c9d3b395d377ed7fb68109707), four anchors asserted unique,
-- header kept from pg_get_functiondef.
--
-- MEASURED (2 h window, same minute): BEFORE dapper-atlas-ondemand-upstream-404 high,
-- dapper-pack-pulls-upstream-404 high; AFTER both info; the two 403 rows unchanged (info).
--
-- anon-exec: revoked (check_edge_fn_http_failures) — unchanged ACL; anon EXECUTE asserted false in the block.
--
-- REVERT: re-run this block with each (old, new) pair swapped and the premise md5 set to
--   875af14c9d3b395d377ed7fb68109707 — restores body b7bbcf4e288a1b531e2421fef89ab1fb
--   (20261215054648 + the splices before it).

DO $mig$
DECLARE
  v_src text; v_new text; v_def text;
  sev_old constant text := E'''severity'', CASE WHEN g.status_code IN (403, 429)\n';
  sev_new constant text := E'''severity'', CASE WHEN (g.status_code IN (403, 429)\n'
                        || E'                                 OR (g.status_code = 404 AND g.sample LIKE ''404 page not found%''))\n';
  a1 constant text := E'      WHEN ''atlas-ondemand'' THEN\n        jsonb_build_object(\n          ' || sev_old;
  a2 constant text := E'      WHEN ''pack-pulls'' THEN\n        jsonb_build_object(\n          ' || sev_old;
  t1 constant text := '|| ''when, in the window, the lane got no 200 and 3+ 4xx (blocked, not challenged), or for any other 4xx. ''';
  t1n constant text := '|| ''when, in the window, the lane got no 200 and 3+ 4xx (blocked, not challenged), or for any other 4xx. ''
                      || ''A 404 with body "404 page not found" is Atlas''''s base-rate route miss (every Atlas lane files it at '
                      || 'info; scheduled callers such as pack-sales:*:head also log here -- atlas_ondemand_requests.fn names them) '
                      || 'and follows the 403/429 rule (2026-12-16). ''';
  t2 constant text := '''or for any other 4xx. 200s in window: '' || COALESCE((SELECT dl.ok200 FROM dlane dl WHERE dl.lane = g.lane), 0)
                      || ''. Body: '' || COALESCE(g.sample, ''(empty)'')
        )
      WHEN ''drop-windows''';
  t2n constant text := '''or for any other 4xx (a 404 "404 page not found" is Atlas''''s base-rate route miss and follows the 403/429 '
                      || 'rule, 2026-12-16). 200s in window: '' || COALESCE((SELECT dl.ok200 FROM dlane dl WHERE dl.lane = g.lane), 0)
                      || ''. Body: '' || COALESCE(g.sample, ''(empty)'')
        )
      WHEN ''drop-windows''';
  FUNCTION_NAME constant regprocedure := 'public.check_edge_fn_http_failures(interval)'::regprocedure;
BEGIN
  SELECT prosrc INTO v_src FROM pg_proc WHERE oid = FUNCTION_NAME;
  IF md5(v_src) <> 'b7bbcf4e288a1b531e2421fef89ab1fb' THEN
    RAISE EXCEPTION 'premise: check_edge_fn_http_failures changed since read (md5 %)', md5(v_src);
  END IF;
  IF (length(v_src) - length(replace(v_src, a1, ''))) / length(a1) <> 1 THEN RAISE EXCEPTION 'anchor a1'; END IF;
  IF (length(v_src) - length(replace(v_src, a2, ''))) / length(a2) <> 1 THEN RAISE EXCEPTION 'anchor a2'; END IF;
  IF (length(v_src) - length(replace(v_src, t1, ''))) / length(t1) <> 1 THEN RAISE EXCEPTION 'anchor t1'; END IF;
  IF (length(v_src) - length(replace(v_src, t2, ''))) / length(t2) <> 1 THEN RAISE EXCEPTION 'anchor t2'; END IF;
  v_new := replace(v_src, a1, replace(a1, sev_old, sev_new));
  v_new := replace(v_new, a2, replace(a2, sev_old, sev_new));
  v_new := replace(v_new, t1, t1n);
  v_new := replace(v_new, t2, t2n);
  IF (length(v_new) - length(replace(v_new, '404 page not found%', ''))) / length('404 page not found%') <> 2 THEN
    RAISE EXCEPTION 'post: expected the 404 clause in exactly two arms';
  END IF;
  -- keep the live header: splice the body inside pg_get_functiondef (the body appears there verbatim once)
  v_def := pg_get_functiondef(FUNCTION_NAME);
  IF (length(v_def) - length(replace(v_def, v_src, ''))) / length(v_src) <> 1 THEN RAISE EXCEPTION 'def does not carry prosrc verbatim'; END IF;
  EXECUTE replace(v_def, v_src, v_new);
  IF (SELECT md5(prosrc) FROM pg_proc WHERE oid = FUNCTION_NAME) <> md5(v_new) THEN RAISE EXCEPTION 'post: body did not land'; END IF;
  IF has_function_privilege('anon', 'public.check_edge_fn_http_failures(interval)', 'EXECUTE') THEN RAISE EXCEPTION 'post: anon-executable'; END IF;
END $mig$;
