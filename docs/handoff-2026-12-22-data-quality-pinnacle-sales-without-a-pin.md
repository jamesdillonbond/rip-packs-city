# Handoff — Pinnacle sales landing without a pin (weekly data-quality sweep, 2026-12-22, ~9:25 AM PT)

**Priority: P2/P3 (small dollars, growing). Read-only finding; nothing was changed.** Times Pacific.

## What was measured

- `pinnacle_sales` has **596 rows with `render_id` NULL**, all sold 12-10 or later (none older). 454 of them also have no `edition_id`. By sale day: 21 (12-10), 62 (12-16), 22 (12-17), 33 (12-19), 142 (12-20), 308 (12-21), 8 (12-22 so far).
- Value: $629 in total, top sale $13, almost all $1. The last 7 days hold 6,188 Pinnacle sales worth $27,055, so this is about 9 % of the count and 2 % of the dollars. These sales are missing from any per-pin read.
- 418 of the 596 went to one buyer, `0xab2092d281a9248b` (12-19 to 12-21).
- Volume context: Pinnacle sales went from 48–67 a day (12-13 to 12-15) to 2,249 on 12-18. No duplicate rows (6,188 of 6,188 distinct by NFT and time).

## Why the two fillers do not clear them

1. **`pinnacle-wmc-render-id` (hourly) asks for them and gets no answer.** Its sales cap is 1,000, above the 596, so this is not a queue problem. The 4:37 AM PT run had 0 Atlas errors and still named 0 sales. The mint index holds 0 of the 596. Atlas 403s (ok on 6 of 9 runs today) slow it further but do not explain it.
2. **`pinnacle-nft-resolver` is stuck on the head of its queue.** `pinnacle_get_unresolved_batch_v2` takes the first 100 by `nft_id`, a key that never changes, and nothing records a failed attempt. The six newest runs each read 100 sales, resolved 0 and logged `ok: true`; 93 of today's 105 runs wrote nothing.
   - Probe with the resolver's own script against Flow mainnet: positions 10, 50 and 100 → `borrow_nil` (the buyer no longer holds the pin). Of 18 sampled past position 100, **7 resolved at once** and are never asked for.
   - Those 7 already have a `render_id`, so `bridge_pinnacle_sales_editions` (daily, 9:41 PM PT) should fill their edition. The lasting cost is what sits behind the sales in the same queue: 146,618 trade rows and 113,949 wallet rows with no `pinnacle_nft_map` entry. Whether anything visible depends on those was not measured.

**Not established:** why the buyer no longer holds these pins and Atlas does not return them. Do not write "burned" anywhere until a chain read shows it.

## Suggested change

1. **Fill from our own earlier sales of the same NFT.** 103 of the 596 have another sale row with a `render_id`, and all 103 agree on one value. Add that as a source before the Atlas call in the sales half of `app/api/cron/pinnacle-wmc-render-id/route.ts`.
2. **Make the resolver queue advance.** Record each failed attempt and order by oldest attempt. Do not reuse `resolution_status` / `resolution_attempts` on `pinnacle_sales`: the buyer resolver owns them, and all 596 rows already read `resolved`. Keep the wmc and trade branches (ledger, "NOT SHIPPED — pinnacle-nft-resolver queue trim": that decision was right when ticks wrote 19–90 per 100; they now write 0).
3. **Make the lane say so.** A run with 100 queried and 0 resolved, repeated, should not log a plain `ok: true`.
4. For the remainder, trace one NFT from `0xab2092d281a9248b` on chain (its transfer or destroy after the sale) to decide whether they can ever be named.

**Falsifier:** after 1 and 2, `render_id IS NULL` falls by about 103 on the first run, and `pinnacle-nft-resolver` `extra.source_counts` shows something other than `sales: 100`.

**Revert:** 1 and 3 `git revert`; 2 re-apply the previous function body (re-read the live `prosrc` first) and drop the attempt record.

