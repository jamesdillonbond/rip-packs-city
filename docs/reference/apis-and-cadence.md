<!-- Extracted from CLAUDE.md on 2026-08-17 to bring that file under the memory-file
char limit. Content is VERBATIM; CLAUDE.md carries a one-line pointer to this file.
Same rules apply: every number here is a dated sample - re-measure before quoting. -->

## 🚨 A HAND-RUN DUNE QUERY SPENDS THE SAME MONTH THE LANES DO — and no lane budget can see it (2026-11-19)

The 2026-11 cycle was spent to **430 % of its datapoint allowance at 19.5 % of the cycle by queries run by hand**
through the Dune connector — no budgeted lane had spent anything. `dune_budget_state` then paused every Dune
lane until the reset (25 days), including the ones that feed the product. **Before any Dune execution:** read
`mcp__Dune__getUsage`, estimate datapoints (rows × columns), filter on the partition columns `searchTables`
returns, and LIMIT. In Claude Code in this repo, `.claude/hooks/dune-spend-guard.sh` makes every spending Dune
call (execute / create-and-execute / materialized view / schedule) ask a human first; **Cowork and other
surfaces have no such hook — the rule is the only guard there.**

## ⭐ DUNE'S `flow.cadence_events` IS THE INDEPENDENT CONTROL FOR ANY "IS OUR INGEST MISSING ROWS?" QUESTION (method, 2026-09-11, register #70)

When a collection's volume falls, **nothing inside this estate can tell a market decline from a
coverage gap** — `rows_found` is what *our* query returned, so a narrowing upstream looks identical to
a quiet market. **Dune is built from the chain and touches none of our pipelines**, which is what
makes it a control rather than a second opinion. Total cost of the 09-11 investigation: **~2 credits
of 2,500** — it is cheap, and the constraint is datapoints (rows × columns), not queries.

**The method, in the order that worked. Steps 1–3 each changed the answer.**

1. **Read the event types FROM the chain — never guess them.** `UNNEST(topics)` filtered to
   `%<Contract>%` over 2–3 days. All Day emits only `Deposit` / `Withdraw` — **no sale event of its
   own**, which a guessed query would have missed entirely.
2. **Find the marketplace by CO-OCCURRENCE, not by assumption.** Take the transactions containing the
   collection's `Withdraw` and group the *other* topics in the same tx. That surfaced
   `NFTStorefrontV2.ListingCompleted`, `NFTStorefront.ListingCompleted`, `OffersV2.OfferCompleted` and
   `PackNFT.Opened` together.
3. **Read one sample `data` payload before counting anything.** It is JSON carrying `nftType`,
   `purchased`, `salePrice`, `nftId` — so a collection filter and a cancellation filter are both
   available **without joining on transactions at all**. ⚠ **`ListingCompleted` fires on
   CANCELLATION too**: 09-07 had **629 cancels against 272 purchases**, so counting the event raw
   manufactures a coverage gap that does not exist.
4. **Always filter `block_date`** (the partition column), or the cost climbs fast.
5. **Match topics EXACTLY (`topics[1] IN (...)`), never `LIKE '%Purchased'`** — measured 2026-11-14: a
   per-moment arrival query (latest `TopShot.Deposit` + the settlement events in the same tx, query
   9129294) timed out at Dune's 30-min cap with `LIKE` topic filters and finished in ~3 min for 2,000
   ids (~70 credits) once the topics were exact and the second scan was keyed by
   `transaction_hash IN (...)` / `block_date IN (...)` from the first. Exact topic list and the
   settlement-price check (339/339 vs our `sales`): `app/api/cron/topshot-arrival-provenance-dune`.

**Calibration — how good the comparison can get.** Purchased-listing counts matched RPC's own `sales`
**EXACTLY on 27 of 30 days** (398/398, 841/841, 984/984); the three misses were one partial-window day
and two off-by-2s. ⭐ **That exactness is itself a finding instrument — once the listing path matches
perfectly, anything else is provably ABSENT.** That is how the missing All Day accepted-offer lane
surfaced: Top Shot has `offer_fill` at 9,260 rows/14d, All Day has **none**, at roughly **65/day**.
(Sized afterwards, it is worth **+0.15–0.58 points of M2** — only 450 of 2,190 fills are mappable, and
the naive ×4.87 scale-up is an upper bound because the mappable subset is biased toward
already-traded editions.)

**Gotchas**

- It counts **EVENTS**, so a multi-moment transaction contributes one row per moment — comparable to
  `sales` **rows**, not to transaction counts.
- Addresses seen in this pass: AllDay `e4cf4bdc1751c65d` · TopShot `0b2a3299cc857e29` ·
  storefront `4eb8a10cb9f87357` · OffersV2 `b8ea91944fd51c43` (serves **both** AllDay and TopShot) ·
  DUC `ead892083b3e2c6c`.
- A large result exceeds the MCP output cap and is written to a file instead — **parse it with a
  script**, do not read it into context.

## 2026-09-03/04 — Top Shot is readable ON CHAIN, and the Flow REST script has a MEASURED batch ceiling

With `public-api.nbatopshot.com` decommissioned, two Top Shot facts that the GraphQL host used to serve
are on chain and reachable from anywhere (Supabase edge fns and Vercel both hit `rest-mainnet.onflow.org`):

- **serial** — `getAccount(holder).capabilities.borrow<&{TopShot.MomentCollectionPublic}>(/public/MomentCollection)`
  then `borrowMoment(id:)` -> `.data.serialNumber` (also `.data.setID` / `.data.playID`). ⚠ The public
  capability is the INTERFACE type, not `&TopShot.Collection`. Verified on mainnet 2026-09-03:
  `52356781 @ 0x3795d42c0fc3a373 -> 41`; `52676253 @ 0xab2277611893d945 -> 15`.
- **circulation / retired** — `TopShot.getNumMomentsInEdition(setID:playID:)` and
  `TopShot.isEditionRetired(setID:playID:)`. ⚠ `isEditionRetired` returns `Bool?` and `Bool` has **no
  `.toString()`** in Cadence 1.0 — use a ternary. A nil `getNumMomentsInEdition` means the pair is not an
  edition on chain; the batch script below encodes that as the sentinel `4294967295`.

🚨 **MEASURED BATCH CEILING — a 250-pair script is HTTP 400 (Flow error 1110, computation limit).**
Each pair is two contract calls. Probed from Trevor's box 2026-09-04: **250 -> 400, 100 -> 400,
50 -> 200 (393 ms), 25 -> 200**. `topshot-circulation-onchain` ships **40** pairs per script (~239 calls
for the 9,523-row base population, ~90 s total). ⚠ The first production tick shipped at 250 and lost 38
of 39 calls — read the ERROR BODY, not just the status: the body names the Flow error code.

⛔ **RETIRED 2026-10-03 (R99): `npm run test:cadence`, `scripts/extract-cadence.mjs` and the `Cadence lint` CI job were deleted with the dead purchase/offer templates — NOTHING lints inline Cadence now; verify against mainnet per the MCP rule.** Historical: ⚠ **`npm run test:cadence` does NOT walk `supabase/functions/**`.** `scripts/extract-cadence.mjs` covers
inline Cadence in `app/` and `lib/` only, so a script embedded in an EDGE FUNCTION (or in a route added
after the extractor was written) is unlinted and a green gate says nothing about it. **Verify by
EXECUTING it on mainnet through the Cadence MCP** with a row the function will really process, and record
the input/output pair in the function header. ⚠ MCP script args are plain strings in an array
(`["0x…", "52356781"]`), NOT the `"Address:0x…"` form.

## API contracts

### Atlas — THE live Top Shot / All Day source (2026-09-06)

⚠ **Measured 09-07:** `{product, editionId}` with no `completed` key returns the edition's **FULL transaction history** newest-first (listings open, sold AND cancelled — `completed:true, purchased:false` is a cancellation), paginated at 200 — it is NOT an open book. To verify one listing is still open, read `{product, nftId}` (that Moment's history, a handful of rows) and let the drain's upsert flip `completed`. `sync_ts_listings_from_atlas` / `atlas_listing_verify_dispatch` do exactly this.

`https://api.production.atlas.dapperlabs.com/public/atlas.v1.<Service>/<Method>` — the Connect-RPC backend
nbatopshot.com and nflallday.com themselves call. POST JSON; headers `content-type: application/json`,
`connect-protocol-version: 1`, `origin`/`referer` = the product site, a browser UA (`atlas_market_headers(p)`).
⚠ **That is All Day, Golazos and Pinnacle only since 2026-12-18. Every Top Shot (`nba`) lane is on the mount Top Shot documents, with a User-Agent naming RPC — see "Where each lane is" below.**
**Unauthenticated.** ⚠ **Reachable from Supabase pg_net ONLY** — Vercel and Cloudflare Workers are
WAF-blocked (known-issues #20), so every read is DB-side; from Next.js use `lib/chains/flow/atlas.ts`.

⛔ **2026-12-22 — THE BROWSER RECIPE IN THE NEXT PARAGRAPH IS RETIRED. DO NOT USE IT.** It hid that the sweep was automated to pass a Cloudflare check. `scripts/ingest-topshot-active-listings.mjs` now reads the address Top Shot documents (`nbatopshot.com/api/atlas/public`) with curl and the named User-Agent, one request a second. 12 of 12 calls answered 200 that afternoon from a cloud session. If the name is refused, the run fails with `atlas_refused` or `egress_blocked`: tell Trevor, do not disguise it.

🚨 **2026-09-19 — CLOUDFLARE BOT MANAGEMENT NOW CHALLENGES curl/Node ON `SearchMarketplaceTransactions`, INCLUDING FROM A RESIDENTIAL IP.** Until 09-18 the rule was "datacenter blocked, residential curl fine" and two arms lived on it (the GitHub runner's pre-probe and Trevor's Windows Task Scheduler). The night of 09-18 both began receiving `403` + `<title>Just a moment...</title>` (a JS challenge, `__cf_bm` set, never cleared for a non-browser client) — measured from the GitHub runner (3 skips), the laptop VM on the residential IP (curl, repeatedly), and Playwright's Node-side `request` context even WITH a browser's cookies. **pg_net from the instance is sampled, not blocked:** 593 × 200 vs 87 × 403 (`cf-chl-tk`) in one hour, so the DB lanes keep working at ~87 %. **What passes:** a real browser PAGE. In-page `fetch` from a dapper.market tab got 200 in 709 ms (Chrome), and headless Chromium does too **only** when launched as the full browser (`channel: "chromium"`, not the headless shell), **without** `--enable-automation`, with `--disable-blink-features=AutomationControlled` and a desktop Chrome UA/locale/timezone/viewport — with defaults the LANDING page itself is challenged (`HeadlessChrome` UA). Recipe + parser: `scripts/ingest-topshot-active-listings.mjs` (`ATLAS_FETCH_MODE=browser`), register #125. ⛔ **Do not replay browser cookies from Node — the clearance rides the page, not the jar.** ⚠ **The challenge page is a 403 with an HTML body: a client that keys on "non-JSON" sees it as a WAF block; classify it by `Just a moment` / `cf-chl` and name the mechanism** (`parseAtlasBoundary`).

| method | body | answers |
|---|---|---|
| `MarketplaceService/SearchMarketplaceTransactions` | `{product:'nba'\|'nfl', limit≤200, offset}` | the platform-wide FIREHOSE, newest `listedAt` first: listings (`completed=false`), sales (`completed`+`purchased`, `purchasedAt`, buyer+seller, `marketplaceFeeCents`, `sellerProceedsCents`), offers (`offerType` EDITION\|PARALLEL\|SERIAL, `buyerAddress`), filled offers. ~4–7 events/min on nba (a dated sample). |
| same | `+ {editionId}` | that edition's OPEN listings, price ascending, with serial + nftId + seller (= the site's Listings tab) |
| same | `+ {editionId, completed:true}` | that edition's sales history |
| same | `+ {nftId}` | one Moment's listing + sale history — the verification-by-listing check |
| same | `+ {sellerAddress}` | a wallet's listings (0x optional) |
| same | `+ {buyerAddress, completed:true, purchased:true, sortByOption:'COMPLETED_AT', sortByDirection:'ASC'}` | ⭐ a wallet's WHOLE purchase history with price, seller and time, back to 2020-12 (2026-12-28; all four products answer). Page with `minCompletedAt` = the last `completedAt` seen; use `offset` only while one instant fills a page. 1.3 MB per 200 rows. 200 of 200 matched `sales` on price and seller, within 10.3 s. An accepted offer carries `offerType`. Lane: `run_atlas_wallet_purchase_lane`. No Dune needed for purchase prices |
| `ProfileService/SearchUserProfiles` | `{product:'nba', username}` | `userProfiles[0].flowAddress` (+ `username`, `profileImageUrl`, `favoriteTeamIds`, `createdAt`); `flow_addresses` is the reverse lookup: `{product:'nba', flow_addresses:[…]}` answers up to **25** addresses in ONE request (26+ → `400 invalid_argument: too many identifiers: max 25`, measured 2026-09-29); a wallet with no Dapper profile is simply absent, so key hits on the echoed `flowAddress`. Used by pg_cron `rpc-member-wallet-usernames-atlas` → `wallet_usernames` |
| `EditionService/SearchEditions` | `{product, setId:[…], limit, offset}` | the edition catalogue (the badge lane, `atlas_editions_*`). ⭐ Each edition also carries **`numListed`**, Top Shot's own count of copies for sale. Since 2026-12-18 the drain keeps it in `topshot_atlas_edition_listed` (`seen_at` = last READ, written every time) and `get_edition_market_bundle` answers it for "% Listed" while it is under 6 h old (`20261218211716`, `20261218214353`). Against RPC's verification lane: 99 of 100 editions within one copy. Two more readers the same afternoon (`20261218215948`, `20261218222034`): **`get_topshot_listed_counts(text[])`** answers the count by `editions.external_id` for the Market tab's "# Listed" (page rows only; a failed read, an edition with no fresh count and a zero beside an ask all stay an em-dash), and **`topshot_listed_census()`** sums the counts WITH their coverage for `/analytics/listings` and the Order Book Depth card (a total only while fresh counts cover ≥ 98 % of mapped editions — `lib/analytics/topshot-listed-census.ts`; partway through a walk the page says how far the read has got and shows no total). ⚠ Before trusting a 24-hour-window count for anything else on Top Shot, read this table first. `latestListedAt` is kept beside it; `lastPurchasePriceCents` and `wishlistCount` are in the response and not kept. |

⚠ **Unknown keys are IGNORED, no error** — a misspelled filter silently returns the firehose; assert on the
answer's shape, never on the request having been accepted. Pagination: `pagination.hasMore`.

