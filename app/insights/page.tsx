// app/insights/page.tsx
//
// Public landing / index hub for the /insights surface. Free, no signup. The
// branded front door that ties every public wedge surface together, each card
// now carrying a LIVE headline stat pulled from its backing view via the
// get_insights_hub_stats RPC, plus a compact market-overview band. ISR-cached
// every 30 minutes so the numbers stay current without hitting the DB per hit.

import ShowMoreBox from "@/components/ui/ShowMoreBox"
import Link from "next/link"
import { IA_GROUPS, groupForPath, type IaGroupId } from "@/lib/ia"
import { withBoardBudget } from "@/lib/insights/board-page-fetch"
import { createClient } from "@supabase/supabase-js"
import InsightsWalletSearch from "@/components/insights/InsightsWalletSearch"
import { CANDY_MLB_PUBLIC, GACHA_ONCHAIN_PUBLIC, SEALED_PUBLIC, PANINI_PUBLIC } from "@/lib/launch-flags"
import { fmtUsd, liveStat } from "@/lib/insights-hub-format"
import { insightsHubJsonLd } from "@/lib/insights/board-registry"
import { INSIGHT_ROUTES } from "@/lib/sitemap-data"
import { jsonLdScript } from "@/lib/seo/json-ld-script"

// 1 h (was 30 min, 2026-12-13): the hub stats are 24 h / 7 d windows, so a 30-min
// window bought ISR writes, not freshness.
export const revalidate = 3600

type HubStats = {
  insights: {
    squeezeEditions: number
    setSqueezeSets: number
    pinnacleEditions: number
    packZeroPct: number
    packRips60d: number
    rookieGmv30d: number
    rookieCount: number
    firstMintAvg: number
    firstMintMax: number
    crossCohort: number
  }
  market: { sales24h: number; gmv24h: number; sales7d: number; gmv7d: number }
  computedAt: string
}

async function getHubStats(): Promise<HubStats | null> {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!url || !key) return null
  try {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const sb: any = createClient(url, key)
    // ⚠ BOUNDED 2026-08-20, and this page is why the ban exists yet was the one
    // page outside it. The board pages under app/insights/<slug>/ all bound their
    // reads; THIS one — the hub, app/insights/page.tsx — did not, because it is a
    // FILE in app/insights rather than a directory, and
    // __tests__/insights-server-pages-bound-their-reads.test.ts walked
    // subdirectories only. Outside the guard by construction.
    //
    // The cost was a failed PRODUCTION BUILD on 2026-08-21T01:19Z: every board
    // page logged a clean "read exceeded 8000ms" and fell back, while /insights
    // sat on this unbounded RPC through three 60 s export attempts and took the
    // whole build down ("Export encountered an error on /insights/page"). Same
    // class as the two 2026-08-15 failures this ban was created for — third
    // instance, on the page the guard could not see.
    //
    // A service-role RPC has NO server-side bound (the role timeout applies at
    // login, and PostgREST logs in as authenticator), so the client is the only
    // bound there is. On timeout this rejects, the catch below returns null, and
    // null is an already-supported render path — `stats?.market` hides the band
    // and `stats ? liveStat(...) : null` drops the per-card stat. The hub loses
    // its live numbers instead of failing every deploy on the platform.
    // Explicit type arg: `sb` is `any`, so inference would land on `unknown`
    // and the destructure below would not typecheck.
    const { data, error } = await withBoardBudget<{ data: unknown; error: unknown }>(
      sb.rpc("get_insights_hub_stats"),
      "hub",
    )
    if (error || !data) return null
    return data as HubStats
  } catch {
    return null
  }
}

// fmtUsd + liveStat extracted to lib/insights-hub-format.ts (measured + tested).

type Card = {
  slug: string | null
  // Short public label ("Live", "Tool · Live", "Chain Two · Live", ...). These
  // used to read "Surface A · Live" ... "Surface Q · Live" — internal engineering
  // nomenclature from the build plan, leaked onto the public hub, where two
  // letters (P and Q) were even duplicated across four cards. A visitor cannot
  // decode them and they say nothing about the board. Removed 2026-08-01; do not
  // reintroduce a build-plan identifier here.
  eyebrow: string
  title: string
  blurb: string
  cta: string
  available: boolean
}

