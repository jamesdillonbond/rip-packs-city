-- audit_20261224_topshot_auction_list_reads_100_not_20
-- NOT APPLIED. Waits for Trevor's yes (auto mode refused it 2026-12-24 ~12:28 PM PT). Once applied, move this file to
-- supabase/migrations/<version>_audit_20261224_topshot_auction_list_reads_100_not_20.sql.
--
-- WHAT IS WRONG: the lane asks ListAuctions with no limit. Top Shot answers 20, newest created first, and says
--   hasNextPage. When it listed a batch of coming auctions (12-24 ~11 AM PT), four live or coming ones fell off that
--   page and stopped being refreshed: the Luka Doncic Trade Ticket auction opened at noon and still read 'draft', and
--   "5 Silver Forge Packs" ended at noon and still read 'open', so its result is not stored.
-- CHANGE: the list request asks for 100 (measured 12:30 PM PT: limit is honoured; 100 rows, 158 KB, back to 11-20). One
--   string in the function; everything else stays as it is (premise and result checked).
-- SIDE EFFECT, wanted: about 45 finished auctions from 11-20 to 12-04 arrive for "What winning took". Their eligible
--   values are read once each, two a tick, after any open auction's.
--
-- anon-exec: unchanged (topshot_atlas_auctions_tick) - CREATE OR REPLACE of an existing function, ACL preserved.
-- REVERT: the same splice the other way ('{"product":"nba","limit":100}' back to '{"product":"nba"}').

DO $splice$
DECLARE
  c_fn  constant regprocedure := 'public.topshot_atlas_auctions_tick()'::regprocedure;
  c_old constant text := 'body := ''{"product":"nba"}''::jsonb';
  c_new constant text := 'body := ''{"product":"nba","limit":100}''::jsonb';
  v_src text;
  v_def text;
BEGIN
  SELECT prosrc INTO v_src FROM pg_proc WHERE oid = c_fn;
  IF position(c_new in v_src) > 0 THEN
    RETURN;  -- already applied: replay is a no-op
  END IF;
  IF md5(v_src) <> '658d513849149fdf7b2bab37d3c79765' THEN
    RAISE EXCEPTION 'premise: topshot_atlas_auctions_tick changed since read (md5 %)', md5(v_src);
  END IF;
  v_def := pg_get_functiondef(c_fn);
  IF (length(v_def) - length(replace(v_def, c_old, ''))) / length(c_old) <> 1 THEN
    RAISE EXCEPTION 'the list request body is not there exactly once';
  END IF;
  EXECUTE replace(v_def, c_old, c_new);
  IF (SELECT prosrc FROM pg_proc WHERE oid = c_fn) <> replace(v_src, c_old, c_new) THEN
    RAISE EXCEPTION 'post: body did not land';
  END IF;
END
$splice$;