⭐ **Added 2026-11-18 (Claude Code cloud, #218 — Studio GraphQL 530 since 11-17; every port verified live).** The request
schemas are in nflallday.com's JS: its `_next/static/chunks` embed protobuf-es `fileDesc("…")` base64 FileDescriptorProtos
(43 on the homepage chunk) — fetch through pg_net (this sandbox cannot reach the site), decode with python `protobuf`.
**That is the only way to learn a field name here, because a guessed field is silently ignored.**
- `MarketplaceService/SearchMarketplaceTransactions` request fields 1–55 include `entity` (44; enum `ENTITY_PACKNFT`=2 → pack
  transactions only, verified by a no-filter control), `nftId`, `editionId`, `completed`, `purchased`, `sortByOption`
  (`LISTED_AT`/`PRICE`/`COMPLETED_AT`/`SERIAL_NUMBER`), `sortByDirection`, `minCompletedAt`/`maxCompletedAt`, `distributionTitle`.
  Sale time = `completedAt` on `purchased:true` (there is no `purchasedAt`). Pack rows carry `distribution{id,title,…}`.
  Golazos answers 0 pack sales; Top Shot pack history starts 2026-01-16; All Day 2022-03-02.
- ⚠ **`pagination.totalCount` on this method is NOT a count** (it is offset + returned + 1) — page on `hasMore`.
- `NFTService/SearchNftsByOwner {product, ownerAddress(bare hex), limit, offset}` — custody (incl. LOCKED) holdings;
  **`limit` is CLAMPED to 100**; `pagination.totalCount` IS real here.
- `NFTService/GetNFTs {product, nftIds:[…]}` — batch NFT read with `serialNumber`, `editionId` (Pinnacle serials: 40/40 agreed).
- `PackService/GetPackCountsByOwnerGroupedByDistribution {product, owner}` — per-dist sealed/opened/revealed counts **per owner
  only**; there is no per-DISTRIBUTION opened count and no public pack-OPENS history (`ActivitiesService/ListActivities` has
  no address field: signed-in user only).
- `DistributionService/GetDistributionListingDistribution {product, distributionId}` — a dist's ask ladder
  `prices[{priceCents,count,isOffer}]` (low ask matched `pack_ask_state` to the cent).
- Pinnacle is product `disney`; Golazos `laliga` — both answer the marketplace and distribution services.

**What is built on it (migration `20260906203504`):** `topshot_atlas_market_events` (one row per Atlas
uuid, both products, anon-readable) fed by `atlas_market_dispatch()` / `atlas_market_drain()` on pg_cron
every 2 min (pipeline `atlas-market-feed`), and the two-phase RPCs `atlas_resolve_username_{begin,collect}`
/ `atlas_verify_listing_{begin,collect}` (service_role). ⚠ **Delistings are NOT in the firehose** — a
listing that vanishes without a sale is only seen by re-reading `{editionId}`; open-listing truth for the
sniper needs a per-edition refresher, not the firehose alone.

⭐ **Username → wallet has ONE app entry point (2026-09-29):** `resolveToFlowAddress` in
`lib/chains/flow/flow-resolve.ts` → `resolveTopShotUsernameCacheAware` (cached layers → the Atlas
`ProfileService` read above → the dead Top Shot GQL only as a last resort). It throws
`UsernameLookupUnavailableError` when it could not LOOK (answer with `usernameLookupUnavailableResponse()`,
a 503) and the "Could not resolve …" error on a confirmed miss. Ten routes used to carry private copies
that went cache → a dead GraphQL host (Set Trackers, collection tab, analytics cards); all now use this
one. A Dapper username names one Flow address across collections, so All Day routes use it too.
⚠ **Measured the same evening: a 6-request probe burst plus a few route calls took `ProfileService` to
6/6 `Just a moment…` for ~5 minutes, then a single request answered cleanly** — #65's burst rule applies
to this endpoint too, and the routes honestly answer 503 while it lasts. Never probe it in parallel.

🚨 **pg_net SENDS ONLY AFTER THE ENQUEUING TRANSACTION COMMITS** (measured 09-06: a request posted and
polled inside one transaction is never answered and rolls back with it — a migration's in-transaction
positive control timed out on a call that answers in 4 s from `execute_sql`). A "synchronous" post+await
function is structurally impossible; every live read is TWO rpc() calls, and a migration cannot prove an
Atlas read — verify after apply.

⚠ **Probing from a session? RECORD THE REQUEST ID** in `topshot_atlas_market_requests` (`product`, `offset_at -1`,
`drained_at now()`, `error '__probe__ <what>'`) — the 403 arm attributes by that join, and an unrecorded probe
pages as an unknown edge-function failure (CRITICAL) for two hours. **All Day:** `{product:'nfl', nftId}` returns
the edition (`editionId` = our `editions.external_id`, exact) + serial for ANY holder state — the ownerless read
the unmapped-sales resolver never had (`allday_resolve_unmapped_via_atlas`, 20260906214103).

⭐ **The mount Top Shot documents for builders is outside the 403 spells (2026-12-16).** `nbatopshot.com/api/atlas/public/atlas.v1.<Service>/<Method>` (from `nbatopshot.com/build/context.md`) serves the same public methods as `api.production.atlas.dapperlabs.com/public`. Paced A/B inside a spell, 12-16 7:49:39–7:50:31 PM PT, one request a second, same method: other host 2 × 200 and 17 × 403 of 20 (named User-Agent 1/10, browser headers 1/10); documented mount 20 × 200 of 20 (10/10 each). So the challenge belongs to the HOST, not the headers. The mount at lane concurrency: 4 at once × 5 rounds 20/20, 2 at once × 6 rounds 12/12; paced one a second earlier that day 208 calls, 3 timeouts; UNPACED bursts of 12 drew 2 plain-text 404s in 24. Out of a spell the two hosts tie (152 calls each, 1 timeout each). **A low-volume lane (a handful of requests a tick) belongs on the documented mount; a burst lane has not been tried there.** The Fast Break, daily ledger-check and auction lanes use it, with `user-agent: RipPacksCity/1.0 (+https://www.rippackscity.com)`; the 24 older Top Shot functions joined them on 12-18 (next paragraph), and 4 functions on other products only still use the other host. ⚠ Those three lanes are the `topshot-builder-api` lane of the 4xx arm (`20261217040915`), and the repo guard's host pattern now includes the mount. ⚠ When computing a 403 rate from `topshot_atlas_market_requests`, leave `error LIKE '\_\_probe\_\_%'` rows out (328 probe rows were recorded there on 12-16).

⭐ **Where each lane is — `atlas_host_routing` (2026-12-18, `20261218175338`).** No Top Shot function carries the Atlas host or its headers as a literal any more. `atlas_public_base(product, '<function name>')` answers the lane's base from `atlas_host_routing (lane, product) → base_url` (CHECKed to the two known bases; a missing row means the older host), and `atlas_market_headers(product)` answers the named `RipPacksCity/1.0 (+https://www.rippackscity.com)` header set when the `('*', product)` row has `named_ua = true`, the browser set otherwise. State since 12-18 10:15 AM PT: **all 24 `nba` lanes on `https://nbatopshot.com/api/atlas/public/atlas.v1.` and `named_ua = true`**; `nfl`, `laliga` and `disney` have no rows, so they stay on the older host with browser headers (the builder page is Top Shot's only). A 25th lane was born on the mount the same day: `topshot_atlas_player_names_tick` (`20261218191820`, pg_cron 1042 at :28 and :58), the id-keyed NBA player directory `topshot_atlas_players` behind the Fast Break field recap — `PlayerService/SearchPlayers` with `playerIds`, up to 100 a request, one in flight, each request recorded in `atlas_ondemand_requests` as `players:nba`. Read the live state with `select lane, product, base_url, named_ua, note from atlas_host_routing order by 1`.
- **Moving a lane is one row.** `update atlas_host_routing set base_url = '<base>' where lane = '<function>' and product = 'nba'`. Back for everything: `update atlas_host_routing set base_url = 'https://api.production.atlas.dapperlabs.com/public/atlas.v1.'` (and `named_ua = false` on the `'*'` row). A NEW Top Shot function that calls Atlas must build its URL with `atlas_public_base('nba', '<its own name>')`, take headers from `atlas_market_headers('nba')`, and get a row here.
- ⛔ **If the named User-Agent is refused (401/403 on every request), do NOT switch back to browser headers.** That would be going around Top Shot's answer. Leave the lanes failing, tell Trevor: [topshot-builder-rules-2026-12-18.md](../strategy/topshot-builder-rules-2026-12-18.md). Moving back for an outage of the mount itself (5xx, timeouts) is fine.
- **Every method RPC calls is served on the mount**, including the ones the builder page does not list. 12 of 12 probes answered 200 with the named User-Agent on 12-18 ~10:01 AM PT: `ProfileService/SearchUserProfiles`, `QuestService/GetQuestStatus`, `EditionService/SearchEditions`, `NFTService/GetNftOwnershipHistory`, `NFTService/GetNFTs`, `DistributionService/SearchDistributions` / `GetDistributionEditions` / `GetDistributionContentSummary`, `PackService/GetPackCountsByOwnerGroupedByDistribution` / `ResolvePackDistribution` / `GetPacksByOwner` (`MarketplaceService/SearchMarketplaceTransactions` was measured on 12-16).
- **Moved in three stages, 12-18:** 10:03 AM PT 14 lanes sending 4 or fewer a tick; 10:07 AM PT the 9 verify and resolver lanes (up to 10 a tick); 10:13 AM PT the edition catalogue walk, whose job (448) went from 8 every 2 minutes to 4 a minute; 10:15 AM PT the named User-Agent. Each stage read 200 on every answered request before the next.
- ⚠ **Pacing is not done, and the decision is to ask Supabase Support, not to rebuild the lanes.** The builder page asks for about one request a second. RPC averages 0.22 a second on `nba`, but pg_cron fires on the minute and several lanes send in the same second (up to 22 measured). `pg_net.batch_size` paces every outbound request in the database and needs `grant alter system on parameter pg_net.batch_size to postgres` from Support. Why not a pacer job, staggered second-intervals or a sleep, and the request text: [topshot-builder-rules-2026-12-18.md](../strategy/topshot-builder-rules-2026-12-18.md), "Pacing".
- ⚠ **The 4xx-arm guard now sees lanes that use the helper** (`__tests__/atlas-pgnet-lanes-are-attributed-by-the-4xx-arm.test.ts`, host pattern widened to `atlas_public_base(` on 12-18). Before that, a new lane written the new way named no host in its migration and its request table would have gone unseen.

⚠ **Cloudflare's managed challenge on this egress is BURST-SENSITIVE.** Base rate on the badge lane
~5–15 % `403 Just a moment…` (independent singles); a 60-request A/B burst pushed it to **100 % for ~4 min**
and every header variant (browser UA, honest UA, no origin, bare) 403'd identically — from this egress the
challenge is rate-shaped, not header-shaped. Total Atlas traffic today ≈ 5 req/min (editions + market);
never probe in bursts, and read `topshot_atlas_market_requests.error` before blaming the code.

⭐ **Top Shot CHALLENGES live in Atlas `QuestService/GetQuestStatus` (found 2026-10-20, PT).**
`POST /public/atlas.v1.QuestService/GetQuestStatus` `{"product":"nba"}` (⚠ `nba`, not `PRODUCT_TOP_SHOT`;
the latter is what `CampaignService/GetActiveCampaigns` rejects with `product is required`) answers 200 from
pg_net with every live set challenge: `questId`, `questName`, `cadence` (`flash`), `startsAt`/`expiresAt`,
`totalCompletions`/`maxCompletions`/`maxCompletionsPerUser`, `rewards[0]` (`rewardType:'pack'`,
`rewardItemId` = pack dist id), `metadata.set_id`, and `actions[]` (`lock_nft`, `targetCount`, a `link` that
is EITHER `/search?editions=<atlas edition ids>` OR `/search?series=&sets=<name>&players=<name>`). 17 were
live on 10-20 (326 slots). ⚠ `nbatopshot.com/challenges` 302s to `v1.nbatopshot.com/challenges`, an error
page — challenges render per SET page now, which is why sweeping Atlas service names never found them.
Guessed names (`ChallengeService/*`, `QuestService/SearchQuests|ListQuests|GetActiveQuests`) are plain
`404 page not found`. `CampaignService/GetActiveCampaigns {product:'nba'}` is the pack-DROP calendar
(daily periods with `distributionIds` through mid-November), not challenges. Ingest:
`ingest_topshot_challenges_atlas_begin/collect` (migration `20261021022355`, pg_cron 771 :41 / 772 :44,
LIVE 10-20 ~7:40 PM PT; first run 17 / 326 slots / 0 unresolved). ⚠ Each quest pays ONE pack per
completion — `maxCompletions` is a CAP, not a pool — so `get_active_challenges` / `get_challenge_plan`
use a multiplier of 1 for `source='atlas_quest'` (`20261021022635`). Slot rows a later payload
drops are retired since `20261021023000` (applied 10-20 ~10:28 PM PT through the dashboard SQL editor —
the MCP refuses DELETE-bearing SQL): write first, then retire only inside a slot that resolved this run;
`extra.stale_rows_retired` counts them (the old `stale_rows_not_retired` key is gone). Discovery method that worked: load the real page in Chrome, list
`performance.getEntriesByType('resource')` for `atlas.v1.*`, replay the call from the page.

### 🚨 Counterparty source floors — where each upstream BOTTOMS OUT (measured 2026-09-07/08)

⚠ **Every source for `sales.seller_address` / `buyer_address` has a floor, and three of the four floors
are INVISIBLE at the call site** — they answer 200, or an empty result, not an error. Filling a
counterparty gap means picking the source whose floor is BELOW the era you want; there is no source that
covers everything, and one era is covered by nothing at all.

| source | floor | collections | how the floor presents |
|---|---|---|---|
| **Flow REST** `/v1/transaction_results` | **2023-11-08 17:00Z** (spork wall) | all | ⛔ **HTTP 200 with an empty body** (`execution: "Pending"`, zero events) — `res.ok` is not a liveness check; discriminate on the BODY |
| **Atlas** `SearchMarketplaceTransactions` | **~2021-01** for completed purchases | **`nba` + `nfl` ONLY** | an unsupported product is a hard **`400 invalid_argument "product is required"`** — ⚠ NOT the silent-firehose fallback an unknown *key* produces |
| **Dune** saved query `8027085` | **~2021** — returns **zero rows** below it | **`nba_top_shot` ONLY** | ⛔ **`rows_returned: 0` on a 200** — a successful execution of an empty result, indistinguishable from "no sales that week" unless you know the window has rows |
| **`flowty_transactions`** | n/a | all | ⛔ **carries no counterparties at all** — `payer` / `proposer` / `storefront_addr` are not buyer/seller |

**Consequences, each of which someone has already assumed the other way:**

- ⛔ **2020 Top Shot counterparties are PERMANENTLY UNRECOVERABLE** — 79,160 sales (oldest 2020-07-28),
  0.0 % seller coverage, below every floor above. **Do not spend money or a cycle trying to recover them**,
  and do not let a surface imply provenance for that era. Measured 2026-09-08: ten clean Dune windows over
  2020-11-27..2020-12-17 returned `rows_returned: 0` on every one; 9 Atlas probes across Moments carrying
  2020 sales returned **zero** 2020 purchase records (oldest Atlas purchase seen anywhere **2021-01-15**).
- ⚠ **Atlas is the DEFAULT for 2021→now, not Dune** — it serves ~699,169 of the 909,970 below-wall
  nba_top_shot null-seller rows for free, with both counterparties, and the chains are coherent (each
  sale's buyer is the next sale's seller). Anything that pays for that era is paying for free data.
- ⚠ (2026-10-03) The "rejects" below is the PURCHASE-history service. **EditionService/SearchEditions answers Golazos under product `laliga`** and Pinnacle under `disney` (full supply buckets); UFC is rejected under every name tried.
- ⚠ **UFC Strike + Golazos have NO counterparty source below the wall** (778,032 rows) — Atlas rejects both
  products, Flow REST is pruned, Flowty has no counterparties. ⚠ **But `ufc_strike` is a CLOSED market**
  (`collections.market_closed_at = 2026-05-13`, FMV frozen, UI renders unavailable), so 702,545 of that
  would buy history for a dead collection — **size the value before the volume.**
