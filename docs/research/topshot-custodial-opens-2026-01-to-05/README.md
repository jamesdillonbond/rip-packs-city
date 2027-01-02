# Top Shot packs opened in Dapper custody, January to mid-May 2026

Every delivery of Top Shot Moments from Dapper's delivery accounts to a collector where the transaction
has no `PackNFT.Opened`. Public chain data, read from Flow's public access node on 2027-01-01.
Loaded into `public.topshot_custodial_deliveries` (migration `20270101234126`).

- **Range:** blocks 137,650,000 to 151,649,999 (2026-01-01 to 2026-05-15 PT).
- **Counts:** 333,597 deliveries, 923,284 Moments, 13,312 wallets.
  - `p` pack 331,160 · `a` Trade-In Auction win 1,475 · `m` rewards-store purchase 947, sent by hand 4 · `b` bulk transfers 11 (five wallets)

## Files

- `wallets.txt`: one wallet per line; the first line is index 0.
- `part-NN.txt`: one delivery per line, `block ms wallet kind nft,nft,…`. In each file the first line's block
  and millisecond time are absolute and every later line's are the difference from the line above.
- `scan-deliveries.py`: the event scan (`python3 scan-deliveries.py <from> <to> <concurrency> [seconds]`).

## Method

1. `TopShot.Withdraw` from `0xe1f2a091f7bb5245`, `0xb6f2481eba4df97b`, `0xfa57101aa0d55954` or
   `0xb5b717909b9c5ea5`, joined to `TopShot.Deposit` on transaction and Moment id, 250 blocks a call.
2. Drop every transaction that also emits `PackNFT.Opened` (those are in `pack_rips`).
3. Read each remaining transaction's script. The standard one-recipient delivery script is a pack. The
   multi-recipient batches, always a Wednesday about 5 PM PT, are Trade-In Auction wins. The rest
   are purchases from Top Shot's rewards store (947 of 951 match `topshot_store_sales`). In the table those take `kind = 'store'`.

## Checks

- rigged, January to April: 2,375 deliveries and 7,854 Moments, identical to his Dune ledger.
- 25 collectors: `PackNFT` opens in the scan equal `pack_rips` less boxes and cases, exactly, for all 25.
- One-Moment deliveries are packs: 80 % match a one-Moment pack live that week (Fast Break wins, Top Shot This,
  Chance Hit, quest rewards), and the rest fall on the four Guaranteed Hit drops, whose ~18,300 opens with no
  `PackNFT` leave room for all of them.

- **Re-checked for the whole year the same evening.** Mid-May to December 31: 366,948 packs with a `PackNFT`, and 53 more
  opened in custody, the last on June 24 (added by migration `20270102022458`). Everything else Dapper delivered was a store purchase,
  an auction win or a handful of transfers. Ranked from the chain alone, all 20,489 wallets, the top 11 come out the same.
- One-Moment packs: 80.5 % matched, 16.2 % in the Guaranteed Hit weeks, 3.2 % tied to neither. ⚠ A match is weak
  evidence: drop pools are broad. For packs of two or more, 98.9 % fit a drop of their size (one Moment off allowed), and
  so do 96.0 % of same-day groups shuffled at random. The counters below are the evidence.
- **Top Shot's own opened counters.** Drops launched January 1 to April 21, boxes and cases out: 409,686 opened, 303,067
  more than `pack_rips` has for them. Found here: 331,160, the rest being older drops. By size, needed against found:
  three 200,850 / 205,837, five 33,380 / 34,346, one 51,565 / 69,749, two 10,204 / 13,483, four 5,762 / 6,086, six
  1,306 / 1,574. Older one-Moment drops had 115,529 such opens in all, room enough for the one-Moment gap.
- **Every sender, all year.** A second read of all 154,432 block ranges gave the same event count in every one. No account
  but Dapper's two sends packs. For 13 leading collectors, every Dapper delivery is a pack or a known non-pack: 0 left over.

## Limits

- The public node starts at block 137,390,146 (late December 2025). Older openings still need Dune, and the
  next network upgrade is expected to move that floor.
