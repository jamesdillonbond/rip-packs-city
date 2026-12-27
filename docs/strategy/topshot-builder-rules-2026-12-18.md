# Top Shot's builder page — what RPC follows, and the one question that is Trevor's (2026-12-18)

**Source.** `nbatopshot.com/build/context.md`, Top Shot's page for people building tools on its public read API. It has a section of rules it says every project follows. Read in full on 2026-12-18 ~9:45 AM PT.

**Mandate.** Trevor, 12-18 9:27 AM PT: "Keep going. Don't stop until nothing is left open. Make decisions based upon what's best for our users and for RPC long term."

**The principle behind every decision below.** RPC reads Top Shot's data all day. Top Shot has now said in public how it wants tools to do that. RPC is better off being a tool Top Shot can see, name and talk to than one that looks like a browser on an address nobody documented. Where the page's rules are about conduct, RPC follows them. Where they are about what a product may show, RPC's features were built before the page existed and are RPC's own work on public sales and listings; those are not changed here, and the question goes to Top Shot through Trevor.

## Decided and done

| Rule on the page | Decision | State on 12-18 |
|---|---|---|
| Use the documented base, `nbatopshot.com/api/atlas/public` | Follow it | Every Top Shot lane reads its base from `atlas_host_routing`. See "Where each lane is" in [apis-and-cadence.md](../reference/apis-and-cadence.md) for the live state. |
| Send a User-Agent that names the project | Follow it | `RipPacksCity/1.0 (+https://www.rippackscity.com)`; one row, `('*','nba').named_ua`. |
| Credit the source in the UI | Follow it | Site footer, every page: the page's own wording, beside a line saying the estimates are RPC's and RPC is independent. The trade-in auction panel and the edition page's official value already carried it. |
| Call them Moments, never NFTs | Already true | Audit 12-18: no Top Shot surface calls a Moment an NFT. One Top Shot description (loan analytics) said "NFT-collateralized"; it now says "Moment-collateralized". Other collections' own vocabulary is unchanged. |
| No tool that tells people to buy now | Already true | Audit 12-18: no such wording in any page or component. The concierge prompt forbids it by name ("buy now", "act fast", "don't miss") and refuses buy or sell calls. |
| No buying, selling, bidding or listing automation | Already true | RPC is read-only. Its only signed transactions are admin giveaway delivery and the no-custody trade room between two collectors. |
| Skip the API's own change and market-cap fields | Already true | RPC does not read `marketCapCents`, `change24hPct` or `change7dPct`; nothing in the repo or the database names them. |

## Decided, not finished

**Pacing.** The page asks for about one request a second per tool, with caching. Dated sample, 24 h to 12-18 9:45 AM PT: RPC's Top Shot lanes send about 18,900 requests a day, 0.22 a second on average, but pg_cron fires on the minute, so several lanes send in the same second (up to about 20 on some minutes). What was done on 12-18: the largest single burst, the edition catalogue walk, was halved (4 a minute instead of 8 every two minutes; same throughput). What is left: true pacing needs either one outbound queue for every Atlas request, or a lower `pg_net.batch_size`, which Supabase only lets Support grant.

**Decided 12-18 11:30 AM PT: ask Supabase Support; do not rebuild the lanes.** I looked at three ways to pace from inside the database and turned each down:
- *One pacer job that runs the lanes one at a time.* It would replace ten cron jobs that work with one new moving part in the middle of the Top Shot data path, and a slow lane would hold up the others. Too much risk for a courtesy.
- *Second-interval schedules at different lengths.* Not tested here. An interval job counts from when pg_cron loads it, so I expect the lanes to start in step again after any database restart, and nothing on this platform would say so. A fix that can quietly undo itself is not one to lean on.
- *A sleep in front of each job.* It holds a database connection and a snapshot open for the whole sleep, and `now()` inside the job would then be the time before the sleep.