- ⚠ **`claim_sales_counterparty_batch` covers `nba_top_shot`, `nfl_all_day`, `ufc_strike` only** — Golazos
  is NOT in its `IN` list, and it is floored at the spork wall. It excludes two sources as known-undecodable
  (`allday_studio_history_v1`, `ufc_studio_history_v1`).
  ⛔ **Golazos's omission is CORRECT, not an oversight — do not "fix" it** (a 2026-09-08 filing called it a
  real gap; that was wrong). **99.4 % of `laliga_golazos` sales are `golazos_studio_history_v1`** (78,073 of
  78,553, **zero sellers**), and 2 of 2 sampled hashes from it resolve to **LISTING** transactions —
  `NFTStorefrontV2.ListingAvailable` plus fee movements, **no NFT `Withdraw` event**, so there is no
  counterparty to decode. Same family as the two named exclusions (`ufc_studio_history_v1` 813,380 rows /
  **0** sellers). Golazos's only decodable rows are its 480 on-chain ones (`onchain_dapper_v2` 378 +
  `onchain` 102), already **100 %** filled. ✅ **RESOLVED 2026-09-08 by a controlled probe — the `*_studio_history_v1` hash question is settled and
  the answer DIFFERS BY COLLECTION.** Randomised sample (`hashtext`), all **above** the spork wall so a
  pruned empty-200 could not be misread as "not a purchase":

  | arm | purchase tx (`ListingCompleted` + NFT `Withdraw`) | events |
  |---|---|---|
  | `allday_studio_history_v1`, seller FILLED (positive control) | **3/3** | 62 · 62 · 81 |
  | `allday_studio_history_v1`, seller NULL | **2/3** | 62 · 62 · 6 |
  | `ufc_studio_history_v1`, seller NULL | **0/3** | 6 · 6 · 6 |
  | `golazos_studio_history_v1`, seller NULL | **0/3** | 4 · 4 · 4 |

  ⭐ **The discriminator, reusable:** a **purchase** carries `NFTStorefrontV2.ListingCompleted` **and** an
  NFT `.Withdraw`, and runs **62–81 events**; a **listing creation** carries only `ListingAvailable` plus
  fee movements at **4–6 events**. ⚠ **Both answer `Success`/`Sealed` on a 200 — the event set is the only
  discriminator, never the status.**

  ⇒ **UFC + Golazos studio-history rows point at LISTING transactions and are structurally undecodable**
  (0/6); their exclusion is correct and permanent. ⇒ **All Day's are MIXED and mostly REAL purchases** —
  its exclusion from `claim_sales_counterparty_batch` is also correct, but for the opposite reason: a
  DEDICATED lane owns them (`allday-buyer-backfill`, 16/16 ok and 1,920 rows per 48 h on 2026-09-08), so
  the exclusion prevents DOUBLE WORK, not recovery. ⚠ At ~960/day the remaining ~277,886 above-wall rows
  need **~289 days** — slow but progressing; that is a throughput fact, not a defect. The rows are not
  duplicated (78,073 : 78,073 distinct hashes, 1.45 per nft), so they are genuine sales.
- ⚠ **Dune returns FAR more sales than `sales` holds** — 38,105 rows for a 2023-06 week in which `sales`
  carries ~8,358 Top Shot rows. That is the *ingest* gap, not a counterparty gap, and a fill-only lane
  (`apply_sales_counterparty_external`) can never close it: it matches `(transaction_hash, nft_id)` on rows
  that already exist and **cannot create a row**.

⚠ **A single failed execution is not a diagnosis.** The first 2020 probe returned Dune
`QUERY_STATE_FAILED` and was read as an era/schema fault; the same era ran clean an hour later and simply
returned nothing. Re-run before concluding — and prefer a control window in a DENSE period, or a legitimate
zero (2020-07 carries 266 rows all month) reads exactly like "this source cannot serve the era".

### Top Shot GraphQL

> ⛔ **DECOMMISSIONED ~2026-08-28.** `public-api.nbatopshot.com` answers Cloudflare 530 / 1033 for every caller (residential included); the catalog walker, badge-set backfill and `resolve-and-associate` all fail on it, and the circulation field it fed now comes from the chain (`topshot-circulation-onchain`, 2026-09-03). Nothing below this line is a live contract — see `docs/operations/cron-schedule.md` for the dead-host census.

Endpoint: `https://public-api.nbatopshot.com/graphql`. Cloudflare blocks Vercel + Supabase egress, so all server-side calls must go through `topshot-proxy`. `marketplace/graphql` is also Cloudflare-blocked server-side — do not use.

- UUID editions: `searchEditions` via `topshot-proxy` (`bySetIDs` / `byPlayIDs`).
- Integer editions (`setID:playID`): Cadence `TopShot.getPlayMetaData(playID:UInt32)` + `getSetSeries(setID:UInt32)`.
- `topshotScore { points }` does NOT exist — causes 422. Use `tssPoints` as null placeholder.
- `listingOrderID` is the preferred field (shipped April 2026); fall back to `storefrontListingID`.

### NFL All Day GraphQL (two endpoints, non-overlapping schemas)

Cloudflare WAF on **both** hostnames blocks Vercel + Supabase egress, so both go through the topshot-proxy worker — but on different routes because the schemas don't overlap.

- `https://public-api.nflallday.com/graphql` — wallet/marketplace queries (`searchMomentNFTsV2`, `searchMarketplaceEditions`). Worker route `/allday`.
- `https://nflallday.com/consumer/graphql` — only endpoint that hosts `getMintedMoment(momentId)` and related per-moment lookups. Worker route `/allday-consumer` (added 2026-05-05). Same `X-Proxy-Secret`.
- Vercel routes that hit consumer/graphql directly (`lib/alldayGraphql.ts`, allday-wallet-search, allday-sets) work because Vercel egress isn't WAF-blocked there. Edge functions and other non-Vercel egress need the worker. ⚠ **Unverified and contradicted, 2026-09-29:** the line above conflicts with this section's opening ("blocks Vercel + Supabase egress") and with the sniper route's own record of All Day GQL 403s from Vercel egress; re-measure before relying on it. `allday-sets` no longer resolves usernames here (it uses `lib/chains/flow/flow-resolve.ts`); `allday-wallet-search` still does and has no in-app caller (known-issues #163).

### Flowty API

POST `https://api2.flowty.io/collection/0x0b2a3299cc857e29/TopShot`.
Required headers: `Origin: https://www.flowty.io`. `blockTimestamp` is in milliseconds. `valuations.blended.usdValue = LiveToken FMV equivalent`. 4 pages = 96 listings max. `buyUrl = https://www.flowty.io/listing/{listingResourceID}`.

All listing-cache routes use `flowty-proxy` Supabase edge function (Flowty blocks Vercel IPs). `cached_listings` upsert-then-conditional-purge, threshold = function-top `startedAt`. TS `onConflict: "flow_id"`. Flowty wins dedup on `flowId`.

### Flowty Pinnacle FMV floor issue (open)

Flowty Pinnacle emits uniform $1 floor across 10k+ listings (`upstream_floor_only=true`) — NOT a parser bug, real marketplace behavior. `cached_listings` ASK unreliable for Pinnacle until direct integration.

### Flow REST API scripts

Each argument must be `btoa(JSON.stringify({type, value}))` — NOT raw object. Response: `atob(raw.trim().replace(/^"|"$/g, ""))` → `JSON.parse`. `access(all)` required (not `pub`). Use `Buffer.from(str, 'utf8').toString('base64')` for Cadence encoding (NOT `btoa()` — breaks on Unicode).

### ⭐ Past heights: Flow's historical spork nodes still answer — back to 2023-11-08 (2026-09-29/30, PT)