const CARDS: Card[] = [
  // Position #1 deliberately (moved from #24 of 26 on 2026-08-01). This is the
  // direct answer to the question the product is built around — "what is my
  // collection worth" — and it is the best-optimised page in the surface, so
  // burying it below 23 specialist boards was the single cheapest activation
  // miss on the hub. Keep it first unless a measurably better wedge replaces it.
  {
    slug: "/insights/account-value",
    eyebrow: "Tool · Live",
    title: "What's My Account Worth?",
    blurb:
      "Paste your Top Shot username or Flow wallet and see your account's total value in seconds — every moment priced at live FMV, with a per-collection breakdown. Free, no signup.",
    cta: "Check your value",
    available: true,
  },
  {
    slug: "/insights/squeeze",
    eyebrow: "Live",
    title: "The Lock-Rate Squeeze Board",
    blurb:
      "Top Shot's site shows you circulation. We show you effective supply — circulation minus the moments locked in challenges and the moments already burned. Every edition over 50% squeeze.",
    cta: "Open squeeze board",
    available: true,
  },
  {
    slug: "/insights/market-cap",
    eyebrow: "Live",
    title: "Market Cap",
    blurb:
      "What every collection, player, team, set and badge is worth on the supply collectors actually hold — fair market value times circulating supply, burned copies and sealed packs taken out.",
    cta: "Open market cap",
    available: true,
  },
  {
    slug: "/insights/set-completers",
    eyebrow: "Ownership · Live",
    title: "Set Completers",
    blurb:
      "How many collectors have actually completed each 2025 Top Shot rookie set — owning at least one of every base play — from the indexed on-chain ownership graph. A read Top Shot's own site never surfaces.",
    cta: "Open set completers",
    available: true,
  },
  {
    slug: "/insights/pack-reality",
    eyebrow: "Live",
    title: "Pack Reality",
    blurb:
      "We audit every Top Shot pack ripped in the last 60 days. Honest pack ranker that shows how many rips each +EV claim rests on — and the median pull value the marketplace never advertises.",
    cta: "Open pack reality",
    available: true,
  },
  {
    slug: "/insights/allday-pack-reality",
    eyebrow: "Live",
    title: "All Day Pack Reality",
    blurb:
      "The NFL All Day cut of Pack Reality. We compare each pack's odds-corrected modeled EV against the value its opened packs actually pulled, resolved on-chain — model-vs-reality, with stale-FMV dists excluded.",
    cta: "Open All Day pack reality",
    available: true,
  },
  {
    slug: "/insights/topshot-pack-market",
    eyebrow: "Live",
    title: "Top Shot Pack Market",
    blurb:
      "What a sealed NBA Top Shot pack actually resells for — above or below the price it dropped at. The complete on-chain secondary sale history of sealed packs, ranked by discount-to-retail, resale premium, and volume. A read Top Shot's own site never surfaces.",
    cta: "Open Top Shot pack market",
    available: true,
  },
  {
    slug: "/insights/allday-pack-market",
    eyebrow: "Live",
    title: "All Day Pack Market",
    blurb:
      "What a sealed NFL All Day pack actually resells for — above or below the price it dropped at. The complete on-chain secondary sale history of sealed packs, ranked by discount-to-retail, resale premium, and volume. A read All Day's own site never surfaces.",
    cta: "Open All Day pack market",
    available: true,
  },
  {
    slug: "/insights/rookies",
    eyebrow: "Live",
    title: "Rookie Class Index — 2025 & 2026",
    blurb:
      "The 2025 NBA rookie class as a cohort — and the 2026 class as it mints. 30-day GMV, lock-rate, average price, and first-mint trophy multipliers, player by player.",
    cta: "Open rookie index",
    available: true,
  },
  {
    slug: "/insights/rookie-board",
    eyebrow: "Live",
    title: "Rookie Board — By Parallel",
    blurb:
      "The 2025 rookie class (and the 2026 class as it mints), every edition broken out by parallel — Standard, Hexwave, Jukebox, Galactic, Omega — each with its own FMV, plus circulation, ask, burn and lock. One blended average per moment hides how far apart the parallels of the same Moment trade.",
    cta: "Open rookie board",
    available: true,
  },
  {
    slug: "/insights/first-mint",
    eyebrow: "Live",
    title: "First-Mint Trophy Tracker",
    blurb:
      "Trophies aren't a vibe — they're math. Every TS serial #1 sale of the last 90 days vs the average-serial price for the same edition.",
    cta: "Open trophy tracker",
    available: true,
  },
  {
    slug: "/insights/cross-collection",
    eyebrow: "Live",
    title: "Cross-Collection Whale Map",
    blurb:
      "The wallets that hold 3+ Flow blockchain collections — Top Shot, AllDay, Golazos, Pinnacle, UFC Strike. Cohort distribution, top wallets, what they actually collect.",
    cta: "Open whale map",
    available: true,
  },
  {
    slug: "/insights/set-squeeze",
    eyebrow: "Live",
    title: "Set Squeeze Leaderboard",
    blurb:
      "Drill-down companion to the Squeeze Board. Top Shot sets ranked by average lock + burn across their editions. The tightest sets, surfaced.",
    cta: "Open set leaderboard",
    available: true,
  },
  {
    slug: "/insights/pinnacle-scarcity",
    eyebrow: "Live",
    title: "Disney Pinnacle Scarcity Board",
    blurb:
      "Pins ranked by how far their mint sits below the average for their finish, with how many copies are left after burns. Some have lost more than half their mint.",
    cta: "Open Pinnacle board",
    available: true,
  },
  {
    slug: "/insights/pinnacle-market",
    eyebrow: "Live",
    title: "The RPC Index · Disney Pinnacle",
    blurb:
      "Disney Pinnacle's blended price is set by Open Edition pins. The index splits Limited from Open and normalizes each to 100 — what each is actually doing.",
    cta: "Open Pinnacle index",
    available: true,
  },
  {
    slug: "/insights/pinnacle-serial-premiums",
    eyebrow: "Live",
    title: "Disney Pinnacle Serial Premiums",
    blurb:
      "What a #1 or a perfect serial is really worth on Disney Pinnacle — every such sale on record against the same pin's other serials.",
    cta: "Open serial premiums",
    available: true,
  },
  {
    slug: "/insights/pinnacle-set-locks",
    eyebrow: "Live",
    title: "Disney Pinnacle Set Locks",
    blurb:
      "Which sets can you lock right now, what does each lock earn, and what does the set cost at live listings? Check your wallet against all of them.",
    cta: "Open set locks",
    available: true,
  },
  {
    slug: "/insights/pinnacle-burns",
    eyebrow: "Live",
    title: "Disney Pinnacle Burns",
    blurb:
      "How many pins have been destroyed for good, day by day, and which ones. See what share of each mint is gone.",
    cta: "Open burns",
    available: true,
  },
  {
    slug: "/insights/mfl-player-prices",
    eyebrow: "Live",
    title: "MFL Player Prices",
    blurb:
      "Two Players with the same rating can sell for very different prices. See what age and a fresh pull do to an MFL Player's price.",
    cta: "Open Player prices",
    available: true,
  },
  {
    slug: "/insights/pinnacle-squeeze",
    eyebrow: "Live",
    title: "Disney Pinnacle Squeeze Board",
    blurb:
      "Which pins are collectors not selling? Pins ranked by the share of collector-held copies listed right now.",
    cta: "Open Pinnacle squeeze",
    available: true,
  },
  {
    slug: "/insights/pinnacle-pack-reality",
    eyebrow: "Live",
    title: "Disney Pinnacle Pack Reality",
    blurb:
      "Did the packs pay? Every Pinnacle drop since September — retail price vs what the opened packs' pins were worth at open and are worth today.",
    cta: "Open Pinnacle packs board",
    available: true,
  },
  {
    slug: "/insights/allday-scarcity",
    eyebrow: "Live",
    title: "NFL All Day Scarcity Board",
    blurb:
      "All Day scarcity read from mint count + set + tier family, not lock + burn. Editions ranked by how far below their family's average mint they sit — low-mint parallels and #1 mints, surfaced.",
    cta: "Open All Day board",
    available: true,
  },
  {
    slug: "/insights/allday-squeeze",
    eyebrow: "Live",
    title: "NFL All Day Lock-Rate Squeeze Board",
    blurb:
      "All Day shows circulation. We show effective supply — every NFL All Day edition ranked by how much of its circulation is locked or burned, with the live low ask beside it.",
    cta: "Open All Day squeeze",
    available: true,
  },
  {
    slug: "/insights/allday-set-squeeze",
    eyebrow: "Live",
    title: "NFL All Day Set Squeeze Leaderboard",
    blurb:
      "Every NFL All Day set ranked by average lock + burn across its editions — how scarce the whole set really is if you're trying to finish it.",
    cta: "Open All Day set squeeze",
    available: true,
  },
  {
    slug: "/insights/allday-market",
    eyebrow: "Live",
    title: "The RPC Index · NFL All Day",
    blurb:
      "NFL All Day's blended price is a commons number. We segment the market by tier and index each to 100 — what Legendary, Rare, and Uncommon moments are actually doing.",
    cta: "Open All Day index",
    available: true,
  },
  {
    slug: "/insights/allday-serial-premiums",
    eyebrow: "Live",
    title: "NFL All Day Serial Premiums",
    blurb:
      "What NFL All Day collectors actually paid for the #1 and the perfect mint versus the edition's typical price. Every row a real on-chain sale, ranked by premium.",
    cta: "Open All Day premiums",
    available: true,
  },
  {
    slug: "/insights/allday-version-premiums",
    eyebrow: "Live",
    title: "NFL All Day Version Premiums",
    blurb:
      "A /25 parallel against its /299, a Legendary /30 against its Rare /300: what the scarcer version of an All Day play actually sells for, from real sales on both sides.",
    cta: "Open version premiums",
    available: true,
  },
  {
    slug: "/insights/market",
    eyebrow: "Live",
    title: "The RPC Index",
    blurb:
      "Top Shot's blended floor is a sub-$1 number dominated by commons. We segment the market by tier and index each to 100 — an honest read of what Legendary, Rare, Fandom, and Common moments are actually doing.",
    cta: "Open the index",
    available: true,
  },
  {
    slug: "/insights/offer-spread",
    eyebrow: "Live",
    title: "Bid vs Floor",
    blurb:
      "Top Shot doesn't show you the top standing offer next to the floor ask. We do — ranked by how tightly the two meet. Liquidity vs a stale price, side by side.",
    cta: "Open bid vs floor",
    available: true,
  },
  {
    slug: "/insights/deals",
    eyebrow: "Live",
    title: "Below FMV",
    blurb:
      "The public deals board, now cross-collection. Top Shot, NFL All Day, Candy MLB and Panini asks and Disney Pinnacle floors listed below a fair value we can stand behind, ranked by discount. What's actually underpriced right now — the top-of-funnel counterpart to the sniper.",
    cta: "Open deals board",
    available: true,
  },
  {
    slug: "/insights/trophies",
    eyebrow: "Live",
    title: "The Trophy Room",
    blurb:
      "Every 1-of-1 and Ultimate-tier moment across every collection RPC tracks, ranked by value. The rarest editions in one place — most have never traded, which is exactly what makes them trophies.",
    cta: "Open trophy room",
    available: true,
  },
  {
    slug: "/insights/top-sales",
    eyebrow: "Live",
    title: "Top Sales",
    blurb:
      "The biggest sales of the week across every collection we track, ranked by price — with who bought and who sold each one. Top Shot's activity feed shows the trade; we name the whales on both sides.",
    cta: "Open top sales",
    available: true,
  },
  {
    slug: "/insights/whales",
    eyebrow: "Live",
    title: "Whale Watch",
    blurb:
      "The collectors behind the biggest sales on every collection we track — who spent the most this week and this month, their latest big buys, and the largest single purchases. Follow the money, not just the sale.",
    cta: "Open whale watch",
    available: true,
  },
  {
    slug: "/insights/pulls",
    eyebrow: "Live",
    title: "Pulls",
    blurb:
      "The week's best pack rips on Top Shot, Pinnacle, All Day and Golazos — every pull valued at today's prices and ranked against every other opening of the same pack. A Top 1% rip beat 99 of every 100 of them. Plus the week's most valuable Panini cards pulled.",
    cta: "Open pulls",
    available: true,
  },
  {
    slug: "/insights/serial-premiums",
    eyebrow: "Live",
    title: "Serial Premiums — #1 Watch",
    blurb:
      "What collectors actually paid for the #1 mint vs the edition's typical price. A $7.50 common whose #1 sold for $9,000 is a 1,200× premium — every row a real sale, the kind of intelligence Top Shot has no equivalent of.",
    cta: "Open serial premiums",
    available: true,
  },
  {
    slug: "/insights/parallel-premiums",
    eyebrow: "Live",
    title: "Parallel Premiums",
    blurb:
      "What each Top Shot parallel — Hexwave, Jukebox, Club Collection, Cosmic — is really worth versus its Standard base. The low-numbered parallels trade at many multiples of their Standard. Top Shot and dapper.market name the parallels; only RPC prices them.",
    cta: "Open parallel premiums",
    available: true,
  },
  {
    slug: "/insights/trade-in",
    eyebrow: "Live",
    title: "Top Shot This Trade-In Finder",
    blurb:
      "Top Shot's Series 2026-27 trade-in counts every $10 of a player's Moments at Top Shot's own average sale price as one Top Shot This pack. See which editions count for the most versus what they cost at the lowest ask, and what your own Moments add up to per player.",
    cta: "Open trade-in finder",
    available: true,
  },
  {
    slug: "/insights/trade-in-auctions",
    eyebrow: "Live",
    title: "Trade-In Auction Values",
    blurb:
      "In a Top Shot trade-in auction your bid is the total bid value of the Moments you commit, and Top Shot now sets it as the median of recent sales. See which editions add the most bid value per dollar at the lowest ask, and what your Moments are worth in one.",
    cta: "Open auction values",
    available: true,
  },
  {
    slug: "/insights/topshot-rewards-store",
    eyebrow: "Live",
    title: "What a Trade Ticket Buys",
    blurb:
      "Top Shot's rewards store sells Moments for Trade Tickets. See what collectors bought this week, how many tickets each one took, and what it is worth on the marketplace today.",
    cta: "Open store prices",
    available: true,
  },
  {
    slug: "/insights/trade-in-or-sell",
    eyebrow: "Live",
    title: "Trade In or Sell?",
    blurb:
      "Enter your Top Shot username or wallet and see which of your Moments count for more in a Top Shot This or trade-in auction trade-in than you'd keep selling them at the lowest ask after Top Shot's fee.",
    cta: "Check my Moments",
    available: true,
  },
  {
    slug: "/insights/big-nights",
    eyebrow: "Live",
    title: "Big Nights",
    blurb:
      "Who went off last night in the NBA, what their Top Shot Moments cost now, and whether collectors noticed — every player's box-score line beside his cheapest Moment and his Moment sales before and after tip-off.",
    cta: "Open big nights",
    available: true,
  },
  {
    slug: "/insights/allday-big-weeks",
    eyebrow: "Live",
    title: "Big Weeks (NFL All Day)",
    blurb:
      "Who went off in the NFL this week, what their NFL All Day Moments cost now, and whether collectors noticed — every player's box-score line beside his cheapest Moment and his Moment sales before and after kickoff.",
    cta: "Open big weeks",
    available: true,
  },
  {
    slug: "/insights/allday-playoff-race",
    eyebrow: "Live",
    title: "Road to the Super Bowl (NFL All Day)",
    blurb:
      "Which NFL teams are still alive, whether collectors are buying their NFL All Day Moments, and what past playoff runs did to prices.",
    cta: "Open the race",
    available: true,
  },
  {
    slug: "/insights/autographs",
    eyebrow: "Live",
    title: "Autographed Moments",
    blurb:
      "Every signed Top Shot and All Day edition, edition by edition — signing often lands on one parallel only, like a Rookie Debut Hardcourt /50 — plus every Panini on-chain autograph card. See the lowest live ask, recent sales, and what the same Moment trades for unsigned.",
    cta: "Open autographs",
    available: true,
  },
  {
    slug: "/insights/drops",
    eyebrow: "Live",
    title: "Pack Drops This Week",
    blurb:
      "Every pack drop open now or starting in the next 7 days across Top Shot, All Day, Pinnacle, Golazos, Panini and Candy MLB — retail price and when pre-orders close or the drop opens, in Pacific Time. Drops whose packs are already delivered move to 'ended'.",
    cta: "See this week's drops",
    available: true,
  },
  {
    slug: "/insights/market-pulse",
    eyebrow: "Live",
    title: "Market Pulse",
    blurb:
      "Secondary-market health for every collection we track in one view — volume, sales, buyers and sellers across 24h, 7d and 30d, Panini and Candy MLB included. Top Shot and dapper.market show one league at a time; this shows them all.",
    cta: "Open market pulse",
    available: true,
  },
  {
    slug: "/insights/underpriced-serials",
    eyebrow: "Live",
    title: "Underpriced #1s",
    blurb:
      "Top Shot #1 mints and perfect mints (#N/N) listed right now for less than the serial is worth — ranked by discount vs the serial-FMV estimate. Every row is a listing with a direct link, not a historical sale; the board says when its listings are hours old.",
    cta: "Find underpriced #1s",
    available: true,
  },
  {
    slug: "/insights/squeeze-check",
    eyebrow: "Tool · Live",
    title: "What's Liquid In Your Bag?",
    blurb:
      "Paste your Flow wallet, see how much of your Top Shot or NFL All Day collection is actually liquid vs sitting in challenge-locked or burned editions. Personal, free, no signup.",
    cta: "Check your wallet",
    available: true,
  },
  {
    slug: "/insights/tc-report",
    eyebrow: "Tool · Live",
    title: "Top Collector Report",
    blurb:
      "Full bag analytics for a wallet — squeeze exposure, set completion, cross-collection footprint, rookie + WNBA coverage, and recent acquisitions. Top Shot shows you what you own. We show you what it means.",
    cta: "Run the report",
    available: true,
  },
  // ── STAGED surfaces ──────────────────────────────────────────────────────
  // Rendered only once the launch flag flips, so the hub never links a board
  // that proxy.ts 302s to /login. Adding the card is NOT a separate go-live
  // step; it rides the surface's launch flag in lib/launch-flags.ts.
  ...(GACHA_ONCHAIN_PUBLIC
    ? [
        {
          slug: "/insights/gacha",
          eyebrow: "Public records",
          title: "Courtyard Pull Returns",
          blurb:
            "Courtyard pulls paid in USDC on Polygon, and how much came back to people who sold their Cards back within 7 days, by week and by price point. Past results from public blockchain records, not odds.",
          cta: "Open pull returns",
          available: true,
        },
      ]
    : []),
  ...(SEALED_PUBLIC
    ? [
        {
          slug: "/sealed",
          eyebrow: "Sealed · Nightly",
          title: "Sealed: Market vs MSRP",
          blurb:
            "Booster boxes, Elite Trainer Boxes and bundles for Pokémon, One Piece, Lorcana, Riftbound and Magic: today's TCGplayer market price against the launch price, and how it has moved over our nightly reads. A launch price shows only where we hold a sourced one.",
          cta: "Open the sealed board",
          available: true,
        },
      ]
    : []),
  ...(CANDY_MLB_PUBLIC
    ? [
        {
          slug: "/insights/candy-mlb",
          eyebrow: "Chain Two · Live",
          title: "Candy MLB ICONs",
          // The 2026 MLB Base Series ICONs is a CLOSED print run, not a growing
          // population — verified against the live DB 2026-08-26 at exactly 125.
          // Unlike a cohort or an ask book this cannot drift, so the literal is
          // a fact rather than a decaying snapshot. Re-verify if Candy ever
          // ships a second ICONs series.
          blurb:
            // baked-count-ok: closed 125-edition print run, verified 2026-08-26
            "Our first non-Flow board. 2026 MLB Base Series ICONs on Solana — secondary FMV, best offers, pack EV, and holder concentration across all 125 editions and the Rainbow parallels. The market is young and thin, so this is an early read, not a census.",
          cta: "Open the Candy board",
          available: true,
        },
        {
          slug: "/insights/candy-serial-premiums",
          eyebrow: "Chain Two · Live",
          title: "Candy Serial Premiums",
          blurb:
            "What a #1, a jersey-match or a perfect serial is really worth on Candy — every such sale on record against the same card's other serials.",
          cta: "Open serial premiums",
          available: true,
        },
        {
          slug: "/insights/candy-set-completers",
          eyebrow: "Chain Two · Live",
          title: "Candy Set Completers",
          blurb:
            "Who has finished each Candy MLB set — a card of every player in it — and who is one player away, counted from Candy's on-chain census of every wallet.",
          cta: "Open Candy set completers",
          available: true,
        },
        {
          slug: "/insights/candy-squeeze",
          eyebrow: "Chain Two · Live",
          title: "Candy Squeeze Board",
          blurb:
            "Which Candy cards are collectors not selling? Ranked by the share of collector-held copies listed on Magic Eden or OpenSea right now — the 2026 ICONs, and a board for every older Candy set too.",
          cta: "Open Candy squeeze",
          available: true,
        },
      ]
    : []),
  ...(PANINI_PUBLIC
    ? [
        {
          slug: "/insights/panini-squeeze",
          eyebrow: "Physical · Live",
          title: "Panini WC Prizm Squeeze",
          blurb:
            "Which 2026 Prizm World Cup cards are still sealed in packs — remaining supply, rip %, FMV and sealed-dollar exposure across every player and parallel. Discovery is listing-gated, so read this board as a floor, not a census.",
          cta: "Open the Panini board",
          available: true,
        },
        {
          slug: "/insights/panini-premiums",
          eyebrow: "Physical · Live",
          title: "Panini Premiums",
          blurb:
            "What Panini's numbered parallels command over each player's common base, and what #1 and perfect-mint serials actually sold for against their edition's typical sale — across soccer, NBA, NFL, WNBA, MLB and NASCAR products.",
          cta: "Open Panini premiums",
          available: true,
        },
        {
          slug: "/insights/panini-set-completers",
          eyebrow: "Panini · Live",
          title: "Panini Set Completers",
          blurb:
            "Who is closest to finishing each Panini set — collectors holding a card of every player in it, how many are one card away, and the leader — read from Panini's own serial pages.",
          cta: "Open Panini set completers",
          available: true,
        },
        {
          slug: "/insights/panini-new-collectors",
          eyebrow: "Panini · Live",
          title: "Panini New Collectors",
          blurb:
            "Who is entering Panini Blockchain each month — first marketplace purchases, what new collectors spend, the products and players that bring them in, and how many come back.",
          cta: "Open Panini new collectors",
          available: true,
        },
        {
          slug: "/insights/panini-top-of-market",
          eyebrow: "Panini · Live",
          title: "Panini Top of Market",
          blurb:
            "The most valuable Panini Blockchain cards by RPC's published price — listed only when at least three sales stand behind it, with each card's last sale and lowest confirmed ask.",
          cta: "Open Panini top of market",
          available: true,
        },
      ]
    : []),
]