`pg_net.batch_size` is the setting built for this. It caps how many requests leave per pass for the whole database (all 51,000 or so a day, not only Top Shot's), which also flattens the on-the-minute burst (72 in one second at its worst in a 6-hour sample). On the mount the bursts are answered today (739 of 739 in the first hour), so nothing is broken while the request is open.

A request Trevor can send to Supabase Support:

> Project `bxcqstmqfzmuolpuynti`. We send about 51,000 pg_net requests a day. pg_cron fires on the minute, so they leave in bursts (up to 72 in one second), and one upstream asks for about one request a second. Your pg_net guide says changing its settings needs a grant from Support. Could you run this for the project?
>
> `grant alter system on parameter pg_net.batch_size to postgres;`
>
> We would then lower `pg_net.batch_size` and call `net.worker_restart()` ourselves.

Once granted: start at 10, read the lanes for a day, then try 5. Revert is setting it back to 200.

**All Day, Golazos and Pinnacle: not moved, decided again 12-18 4:05 PM PT with a second spell on the record.** The page is Top Shot's; the other three products' lanes still read `api.production.atlas.dapperlabs.com` with browser-style headers.
- *The second spell sample* (the 12-17 tasks never ran). Six hours to 4:01 PM PT, same lanes, same minutes: Top Shot on the documented address, **0 challenge responses** in 126 market-feed requests and 0 in 1,236 pack-market requests since its lanes moved. On the older address: All Day 14 of 132 and 98 of 791 (11 % and 12 %), Golazos 18 of 130 and 6 of 50, Pinnacle 20 of 128 and 4 of 48. All 7 failed pack-market runs in those six hours were All Day pages. The spells belong to the older address, as on 12-16.
- *Is there an equivalent address on each product's own site?* One request each, named User-Agent, 4:03 PM PT, recorded as probes (ids 4690249–51): **nflallday.com answered with the Cloudflare challenge page (403); laligagolazos.com answered with its website (no such address); disneypinnacle.com answered with data (200).** So All Day, the product that is failing runs, has no address pg_net can use; Golazos has none at all; Pinnacle has one that nobody has documented.
- *Decision.* Leave all three where they are. Moving Pinnacle alone would put one more collection on an address its owner has not offered to builders, for a collection that had no failed run; and the fix All Day needs is not available from this side. The lanes retry, and the 12 % shows up as a few late pack-market pages, not as wrong data. **What would change it:** Dapper documenting an address for these products (asked in the note below), or All Day's failed runs starting to cost freshness a collector can see.

## Not changed, and why

**1. Estimates, portfolio value, index and market-cap boards.** The page says not to show price-change, market-cap, up or down percentage or other investment-style figures, and to show facts instead: lowest ask, last sale, how many are listed. RPC's reason to exist is an honest estimate of what a Moment is worth, with the method published and "not investment advice" on every page. Removing FMV, portfolio value, The RPC Index or the market-cap board would remove the product. Not changed.

**2. Deals, Sniper, Pack Sniper and deal alerts.** The page says no sniping automation and no alerts built to snipe underpriced listings. RPC automates nothing: it lists asks below its estimate and, for a collector who asks, emails when one appears. A person still goes to Top Shot and buys by hand. But the names and the purpose are close enough to what the page describes that RPC should not decide alone that they are fine. Not changed.

**3. Other collectors' wallets.** The page says to show other collectors' usernames only where Top Shot shows them publicly, and never their Flow addresses unless the user typed them. RPC shows a username where it has one and a shortened address where it does not (top buyers, Top Fans, a Moment's owner, wallet profiles). Not changed.

These three are one question, and it is not mine or a guard's to settle: **does Top Shot regard RPC as a tool its builder rules apply to as written, or as an independent analytics site that reads the same data?** Only Top Shot can answer, and only Trevor can ask.

**4. Commercial use (added 2026-12-27, not decided).** The landing page, `nbatopshot.com/build`, carries a line the context file does not: "Free for personal and non-commercial projects." The 12-18 review read only the context file, so this was missed. RPC is free to use today, but it sits under Rip Packs City LLC and has a Pro checkout in the code (`app/api/stripe/checkout`). Whether RPC counts as non-commercial is Top Shot's to say; the note below now asks. The same page's sample Discord digest says "No price alerts and no deal signals", which is closer to item 2 than anything in the context file.

### What would change the answer

- Top Shot tells Trevor a feature is outside what it allows: change or remove that feature, and say so in the ledger.
- The named User-Agent starts being refused (401 or 403 on every request for more than a tick or two; the `topshot-builder-api` alert pages at 2 h): **that is Top Shot's answer. Do not switch the lanes back to browser headers to get around it.** Leave the lanes failing honestly, tell Trevor, and let him talk to Top Shot. Moving a lane back to the older host for an outage on the mount itself (5xx, timeouts) is fine; moving back to hide who is asking is not.
- Top Shot publishes terms for the API beyond this page: read them and redo this record.

## Fast Break field data

- **Not stored: other collectors' lineups (`GameEngineService/GetPlayerSlots`) and the standings.** They are other people's play. Top Shot shows its own leaderboard, and a copy on RPC adds nothing for a collector that Top Shot does not already give them.
- **Stored already, aggregate only:** each night's entries, how many lineups cleared, and how often each player was fielded (`fast_break_atlas_contests`). That is the field as a whole, with no person in it, and it is the part worth showing.
- **Shown since 12-18:** "How the field did" on the Fast Break page — target, lineups entered, share that cleared, and the three players in the most lineups. The players' names come from `topshot_atlas_players`, read from Top Shot's player service by NBA player id (`20261218191820`); nothing is matched on a name, and the prices in the same response are not stored.

## A note Trevor can send to Top Shot

> Hi — I run Rip Packs City (rippackscity.com), an independent analytics site for Top Shot collectors. I read your builder page and have moved our Top Shot reads onto the documented API, with a User-Agent that names us (RipPacksCity/1.0) and a "Data from NBA Top Shot" credit on the site.
>
> Four things about us go further than the page's rules describe, and I'd rather ask than assume:
> 1. We publish our own fair-market-value estimate for each edition, and portfolio and market totals built on it. Method is public and every page says it is not investment advice.
> 2. We list asks below our estimate ("Sniper", "Pack Sniper") and can email a collector when one appears. Nothing is automated: people buy on Top Shot by hand. We never tell anyone to buy.
> 3. Where we have no username for a wallet we show a shortened address.
> 4. Your builder page says the data is free for personal and non-commercial projects. RPC is free to use today and is run through a small LLC. Does that fit, and what would we need from you if we ever charged for a feature?
>
> Are those fine as they are? If any isn't, tell me what you'd want changed and I'll change it. Also happy to pace our requests however suits you: we average about one request every five seconds, in bursts on the minute.
>
> One more: is there an equivalent documented read address for NFL All Day, LaLiga Golazos and Disney Pinnacle? Our reads for those still use the older Atlas host, where roughly one request in eight gets a Cloudflare challenge during some hours. The Top Shot address you documented has not challenged us once.
>
> — Trevor