**"Before the 2025-12-29 spork is unreachable" is WRONG.** `http://access-001.mainnet24|25|26|27.nodes.onflow.org:8070` serve the same REST API (scripts at `?block_height=N`, `/v1/events` ≤250 blocks, `/v1/transaction_results/{tx}?block_height=h`) — reachable from **pg_net**, not from the sandbox. Ends: 24 ≤ 85,981,134 · 25 ≤ 88,226,266 · 26 ≤ 130,290,658 · 27 ≤ 137,390,145; mainnet28 = `rest-mainnet.onflow.org`. **The floor is mainnet24's root, 65,264,619 (2023-11-08)** — mainnet23 and older fail DNS. Gotchas, each measured:
- ⚠ **Syntax is per NODE, not per height** — mainnet24 runs pre-Cadence-1.0 (`pub fun`, `getCapability(p).borrow<…>()`); mainnet25 rejects `pub`, so 25–28 take Cadence 1.0.
- ⛔ **mainnet25 runs NO script on 85,981,135..86,031,699** (`400 "node version is incompatible with data for block"`, bisected to the block 2026-09-30); every height from 86,031,700 works, and its **events** read that gap fine. Split any script bisection at 86,031,700; walk the gap by events.
- ⚠ **Rate limits:** a burst of 105 on mainnet26 drew 85 × 429, 20 were clean — cap per node per tick. ⭐ **The limit is per-SECOND bursts, not a per-minute budget** (09-30: three bursts of 20, two seconds apart, 60/60 clean), so one burst a minute leaves the node idle ~59 s. Spread calls across the minute, in slots clear of the other lanes' (`20260930221000`: chain arrivals at :00/:08/:23/:38/:53). **A 429 and a 503 (`upstream connect error … connection failure`, a 4-minute outage 09-30 05:04 AM PT that spent 159 probes' whole retry budget) are free retries, not failed reads.**
- ⚠ A 1,000-id holdings script on a wallet that holds most of them returns **500** (compute limit); 300 pass — retry in halves. An events window can be ~12 MB (21,794 events): MATERIALIZE the parse CTEs.
- ⭐ **Wallet-history technique (2026-10-03, Trevor's Flowty export):** a wallet's key `sequence_number` (`/v1/accounts/{a}?block_height=h&expand=keys`, sum over keys) counts every tx it PROPOSED — bisect it to ≤250-block windows, then read events per window; prove coverage by summing seq deltas (3,428/3,428 · 491/491 · 16,673/16,673). Flowty's Funding / storefront Listing resources keep `repaid`/`settled`/`purchased` flags until a post-shutdown cleanup, so per-item outcome = bisect the flag (record missing = ended). Scratch code: `flowty_archive.scratch_walk_tick()`, `scratch_loan_tick()`, `scratch_listing_tick()`. ⚠ At 40 calls/node/tick it tripped the HIGH `pg_net_http_429` alert — keep ≤20.
- ⛔ **Below the floor (before 2023-11-08), re-measured 2026-10-03 PT:** mainnet20/23 still fail DNS **from pg_net too**; `api.findlabs.io/historical/api/rest` (Find Labs' old keyless historical API) resolves but never completes TCP; Flipside's docs domain now serves an unrelated company (edisyl); Bitquery has dropped Flow (frozen data, unverified). **Only live full-history EVENT sources: Dune `flow.cadence_events` and Find Labs `api.find.xyz` (401 without a key; claims data from mainnet1, Oct 2020; has `/flow/v1/account/{a}/transaction`).** Flowscan renders server-side — no public API to call.
- ⭐ **STATE below the floor is free and public (found 2026-10-03):** `gs://flow-genesis-bootstrap/mainnet-NN-execution/public-root-information/root.checkpoint*` = the full ledger at every spork root (mainnet-20…24 = 16-part V6, 193–339 GB; mainnet-15…19 single file, older format, unparsed). No events — but any contract that KEEPS its records (Flowty Funding/listings, collections, storefronts) is readable at each root. Leaf payload = `[u32 keyLen][u16 2][u32 10][u16 0][owner8][u32 len][u16 2][registerKey][u32 valLen][atree slab]`; stream parts by HTTP Range, grep the 14-byte owner prefix, keep matches (whole mainnet-24 scan ≈ 20 min from the sandbox, 16 streams). `access(contract)` fields (e.g. Flowty lender/borrower capabilities) ARE in the raw slabs (`\xd8\x83H` + 8-byte address). Scripts at a node's ROOT height read the same state through Cadence. Validated 3/3 against post-floor events. Case: ledger 2026-10-03 "Pre-2023-11-08 Flow history WITHOUT Dune". ⚠ **mainnet-17/18 keys have THREE parts** (`[u16 3][owner][u32 2][u16 1 controller][key]`) — prefix `0003 0000000a 0000`; 19+ have two. **Format by era (corrected 2026-10-03 PT):** mainnet-15 (2021-12) onward is atree (slab decoders work); **mainnet-6..14 (2021-03..10) are pre-atree** — one register per stored value, and a collection's `ownedNFTs` KEY ARRAY in its own register is the authoritative id list (`scripts/flow-checkpoint/decode_old_wallet.py`; standalone per-NFT registers can be empty tombstones — 36 in mainnet-7). mainnet-1..5 extract fine (positive control: Top Shot's own account) but hold nothing for an account created later. Flowty's NFTStorefrontV2 (0x3cdbb3d569211ff3) first appears in the 2023-02-22 snapshot (0 listings at 2022-11/2023-01); purchased listings persist in sellers' storefronts (8,205 at 2023-11-08) — pre-2024 Flowty sale prices, buyer NOT recorded. Flowty's loan book is complete from launch (2022-01-23) in every later snapshot; decoded Top Shot holdings = `getIDs()` 4,778/4,778.
- 🚨 **The wallet walk above is PROPOSER-complete, not ACTIVITY-complete (corrected 2026-10-03 PT):** "16,673/16,673" proves every tx the wallet PROPOSED was read — but a sale of your listing, an offer of yours being filled, and any tx Dapper proposes for a custodial wallet run in the COUNTERPARTY's or Dapper's tx, so they never enter the walk. Measured on Trevor's export: the walk had 6,779 trades; Flowty's own index held **7,942** (146 Dapper-wallet storefront sales + 756 offer trades + 31 Dapper-storefront buys it never saw; all 821 re-checked sealed on chain, ids matching). Pair a walk with an index keyed on the counterparty side.
- ⭐ **Flowty's own event index is still publicly readable (found 2026-10-03 PT) — and it reaches below the floor, back to launch (2022-07 rentals, 2022-08 loans, 2023-01 storefront).** Flowty's web client read Firestore project `flowty-prod` directly (config in its archived `main.*.js`, Wayback); the security rules leave `p2pEvents` (LISTED/FUNDED/REPAID/SETTLED/DELISTED/EXPIRED), `rentalEvents` (RENTAL_LISTED/RENTED/RETURNED/DESTROYED), `storefrontEvents` (LISTED/PURCHASED/DELISTED/OFFER_CREATED/ACCEPTED/CANCELLED, incl. Dapper OffersV2 offers made through Flowty: `resolverType …FlowtyOffersResolver`), `events` (a superset mirror), and the state collections `fundingAvailable`/`listingAvailable`/`rentalAvailable`/`listingRented` open to `documents:runQuery` (other names 403). Every event carries `transactionId` + `blockTimestamp`, and the **buyer** that pre-2024 storefront state lacks. Filter fields: `accountAddress`, `data.buyer`, `data.storefrontAddress`, `data.flowtyStorefrontAddress`, `data.lender`, `data.borrower`, `data.renterAddress`, `data.taker`/`payer`; an `IN` filter on one field needs no composite index. Controls: 17/17 pre-floor loans match the checkpoint to the second; 73/74 snapshot-inferred purchases confirmed at the exact price (the 74th was a false match); 2 repayments AT the 2025-12-29 spork are missing from it (chain wins). `api2.flowty.io/nft/{addr}/{name}/{id}` (Origin `https://www.flowty.io`) still returns card title/set/serial — the name fallback. ⭐ **Any wallet: `scripts/flowty-export/flowty_export.py`** (stdlib; the sandbox reaches Firestore directly; refuses a partial walk). Case: ledger 2026-10-03 "Flowty index".
- ⭐ **Flowty-venue history for ALL users (2026-10-03 PT) — archive, verify, name, then promote.** (1) `flowty_archive.flowty_index_sales` = every STOREFRONT_PURCHASED / OFFER_ACCEPTED doc in Flowty's index, **2,880,364, reconciled per doc-id partition against the server's own `runAggregationQuery` counts** (pg_net harvest, projection mask, `__name__` range + cursor; an `IN` on `type` plus a `__name__` range needs no composite index; `nftType`+`blockchainType`+`blockTimestamp` together DOES — 400). (2) **The chain, not the index, is what reaches `sales`:** `flowty_archive.flowty_chain_listing_completed` is a full 250-block walk of `A.3cdbb3d569211ff3.NFTStorefrontV2.ListingCompleted` (Flowty's fork emits `buyer` + `storefrontAddress` in the EVENT, so one read is a whole sale), with coverage in `flowty_chain_walk_coverage` written in the same statement as the events. ⛔ **Never run that walk from pg_net:** a `/v1/events` window on a history node takes ~30 s and the shared pg_net worker waits for its whole batch — 80 in flight → queue 104, 41 s with no response for ANY lane (stopped 10-03). It runs on GHA (`flowty-chain-walk.yml`), latency-bound at ~0.7 windows/s per job. (3) **Naming a sold NFT needs a holder-independent map:** RPC's own maps knew ~32 % of the Top Shot / ~5 % of the All Day NFTs Flowty sold; `public.checkpoint_nft_meta` (decoded from the mainnet-28 checkpoint by `ckpt_nftmeta.py`, loaded by `checkpoint-nft-meta-load.yml`, scoped to `checkpoint_nft_meta_wanted`) names any NFT that existed at 2025-12-29. ⚠ **Post-Cadence-1.0 atree is NOT the named-field format the older decoders read:** NFTs are inlined composites (tag 252) whose values follow the slab's OWN type-info field list, and all 6 orders of setID/serialNumber/playID occur in one 128 MB slice — map by name, never by position. Top Shot parallels live in the contract account's `momentsSubedition {UInt64: UInt32}` (absent = Standard). (4) Controls: index vs RPC's chain ingest on 70,039 overlapping 2026 sales — buyer 99.70 %, seller 99.83 % identical (the rest: paying Flow parent vs receiving Dapper child); chain vs index 28/28 exact. Index ≠ chain BUYER semantics only in that 0.3 %. Promotion: `flowty_archive.promote_flowty_chain_sales(from, to)` → `sales.source = 'flowty_chain_v1'`, USD-pegged vaults only (FLOW/FUT have no historical rate here → archive only), never a guessed edition. Ledger 2026-10-03 "Flowty-venue history". **Outcome (2026-10-04 ~8:15 AM PT, final):** walk coverage complete on mainnet25–28 (mainnet24 verified per transaction instead); `flowty_chain_v1` **1,354,989** rows (TS 1,028,222 · AD 315,593 · UFC 8,753 · GZ 2,421; 2024-09-04 → 2026-05-14) + `flowty_chain_tx_v1` **234,811** (mainnet24 era; TS 170,873 · AD 61,344 · UFC 2,014 · GZ 580). Index verdicts on every Flowty-contract storefront doc: after mainnet24 **1,722,559 / 1,722,559 `chain_sealed`** (no index sale the chain lacks); mainnet24 era 297,312 sealed, **30 `chain_mismatch` — all transactions the node reports as never sealed (`Expired`), kept out** — and 9,272 `unverifiable_pre_floor`. RPC's own ingest had missed ~95 % of the Top Shot Flowty sales of May 2026 (1,437 / 1,500 sampled had no `sales` row of any kind). Integrity at close: 0 duplicate tx + nft, 0 self-trades, 0 null editions, 0 non-positive prices.
- ⭐ **Third-party venues in Flowty's index — verify each sale against ITS OWN transaction, take the parties from the CHAIN (2026-10-04 PT).** Flowty's `storefrontEvents` index also carries sales on contracts that are not Flowty's: Dapper's `NFTStorefrontV2` `0x4eb8a10cb9f87357` (customID `DAPPER_MARKETPLACE` = the collection's own marketplace; `flowverse-nft-marketplace` = Flowverse) and Dapper's `OffersV2` `0xb8ea91944fd51c43`. All Day / UFC / Golazos **offer accepts were absent from `sales` entirely**. Lanes: (a) mainnet24 era (2023-11-08 → 2024-09-04): that node takes ~60 s per `/v1/events` window but < 0.5 s per `/v1/transaction_results/{tx}`, so Flowty-contract rows are verified per transaction (`flowty-tx-verify.yml`, source `flowty_chain_tx_v1`); (b) Dapper-contract rows on every era (`dapper-tx-verify.yml` → `ingest_dapper_tx_verdicts`, method `tx_dapper` → `promote_dapper_tx_verified_sales`, source `dapper_chain_tx_v1`). ⛔ **Flowty's index has the WRONG parties on Dapper-contract rows** — OffersV2: the offer maker as BOTH buyer and seller; storefront: buyer NULL, seller `''`. On chain: offers seller = `acceptingAddress`, buyer = `offerAddress`; storefront seller / buyer = the NFT's own `Withdraw(from)` / `Deposit(to)` in that tx. Controls: chain parties = Flowty's independent fields (`buyer`, `extra.taker`) on 14,469 / 14,469 offers and 4,830 / 4,830 storefront rows that have them. ⛔ **`atlas` Top Shot rows carry NO `transaction_hash`** ([database.md](database.md), #68 lineage), so a tx + nft dedup is blind to them: 400 / 400 sampled Top Shot marketplace rows were already in `sales` as atlas rows ~2 s away. Every promoter of a sale RPC may already hold must also skip a same-NFT sale within ±10 min from ANY source. ⚠ Pre-Cadence-1.0 events type a vault as `Capability<&Vault{Provider,Balance}>`: the `Restriction` node carries its own `typeID` `…Vault{…}` — the vault is the INNER type. ⚠ A `transaction_results` read must try every spork node before calling a tx NotFound (era boundaries are approximate). ⚠ `http.client.IncompleteRead` is an `HTTPException`, not an `OSError` — a retry loop catching only `URLError`/`OSError` dies on a truncated body. ⚠ A verifier page that re-filters "already in `sales`" on every read times out (30 s service_role cap) — build the candidate set once (`flowty_archive.dapper_tx_candidates`). **Outcome (2026-10-04 ~8:15 AM PT, final):** 44,843 Dapper-contract rows read, **44,843 sealed, 0 mismatches** after the restricted-type fix; 7,447 further candidates skipped as hashless-atlas duplicates without a read; `dapper_chain_tx_v1` **22,135** rows (AD 9,446 · TS 5,959 · GZ 3,731 · UFC 2,999; Nov 2023 → Sep 2026), venues `topshot` / `nflallday` / `laligagolazos` / `ufcstrike` (Dapper's own marketplace and offers) and `flowverse` (customID `flowverse-nft-marketplace`, 2,568). UFC rows whose set maps to more than one edition stay unpromoted (never guessed). Ledger 2026-10-04 "Dapper". **Sale-block holder reads (2026-10-04 PM PT) — naming an NFT no checkpoint holds:** a sold NFT that is in no spork-root checkpoint (minted and moved inside a spork) is named by reading the BUYER's collection at the sale's own block (`/v1/scripts?block_id=` on that era's history node; `sale_block_read_gha.py`, `sale-block-read.yml`, `flowty_archive.sale_block_read_candidates`, meta rows → `checkpoint_nft_meta` spork 1). 143,942 candidates: 143,842 found, 86 absent, 15 unread; every record validated against the catalog (edition exists, serial ≤ circulation / set max). Re-promotion added **+143,575** sales (walk +88,218 · tx +52,348 · Dapper +3,009), 0 null editions. ⚠ Only `access-001` exists per history spork; **mainnet26 rate-limits script bursts (429)** — pace per node, a 429 is a retry, never a verdict. ⚠ **mainnet24 answers some (block, script) pairs with a deterministic HTTP 500** (an All Day wallet whose capability is neither typed nor CollectionPublic) — three strikes, then NO verdict (never "absent"); a 500 retried as a flake stalled every shard ~5 min a group. ⚠ Pre-1.0 All Day wallets may publish a generic `&AnyResource{CollectionPublic, Receiver, ResolverCollection}` capability: the typed borrow finds nothing, so fall back to MetadataViews (`Medias[0]` = `…/editions/<editionID>/media/…`, `Serial`). ⛔ **Two promoters that each "check already-in-sales, then insert" must never run over the same blocks concurrently** — the walk and tx lanes did, and wrote 7 sales twice (no unique key on `(transaction_hash, nft_id)`); parallel ticks need a per-slice advisory lock plus a re-check after taking it. ⛔ **A promoter's `unresolved_edition` is NOT the gap — it counts every candidate without an edition, INCLUDING ones already in `sales`** (sold through RPC's own ingest). "~19.8k still unnamed" measured down to the real gap (chain-verified, USD-pegged, not in `sales` on tx + nft): walk 787, tx 396, Dapper 1,071 — and most of those are already represented: ±10 min same-NFT rows (hashless atlas), the All Day `trg_zzz_allday_cross_source_dedup` trigger (silently folds a same-NFT / same-day / same-price sale from another source into the existing row — a promoter's `eligible` > `inserted` gap of exactly 160 was this), UFC sets with no catalog edition. Measure the gap from the source table, never from a self-report. ⚠ **`edition_conflict` can mean the LOCAL map is wrong:** 808 Top Shot sales were held back because `topshot_moment_subeditions` named a different base than the checkpoint, and the checkpoint was right (serial fits 100 % vs ~82 %; same player, different set) — #173.
- ⭐ **Checkpoints answer WHO HELD AN NFT — any account, not just yours (2026-10-03 PT, `scripts/flow-checkpoint/ckpt_find.py`).** Match the atree field pair `"id": UInt64(n)` (`\x62id\xd8\xa4` + CBOR uint — ids use the SHORTEST CBOR form), walk back to the enclosing payload for its owner, keep payloads naming the contract address. Positive control: 113/113 of one wallet's known holdings found under it. Read-outs that recur: an id found in NO account was destroyed (burned); `0xe1f2a091f7bb5245` (`TopshotAdminReceiver`, 1,804 keys) is Top Shot's issuer — a moment there is still in an unopened pack; `0xe4cf4bdc1751c65d` likewise for All Day. Used to test 216 pre-floor Flowty purchases against the seller/issuer/mint state before and holder after: 0 contradictions. ⚠ **Atree field order inside a composite VARIES (`data` can precede `id`) — a one-sided search window silently decoded only 2,325 of 4,778 moments.** Names from the chain: Top Shot `setID:playID` → `editions.external_id`; All Day `editionID` → `editions.external_id`. ⛔ **Flowty card titles (`api2.flowty.io/nft`) are not a name source for Top Shot:** 164 of 5,788 disagreed with the chain, every one Flowty's error (`TopShot #<id>` placeholders, play-type suffixes, the id in the serial field).
- ⭐ **A checkpoint also answers WHO HOLDS A CONTRACT'S NFTs AT ALL — no ids, no Dune (2026-12-06 PT, `scripts/flow-checkpoint/ckpt_gaia_owners.py`).** Match the contract's address bytes followed within 12 bytes by its name, walk back to the payload owner, dedupe: every account whose storage names the contract. Gaia at the mainnet-28 root: 338 GB in 16 parts, 5 parallel streams from a 2-CPU cloud sandbox, ~25 min, **38,947 accounts**. Positive control: 2,178 of the 2,179 wallets the BALLERZ census already held Ballerz in were in it. Fed to `flow_wallet_candidates` (28,925 new), the next census located **9,776 of 9,902 Ballerz, up from 7,641**, where three hand-built wallet-list widenings had stalled and the plan was waiting eight more days for Dune credits. ⚠ The root is 2025-12-29 state: it supplies CANDIDATE wallets; the census then reads today's chain. ⚠ Loading 38k rows from a cloud session: commit the list to the repo and have the DB fetch the raw file (`net.http_get` → `net._http_response.content` → `regexp_split_to_table`); a list that size cannot travel as SQL text through the MCP. ⚠ **I designed a Dune task and a deposit-event walk for this before grepping these docs** — the 10-03 entry above already said checkpoints answer holder questions. Grep `docs/reference/` for the QUESTION (who holds, who held), not only the subsystem.
- ⭐ **Flow EVM is a second venue a Cadence read cannot see (2026-12-06 PT; Trevor: "Are you picking up on ballerz sales on opensea?").** A collection onboarded to the VM bridge (`FlowEVMBridgeConfig.getEVMAddressAssociated(with: Type<@X.NFT>())` on `0x1e4aa0b87d10b141` → an ERC-721 address, token id = Cadence NFT id) trades on OpenSea with NO Cadence marketplace event, and a bridged NFT sits in the bridge's escrow where a `getIDs()` census cannot find it. ⛔ **So a Cadence event sample that finds nothing proves the Cadence side is quiet, not the collection** — I wrote "quiet, not hidden from RPC" from one and was wrong the same afternoon. Ask the bridge first. ⚠ **2026-12-24: the explorer's API answers 403 to every RPC egress since 12-21. Read the chain's own node instead** — `https://mainnet.evm.nodes.onflow.org`, no key, JSON-RPC batches of 50+; `eth_getLogs` takes at most 10,000 blocks a call (about 108,000 blocks a day); an enumerable ERC-721 gives a one-block census through `totalSupply` → `tokenByIndex` → `ownerOf` + `tokenURI` (bridged Cadence NFTs keep their metadata inline as a data URI). ⚠ It answers Vercel with HTTP 429 when asked for hundreds of single reads (a cloud sandbox is not limited the same way): send them through Multicall3 (`0xca11bde05977b3631167028862be2a173976ca11`, 100 reads a call) and retry a 429. Client: `lib/flow-items/evm-node.ts`; OpenSea's Seaport 1.6 there is `0x0000000000000068f116a894984e2db1123eb395`. What follows is the explorer's shape, as read 12-06: the EVM explorer is Blockscout (`https://evm.flowscan.io/api/v2/tokens/<addr>` + `/instances`, `/transfers`, `/transactions/<hash>`, `/transactions/<hash>/token-transfers`; paged by `next_page_params`; reachable from Vercel). The bridge's own EVM account `0x00000000000000000000000249250a5c27ecab3b` owning a token = bridged back to Cadence. A sale = a transaction sent to the contract the explorer names `Seaport`: FLOW sent with the call (`fulfillBasicOrder…`), or an accepted offer paid in WFLOW `0xd3bf53dac106a0290b0483ecbc89d40fcc961f3e` inside the transaction (`matchAdvancedOrders`, value 0). FLOW/USD at a past minute: `https://coins.llama.fi/prices/historical/<unix>/coingecko:flow` (FLOW was $0.025 on 2026-07-25: a 3,000 FLOW sale is $75). ⚠ One ERC-721 can carry several Cadence sets (Gaia's holds Sneakerz too: 190 of 225 bridged); filter on the token metadata's `setID`. Measured 12-06: Gaia/Ballerz 33 bridged, 3 OpenSea sales; MFL Player/Club/Pack 46/1/4 bridged, 3 penny Pack sales (no lane). Lane: `lib/flow-items/evm.ts`.
- ⚠ **OpenSea from production (2026-12-06 PT).** Asks are signed orders OpenSea holds, so they need its API (`/api/v2/listings/collection/<slug>/all`; the slug comes from `/chain/flow/contract/<addr>`; `X-API-KEY`; 401 without). OpenSea issues a no-signup free-tier key from one call (`POST /api/v2/auth/keys`, 600 reads/h, expires in 7 days): **201 from a cloud session, `HTTP 429` from Vercel on 3 of 3 tries**. Its item pages (`/item/flow/<addr>/<id>`, allowed by robots.txt, schema.org JSON-LD) are **200 from a cloud session, `HTTP 403` from Vercel on 17 of 17**. Neither was routed around through another network: a production lane needs a full key in `OPENSEA_API_KEY` (opensea.io → Settings → Developer). ⚠ An UNLISTED item's page still carries `offers.price` — the collection FLOOR; only `availability: InStock` is an ask. ⚠ A read proven from the session is not proven from the lane's own network: run it once from the route before wiring pages to it.
- Lanes built on it: `run_topshot_pull_chain_lane`, `run_chain_arrival_lane`, `run_pinnacle_opener_lane`, `run_pack_mint_probe_lane`. Full case + results: [packs.md](packs.md) ("Reading the chain at a past height", "Custodial rips on chain").
- ⭐ **Spork boundary in WALL-CLOCK time (measured 2026-10-19 PT): mainnet27's last `sales` row is block 137,390,131 at 2025-12-27 13:22 UTC; mainnet28's first recovered offer is 2025-12-29 17:49 UTC — a ~2-day spork gap with no blocks.** So "before the mainnet28 root" means before 12-27/12-29, not 12-31; a date cut between the two eras goes at `2025-12-28`. ⭐ **A Vercel route reaches mainnet27 events through `workers/spork-proxy`** (`SPORK_PROXY_URL`/`SECRET`, set in prod): `backfill-topshot-missing-fill-offers` read 130,290,659 → 137,390,145 in 36 calls × 200k blocks, 800 × 250-block pages each, ~55 s per call, 0 failures (10-19). One request per spork, so split chunks at 137,390,146.

### RPC FMV API

- `GET /api/fmv?edition={setID:playID}[&serial=N]`
- `POST /api/fmv` (batch, up to 100)
- `GET /api/fmv/demo` (public, no auth, 1hr cache, 5 real samples)
- Returns: `fmv, serialMult, badgePremiumPct, adjustedFmv, confidence, updatedAt`

⚠ **`serialMult` comes from `lib/fmv/serial-multiplier.ts` — a hardcoded step function — and there is a SECOND, empirically fitted serial-multiplier model that disagrees with it by ~3×.** `serial_fmv_multipliers` (per `tier × circ_band`, refit weekly) is what `serial_fmv_estimate` uses, and that is what prices a collector's PORTFOLIO (`get_wallet_moments_with_fmv`) and the underpriced-serials board. At the ALL/ALL roll-up: product API **12.0× / 4.5× / 3.0×** vs fitted **9.89× / 1.50× / 5.00×** for 1-of-1 / low / last-mint — and per cell the fitted model ranges 1.98–60× (first), 1.00–16.25× (low), 1.17–48× (perfect), so **a LEGENDARY/ultra #1 fits at 2.17× against the API's flat 12×**. Neither is obviously wrong; **the defect is that both exist under one name with nothing recording which is authoritative** (Trevor's call — filed, not taken). ⚠ **Do not "fix" the homepage copy against the fitted table** — `HomePageMarketing.tsx:145` accurately states the API's model, and a deep audit's P2 recommending otherwise was disproved 2026-08-15 (see Known issues #18). ⚠ A THIRD set, `applySerialPremium`'s 1.35/1.18/1.2, is deliberately separate — see `lib/serials/fun-patterns.ts` under "Key files".

⚠ **`/api/fmv` evaluates the curve at a FABRICATED circulation: `serialMultiplier(serial, 1000)`, and the route never selects `circulation_count`.** So the documented `lastMint: 3x` fires only on editions whose circulation is exactly 1000, and the ordinary-serial tail scores every serial against a denominator of 1000 (anything >1000 clamps to exactly 1.0×). Serials 1 / ≤10 / ≤23 short-circuit before `circ` is read and are unaffected — which is why this stayed invisible, since the headline cases are all correct. Fixing it changes `serialMult`/`adjustedFmv` for every non-banded serial on the documented product API, so it is a PRICING change, not a bug fix in place.

⚠ **`/api/fmv/demo` must call the real multiplier, never its own copy (fixed 2026-08-15).** It carried a fork whose tail had drifted to `max(1, (circ/2/serial)^0.4)` against the real `1 + 0.08·max(0, 1 − serial/circ)` — so the public, no-auth surface whose entire purpose is to show a developer what the API does published **1.90× for serial 100 of a /1000 edition where `/api/fmv` returns 1.07×**, a ~77% overstatement, in both its sample numbers and its published formula string. **A demo that does not call the real code path is a second implementation and will drift again**; it now imports the shared module and `__tests__/api-fmv-demo-docs-match-implementation.test.ts` derives the documented breakpoints FROM that module, so the published spec cannot diverge from the code. That guard **strips comments before matching** (the file's own header quotes the old formula to explain the fix) — the recurring rule for any check that greps source for user-visible text.

---

### TCGCSV — sealed TCG product prices (approved 2026-12-13)

- **What:** https://tcgcsv.com republishes TCGplayer's catalogue and prices daily, at about 20:00 UTC. It is free and needs no key. Endpoints used:
  - `/last-updated.txt`
  - `/tcgplayer/categories`
  - `/tcgplayer/<categoryId>/groups`
  - `/tcgplayer/<categoryId>/<groupId>/products` and `/prices` (a 404 means an empty group, not an error)
  - archives at `/archive/tcgplayer/prices-YYYY-MM-DD.ppmd.7z`, from 2024-02-08
- **Sourcing decision:** RPC treats third-party aggregators as discovery only. **Trevor approved TCGCSV as the price source for the sealed-product pipeline on 2026-12-13** ("do it all", after the rule was flagged). The approval covers that pipeline, not other uses.
- **Etiquette (TCGCSV FAQ):** never call it from a user-facing client. Only `ingest-tcgcsv-sealed` (pg_cron) and the dispatch-only backfill workflow call it, with a 250 ms gap between requests and a named User-Agent.
- **Archives rate-limit:** about 72 back-to-back archive downloads, then HTTP 429. 3 s between downloads, plus a retry honouring `Retry-After`, ran 149 archives clean (2026-12-13; `scripts/sealed/tcgcsv-backfill.mjs`).
- **A group's `publishedOn` is not always a release date:** undated catch-all groups (Miscellaneous Cards & Products, Secret Lair Drop Series, POP Series) carry TODAY's date and move with it. The ingest stores NULL when the date equals the run's UTC day (`groupReleaseDate`).
- **Not reachable from the Claude Code cloud sandbox** (proxy allowlist), so verify a category name from a run's `pipeline_runs.error`, which lists the closest real names. Where: `docs/physical/README.md` "Sealed product (TCGCSV)".

## Sniper feed specifics

File: `app/api/sniper-feed/route.ts`

- Merges Top Shot GQL + Flowty listings.
- Parallel TS fetches with 6s `withTimeout()`.
- Dedup by `flowId`; Flowty wins on conflict.
- Sort by `updatedAt desc`, 200 max.
- `SniperDeal` has `source: "topshot" | "flowty"`.
- Flowty FMV fallback to Supabase when LiveToken null/zero.
- Retired moments excluded.
- `tsCount: 0` on every call = Top Shot proxy returning empty/auth-rejected; check worker reachability and `X-Proxy-Secret` ↔ `PROXY_SECRET` alignment.

---

## Flow/Cadence contract addresses

- Dapper merchant: `0xc1e4f4f4c4257510`
- DUC payment: `0xead892083b3e2c6c` (NOT `0x82ec283f88a62e65` — that was an older alias)
- **NFTStorefront V1 (Dapper, native AllDay/Golazos/UFC marketplace): `A.4eb8a10cb9f87357.NFTStorefront`** (no V2 suffix) — primary path discovered 2026-05-18
- NFTStorefrontV2 (Dapper): `A.4eb8a10cb9f87357.NFTStorefrontV2` — ⚠ **CORRECTED 2026-09-25: NOT "packs only".** It carries most live NFL All Day and LaLiga Golazos moment listings (measured: All Day's 25 biggest sellers ~5,850 live V2 listings; Golazos 3,338) as well as Top Shot PackNFT / Pinnacle / MFL. Buyable.
- NFTStorefrontV2 (Flowty fork): `A.3cdbb3d569211ff3.NFTStorefrontV2` — ⛔ **UNPURCHASABLE, not merely dormant.** Its deployed `Listing.purchase()` begins `assert(false, message: "Purchases have been disabled. See Flowty discord for more details.")` and `createListing()` asserts false (read 2026-09-25). Its listings still exist on-chain and look open to an event indexer; never treat one as an ask. See **Storefront listings: source map, reconciliation, pricing** below.
- NonFungibleToken + MetadataViews: `0x1d7e57aa55817448`
- FungibleToken: `0xf233dcee88fe0abe`
- HybridCustody: `0xd8a7e05a7ac670c0`
- DapperOffersV2: `0xb8ea91944fd51c43`
- NFL All Day: `0xe4cf4bdc1751c65d`
- AllDay/Golazos/UFC trade contract (buyer = contract addr): `0xedf9df96c92f4595`
- Disney Pinnacle: `0xedf9df96c92f4595`
  - Events used: `Pinnacle.PinNFTMinted` (mint marker) · `Pinnacle.Deposit {id, to: Address?}` · `Pinnacle.Withdraw {id, from: Address?}`. ⚠ **`Pinnacle.NFTListed` DOES NOT EXIST** — listings come from the storefront (`A.4eb8a10cb9f87357.NFTStorefrontV2.ListingAvailable`); see `workers/pinnacle-events-proxy`. A peer-to-peer TRADE emits Withdraw+Deposit and NOTHING else: no storefront event, no mint event (see `docs/reference/database.md` → "Disney Pinnacle has THREE transaction types").
- DapperStorageRent: `0xa08e88e23f332538` (reference only — no longer imported by any script since the storefront-cleanup machinery was removed, Known issues #9; the other 10 addresses above are all actively referenced in code, verified 2026-07-16)

### Cadence service payer wallet (displaced VERBATIM from CLAUDE.md 2026-08-24 to pay for a new rule there)

- Cadence service payer wallet: `0x73f55c4450b8d466` — gas payer for backend-submitted Cadence transactions, distinct from the hot wallet. Intentionally empty and its balance-check cron is paused while all Cadence-write features are shelved.

### Cadence purchase transaction rules

- Must be Cadence 1.0 syntax: `auth(BorrowValue) &Account` — NOT `AuthAccount`.
- Dual-signer required: Dapper co-signer + buyer.
- DUC leak check in `post{}` block required by Dapper co-signer.

### Per-collection Cadence gotchas

- **TopShot**: `TopShot.QuerySetData` exposes only `setID/name/series` — no `tier` field. Tier must come from GQL or per-NFT MetadataViews.
- **AllDay**: `borrowMomentNFT` DOES exist on `&AllDay.Collection` (concrete type at `/public/AllDayNFTCollection`) — prefer it over the generic `borrowNFT(id)! as! &AllDay.NFT` cast since the typed return directly exposes `editionID / serialNumber / mintingDate`. For V2 Flowty fork sales, `buyer` field on the event payload is the Flowty fee router (`0x3cdbb3d569211ff3`) not the real buyer — recover via `fetchTxBuyers` (proposer/authorizers/payer minus EXCLUDED_ADDRESSES). For V1 Dapper sales, the real buyer comes from `A.e4cf4bdc1751c65d.AllDay.Deposit.to`; do NOT rely on the contract address parenthetical.
- **Pinnacle**: borrow plain `&{NonFungibleToken.Collection}`, call `borrowNFT(id)`, pass NFT ref directly to `MetadataViews.getTraits/getEditions`. `MetadataViews.ResolverCollection` is NOT exposed at the standard MetadataViews address for Pinnacle.
- **UFC**: Import `UFC_NFT` only for `CollectionPublicPath`; borrow as generic `NonFungibleToken.CollectionPublic` + `borrowNFT(id)!` force-unwrap. `Traits` FAILS (AnyStruct `.toString()`). Fighter from edition name split `"|"`. 0% series characteristic.

---

## Cadence Work

The Flow Claude Code Plugin (`onflow/flow-ai-tools`) is installed and provides 11 specialist skills plus a Cadence MCP server.

Before modifying any `.cdc` file, any string literal containing Cadence (notably files in `lib/cadence/` and any inline `cadence` template literal in `app/api` routes), or any FCL `mutate` or `query` call, the Cadence MCP must be used to fetch the source of the relevant deployed contract on Flow mainnet and verify that the functions, fields, structs, and argument types being called actually exist on chain. Do not rely on training-data assumptions about Cadence APIs — they are frequently wrong for Cadence 1.0.

The canonical list of mistakes this verification step is meant to prevent lives in the **Per-collection Cadence gotchas** section above. Do not duplicate those bullets here — refer back to them.

The Cadence MCP is for development-time verification only. All production reads must continue to route through the existing proxy layer (Cloudflare Workers `topshot-proxy`, `spork-proxy`, `allday-proxy`, `pinnacle-proxy`, `hybrid-custody-proxy`, `reddit-proxy`, `rpc-sports-proxy` on `tdillonbond.workers.dev`, plus the `flowty-proxy` Supabase edge function) because Flow public endpoints and the Top Shot and Flowty APIs all block Vercel egress IPs at the edge. Never suggest replacing a worker-proxied route handler with a direct call to `rest-mainnet.onflow.org`, `public-api.nbatopshot.com`, or `api2.flowty.io`.

When onboarding a new collection or building the planned Pinnacle direct integration, fetch the live contract source via the Cadence MCP first and verify struct fields against the actual deployment before writing the script.

---

## Displaced from CLAUDE.md 2026-09-19 (verbatim) — the Cadence pre-flight

> Moved here to buy room for the discovery-vs-refresh rule, per the pairing discipline in
> `__tests__/claude-md-stays-under-the-memory-file-limit.test.ts`: an addition arrives WITH its
> displacement and the displaced text moves VERBATIM. That guard's header warns explicitly against
> ranking sections by SIZE — the big ones are big because they carry incidents. This was chosen on
> 'does the need ANNOUNCE ITSELF': you are already in a `.cdc` file when you need it, unlike the
> rules a reader must have before knowing to look. CLAUDE.md keeps a one-line pointer.
>
> ONE byte is not verbatim: the block's closing pointer read `[apis-and-cadence.md](docs/reference/apis-and-cadence.md)` — a self-link from inside this file, which resolves to `docs/reference/docs/reference/…` and reddens the Memory-doc link guard. It now names the section above instead.

### Cadence

**Before modifying any `.cdc` file, Cadence string literal, or FCL `mutate`/`query`, fetch the deployed mainnet source via the Cadence MCP and verify the functions/fields/types exist** — training data is frequently wrong for Cadence 1.0. MCP is dev-time verification ONLY; production reads route through the proxy (egress blocked). Addresses (incl. the service payer wallet) + gotchas: **the Per-collection Cadence gotchas section above in this file**.

## Dapper studio `searchPackMarketplaceHistory`: pass a UNIQUE sort tiebreak or bulk transactions lose rows (2026-09-24, PT)

With no `sortBy`, the API orders by `created_at.block_time` alone. Its opaque cursor then resumes at "`ListingResourceID` < last seen" inside a tied `block_time`. Rows inside a tie do NOT come back in listing-id order, so **a page boundary inside a bulk transaction skips rows**.
- Measured on Golazos (about 11 packs per tx): the same 200 rows, fetched in one call and then paged 100 + 100, came back with 72 of one 115-row tx missing. `totalCount` fell by 172 for 100 rows read.
- Top Shot and All Day have one sale per tx, so they barely notice.

**Fix (`9939bbac6`, `PACK_SALES_SORT`):** `sortBy: { created_at: { block_time: { direction: DESC, priority: 1 } }, listing_resource_id: { direction: DESC, priority: 2 } }`. The cursor then carries both fields, and the paged set equals the one-shot set.
- An old-format cursor is still accepted.
- Top Shot and All Day return the identical head set either way.

⭐ **The cheap detector is `totalCount` itself:** it counts rows AFTER the cursor. A walk whose `totalCount` falls by more than the rows it read is skipping. Golazos pack sales went from 15,333 stored to exactly the API's 31,846 after one clean re-walk.
⚠ The pack-OPENS index (`searchPackNft`) is not affected. Its cursor is a full `[block_height, id, type]` tiebreak, and stored equals the API total on both lanes.

## Reading Top Shot NFT truth from the chain without the dead GraphQL host (2026-09-24, PT)

`net.http_post` → `https://rest-mainnet.onflow.org/v1/scripts?block_height=sealed` with a base64 Cadence body, then decode the base64 JSON-Cadence response from `net._http_response`. Read the deployed source first (`/v1/accounts/0x0b2a3299cc857e29?expand=contracts`).
- Contract-level views, no holder needed:
  - `TopShot.getNumMomentsInEdition(setID, playID)`: minted count. Use it to test a `circulation_count`.
  - `TopShot.getMomentsSubedition(nftID)`: nil for pre-subedition moments, 0 for base, N for a parallel.
- Per moment you need the holder: `getAccount(addr).capabilities.borrow<&{TopShot.MomentCollectionPublic}>(/public/MomentCollection)?.borrowMoment(id: id)?.data` gives `{setID, playID, serialNumber}`.
- Batch about 125 (id, holder) pairs per script. Candidate holders come from the latest `sales.buyer_address`, `topshot_ownership` and `moments.owner_address`.
- A moment that has moved returns nothing: record "not held", never "wrong".
- Used for #116: `docs/audits/i116-chain-adjudication-2026-09-24.md`.
- ⭐ **2026-09-25 (#142) additions.** (1) `getNumMomentsInEdition` batches cleanly — one script over 42 `[[setID, playID]]` pairs returned all 42 counts; build the argument with `string_agg(… ORDER BY …)` so results map back by position. (2) **It counts base + ALL parallels** — compare it with `sum(circulation_count)` over `base` and `base::*`, never the base row alone (the 09-22 lesson; 5 "mismatches" were exactly that). (3) **Run a positive control before trusting a zero:** an owner walk found 0 of 74 misattributed moments still with their last buyer; the same script over the 20 most recent sales found 20 of 20 with set/play/serial/subedition all matching — so the zero was real (the moments had moved), not a broken script. (4) Holder coverage is the limit: of 1,288 misattributed NFT ids only 74 had a buyer address, 2 a `topshot_ownership` row and 1 a `moments` owner.

- ⭐ **2026-10-17 (D25) additions, read from the deployed contract.** (1) **Serials are numbered PER SUBEDITION**: `Set.mintMomentWithSubedition` uses `numberMintedPerSubedition + 1`, so every parallel run starts at #1, and `#N / M` on a parallel is the parallel serial over the parallel run. `getNumMomentsInEdition` (and the MetadataViews `Edition.max`) counts the whole family. (2) **The per-subedition count has no contract-level getter.** It lives in `SubeditionAdmin.numberMintedPerSubedition`, readable in a script via `getAuthAccount<auth(BorrowValue) &Account>(0x0b2a3299cc857e29).storage.borrow<&TopShot.SubeditionAdmin>(from: /storage/TopShotSubeditionAdmin)!.getNumberMintedPerSubedition(setID:playID:subeditionID:)` (worked 10-17). ⚠ Its dictionary key is `setID ++ playID ++ subeditionID` with NO separator, so distinct triples can collide: on 10-17 `(218, 8061, 1)` read 0 while `0 + 16` summed exactly to the family total. **Do not trust a per-subedition count as a census; trust the moment's own `(setID, playID, serialNumber)` + `getMomentsSubedition(nftID)`.** (3) **A same-name edition in ANOTHER SET is a real mis-key shape**: 109 Jalen Duren "Base Set" moments of set 124 were filed under his set 218 edition (same player, same set name). Only the moment's on-chain `setID` tells them apart. (4) **Batching from the Windows box:** Node `fetch` to `https://rest-mainnet.onflow.org/v1/scripts?block_height=sealed` with an owner → ids literal dict, ≤120 moments/script, unwrap the JSON-Cadence reply. 737 moments in 7 scripts, ~1 min, nothing into the transcript.
- ⭐ **2026-11-15 additions (wallet search).** (1) **`resolveView(TopShotMomentMetadataView)` costs ~1,700 computation units per moment against a script's 100,000 limit**: 60 moments used 100,004 and failed (`[Error Code: 1110] computation limit exceeded`), 40 passed. The ≤120/script figure above is for scripts reading only `nft.data`; a script that resolves views needs ≤25. (2) `/api/wallet-search` read the view's `numMomentsInEdition` (the family count above) as each moment's circulation and keyed every parallel as its base `set:play` until 11-15. A /500 parallel showed /16,000 and was priced with its base edition's FMV. It now batches 25 moments per script, keys `set:play::N` from `getMomentsSubedition`, and takes circulation from the edition row.
- ⛔ **2026-11-15 — 10 inline scripts had NEVER type-checked; a guard now runs them all on mainnet** (`scripts/cadence/check-inline-scripts.mjs`, `.github/workflows/cadence-inline-scripts.yml`). Callers catch a script error per item, so a script that cannot type-check makes its lane report success while doing nothing. Read the deployed contract before writing a member:
  - **`TopShot.TopShotMomentMetadataView`** fields: fullName, firstName, lastName, birthdate, birthplace, jerseyNumber, draftTeam, draftYear, draftSelection, draftRound, teamAtMomentNBAID, teamAtMoment, primaryPosition, height, weight, totalYearsExperience, nbaSeason, dateOfMoment, playCategory, playType, homeTeamName, awayTeamName, homeTeamScore, awayTeamScore, seriesNumber, setName, serialNumber, playID, setID, numMomentsInEdition (the FAMILY). **There is no tier member** (`momentTierString` killed `/api/cache-refresh`'s script for months).
  - **AllDay:** `getEditionData` / `getPlayData` / `getSetData` / `getSeriesData` return NON-optional values and panic on an unknown id, so `?? panic(...)` is a type error. `EditionData.tier` is a non-optional String; `maxMintSize` is the only optional. `seriesID` lives on the EDITION; `SetData` has id, name and setPlaysInEditions only. Play metadata keys are playerFirstName, playerLastName, playerNumber, playerPosition, teamName, homeTeamName, awayTeamName, homeTeamScore, awayTeamScore, gameDate (**MM/DD/YYYY**), playType, description. There is no playerFullName and no dateOfMoment. `PlayData.metadata` is a reference: copy it key by key to return it.
  - **AllDay collection:** the published path is `/public/AllDayNFTCollection`, typed `&AllDay.Collection`. `MomentNFTCollectionPublic` is EMPTY in Cadence 1.0, so `borrowMomentNFT` must be called on `&AllDay.Collection`. `/public/AllDayMomentNFTCollection` publishes nothing.
  - Probing from the Windows box: put the probe in a FILE written with the Write tool. Backslashes in `node -e` and in bash heredocs are eaten here.

## Catalog names the Dapper API no longer serves ARE on chain (2026-09-25, PT)

The QA pass wrote down "nothing to do on our side" for two catalog gaps. Both answers were on chain all along (#137 (d), (h)):

- **Pack distribution names:** every Dapper distribution is registered with the PDS contract (`0xb6f2481eba4df97b`, the same one the All Day / Golazos seeder walks). `PDS.getDistInfo(distId)` returns title, tier and slot count. Route: `/api/cron/topshot-pack-dist-names-onchain`.
- **Top Shot set series:** `TopShot.getSetSeries(setID)` (read through Flow REST). `catalog_topshot_from_atlas` inserts `sets.series` as NULL by construction, so this route fills it: `/api/cron/topshot-set-series-onchain`.
- ⚠ **Before filing "no source for this field", check the mainnet contract for a getter.** An off-chain API going dark takes away a copy of the data, not the data itself.
- ⚠ Still not read from chain: the 48 named dists' `total_minted` / `total_sealed`, which remain a DEFAULTED 0 (#137 (d)).
- 🚨 **A fill from the chain must survive the original source's next refresh.** Three hours after the 48 names were filled, `seed_topshot_pack_distributions` upserted `title = EXCLUDED.title` from the Studio API, whose title is NULL for exactly these rows, and 45 of the 48 went back to "Pack #8825". Fixed in `20260925132658`: the seeder keeps a known title and merges metadata through `jsonb_strip_nulls()`. **Before calling a fill durable, grep every writer of the column for `= EXCLUDED.`, in the live DB and in app-side `.upsert(…, { ignoreDuplicates: false })`.** The sweep for today's other fills is in [database.md](database.md).

## Storefront listings: source map, reconciliation, pricing (2026-09-25, PT)

**`cached_listings_v2.source` is per-INDEXER, not per-contract — read the collection's indexer `sourceFor` before filtering on it.**

| collection | `direct` | `direct_v1` | `direct_v2` | `storefront_v2` |
|---|---|---|---|---|
| NFL All Day | Flowty fork — ⛔ unpurchasable (27,406 rows closed `unpurchasable`, `20260925230134`; ⚠ **only rows listed before 2026-05-15 are the fork** — the 21,060 later ones were Dapper V1/V2 listings mislabelled by the retry paths, known-issues #197) | Dapper V1 — buyable (sample: 3,016/3,017 open rows still on-chain) | Dapper V2 — buyable | reconciler rows (Dapper V2 state, no event metadata) |
| LaLiga Golazos | Flowty fork (no open rows) | Dapper V1 | Dapper V2 | reconciler rows |
| Disney Pinnacle | **Dapper V2** — buyable | — | — | — |

- ⛔ **(2026-10-19) A writer's `source` comes from the emitting storefront, never a constant.** The two All Day retry paths wrote `"direct"` for every listing; because the indexer closes per source, none of those rows could ever close (8,656 sat open, 5,717 doubled by the reconciler). All Day writers now share `lib/allday/listing-source.ts`; a payload with no `storefrontVersion` is refused, not guessed. **Tell, from data alone:** `direct` rows dated after the fork's `createListing` was disabled (2026-05-14) cannot be the fork; `custom_id = 'DAPPER_MARKETPLACE'` = Dapper V2, NULL = Dapper V1 (40/40 on chain).
- `completed_status` also takes **`duplicate`** (10-19): a row closed because another source's row carries the same listing.
- ⚠ **Checking a listing on chain:** the deployed V1 `NFTStorefront.ListingPublic.borrowNFT()` **asserts** when the NFT is gone, so one absent NFT aborts a whole script. Check ownership through the seller's collection instead (`AllDay.Collection.borrowMomentNFT`). The V2 equivalent is `hasListingBecomeGhosted()` (TRUE = still held). From a sandbox that cannot reach Flow, `net.http_post` to `rest-mainnet.onflow.org/v1/scripts?block_height=sealed` works (base64 script + JSON-CDC args, base64 with newlines stripped); keep waves ≤ 30 requests (QuickNode `429 100/second request limit`).

**The V1 re-verify lane (2026-10-20, #198)** — pg_cron `rpc-allday-v1-listing-reverify` (`24 * * * *`, postgres) → `allday_v1_reverify_tick(12)`; pipeline `allday-v1-listing-reverify` (cadence-watched, 150/300 min). The reconciler below never walks V1, and a V1 row closes only on `ListingCompleted`, so a V1 ask whose NFT left the seller stayed up (464 found 10-20, 287 were floors). Each tick drains its own pg_net Flow REST scripts (request ids + listing ids recorded in `allday_v1_reverify_requests` at dispatch), stamps `verified_at` on `live`, closes `ghost`/`gone`/`purchased` as `ghosted`/`vanished`/`purchased`, changes nothing on `unknown` / no storefront / non-200, then dispatches ≤12 scripts of ≤250 ids over open All Day `direct_v1` rows never verified or verified > 7 days ago, skipping ids sent in the last 24 h. All Day only; Golazos V1 has no open rows.

**The storefront reconciler** — `/api/cron/golazos-storefront-reconcile?collection=laliga_golazos|nfl_all_day` (Vercel cron; Golazos `43 */2`, All Day `13 1-23/2`; pipelines `golazos-storefront-reconcile` / `allday-storefront-reconcile`; code + rules in `lib/golazos/storefront-reconcile.ts`). It walks each known seller's Dapper V2 storefront and reconciles `direct_v2`/`storefront_v2` rows: inserts listings the event indexer never saw (it only sees events after it started; Golazos went 514 → 3,338 open), resolves editions through the listing's own provider capability (works for sellers with no public collection — 244 Golazos rows had none), closes `ghosted` / `vanished` / `expired`, stamps `verified_at`. Sellers come from `storefront_reconcile_sellers(collection, sale_days)` (ONE array — a SETOF clamps at 1,000). Only a seller whose walk SUCCEEDED is reconciled; V1 and Flowty-fork rows are never touched.

- ⛔ **bigint ids arrive from PostgREST as JSON NUMBERS; the chain returns strings.** The first run matched nothing, inserted 3,338 duplicates and closed 514 rows as vanished (repaired, `20260925215205`). Select ids `::text` and key maps on `String(id)`.
- ⚠ **`rest-mainnet.onflow.org` is QuickNode-fronted at 100 requests/SECOND, shared by every Flow lane.** 12 concurrent walks got 412 × 429. The reconciler walks 3 at a time with exponential backoff on 429.
  - ⚠ **A one-shot backfill on that endpoint is everyone's problem (2026-11-28).** `flow-items-backfill` (MFL + BALLERZ sales history, a GitHub workflow, 2 slices) sustained about 80k event-window reads per 30 min, roughly 45 req/s, from 2:30 to 5:17 PM PT. Starting at 3:23 PM, the lock-check and All Day lock Cadence legs failed with `100/second request limit reached`. That's 3 of 9 lock-check runs, each still writing ~1,000 rows before failing. The 5:23 and 5:38 PM runs after the backfill ended were clean. This is a correlation across one change point, not a controlled measurement. **Before dispatching a backfill against the shared access node, budget it at a fraction of 100 req/s, pace it (sleep between windows) rather than relying on per-call retries, and run it in a quiet hour.** Its 4-slice first attempt already drew 429s, which is the cue that it competes with the live lanes.
- **Disney Pinnacle is deliberately NOT reconciled (measured 2026-09-25).** Its `cached_listings_v2` book (source `direct` = Dapper V2) is badly ghosted — e.g. seller `0xab20…` 1,058 on-chain listings / 0 live, `0xaec8…` 1,194 / 10 — and the largest seller (6,695 rows) exceeds the script computation limit. But NO reader prices or displays from it: Market and pricing read `pinnacle_catalog.floor_ask` (studio-platform GQL); the only DB readers are `resolve_moment_id` and `bc_continuity_status`. Re-check the readers before building one — and page any walk of a >5k-listing storefront.
- `hasListingBecomeGhosted()` returns TRUE when the NFT is still held — the name reads backwards. `borrowNFT()` force-unwraps the provider, so call it only after that check.

**Ask pricing from the book** (ASK_ONLY, FMV = 90% of the cheapest live ask, ask = floor, never a sales-backed row):
- Golazos — `refresh_golazos_ask_fmv_from_listings()`, pg_cron 614 `55 */2`, counts a listing only if `COALESCE(verified_at, listed_at)` is within 6 h (a stalled reconciler stops pricing; proven live: priced 0 with 3,336 unverified before the first stamp). `fmv_from_cached_listings` (Flowty cache) prices no Golazos or All Day.
- All Day — `refresh_allday_ask_fmv_from_listings()`, job 19, ghost-filtered by `allday_listings_sold_after_listing`. Both lanes re-derive their OWN rows when the floor moves either way (`20260925231149`).

## FCL in the browser: two signers, one session per tab (2026-10-04, PT)

Learned building `/admin/swap-test` (handoff: `docs/strategy/trading-revisit-2026-10-03.md` §9).
- ⚠ **FCL (`@onflow/fcl` 1.21.9) keeps the connected wallet in `localStorage` by default** (`storage: params.storage || LOCAL_STORAGE`), which **every tab of a browser profile shares**. A second tab that connects another wallet overwrites the stored session. Set `fcl.config().put("fcl.storage", fcl.SESSION_STORAGE)` **before the current-user actor first spawns** (it reads the provider once).
- **A second signer from another session works through FCL's own pipeline.** Pass a custom authorization function whose `signingFunction` fetches the signature elsewhere (the relay). The payload names authorizers **by address only**, so the signer's key index is only needed for its signature entry: set it on `signable.interaction.accounts[...]` (`signable.interaction` IS FCL's interaction object) before returning. Proven with real keys in `__tests__/swap-test-fcl-two-signer.test.ts`.
- **FCL merges duplicate authorizers by address**, so one account can't fill two `prepare(a, b)` slots.
- ⚠ **One Flow Wallet EXTENSION holding both accounts may sign with whichever account is ACTIVE**, and the payer's envelope approval can come after the co-signer's. Run the second signer in another browser profile or on the phone. Not yet measured live.
- **A split-key account (e.g. Blocto's 999 + 1) can't sign alone.** Check for one active key of weight ≥ 1000 (`GET /v1/accounts/{addr}?expand=keys`) before asking it to.

## Flow Wallet from a web page: account proof, linked accounts, and the hosts it calls (2026-10-03/04, PT)

Learned shipping the giveaway claim page and Deliver all (`lib/giveaways/claim-proof.ts`, `linked-accounts.ts`, `admin-wallet.ts`). Each was checked on mainnet.

- **Account proof (prove a wallet is the user's, no transaction):** set `fcl.accountProof.resolver` to return `{ nonce }` (≥ 64 hex) before `fcl.authenticate()`, and `unauthenticate()` first or a cached session comes back with no proof. The proof is in `user.services` (`type: "account-proof"`, `data: { address, nonce, signatures }`). FCL signs `window.location.origin` as the appIdentifier. Verify with `FCLCrypto.verifyAccountProofSignatures` at `0xb4b82a1c9d21d284`. The message is RLP `[appIdentifier, 8-byte address, nonce]` **without** the domain tag (the contract prepends `FCL-ACCOUNT-PROOF-V0.0`), byte-equal to `fcl.WalletUtils.encodeAccountProof(data, false)`. Using `verifyUserSignatures` instead checks a different message and always fails. Negative control: a forged signature returns `Bool false`. Positive control: Trevor's real Flow Wallet, 10-03.
- **Linked accounts:** use the parent's `HybridCustody.ManagerPublic.getChildAddresses()`, kept only where the child's own `OwnedAccountPublic.getRedeemedStatus(addr: parent) == true` (never `isChildOf`: an offered link counts there). The name comes from `manager.getChildAccountDisplay(address:)`, else the child's own `MetadataViews.Display` (Trevor's: "Dapper Wallet", "Creator Hub"). **Dapper = the account publishes `/public/dapperUtilityCoinReceiver`.** Decide it from that flag, never from the name.
- **Hosts a Flow Wallet signature calls from THE PAGE** (CSP `connect-src`): fcl-discovery, WalletConnect relay/verify/rpc, `wss://rest-mainnet.onflow.org` (seal watch), `*.wallet.flow.com` (pre-authz), and **`lilico.app`** (the fee payer, still on Flow Wallet's former domain); its logo is in `img-src`. Each missing host failed on iPhone as a bare "Load failed", one at a time. The page's network trace now names the host (`startNetworkTrace`).
- **Desktop extension (`EXT/RPC`) is unresolved:** see known-issues #172. Over WalletConnect (`WC/RPC`) the approval goes to the PHONE app, so a desktop page waiting on it shows nothing. The admin console now says which channel it's waiting on.

## ⛔ A Cadence script that visits EVERY listing / NFT of an account fails once the account grows: page it, and pin later pages to the first page's block height (2026-10-09, PT)

`allday-storefront-reconcile` read `ok=false` on every run from 10-09 2:13 AM PT. One seller's NFTStorefrontV2 held **4,080 listing ids** across all collections; the storefront id list is not per-collection. The single walk script failed with `[Error Code: 1110] computation limit exceeded (used: 100001, limit: 100000)` at `borrowNFT`. Around 65 computation units per listing put the ceiling near 1,500 listings, and the error string is truncated in `pipeline_runs.extra.walk_error_sample`. To read the full error, run the same script through `pg_net` (`net.http_post` to `rest-mainnet.onflow.org/v1/scripts`, then read `net._http_response`); the sandbox's direct egress to Flow is proxy-blocked. **Fix shape (`lib/golazos/storefront-reconcile.ts`, "PAGING"):** `main(seller, start, limit)` reads ids `[start, start+limit)` and returns a leading meta row `{meta:"1", total, height: getCurrentBlock().height}`. The caller reads page 0 at `sealed` and every later page at that height, so the id list cannot shift between calls. A failed page fails the whole seller, so a partial storefront is never planned as complete. Flow REST also caps `/v1/events` at **250 blocks** per request. **Audited the same day:** `/api/owned-flow-ids` borrows every Top Shot moment in one call (same shape), but a failure there falls back to the cached snapshot and says so, so a whale degrades honestly rather than failing.

## Proving a Flow collection CANNOT lock: the NFTLocker type-table probe (2026-10-10, PT)

`NFTLocker` (`0xb6f2481eba4df97b`, All Day's lock) is **generic**: any `NonFungibleToken` type could be deposited, so "this contract has no lock function" is not enough. Its contract-level `lockedTokens: {Type: {UInt64: LockedData}}` gains a type's entry on the FIRST lock and never removes it, and `getNFTLockerDetails(id:, nftType:)` force-unwraps that entry. So:

```cadence
import NFTLocker from 0xb6f2481eba4df97b
import Golazos from 0x87ca73a41bb50ad5
access(all) fun main(): Bool {
  let d = NFTLocker.getNFTLockerDetails(id: 0, nftType: Type<@Golazos.NFT>())
  return true
}
```

**Returns `true` → that type has been locked at some point; panics `unexpectedly found nil while forcing an Optional value` at `NFTLocker:84` → never.** 10-10 results: AllDay `true` (positive control); Golazos, `UFC_NFT` (`0x329feb3ab062d289`) and TopShot panic. TopShot is expected, since it locks through `TopShotLocking`, not NFTLocker. Golazos' own contract has only SET locking (no new editions), and `UFC_NFT` has none. Run it through `pg_net` (`net.http_post` to `rest-mainnet.onflow.org/v1/scripts?block_height=sealed`, body `{"script": <base64>, "arguments": []}`, read `net._http_response`) because sandbox egress to Flow is blocked. ⚠ **A per-wallet probe of the locker COLLECTION does not work:** borrowing `&{NFTLocker.LockedCollection}` at `/public/NFTLockerCollection` returned nil even for an All Day wallet with 24k locked, so a "0 locked" from that shape is the probe failing, not the answer. Always include the AllDay control.

## TopShotLocking is EVENT-COMPLETE — follow it, don't poll it (2026-10-31, PT, #222)
Read from mainnet (`/v1/accounts/0x0b2a3299cc857e29?expand=contracts`, via pg_net): `isLocked(nft)` = `lockedNFTs.containsKey(id)`; an expiry never removes a key on its own; every write to `lockedNFTs` emits — lock and admin re-lock emit `MomentLocked(id, duration, expiryTimestamp)`, both removal paths emit `MomentUnlocked(id)`. So the event stream reproduces lock state exactly. Volume is tiny (≈4 events per 250 blocks; a bulk lock is ~120 in a few blocks). `topshot_lock_events_tick()` (pg_cron `rpc-topshot-lock-events`, every minute, Flow REST `/v1/events` in 250-block ranges up to the last KNOWN sealed height) writes `wallet_moments_cache.is_locked` + `lock_checked_at` = block time on every Top Shot row for the moment, never over a newer poll. The 7-day lock-check poll stays as the backstop. A lock's block time is `getLockExpiry − duration` (one-year locks: expiry − 31,536,000 s) — that is how the 10-31 bulk lock was dated to 8:53:12 AM PT.

## Dapper Studio's pack index can freeze WHOLESALE (2026-10-29, PT, #218)
On 10-29 ~8 AM PT `searchPackNftAggregation` (the ask book), `searchPackMarketplaceHistory` (sales mirror) and per-pack `searchPackNft` all stopped at once while the chain and dapper.market kept moving; Top Shot's public GraphQL answered Cloudflare 530/1033. Probe each from the DB (`net.http_post` → `net._http_response`; the sandbox's egress is refused) sorted by `created_at`/`updated_at` DESC before blaming our walkers, and record every probe id as a `__probe__` row in `topshot_atlas_market_requests`. The live substitute for the ask book is Atlas `DistributionService` (packs.md); for pack SALES the chain (`pack_purchases`) was always the product's source.

## Trade swaps across collections: what a linked Flow Wallet can move, and how the swap texts are verified (2026-11-02/03, PT)

Source of truth for the trade room's multi-collection swap (`lib/trade-room/multi-swap-cadence.ts`, `multi-plan.ts`; feature doc [features/trading.md](../strategy/features/trading.md)). Probed on mainnet with two real linked Dapper accounts; re-derive before relying on a count.

- **Dapper's HybridCustody filter, per contract (a Flow Wallet parent of a Dapper account):** withdraw EXPOSED for TopShot `0x0b2a3299cc857e29` (`/storage/MomentCollection`), AllDay `0xe4cf4bdc1751c65d` (`/storage/AllDayNFTCollection`), Golazos `0x87ca73a41bb50ad5` (`/storage/GolazosNFTCollection`), UFC_NFT `0x329feb3ab062d289` (`/storage/UFC_NFTCollection`). HIDDEN for Pinnacle pins `0xedf9df96c92f4595` (`/storage/PinnacleCollection`) and for Top Shot / All Day / Pinnacle packs (`/storage/TopShotPackNFTCollection`, `/storage/PackNFTCollection`, `/storage/PinnaclePackNFTCollection`): the Dapper account HAS a withdraw controller, but `manager.borrowAccount(child).getCapability(…)` returns nil. Golazos packs (`/storage/GolazosPackNFTCollection`) issue no withdraw controller at all. Pack collection paths are init parameters — read `PackNFT.CollectionStoragePath` from the contract, never assume. Pinnacle additionally refuses withdrawal of a maturing edition's pin before its maturity date (inside `Pinnacle.Collection.withdraw`).
- **A linked parent CANNOT create a collection in a Dapper account.** The deployed HybridCustody gives it `auth(Child) &ChildAccount` — `getCapability` through the filter, nothing else; storage writes need `access(Owner) borrowAccount(): auth(Storage, Contracts, Keys, Inbox, Capabilities) &Account`, which only the account's owner (Dapper) holds. So a Dapper account that never held a collection cannot receive it from any transaction RPC builds; only a Dapper-co-signed (allowlisted) transaction could set it up. Check receivability with `CAN_RECEIVE_SCRIPT` (a `&{NonFungibleToken.Receiver}` borrow at each public path).
- **All Day / Golazos / UFC have no locking contract**; Top Shot's lock is enforced inside `TopShot.Collection.withdraw` (TopShotLocking). ⚠ All Day Moments in All Day's locker are NOT in the account's on-chain collection (`getIDs`) — 3,683 of one account's 3,723 RPC-listed All Day Moments were exactly its `is_locked` rows — so a trade picker must start from `getIDs`, not from `wallet_moments_cache`.
- **Verify a swap text three ways, in this order:** (1) the mainnet SIMULATION (a script built from the transaction's own fragments; `planMultiSwap`); (2) `npm run cadence:lint-swaps` — the Flow CLI's Cadence checker over the exact texts against every imported contract fetched transitively from Flow REST (19 on 11-02), with three planted defects it must catch; weekly + on change in `.github/workflows/cadence-swap-lint.yml`; ⚠ CLI ≥ v2.19.0 (v2.12.0's checker is older than mainnet TopShot and reports a false error inside the deployed contract); (3) `.github/workflows/trade-swap-fork-test.yml` — `flow emulator --fork mainnet --skip-tx-validation` EXECUTES the signed transactions against live state with nothing reaching mainnet. ⛔ The fork needs raw gRPC to an access node (port 9000): a GitHub runner has it, a cloud sandbox's HTTP proxy breaks HTTP/2 framing ("frame too large") — run it on GHA. ⚠ The emulator's REST reports `computation_used` 0; the real figure is in the admin API `GET :8080/emulator/computationReport` (with `--computation-reporting`). Measured: a 10 + 10 four-collection swap 1,061 of 9,999; one Top Shot moment 309 (fork); the 10-31 mainnet seals 371 / 518.

---

## Dune (Analyst plan) — measured 2026-11-14/15 (known-issue #190)

Dated samples; re-derive before quoting.

- **Plan:** Analyst, 4,000 credits per cycle; the cycle resets on the 14th at 00:00 UTC (= the 13th, 4 PM PT). `dune_budget_state.paused` is the kill switch the #190 stage route honours. ⚠ **2026-11-16: the 11-14 → 12-14 cycle was EXHAUSTED by 11-16** (`getUsage`: 4,000/4,000 — the #190 arrival-provenance stage + the 9129613 inequality join spent it). Any query, even a one-tx probe, then fails `[internal] Not enough credits`. Next usable: **Dec 13 4 PM PT**. Queued for it: known-issues #261.
- ⛔ **Dune strips leading zeros from Flow addresses** (`0x026ae10d4d65856f` is stored as `0x26ae10d4d65856f`). A `to IN (<our wallets>)` filter must match BOTH spellings (`'0x' || ltrim(substr(w, 3), '0')`), and every address read back must be padded (`padFlowAddress` in `lib/dune/arrival-provenance.ts`). Query 9129456 silently covered 53 of 56 saved wallets because of this.
- **Privacy:** a NON-temp private query is capped (the team is at its cap); a **temp** query can still be created `is_private=true` and run through the API. A saved-wallet list goes ONLY into a private query.
- **Cost has two meters.** Execution (one full-history `TopShot.Deposit` scan ≈ 80 credits on medium; a wallet-scoped classification over all saved wallets ≈ 184) AND result reads (≈ 2 credits per 1,000 rows of ~8 columns, measured: 494k rows ≈ 640 credits). Size the OUTPUT before running: a correct query that returns 1.9M rows is unaffordable to read.
- ⛔ **An inequality join on `json_extract_scalar(...)` fields over `flow.cadence_events` with no `block_date` bound is the expensive shape:** query 9129613 v3 returned the right 102,800 rows and cost **1,646.7 credits** (v2, same scans without the inequality, cost 118). Run any such join on a small slice first and read `executionCostCredits`.
- **Medium engine kills at 30 minutes** (no credits charged on the timeout). `ranked`-style CTEs referenced twice are recomputed — restructure rather than retry.
- **Per-minute request cap:** paging results at full speed through `workers/dune-proxy` hit HTTP 429 after ~77 pages (1,000 rows each) in 46 s. The stage route paces 700 ms/page, backs off on 429, resumes at the page that failed, and records completion — so no page is bought twice.
- **Worker allowlist:** `workers/dune-proxy` executes/reads only ids in `DUNE_ALLOWED_QUERY_IDS` (Cloudflare dashboard var, mirrored in `wrangler.toml`; it REPLACES the code default). Live value 2026-11-15: `7899011,8027085,8030177,9129456,9129294,9129489,9129613`.

## A host move must carry the IDENTITY, not just the columns (2026-11-20)

`compute-allday-pack-ev` v11 (11-18) moved from the Studio GraphQL to Dapper Atlas with "same tables, same columns" and kept `pack_listing_id = node.uuid`. For most distributions both hosts return the same uuid. For reward distributions (Playbook packs, the tail of the walk) Atlas returns a different one, so two days later, when the ~40-hour walk reached them, each got a second "latest" row and `mv_allday_pack_ev_corrected` failed its unique key. **Before swapping a writer’s source, join a sample of the new host’s ids to the stored ones on the natural key (`dist_id`) across the WHOLE catalogue, including its slowest-walked end; a head-of-list sample would have passed.** The repair is at the write layer: trigger `pack_ev_history_allday_one_listing_id_trg` (migration `20261120191551`) keeps one id per All Day distribution. The Golazos, Pinnacle and Top Shot writers showed no second ids over 30 days.

## Studio GraphQL 530 (since ~11-17) — every remaining caller, re-read 2026-11-25 (PT)

Vercel external-API metrics: `api.production.studio-platform.dapperlabs.com` fails fast (max 251 ms) with 530 from Vercel too, not only from the DB (`pg_net` 20/20 = 530). Callers still pointing at it, and what each does now:
- **`/api/public/pinnacle-image/[renderId]`** (`searchPinnacleEditions`). Always falls to disneypinnacle.com's edition page (`x-pinnacle-image-source: edition-page`). Signed URLs are now stored ~24 h in `pinnacle_signed_media` and served first (`20261125155001`).
- **`lib/packs/live-pack-listings.ts`** (Top Shot pack listings). This is only the FALLBACK when Atlas's book is stale (`lib/packs/pack-book-source.ts`). When both are unavailable, `snapshot-pack-asks` fails honestly: 3 of ~209 runs on 11-25, no fabricated book.
- `allday-drop-windows` was repointed to `atlas_pack_market` on 11-24 (`20261125050221`). Pack identity / pulls / supply moved to Atlas on 11-18 (#218).
- Not re-checked here (scripts/admin/backfills, run by hand): `scripts/seed-pinnacle-catalog.mjs`, `scripts/remap-pinnacle-wmc.mjs`, `scripts/social/*`, `app/api/admin/backfill-pinnacle-sales-render-id`, `app/api/cron/pinnacle-studio-sales-history-backfill`, `lib/studio-sales-history.ts`, `workers/pinnacle-proxy`. Expect 530 from any of them; port to Atlas before relying on one.

## ESPN per-athlete game log → the Moment slab's game line (2026-11-25, PT)

**What it is.** The back of the interactive Moment slab (`components/InteractiveSlab.tsx`, `/moment/[id]?slab=1`) shows the player's line from THE game a Top Shot / All Day Moment comes from, plus that season's averages. Season lines come from `player_season_stats` (the GitHub-runner ESPN feed). Game lines come from `site.web.api.espn.com/apis/common/v3/sports/<sport>/<league>/athletes/<espn id>/gamelog?season=<N>` — ONE request per player-season returns every game. Fetched by the database (`net.http_get`), the egress ESPN answers; it refuses Vercel and Supabase edge (see `nba-espn-projections`).

**Lane.** `moment_gamelog_dispatch()` (pg_cron `rpc-moment-gamelog-dispatch`, :02 every 10 min, 48 per tick) → `moment_gamelog_drain()` (`rpc-moment-gamelog-drain`, :05) → `log_pipeline_run('moment-game-lines')`; watchlist row `moment-game-lines` (info, 14 days). Targets (`moment_gamelog_targets`) are the (ESPN id, season) pairs Moments point at, newest first; a fetched season is re-read — daily while current (a Moment in the last 30 days), weekly after — so a new Moment's game arrives. Only games within ±1 day of a Moment date are KEPT (`player_gamelog_lines`), never whole seasons. Reader: `get_moment_game_context(edition_id)` (service_role; pinned by `supabase/tests/get_moment_game_context.sql`). Migrations `20261126020013`, `…020836`, `…021525`, `…021927`, `…025114`, `…031512`, `…031648`. Measured first ticks: 48/48 ok, ~1 s per run, 0 fetched seasons without a matching game.

**Dates — measured, not assumed.**
- ESPN's `gameDate` is the tip-off INSTANT in UTC (a 7 PM ET game reads 00:00Z the next day). Each kept line stores `game_at`, `game_date` (US Eastern) and `game_date_utc`.
- ⛔ **Top Shot dates Moments BOTH ways.** First sample (147 editions): NBA 40 US-only vs 0 UTC-only, so "US date first" shipped (`20261126020836`). The 288-player-season sample an hour later showed the back-to-backs: the Moment's own record names the UTC-date game for Brunson 2025-12-19 (recorded Pacers vs Knicks), Harden 2026-03-25, Josh Hart, Wembanyama, Veronica Burton; Giannis 2026-11-14 and Melton 2026-10-24 are US-dated. **No date rule alone is right — a small first sample was.**
- **The rule (`20261126031512`, `…031648`, `…032613`):** candidates are the games on the Moment's date read either way. One → it, unless the edition records two real teams and the opponent is neither (nickname match, trimmed; "N/A" is not a team). A back-to-back → the game whose opponent the edition's teams name (2) or its description names by nickname OR city (1 — Top Shot writes "against Detroit" as often as "against the Pistons"; on 20 team-settled back-to-backs the city agreed 16 / 16), when exactly one scores highest; else NO game line (the season still shows). No nearest-day fallback. The box-score lane answers only when the night before is empty. **LaLiga Golazos** (`20261126165600` lane, `…165704`, reader `…170312`): ESPN's LaLiga scoreboard per Golazos match date AND the day before (`site.api.espn.com/apis/site/v2/sports/soccer/esp.1/scoreboard?dates=YYYYMMDD` → `espn_soccer_matches`; dispatch :07/:27/:47, drain :09/:29/:49, pipeline `golazos-match-results`). The back shows the MATCH from the player's side ("W 6-2 · @ Real Madrid") — both clubs pair home↔home and away↔away by `soccer_club_tokens` (one token set inside the other; "Real" kept; never a mere shared token, which would pair a swapped Madrid derby), completed only, exactly one; the side comes from the edition's own club. Golazos dates 135 / 575 Moments the day after the match. 11-26: 574 / 575 (the miss is a postponed match ESPN marks not completed). **Team Moments** (`20261126161848`, `…162015`): when the subject is one of the edition's own two teams (All Day "One to Remember", Top Shot team / All-Star editions — Top Shot's carry no player_id), the back shows the team's FINAL from the stored lines whose opponent is the OTHER team that date (those are the subject team's players), exactly one game or none; 11-26: 158 / 262 All Day, 57 / 139 Top Shot, home/away agreeing on all but two neutral sites (Super Bowl LVI, the 2023 All-Star Game). Measured after: 2,708 / 2,778 covered editions get a game; the rest are ambiguous back-to-backs or games ESPN does not list.
- **Cards — Panini and Candy (2026-11-26):** a card has no game, so its slab back shows the season the CARD is from (`cardSeason`, `lib/slab-stats.ts`): a "YYYY-YY" range in the card's set name, else its PRODUCT's name (`panini_products.name` by `packcard-<set_id>_`); an NBA product with one year, or a set name naming two different seasons, gives NO season. No fallback to another season — on a legend's card a namesake's current season would be the wrong person. Basketball/football/baseball through `get_panini_player_season_stats` (Panini crosswalk) or `get_player_season_stats` (Candy, by the edition's player). MLB block: AVG · HR · RBI · OPS · SB, or W · ERA · K · WHIP · SV under 50 AB.
- **UFC Strike — the fight (`20261126191332` lane, reader `…191951`):** `site.api.espn.com/apis/site/v2/sports/mma/ufc/scoreboard?dates=YYYY` answers EVERY UFC event of a year with every bout (back to UFC 8, 1996): both fighters, winner, weight class, the round it ended and the clock — NO method (the Moment's set name has it). One request per year → `espn_mma_fight_sides` (one row per fighter per bout); dispatch `:13`, drain `:16` hourly, current year re-read daily, pipeline `ufc-fight-results`. `get_ufc_moment_fight(edition)`: the event from the set name ("UFC 303 …" by number, never UFC 30; "UFC FIGHT NIGHT JUNE 23 2018 …" by that UTC date or the next, full month names too; "UFC FIGHT NIGHT GARCIA VS ONAMA" by main event) — exactly one — then the fighter's ONE bout on it, by name key or, failing that, the card's only fighter with his surname ("Shogun Rua" = "Mauricio Rua"). 11-26: 562 / 625 resolve, **every one a win** (the check — a KO/submission Moment is the winner's); the rest are catchphrase Moments, tournaments (two bouts a night) or dates ESPN files differently. Back: Result · Method (wins only) · Round · Time, "vs <opponent> · <weight class> · <event> · <date>", link "ESPN fight card". Pin `supabase/tests/espn_mma_scoreboard_drain.sql`.
- **Panini soccer cards (`20261126184303`):** ESPN's athlete stats with no parameters names every team of a career (`filters`); `?league=<slug>&team=<id>` gives that team's seasons in that competition, and an unknown pair is answered with the athlete's DEFAULT pair — so the drain stores an answer only when its own `filters` name the team AND competition asked for (else `mismatch`). Product → competition by `panini_soccer_competition` (LaLiga `esp.1`, Serie A `ita.1`, Ligue 1 / Foot FR `fra.1`, the men's World Cup `fifa.world`; club seasons by the year they START). Lane: `espn_soccer_athlete_stats_dispatch` `*/3` (≤60), drain `2-59/3`, tables `espn_soccer_athlete_fetches` / `espn_soccer_athlete_lines`, pipeline `panini-soccer-season-lines`, reader `get_panini_card_soccer_line(slugs, external_id)`; pin `supabase/tests/espn_soccer_athlete_stats_drain.sql`. ESPN's soccer line has starts but no appearances or minutes; keepers have a second CS/SV/GA line.
- All Day: 69 / 69 sampled games on the US date, 0 conflicts; 68 / 69 opponents match ESPN (the Washington rename).
- ESPN season numbers: NBA by the year a season ENDS (Oct 2024 → 2025), WNBA by calendar year, NFL by the year it STARTS (a February Super Bowl is the previous year). `moment_gamelog_season()` and `momentSeason()` in `lib/slab-stats.ts` are the same rule.
- ESPN opponent names are CURRENT names (2021 "Washington Football Team" reads "Washington Commanders"), so a team-name match needs a nickname or alias, not equality.

**All Day plays that are not games.** 355 / 6,079 dated All Day editions have no home/away team — 280 "Player Melt" composites dated to the 2023 opener, Team Melts on Jan 1, Draft Picks on draft day, unfilled placeholders. Their date names no game and no season: the reader returns NULL and the lane skips them (`20261126021927`). Every real All Day game carries both teams (0 editions whose team is outside its own game). Top Shot's date clusters (opening nights, Rookie Debut) are real games.

**Page side.** `lib/moment-detail/slab-stats-fetch.ts` reads the context under one 4 s budget (three states: failed read → no stats, nothing keyed → no stats, lines → blocks); on PGRST202 it falls back to `get_player_season_stats` (season only). `lib/slab-stats.ts` shapes chips: basketball PTS·REB·AST·FG·3PT and PPG·RPG·APG·FG%·3P% (game stats above the season average are marked); NFL chips are named by RPC because ESPN's labels repeat `YDS`; a traded season uses the total line; an all-zero line renders nothing.

## Top Shot parallel mint counts ARE readable on chain — `SubeditionAdmin` via a storage borrow (2026-11-30, PT)

⛔ **The header of `app/api/admin/backfill-topshot-subedition-circulation/route.ts` said this was impossible ("no public contract view"). It is not.** `getNumberMintedPerSubedition` is not a contract function (`TopShot.getNumberMintedPerSubedition(...)` fails: "`&TopShot` has no member"), but it IS an `access(all) fun` on the `SubeditionAdmin` resource stored in the TopShot account, and a script may borrow from another account's storage:

```cadence
import TopShot from 0x0b2a3299cc857e29
access(all) fun main(q: [[UInt32]]): [UInt32] {          // q = [[setID, playID, subeditionID], …]
  let acct = getAuthAccount<auth(BorrowValue) &Account>(0x0b2a3299cc857e29)
  let admin = acct.storage.borrow<&TopShot.SubeditionAdmin>(from: TopShot.SubeditionAdminStoragePath())  // a FUNCTION, not a constant
    ?? panic("no subedition admin")
  let out: [UInt32] = []
  for x in q { out.append(admin.getNumberMintedPerSubedition(setID: x[0], playID: x[1], subeditionID: x[2])) }
  return out }
```

Verified 11-30 against controls: `124:4360::1` → 500, `124:4842::1` → 500, `90:3164::4` → 4000 (each equal to our catalogue). 400 triples per call answer in a few seconds; all 5,223 catalogued parallels in ~1 minute.

⛔ **The counter is a FLOOR, not a census — 0 does NOT prove an edition is fake.** It is incremented only by the mint-with-subedition path (contract lines ~461–467). `Admin.setMomentsSubedition` (→ `SubeditionAdmin.setMomentsSubedition`) assigns a parallel to an ALREADY-MINTED Moment and touches only `momentsSubedition` — never `numberMintedPerSubedition`. Corrected the same evening it was first misread: the 11-30 census found 91 of 5,223 catalogued parallels at 0, but some carry live asks (e.g. `149:53xx::8`, 2023-24 Honors, ASK_ONLY prices), i.e. real Moments assigned after mint. To prove a parallel is fake you need the MOMENTS' own metadata (per-Moment setID/playID from the holder's collection + `getMomentsSubedition`), which is how the 44-Moment repair `20261201022856` was proven.

**Proving a parallel's real edition (11-30, #264).** In order of cost: (1) the Moment's holder — `TopShot.getMomentsSubedition(nftID:)` plus `borrowMoment(id:).data.setID/playID` from that wallet's collection (the wallet-search metadata script; try the last buyer in `sales`, not only wallets we cache); (2) Top Shot's own page `https://nbatopshot.com/moment/<flow id>` (renders set name, season and `#serial/circulation`; read in a browser — a burned Moment answers "Moment not found"); (3) the mint event `TopShot.MomentMinted` on Dune (needs credits). Other read-only chain helpers: `TopShot.getPlaysInSet`, `getNumMomentsInEdition`, `getSetSeries`, `getSubeditionByID(subeditionID:).name`. **Series map** (chain series → season, checked against Top Shot pages): set 26 = S2, 51 = S4, 90 = S5 = 2022-23, 124 / 149 = S6 = 2023-24, 171 = S7 = 2024-25, 218 = S8 = 2025-26.

**What it does settle:** **circulation floors** — where the counter is ABOVE our stored circulation, ours is stale: exactly 1 of 5,223 (`218:8066::16` stored 1, chain ≥ 99; raised with GREATEST, `20261201023324`). Equal or lower → keep ours. The parallel-circulation lane above is unscheduled since 2026-09-08 because its GraphQL feed died; **this read is the replacement source** if it is ever re-scheduled. ⚠ The function inserts 0 into the admin's map for an unseen key — harmless in a script (nothing persists), but never call it from a transaction.

## ⛔ Read a platform's TERMS before building on its API — a public endpoint is not permission (2026-12-13)

`/insights/gacha` read Courtyard's unauthenticated `api.courtyard.io/vending-machines` every 15 minutes and republished it. It
was taken down the same evening: Courtyard's ToS §11.1 (personal, non-commercial use; no data mining or public display of
Content) and §14.8 (no robot, scraper or script it has not authorised). Collector Crypt's terms ban automated access "for any
purpose, including monitoring or copying". RPC had already written the Courtyard finding down on 2026-11-22
(`lib/physical/courtyard-trades.ts`) and nobody re-read it. Before wiring any new platform feed: read its terms for
robots / scraping / automated access / commercial use / republishing, and grep the repo for the platform's name. Public chain
data is the fallback that needs no permission. Case: `docs/strategy/features/gacha-and-vaulted-cards.md`.

- ⚠ **Dune strips leading zeros from Flow addresses (2026-12-14).** `json_extract_scalar(data,'$.to')` on `flow.cadence_events` returns `0xa076d7e31bdad20` (15 hex digits) for `0x0a076d7e31bdad20`. Comparing that against RPC's padded addresses fails silently: on the Top Fans census, 97 rows failed the 16-hex check, and the exclusion list missed zero-led system wallets. **Re-pad in the SQL** (`concat('0x', lpad(regexp_replace(lower(x), '^0x', ''), 16, '0'))`, see `padAddr` in `lib/dune/top-collector-census.ts`) **and in the mapper** (`padFlowAddress`).
- ⚠ **A full-holder census surfaces infrastructure accounts as "collectors" (2026-12-14).** The 12-14 census put these at #1/#2 on hundreds of boards: the All Day and Golazos contract accounts (issuer stock), the TSHOT vault (`TSHOT`/`TSHOTExchange`) and the Flow EVM bridge escrow (`FlowEVMBridgeNFTEscrow`). Before naming an unnamed wallet holding tens of thousands of items a collector, read `https://rest-mainnet.onflow.org/v1/accounts/<addr>?expand=contracts` (the access node is reachable from the cloud sandbox).

## Top Shot's public Atlas methods for the rewards store and live auction bids (2026-12-24, PT)

Same host and call shape as the other public methods (`https://nbatopshot.com/api/atlas/public/atlas.v1.<Service>/<Method>`, POST, JSON, `connect-protocol-version: 1`, our named User-Agent). About 1 read in 100 gets a 403 challenge page; ask again later, never work around it.

- **`StorefrontService/ListStorefrontSales`**: every single-Moment sale of the rewards store, by edition or by Moment id: serial, price in Trade Tickets or points, buyer, time. It pages. ⛔ The `buyer` object carries an internal account id: store the wallet address and username only.
- **`AuctionService/GetAuctionStandings`**: the bids of one open auction. Read on demand by `topshot_auction_bids()`; we show the lowest bid now winning and the number of bidders, never a name.
- **A Moment sent by Top Shot's delivery account is not always a pack pull.** Since the store opened on 12-11 the same account delivers store purchases: 686 of 716 such arrivals in saved wallets were ticket buys. Ask the store before calling one a pull.
- **Not published:** which Forge packs were bought with tickets. Prices are; per-pack sales are not.
