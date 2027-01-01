# Thread close, 2026-12-31: wallet freshness, pack EV and what things cost (Cowork cloud, 12-28 to 12-31)

Started from a collector's screenshot (S3 Base Herbert Jones at $0.30) and Trevor's "Users want to be able to rip a pack, then come to RPC to see what it's worth a minute later". Everything below is live. Detail, evidence and reverts: the ledger, by date.

## What is live

| Area | Now | Ledger |
|---|---|---|
| Top Shot FMV | One buyer's burst of sales no longer sets a price; a special serial that sold for less caps a thin price | 12-28, 12-30 5:33 PM |
| Price paid and date | Filled for saved wallets from Top Shot's own purchase history, including Moments since sold | 12-28, 12-30 9:20 PM |
| Freshness | Saved wallets follow the chain every minute; new Moments reach 40,000-Moment wallets in about a minute; open pages refresh themselves | 12-29, 12-30 9:20 PM |
| Sealed packs | EV / ask column; a pack above its ask only on old sales is no buy signal | 12-29, 12-30 8:39 PM |
| Rip EV | Top Shot counts every Moment and the special serials left; All Day counts the copies left and shows no EV where opened packs contradict it | 12-29 to 12-30 |
| Transaction History | Cost and profit per sale; what 30 days of sales made; ticket packs costed; pack costs looked up by pack | 12-30 6:51 PM, 12-31 |

## Still running by itself (read 12-31, 6:22 PM PT)

1. **All Day's first full pack read** ends about 1 AM PT on 01-01 (offset 1,000, started at 1,520 and wraps). 1,104 drops on copies left, 15 withheld (58 on 12-30). A few withheld at the end are expected.
2. **Top Shot special serials:** 1,430 of 2,119 listed drops read, 658 to go, all due by the evening of 01-02.
3. **Sales with no cost on file:** 1,056 of 7,710 Top Shot sales in 30 days, 819 of them AbsolutSiikness. It was about 1,500 on 12-30; the purchase-history lane is still filling it.

## Approved 2026-12-31 6:32 PM PT, runs once on 2027-01-03

Standalone scheduled task `trig_01E4iH5Mg5crGzUgmNK3Txfu` (Sun 2027-01-03 12:20 PM PT) does the next item only if the read has finished, and reports to Trevor.

- **Set the Top Shot pack lane back to 2 requests a minute** once item 2 is done: `docs/pending-sql/20261231-topshot-pack-supply-tick-back-to-2.sql` (check, statement, revert). Nothing breaks if it waits; it asks Atlas for one more page a minute than it needs to.

## Needs Trevor's yes

- **Drop two scratch tables** (5 MB): `flowty_archive.scratch_20261228_pull_busy` and `scratch_20261228_study_busy`.

## Known limits, decided or accepted

- Gold, Star and Carbon Forge packs have no confirmed ticket price, so their cost is blank. Add `metadata.ticket_price` when one is known (packs.md).
- The Pulls feed gives a ticket pack no drop price (code) rather than its market price (that needs `refresh_public_pulls_board` and `get_public_pack_rip` changed). None was on the board on 12-31.
- The Packs tabs still read a whole wallet: 13 to 23 s from a cold cache with 3,000+ packs sold. `p_pack_ids` (v52) fixes the cost lookup only.
- Pack costs on a box read by id are right; its profit is partial. Nothing reads it that way.
