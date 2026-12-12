-- audit_20261211_candy_buyback_board
--
-- Trevor, 2026-12-11 4:17 PM PT: keep pushing the Candy roadmap; research the collection's news.
-- Candy ran two ICON buybacks this autumn ("Sell It Back", blog 10-06 and 11-29): collectors
-- signed their ICONs over to Candy for Candy Credits ($0.50 a 2026 ICON, $0.25 a 2021-25 one).
-- Those cards leave collector hands for good unless Candy re-sells them, which is supply news
-- a collector cannot read anywhere else. The census already knows both receiving wallets
-- (candy_holder_board_exclusions, holder_kind = 'candy_buyback'; the December one added in
-- 20261212002631). This publishes what they hold, per set and per window, for the Candy
-- insights board's Scarcity tab.
--
-- Objects:
--   * evidence.window_label on the two buyback rows — the window's display name. A future
--     window's row carries its own label; the board needs no code change for it.
--   * mv_candy_buyback_board — one row per (window, set): cards Candy holds from that window.
--     Measured cold: 12k buffers / 5.7 s for the underlying read, so it is a matview refreshed
--     hourly (pg_cron :19), not a view read on every board render.
--   * candy_buyback_board — the security_invoker view the board reads (service_role only, like
--     every other candy_* board view).
-- What it is NOT: a count of every card ever sold back. A card Candy later re-sells or moves
-- out of the receiving wallet leaves this count, and a card sold back that the census has not
-- yet credited (a lap is ~8 h) is not in it yet. The board copy says "Candy still holds".
--
-- Rollback:
--   SELECT cron.unschedule('rpc-refresh-candy-buyback-board');
--   DELETE FROM public.board_mv_refresh_watchlist WHERE matview_name = 'mv_candy_buyback_board';
--   DROP VIEW public.candy_buyback_board; DROP MATERIALIZED VIEW public.mv_candy_buyback_board;
--   UPDATE public.candy_holder_board_exclusions SET evidence = evidence - 'window_label'
--    WHERE holder_kind = 'candy_buyback';

UPDATE public.candy_holder_board_exclusions
   SET evidence = evidence || jsonb_build_object('window_label', 'Oct 2026')
 WHERE wallet_address = 'Bh43uNnQgFC11gS5bQ6sE8sJVBNBSQi95PjN1U2fUAC3' AND holder_kind = 'candy_buyback';

UPDATE public.candy_holder_board_exclusions
   SET evidence = evidence || jsonb_build_object('window_label', 'Nov–Dec 2026')
 WHERE wallet_address = '8nD7stModHb7crpUWq3Q1mwDxHmciDa2gbLwKcKp7v7f' AND holder_kind = 'candy_buyback';

CREATE MATERIALIZED VIEW public.mv_candy_buyback_board AS
SELECT
  COALESCE(x.evidence->>'window_label', x.decided_at::date::text) AS window_label,
  x.decided_at::date AS identified_on,
  COALESCE(NULLIF(w.set_name, ''), 'Unknown set') AS set_name,
  count(*)::int AS cards,
  count(DISTINCT w.edition_key)::int AS editions
FROM public.candy_holder_board_exclusions x
JOIN public.wallet_moments_cache w
  ON w.wallet_address = x.wallet_address
 AND w.collection_id = '209ade70-32c5-4470-bc7c-4793d660f713'::uuid
WHERE x.holder_kind = 'candy_buyback'
GROUP BY 1, 2, 3;

CREATE UNIQUE INDEX mv_candy_buyback_board_uq ON public.mv_candy_buyback_board (window_label, set_name);

REVOKE ALL ON public.mv_candy_buyback_board FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.mv_candy_buyback_board TO service_role;

CREATE VIEW public.candy_buyback_board WITH (security_invoker = on) AS
SELECT window_label, identified_on, set_name, cards, editions
FROM public.mv_candy_buyback_board;

REVOKE ALL ON public.candy_buyback_board FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.candy_buyback_board TO service_role;

COMMENT ON VIEW public.candy_buyback_board IS
  'Candy ICON buybacks: cards Candy still holds in each buyback window''s receiving wallet (candy_holder_board_exclusions holder_kind=candy_buyback), per set. Census-based (wallet_moments_cache); refreshed hourly by pg_cron rpc-refresh-candy-buyback-board. Read by lib/insights/candy-board.ts (Scarcity tab). 2026-12-11.';

-- ONE-statement command (__tests__/migration-cron-command-is-one-statement.test.ts: a `SET …; REFRESH …` command
-- can freeze the scheduler). As first applied it carried a `SET statement_timeout` prefix; jobid 1000 was altered to
-- this single statement the same evening (cron.alter_job, ledger 12-11 4:40 PM PT). The postgres role's 120 s global
-- budget covers it (measured cold 5.7 s).
SELECT cron.schedule(
  'rpc-refresh-candy-buyback-board',
  '19 * * * *',
  $cron$REFRESH MATERIALIZED VIEW CONCURRENTLY public.mv_candy_buyback_board$cron$
);

INSERT INTO public.board_mv_refresh_watchlist (matview_name, max_stale_hours, is_active, note)
VALUES ('mv_candy_buyback_board', 6, true,
        'backs the /insights/candy-mlb Scarcity tab buyback table (candy_buyback_board wrapper); pg_cron rpc-refresh-candy-buyback-board 19 * * * *')
ON CONFLICT DO NOTHING;