export default async function InsightsIndexPage() {
  const stats = await getHubStats()

  return (
    <main className="rpc-ins-page">
      <style>{CSS}</style>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: jsonLdScript(insightsHubJsonLd(INSIGHT_ROUTES, process.env.NEXT_PUBLIC_SITE_URL || "https://www.rippackscity.com")) }}
      />

      <section className="rpc-ins-hero">
        <div className="rpc-ins-eyebrow">Rip Packs City · Public Insights</div>
        {/* 2026-12-25 (Trevor: "Do it all"): was "Things Top Shot won't tell you." over boards for nine
            collections. The words are the Insights group's own job line in lib/ia.ts. */}
        <h1 className="rpc-ins-h1">What the marketplaces won&apos;t tell you.</h1>
        <p className="rpc-ins-lede">
          Boards built from real sales, listings and pack pulls.
          Free, no signup.
        </p>
        <InsightsWalletSearch />
      </section>

      {stats?.market ? (
        <section className="rpc-ins-market" aria-label="Market pulse">
          <div className="rpc-ins-market-label">Market pulse · every collection</div>
          <div className="rpc-ins-market-grid">
            <div className="rpc-ins-market-kpi">
              <div className="rpc-ins-market-val">{fmtUsd(stats.market.gmv24h)}</div>
              <div className="rpc-ins-market-cap">GMV · 24h</div>
            </div>
            <div className="rpc-ins-market-kpi">
              <div className="rpc-ins-market-val">{stats.market.sales24h.toLocaleString("en-US")}</div>
              <div className="rpc-ins-market-cap">Sales · 24h</div>
            </div>
            <div className="rpc-ins-market-kpi">
              <div className="rpc-ins-market-val">{fmtUsd(stats.market.gmv7d)}</div>
              <div className="rpc-ins-market-cap">GMV · 7d</div>
            </div>
            <div className="rpc-ins-market-kpi">
              <div className="rpc-ins-market-val">{stats.market.sales7d.toLocaleString("en-US")}</div>
              <div className="rpc-ins-market-cap">Sales · 7d</div>
            </div>
          </div>
        </section>
      ) : null}

      {/* IA Phase 2 (2026-11-06): the hub is grouped by the same job groups the
          header uses (lib/ia.ts) — a board sits under the group whose menu lists
          it; boards no menu names (the long tail) fall under Insights. Card order
          inside a group is CARDS order, so the account-value tool stays first. */}
      {groupedCards().map(([gid, cards]) => (
        <section key={gid} aria-labelledby={`ins-group-${gid}`} style={{ maxWidth: 1180, margin: "0 auto 28px" }}>
          <h2 id={`ins-group-${gid}`} className="rpc-ins-group-title">
            {IA_GROUPS.find((g) => g.id === gid)?.label ?? "Insights"}
            {/* the separator is real text, so a screen reader does not read "InsightsWhat the…" */}
            <span className="rpc-ins-group-job">{" · "}{IA_GROUPS.find((g) => g.id === gid)?.job}</span>
          </h2>
      {/* 2026-11-28: the first group holds 31 boards (8,700px on a phone) and
          buried Market / Packs / Trade under it — clipped with Show all. */}
      <ShowMoreBox label={`${cards.length} boards`} testId={`ins-group-${gid}-more`}>
      <section className="rpc-ins-grid">
        {cards.map((c) => {
          const stat = stats ? liveStat(c.slug, stats.insights) : null
          const Inner = (
            <article className={`rpc-ins-card ${c.available ? "" : "rpc-ins-card-soon"}`}>
              <div className="rpc-ins-card-eyebrow">{c.eyebrow}</div>
              {stat ? <div className="rpc-ins-card-stat">{stat}</div> : null}
              <h2 className="rpc-ins-card-title">{c.title}</h2>
              <p className="rpc-ins-card-blurb">{c.blurb}</p>
              <div className="rpc-ins-card-cta">
                {c.cta}
                {c.available ? <span aria-hidden> →</span> : null}
              </div>
            </article>
          )
          return c.slug ? (
            <Link key={c.title} href={c.slug} className="rpc-ins-card-link">
              {Inner}
            </Link>
          ) : (
            <div key={c.title} className="rpc-ins-card-link rpc-ins-card-link-disabled">
              {Inner}
            </div>
          )
        })}
      </section>
      </ShowMoreBox>
        </section>
      ))}

      <section className="rpc-ins-footer">
        <div className="rpc-ins-footer-text">
          More analytics behind the login (free):{" "}
          <Link prefetch={false} href="/login" className="rpc-ins-footer-link">
            sign in →
          </Link>
        </div>
      </section>
    </main>
  )
}

