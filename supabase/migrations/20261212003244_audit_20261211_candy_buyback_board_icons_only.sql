-- audit_20261211_candy_buyback_board_icons_only
--
-- Follow-up to 20261212003146, found reading its first output (2026-12-11 ~4:35 PM PT): the
-- October receiver Bh43uN… now holds 2,938 Candy assets, 2,739 of them NOT ICONs (DC comics,
-- DC3 Super Power Packs, 2024 Uncut Diamonds …) across 266 sets, and only 199 ICONs. On 11-08
-- it held 1,067 Base ICONs; today 1. So that wallet is a general Candy wallet whose non-ICON
-- stock did not come from the ICON buyback (the buyback bought only MLB ICONs, per both blog
-- posts), and calling those 2,739 "sold back" would be a false claim. The December receiver
-- (8nD7st…) is 12,214 ICONs of 12,216 cards, so it is unaffected.
--
-- Fix: the board counts ICON sets only (set name contains "ICON", case-insensitive: Candy
-- spells it ICONs and ICONS). Same columns, so the wrapper is recreated unchanged.
--
-- Rollback: re-run the CREATE MATERIALIZED VIEW / index / grants / view block of 20261212003146.

DROP VIEW public.candy_buyback_board;
DROP MATERIALIZED VIEW public.mv_candy_buyback_board;

CREATE MATERIALIZED VIEW public.mv_candy_buyback_board AS
SELECT
  COALESCE(x.evidence->>'window_label', x.decided_at::date::text) AS window_label,
  x.decided_at::date AS identified_on,
  w.set_name,
  count(*)::int AS cards,
  count(DISTINCT w.edition_key)::int AS editions
FROM public.candy_holder_board_exclusions x
JOIN public.wallet_moments_cache w
  ON w.wallet_address = x.wallet_address
 AND w.collection_id = '209ade70-32c5-4470-bc7c-4793d660f713'::uuid
WHERE x.holder_kind = 'candy_buyback'
  AND w.set_name ILIKE '%icon%'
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
  'Candy ICON buybacks: MLB ICONs Candy still holds in each buyback window''s receiving wallet (candy_holder_board_exclusions holder_kind=candy_buyback), per ICON set; non-ICON assets in those wallets are not counted (the buyback bought only ICONs). Census-based (wallet_moments_cache); refreshed hourly by pg_cron rpc-refresh-candy-buyback-board. Read by lib/insights/candy-board.ts (Scarcity tab). 2026-12-11.';
