# Top Shot rewards store: record what Trade Tickets buy (built 2026-12-24, not applied)

Trevor, 12-24 8:06 PM PT: "we need to figure out how to pick up transactions around using trade tickets in the top shot
rewards store. That's now a way to procure moments and packs". Auto mode refused step 1 at 8:35 PM PT; it waits for his yes in chat.

## What was measured (12-24, 8:25 to 8:45 PM PT)

- Top Shot publishes every store sale of a single Moment: `StorefrontService/ListStorefrontSales`, by edition or Moment id
  (order id, serial, price, tickets or points, buyer, time). Newest first, 100 a page. ⛔ Its `buyer` object carries an
  internal account id: never store it.
- **716 Moments** reached saved wallets from `0xe1f2a091f7bb5245` between the store's opening (12-11 1:24 PM PT) and 12-23.
  **686 are ticket purchases**: same buyer, same minute, 6,904 tickets, 32 wallets. RPC files all 716 as $0 pack pulls, and each
  one shows as a one-Moment pack opening in pack history. The other 30 have no store sale and no label from Top Shot.
- Store-wide, on the 584 editions those came from: 4,959 ticket sales, 18,927 tickets, 579 buyers. 2,863 sales were for 1
  ticket, 1,118 for 2; the dearest was 295. A floor on the store's size: other editions are not counted yet.
- What a ticket bought, at today's lowest asks, on 54 editions sold there since 12-18: $0.09 to $0.44, most near $0.20. The
  lowest listing on Top Shot was $0.19, so Trevor's ticket value (11-14: the lowest price any Moment is listed at) holds up.

## Apply, in order

1. `20261224-topshot-rewards-store-1-recorder.sql`: two new tables, one function, one index on `chain_arrival_probes`, one routing
   row, one pg_cron job (every minute, 8 reads at most). Touches no sale, price or wallet. Test:
   `…-1-recorder.test.sql` → `supabase/tests/run_topshot_store_sales_lane.sql`, with its pin.
   `topshot_store_reads` needs a line in `__tests__/atlas-pgnet-lanes-are-attributed-by-the-4xx-arm.test.ts` (it logs each request
   in `atlas_ondemand_requests`, fn `store-sales:nba`). The arrivals are read in about 90 minutes, every edition in about 33 hours.
2. `20261224-topshot-rewards-store-3-display.patch`: labels. Harmless before step 3.
3. `20261224-topshot-rewards-store-2-wallets.sql`: **changes what 32 wallets show.** Store purchases get their own type and a cost
   of tickets x the lowest listing; the lane stops filing new ones as pulls and moves the 686 at its next :41 run, which also
   retires those pack openings. Test: replaces `supabase/tests/apply_chain_arrival_pack_pulls.sql`. Afterwards, on its own:
   `ALTER TABLE public.moment_acquisitions VALIDATE CONSTRAINT chk_acquisition_method;`. `get_wallet_transaction_history` has no scratch
   test: read one wallet back before and after.

## Not solved

- **Packs.** Ticket prices are published (`ExchangeService/GetExchangeRules`: Standard Forge 15, Star 20, Silver 100, Gold 950,
  Carbon 5,000), but no public method found says which delivered pack was bought: `ListStorefrontSales` was empty for two Forge
  packs, and Forge packs are also auction prizes. RPC sees them arrive with no price.
- **Points store (April to August Moments, packs to October).** `ProgressionService/ListPointsFeed` lists redemptions with buyer, points
  and time, but no Moment or pack id.
- **A public board** (what the store sells, tickets against today's ask) is worth building once step 1 has run for a day.