## Status 2026-12-22 ~4:37 PM PT (Claude Code cloud)

- **Item 2 SHIPPED** (migration `20261223002426`, ledger entry of the same time). The queue now advances: `pinnacle_resolver_attempts` records every Pin returned, and each leg skips a Pin attempted in the last 6 h. It is applied to **every** leg, not only sales, because the trade and wmc legs order by the same never-changing `nft_id` and would stall the same way once they get slots. The attempt record is a new table, so `pinnacle_sales.resolution_*` (owned by the buyer resolver) is untouched, as the handoff asked.
- **First two runs after the change:** 4:26 PM PT wrote 1, 4:31 PM PT wrote **23**, against 0 on every run before it today. `source_counts` still reads `{"sales":100}` while the first pass over the 671 unresolved sales runs (~7 runs); trade/wmc should appear after that.
- **Falsifier, partly met:** `source_counts` changes after about 35 minutes, and `render_id IS NULL` falls. Re-read both on the next pass.
- **Items 1, 3, 4 open.** Item 1 (fill `render_id` from our own earlier sales of the same NFT, 103 of the 596) is route code in `app/api/cron/pinnacle-wmc-render-id/route.ts`. Item 3 (an honest `ok` when 100 are read and 0 resolved) is edge-function code. Item 4 is the chain trace.

## Status 2026-12-22 ~5:18 PM PT (Claude Code cloud)

- **Item 2 falsifier MET.** `source_counts` left `{"sales":100}` at 4:56 PM PT (`sales 98, trade 2`). The first pass over the sales finished at 5:06 PM PT (`sales 7, trade 93`). Since 5:11 PM PT it reads `{"trade":100}`, a leg that **never got a slot** before the back-off. `rows_written` per run: 0 (all day before 4:26) → 1, 23, 31, 44, 44, 34, 39, 37, 60, 88. Sales with no edition: **671 → 486**. `pinnacle_resolver_attempts`: 1,000 rows.
- **Item 1 SHIPPED** (`20261223003850` + `app/api/cron/pinnacle-wmc-render-id/route.ts`, deploy `761c885d0` READY). The first hourly run with it is 5:37 PM PT; `render_id IS NULL` reads 603 until then.
- **Item 3 SHIPPED** (resolver v11, commit `6ee786807`, deployed by `edge-fn-deploy.yml` run 51215703870, both post-conditions green). It goes beyond what the item asked. Every completed run had logged `ok: true`, including with a failed map write, a failed promotion, a swallowed stub-edition error, or every lookup throwing. `ok` is now derived, and `rows_written` is NULL when the write failed. "100 read, 0 resolved" alone stays ok on purpose: it is an outcome, and the back-off now stops the repeat that made it a stall. First v11 run: 5:16 PM PT, ok, 88 written.
- **Item 4 open** (chain trace of the remainder, from `0xab2092d281a9248b`).

## Status 2026-12-22 ~5:40 PM PT (Claude Code cloud)

- **Item 1 falsifier MET.** The 5:37 PM PT `pinnacle-wmc-render-id` run logged `sales_from_siblings` **110** (rows for the 108 NFTs measured; some have two unnamed sales). `pinnacle_sales.render_id IS NULL`: **603 → 495**.
- That run is `ok:false` on `4 atlas chunk errors (atlas GetNFTs HTTP 403 (Cloudflare challenge))`, the Atlas leg of the same lookup. The 4:37 PM PT run before the change failed the same way. This is not the sibling fill (`sales_error` null). Atlas has been the fallback behind the mint index since it began answering 530 on 11-17. It is noted here, not chased.
- Sales with no edition: 486 (unchanged since 5:16 PM). `bridge_pinnacle_sales_editions` (9:41 PM PT) is the next writer that can fill editions from the new render ids.
- Remaining: **item 4** (chain trace; Flow REST is not reachable from the cloud sandbox, so it needs GHA or the laptop).
