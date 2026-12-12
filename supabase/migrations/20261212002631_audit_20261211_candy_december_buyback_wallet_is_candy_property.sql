-- audit_20261211_candy_december_buyback_wallet_is_candy_property
--
-- Trevor, 2026-12-11 4:17 PM PT: "continue … our Candy roadmap … research recent updates and
-- news from the collection". Candy's blog (11-29, "Sell It Back: Reintroducing the Candy ICON
-- Buyback") reopened the ICON buyback through 12-11: collectors sign an on-chain transfer of
-- an MLB ICON to Candy for $0.50 (2026) / $0.25 (2021-25) in Candy Credits; the ICONs become
-- Candy's property. The October window's receiver (Bh43uN…) has been excluded since 11-08.
-- This window used a NEW receiver, and it ranked #1 on every Candy collector surface.
--
-- 8nD7stModHb7crpUWq3Q1mwDxHmciDa2gbLwKcKp7v7f — measured 2026-12-11 ~4:40-5:05 PM PT:
--   * Census (wallet_moments_cache): 12,216 Candy cards, 12,214 of them ICONs, first seen 11-25;
--     0 sales as buyer or seller, 0 listings, 0 offers, 0 pack trades.
--   * Chain (public Solana RPC): 4,860 transactions 11-24 → 12-11 (1,375 on 12-11, the window's
--     last day); 25 sampled: every one a Core Transfer into this wallet, fee payer Candy's
--     8HRkR2… (22) or Candy's known 2K9BZn… (3), co-signed by Candy's 2H4yuY… and by the
--     card's previous owner — 20 different owners in 25, including two active collectors that
--     trade on Magic Eden (AeK1ff…, 3gHk1g…). 8 of 8 sampled census rows re-read on chain as
--     owned by this wallet.
--   * Where it was counted as a collector: #1 on the Candy holder board (6,141 census-set
--     serials); top owner of 449 of 21,374 Candy editions (holds 2,829); a Top Fan on 615 Candy
--     player pages (#1 on 80) and 31 team pages.
-- Same evidence shape as the 11-08 row for Bh43uN…, so the same kind (`candy_buyback`): it
-- joins candy_house_wallets (scarcity "held by Candy", special-serial and edition-holder
-- boards) and the exclusion list (holder board, edition top owners, player top collectors,
-- top fans, pack market). The exclusion list's own rule lifts the row the moment the wallet
-- trades.
--
-- Rollback: DELETE FROM public.candy_holder_board_exclusions
--   WHERE wallet_address = '8nD7stModHb7crpUWq3Q1mwDxHmciDa2gbLwKcKp7v7f';
--   then REFRESH MATERIALIZED VIEW CONCURRENTLY public.mv_candy_holder_board (the other boards
--   follow on their own pg_cron schedules: jobids 436, 846, 920, 956).

INSERT INTO public.candy_holder_board_exclusions (wallet_address, reason, evidence, decided_by, holder_kind) VALUES
  ('8nD7stModHb7crpUWq3Q1mwDxHmciDa2gbLwKcKp7v7f',
   'Candy ICON Buyback wallet, December window (identified 2026-12-11): collectors sold MLB ICONs back to Candy for Candy Credits in the 11-29 to 12-11 Sell It Back window; each transfer is signed by the previous owner and Candy, with Candy paying the fee. Candy property, not a collector.',
   jsonb_build_object('measured_at','2026-12-11','census_cards',12216,'census_icons',12214,'first_seen','2026-11-25',
     'chain_txs',4860,'chain_window','2026-11-24/2026-12-11','sampled_txs',25,
     'distinct_previous_owners_in_sample',20,'fee_payers','8HRkR2 (22), 2K9BZn (3, Candy)','co_signer','2H4yuY (Candy)',
     'sampled_mints_owned_on_chain','8 of 8',
     'source','https://blog.candy.io/sell-it-back-introducing-the-candy-icon-buyback/',
     'counted_as_collector_before', jsonb_build_object('holder_board_rank',1,'holder_board_serials',6141,
        'edition_top_owner',449,'player_top_fan_rows',615,'player_top_fan_rank1',80,'team_top_fan_rows',31),
     'market_activity',jsonb_build_object('sales',0,'listings',0,'offers',0,'pack_trades',0)),
   'Cowork under Trevor''s request, 2026-12-11',
   'candy_buyback')
ON CONFLICT DO NOTHING;

REFRESH MATERIALIZED VIEW CONCURRENTLY public.mv_candy_holder_board;
