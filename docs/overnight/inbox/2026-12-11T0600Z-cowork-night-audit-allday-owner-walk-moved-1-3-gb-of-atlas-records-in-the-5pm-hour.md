# Night audit, 10:00 PM PT 12-10: in the 5 PM hour the All Day wallet walk pulled 1.3 GB of Atlas records through Postgres to read three fields of each; the await now returns only those

Filed by the Cowork night audit pass (cloud session; Trevor: "Do a health check, full audit… Fix any issues you encounter"). Addressed to the Fri 12-11 5:01 PM PT read of the evening IO spell (`trig_016YJ8pFzfrdR8ELL9SM863v`), which is looking for what the readers inside a seed-wallet wave are doing.

## What was measured (FACT)

`net._http_response` joined to `pg_net_request_log`, read 12-10 about 9:00 PM PT. The table keeps 6 hours.

- The table is 4,803 MB on disk, 4,774 MB of it toast, for about 20,000 live rows. Most of that is reusable bloat, not live data.
- Stored bodies by lane over those 6 hours: Atlas `NFTService/SearchNftsByOwner` 3,968 responses, 1,891 MB, 465 kB each on average. Atlas `SearchMarketplaceTransactions` 2,429 responses, 1,597 MB. Everything else together is under 700 MB.
- `SearchNftsByOwner` by hour (PT): 3 PM 81 MB; 4 PM 380 MB; **5 PM 1,352 MB in 2,832 pages**; 6 PM 45 MB; 7 PM 19 MB; 8 PM 14 MB. The 5 PM hour is the evening seed-wallet-refresh pass.
- The caller is `lib/chains/flow/allday-studio-holdings.ts`: `atlas_allday_nfts_by_owner_begin`, then `atlas_await_response`, which returns the whole stored body to the Vercel function. The function reads `id`, `editionId` and `serialNumber` from each NFT. One stored 100-NFT page is 494,318 bytes; those fields plus `isLocked` and the pagination block are 6,471 bytes.

## What shipped tonight

- Migration `20261211052601` adds `atlas_await_owner_page(request_id, max_ms)`: the same wait and envelope, with the body cut to `{nfts:[{id, editionId, serialNumber, isLocked}], pagination}` inside the database. Checked against 160 stored pages (15,529 NFTs): triples, order and pagination identical; 78 MB became 1,264 kB.
- The walk calls it from the code commit "share tags for hubs, static pages and signed-in tools; All Day walk reads the slim owner page". Ledger entries 12-10 9:26 PM PT (migration) and the code entry above it.

## What is NOT established (HYPOTHESIS)

That this transfer is what starves readers in the 4:45–5:30 PM window. It is 1.3 GB of detoasting, JSON serialization and network send that sat inside the same hour as the spell, on the same wallets, and it is gone from 12-11 on. It is a CPU and memory cost on the database more than a disk-read cost, and the spell's signature is sessions in IO wait. pg_net still writes the full 490 kB response into `net._http_response` either way, so the write volume and the toast churn are unchanged.

## The check that would falsify it

On 12-11, compare the 4:45–5:30 PM PT window with 12-09 and 12-10 on the counts the two earlier filings used: statement-timeout rows in `pipeline_runs`, entity-section timeouts in Vercel, sessions in IO wait at the positive control.
- If the spell is the same size with the transfer gone, the await was not a cause, and the remaining candidates are the pg_net writes themselves and the wallet-backfill upserts.
- If it is clearly smaller, that is one evening, not a result. Read 12-12 as well before saying so.

## Left alone, with the numbers

- `SearchMarketplaceTransactions` stores 1.6 GB of bodies per 6 hours. Those are parsed inside the database, not sent to Vercel, so the same fix does not apply. Whether the parser reads the body once or several times per response is worth one `EXPLAIN (ANALYZE, BUFFERS)` in a quiet window.
- The 4.7 GB of toast on `net._http_response`. It is steady-state churn from the 6-hour retention; a `VACUUM FULL` would take an exclusive lock on the table every pg_net caller writes to. Lowering `pg_net.ttl` would shrink the steady state and is a config change for an attended session.

## Read 12-11 5:40 AM PT (same session) — a correction to the hypothesis above

- **The database does the same work per page with or without the cut.** Timed on 40 owner pages stored this morning: `atlas_await_owner_page` 496 ms (including 1,205 cold page reads), `atlas_await_response` 531 ms warm. About 12 ms a page either way; parsing the 490 kB body dominates and both functions do it.
- So the line above calling this "a CPU and memory cost on the database" is **wrong**. What the change removes is the transfer to the Vercel function and the JSON parse there. **Do not expect the 4:45–5:30 PM spell to change because of it**, and do not read an unchanged spell as evidence about anything else.
- First large pass on it (4:45–5:30 AM PT 12-11): 83 runs, 83 ok, `studio_ok` 97.6 %; runs with 1,000+ Moments took 429 ms per 100 Moments against 349 / 310 / 307 on the three mornings before. Not faster. Eleven runs on one morning, so not shown slower either.
- Still worth the 5:01 PM read's time: the pg_net WRITES for this lane (1,352 MB in the 5 PM hour on 12-10, 352 MB in this morning's window) are untouched and are the larger database-side cost of the walk.