/** CARDS bucketed by IA group, in header order; a card no group names is Insights. */
function groupedCards(): Array<[IaGroupId, Card[]]> {
  // Insights first on ITS OWN hub (it holds the account-value tool that must
  // stay the first card), then the rest in header order.
  const order: IaGroupId[] = ["insights", ...IA_GROUPS.map((g) => g.id).filter((id) => id !== "insights")]
  const buckets = new Map<IaGroupId, Card[]>()
  for (const c of CARDS) {
    const gid = (c.slug ? groupForPath(c.slug) : null) ?? "insights"
    const list = buckets.get(gid) ?? []
    list.push(c)
    buckets.set(gid, list)
  }
  return order.filter((id) => buckets.has(id)).map((id) => [id, buckets.get(id)!])
}

const CSS = `
.rpc-ins-group-title {
  max-width: 1180px; margin: 0 auto 12px; padding: 0 2px;
  font-family: var(--font-display); font-weight: 800; font-size: 13px; letter-spacing: 0.14em; text-transform: uppercase;
  color: var(--rpc-text-secondary); display: flex; align-items: baseline; gap: 12px; flex-wrap: wrap;
}
.rpc-ins-group-job { font-family: var(--font-mono); font-weight: 400; font-size: 11px; letter-spacing: 0.06em; text-transform: none; color: var(--rpc-text-muted); }
.rpc-ins-page {
  min-height: 100vh;
  background: var(--rpc-black);
  color: var(--rpc-text-primary);
  font-family: var(--font-body);
  padding: 48px 20px 80px;
}
.rpc-ins-hero {
  max-width: 1180px;
  margin: 0 auto 28px;
  padding-bottom: 24px;
  border-bottom: 1px solid var(--rpc-border-subtle);
}
.rpc-ins-eyebrow {
  font-family: var(--font-mono);
  font-size: 12px;
  letter-spacing: 4px;
  text-transform: uppercase;
  color: var(--rpc-red-text);
  margin-bottom: 14px;
}
.rpc-ins-h1 {
  font-family: var(--font-display);
  font-weight: 800;
  font-size: clamp(40px, 6.5vw, 72px);
  line-height: 1;
  text-transform: uppercase;
  margin: 0 0 16px;
  letter-spacing: 0.5px;
}
.rpc-ins-lede {
  font-family: var(--font-body);
  font-size: 19px;
  line-height: 1.55;
  color: var(--rpc-text-secondary);
  max-width: 760px;
  margin: 0;
}
.rpc-ins-market {
  max-width: 1180px;
  margin: 0 auto 32px;
  border: 1px solid var(--rpc-border);
  border-radius: 6px;
  background: var(--rpc-surface);
  padding: 16px 20px;
}
.rpc-ins-market-label {
  font-family: var(--font-mono);
  font-size: 10px;
  letter-spacing: 2.5px;
  text-transform: uppercase;
  color: var(--rpc-text-muted);
  margin-bottom: 12px;
}
.rpc-ins-market-grid {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 12px;
}
.rpc-ins-market-kpi { text-align: left; }
.rpc-ins-market-val {
  font-family: var(--font-display);
  font-weight: 800;
  font-size: 28px;
  line-height: 1;
  color: var(--rpc-text-primary);
}
.rpc-ins-market-cap {
  font-family: var(--font-mono);
  font-size: 10px;
  letter-spacing: 2px;
  text-transform: uppercase;
  color: var(--rpc-text-muted);
  margin-top: 6px;
}
.rpc-ins-grid {
  max-width: 1180px;
  margin: 0 auto;
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 20px;
}
@media (min-width: 1100px) {
  .rpc-ins-grid { grid-template-columns: repeat(4, minmax(0, 1fr)); }
}
.rpc-ins-card-link {
  text-decoration: none;
  color: inherit;
  display: block;
}
.rpc-ins-card {
  background: var(--rpc-surface);
  border: 1px solid var(--rpc-border);
  border-radius: 4px;
  padding: 28px 24px;
  height: 100%;
  display: flex;
  flex-direction: column;
  transition: border-color 120ms, transform 120ms, background 120ms;
}
.rpc-ins-card-link:hover .rpc-ins-card { border-color: var(--rpc-red); background: var(--rpc-surface-hover); transform: translateY(-2px); }
.rpc-ins-card-link-disabled { cursor: default; }
.rpc-ins-card-link-disabled:hover .rpc-ins-card { border-color: var(--rpc-border); background: var(--rpc-surface); transform: none; }
.rpc-ins-card-soon { opacity: 0.65; }
.rpc-ins-card-eyebrow {
  font-family: var(--font-mono);
  font-size: 10px;
  letter-spacing: 2.5px;
  text-transform: uppercase;
  color: var(--rpc-text-muted);
  margin-bottom: 10px;
}
.rpc-ins-card-stat {
  font-family: var(--font-mono);
  font-size: 12px;
  line-height: 1.35;
  letter-spacing: 0.3px;
  color: var(--rpc-red-text);
  margin-bottom: 12px;
}
.rpc-ins-card-title {
  font-family: var(--font-display);
  font-weight: 800;
  font-size: 26px;
  line-height: 1.1;
  text-transform: uppercase;
  letter-spacing: 0.5px;
  margin: 0 0 12px;
}
.rpc-ins-card-blurb {
  font-size: 14px;
  line-height: 1.6;
  color: var(--rpc-text-secondary);
  margin: 0 0 22px;
  flex: 1;
}
.rpc-ins-card-cta {
  font-family: var(--font-mono);
  font-size: 12px;
  letter-spacing: 2.5px;
  text-transform: uppercase;
  color: var(--rpc-red-text);
}
.rpc-ins-card-soon .rpc-ins-card-cta { color: var(--rpc-text-muted); }

.rpc-ins-footer {
  max-width: 1180px;
  margin: 48px auto 0;
  padding-top: 24px;
  border-top: 1px solid var(--rpc-border-subtle);
}
.rpc-ins-footer-text {
  font-family: var(--font-mono);
  font-size: 12px;
  letter-spacing: 2px;
  text-transform: uppercase;
  color: var(--rpc-text-muted);
}
.rpc-ins-footer-link { color: var(--rpc-red-text); text-decoration: underline; text-underline-offset: 3px; }
.rpc-ins-footer-link:hover { color: var(--rpc-red-hover); }

@media (max-width: 880px) {
  .rpc-ins-grid { grid-template-columns: 1fr; }
  .rpc-ins-market-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 16px; }
}
/* 2026-12-25 (phone design pass): at phone width a board is a ROW, not a card. Each card was about
   300 px (an eyebrow, a stat, a title, a four-line description and a call to action), so the hub was
   10.8 screens of 390 x 844 with every group already clipped. A row keeps the live stat and the
   title, holds the description to two lines and drops the eyebrow and the call to action (the whole
   row is the link; the chevron says so). A board that is not live yet keeps its label. */
@media (max-width: 640px) {
  .rpc-ins-grid { gap: 8px; }
  .rpc-ins-card { position: relative; padding: 14px 40px 14px 16px; }
  .rpc-ins-card::after { content: "\\203A"; position: absolute; right: 16px; top: 50%; transform: translateY(-50%); font-size: 22px; line-height: 1; color: var(--rpc-text-muted); }
  .rpc-ins-card-soon::after { content: none; }
  .rpc-ins-card-eyebrow { display: none; }
  .rpc-ins-card-stat { font-size: 11px; margin-bottom: 4px; }
  .rpc-ins-card-title { font-size: 19px; margin: 0 0 4px; }
  .rpc-ins-card-blurb { margin: 0; font-size: 13px; line-height: 1.4; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
  .rpc-ins-card-cta { display: none; }
  .rpc-ins-card-soon .rpc-ins-card-cta { display: block; margin-top: 6px; font-size: 10px; }
}
`
