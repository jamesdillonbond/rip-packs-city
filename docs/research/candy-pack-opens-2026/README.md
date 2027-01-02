# Who opened every 2026 Candy pack (2027-01-01)

`opens.csv`: 4,439 openings of 2026 MLB packs (Base Series 2,346, All-Star 1,940, Gold 153) by 494 wallets, read from Solana. Loaded into `candy_pack_opens` with `source = 'chain'`.

**How an opening looks on chain.** The pack token is minted to Candy's minter (`BhA2Bfd8…`), sent to the buyer, and sent back to the minter when the buyer opens it, a median of 2 hours later (Gold: 15 minutes). On November 5–6 the returned tokens moved to the treasury (`jiY25V…`). The opener is the last collector who held the token before it went back.

**Method.** `getProgramAccounts` lists every token of the three pack collections (5,131). For each of the 4,463 Candy holds again, read its transactions oldest first, take the Metaplex Core transfers, and stop at the first return to Candy.

**Check.** All 4,463 are accounted for: 4,439 openings; 18 Gold packs sent back to Candy's inventory wallet, not counted; 6 that never reached a collector.

**Limits.** One wallet is one opener. The 1,005 Postseason packs have never left Candy. Packs from 2021–2025 were not traced. `trace.py` is the script as run; it reads a local list of each token's signatures.
