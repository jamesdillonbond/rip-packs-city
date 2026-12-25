// lib/insights/board-registry.ts
//
// The one place each public /insights board says WHAT IT IS — for structured
// data, the default OG card and the AI-crawler index (public/llms.txt).
//
// ── WHY THIS EXISTS (2026-10-11, platform review §3 E1) ─────────────────────
// 23 of 32 board layouts each spelled their own JSON-LD object inline: a
// `WebApplication` with `applicationCategory: FinanceApplication` and a `$0
// Offer` — the ROOT layout's node, copy-pasted per board since the first board
// shipped (a5013bf8, 2026-05-29). Google has no rich result for a web app and
// nothing in that node described the board; the 9 newest layouts emitted
// nothing. Meanwhile every `Dataset` node on the estate (14) sat under the
// auth-gated, unlisted app/(analytics) tree, where no crawler can read it.
//
// The fix is one registry + one helper (`insightsBoardJsonLd` in lib/seo.ts)
// instead of 32 hand-maintained objects. A `dataset` board becomes a
// schema.org Dataset whose `distribution` is its public JSON route when one
// exists; a `tool` (the wallet-paste surfaces) stays a WebApplication — a
// "paste your wallet" lookup is not a dataset, and calling it one would be the
// mirror of the defect this fixes.
//
// ⚠ `name` / `description` were lifted VERBATIM from the inline nodes (or, for
// the 9 layouts without one, from their `metadata`). They are not the <title>:
// a Dataset name is a label for the data, the title is a search-result pitch.
//
// ⚠ `publicApi` is pinned against a TREE WALK of app/api/public/insights/ by
// __tests__/insights-layouts-emit-dataset-json-ld.test.ts — a flag here that
// disagrees with the directory reds CI, so this list cannot go stale silently.
// The wallet tools' routes (squeeze-check, tc-report) take a required
// `?wallet=` and are therefore NOT a DataDownload; they stay `publicApi: false`.

export type InsightsBoardKind = "dataset" | "tool"

export type InsightsBoard = {
  /** The /insights/<slug> path segment AND the app/insights/<slug>/ directory. */
  slug: string
  kind: InsightsBoardKind
  /** schema.org `name` — what the data IS, not the SEO title. */
  name: string
  /** schema.org `description` — one or two sentences, no baked counts. */
  description: string
  /** True iff app/api/public/insights/<slug>/route.ts serves the board's default JSON with no required params. */
  publicApi: boolean
}

export const INSIGHTS_BOARDS: readonly InsightsBoard[] = [
  {
    slug: "account-value",
    kind: "tool",
    name: "Account Value Calculator",
    description:
      "Paste a Top Shot username or Flow wallet and see the account's total value — live FMV across every moment it holds, for NBA Top Shot, NFL All Day, Disney Pinnacle, LaLiga Golazos and UFC Strike.",
    publicApi: false,
  },
  {
    slug: "allday-pack-market",
    kind: "dataset",
    name: "NFL All Day Pack Market",
    description:
      "Ranks NFL All Day sealed packs by what they actually resell for on the secondary market vs their original drop price, from the complete on-chain sale history. Packs with 5+ secondary sales qualify.",
    publicApi: true,
  },
  {
    slug: "allday-pack-reality",
    kind: "dataset",
    name: "NFL All Day Pack Reality",
    description:
      "Compares each NFL All Day pack's odds-corrected modeled EV against the value its opened packs actually delivered, resolved on-chain. Sparse-data and stale-FMV dists are excluded.",
    publicApi: true,
  },
  {
    slug: "allday-scarcity",
    kind: "dataset",
    name: "NFL All Day Scarcity Board",
    description:
      "NFL All Day editions ranked by how far below their set and tier family's average mint they sit — low-mint parallels, #1 mints and premium tiers.",
    publicApi: true,
  },
  {
    slug: "allday-squeeze",
    kind: "dataset",
    name: "NFL All Day Lock-Rate Squeeze Board",
    description:
      "Ranks NFL All Day editions by effective supply (circulation minus locked minus burned). Refreshes hourly.",
    // Its JSON is /api/public/insights/squeeze?collection=nfl-all-day — a required param, so no default DataDownload.
    publicApi: false,
  },
  {
    slug: "allday-set-squeeze",
    kind: "dataset",
    name: "NFL All Day Set Squeeze Leaderboard",
    description:
      "NFL All Day sets ranked by average lock + burn squeeze across their editions — the drill-down companion to the All Day squeeze board.",
    // Its JSON is /api/public/insights/set-squeeze?collection=nfl-all-day — a required param, so no default DataDownload.
    publicApi: false,
  },
  {
    slug: "trade-in",
    kind: "dataset",
    name: "Top Shot This Trade-In Finder",
    description:
      "Which NBA Top Shot editions count for the most in a Series 2026-27 Top Shot This trade-in (Top Shot's own average sale price, $10 per pack) versus what they cost at the lowest ask, and what a wallet's Moments add up to per player.",
    publicApi: true,
  },
  {
    slug: "trade-in-auctions",
    kind: "dataset",
    name: "Top Shot Trade-In Auction Values",
    description:
      "Every NBA Top Shot edition's trade-in auction bid value, rebuilt from Top Shot's published median-of-recent-sales rule, against its lowest ask — the most bid value per dollar — and what a wallet's Moments are worth in a trade-in auction.",
    publicApi: true,
  },
  {
    slug: "topshot-rewards-store",
    kind: "dataset",
    name: "What a Trade Ticket Buys",
    description:
      "The Moments collectors bought in NBA Top Shot's rewards store in the last 7 days, the Trade Tickets each one took, and what it is worth on the marketplace today.",
    publicApi: true,
  },
  {
    slug: "trade-in-or-sell",
    kind: "tool",
    name: "Trade In or Sell? Top Shot Trade-In Value Finder",
    description:
      "Paste a Top Shot username or Flow wallet and see, for every NBA Top Shot Moment it holds, what Top Shot This and the trade-in auctions count it at beside what selling it at the lowest ask would keep after Top Shot's fee — the Moments worth more traded in first.",
    publicApi: false,
  },
  {
    slug: "gacha",
    kind: "dataset",
    name: "Courtyard Pull Returns (public on-chain records)",
    description:
      "Courtyard pack pulls paid in USDC on Polygon, and the USDC paid back to people who sold their Cards back within 7 days, by week and by price point. Aggregated from public blockchain records with Dune; past results, not odds.",
    publicApi: true,
  },
  {
    slug: "big-nights",
    kind: "dataset",
    name: "Big Nights on Top Shot",
    description:
      "Every NBA player's box-score line from a game night beside his NBA Top Shot market: how many Moments he has, his cheapest live listing, and his Moment sales in the 7 days before tip-off and the 24 hours after.",
    publicApi: true,
  },
  {
    slug: "allday-big-weeks",
    kind: "dataset",
    name: "Big Weeks on NFL All Day",
    description:
      "Every NFL player's box-score line from a game week beside his NFL All Day market: how many Moments he has, his cheapest live listing, and his Moment sales in the 7 days before kickoff and the 48 hours after.",
    publicApi: true,
  },
  {
    slug: "allday-playoff-race",
    kind: "dataset",
    name: "Road to the Super Bowl",
    description:
      "Every NFL team's record, playoff seed and whether it is still alive, beside its NFL All Day Moment sales in the last 14 days and the 14 before, and what past playoff runs did to Moment prices.",
    publicApi: true,
  },
  {
    slug: "autographs",
    kind: "dataset",
    name: "Autographed Moments",
    description:
      "Every signed NBA Top Shot and NFL All Day edition, read from Dapper's own autograph data, and every Panini on-chain autograph card, with its lowest live ask, recent sales, and (Top Shot / All Day) the price of the same Moment unsigned.",
    publicApi: true,
  },
  {
    slug: "candy-mlb",
    kind: "dataset",
    name: "Candy MLB ICONs — Solana Secondary Market Intelligence",
    description:
      "2026 MLB Base Series ICONs (Candy Digital / Solana): live secondary FMV, best offers, bid-ask spread, pack expected value and holder concentration across every ICON and Rainbow variant.",
    publicApi: true,
  },
  {
    slug: "candy-serial-premiums",
    kind: "dataset",
    name: "Candy Serial Premiums",
    description:
      "Every #1, jersey-match and perfect-serial (#N of N) Candy sale on record, with the median price of the same card's other serials sold around the same time and the premium.",
    publicApi: true,
  },
  {
    slug: "candy-set-completers",
    kind: "dataset",
    name: "Candy Set Completers",
    description:
      "Every Candy MLB ICON set ranked by how many collectors hold a card of every player in it, how many are one player away, and who leads — counted from Candy's on-chain census of every wallet.",
    publicApi: true,
  },
  {
    slug: "candy-squeeze",
    kind: "dataset",
    name: "Candy Squeeze Board",
    description:
      "Candy cards ranked by the share of their collector-held copies with a live Magic Eden or OpenSea listing, with floor, FMV and 30-day sales: the 2026 MLB ICONs by default, and every other Candy set whose listings RPC can verify on its own page.",
    publicApi: true,
  },
  {
    slug: "cross-collection",
    kind: "dataset",
    name: "Cross-Collection Whale Map",
    // ⚠ Count-free on purpose: the cohort is a growing population that this
    // board's metadata READS live (see its layout). A number here would be the
    // "143 wallets" defect re-baked.
    description:
      "Flow wallets that hold 3+ collections — Top Shot, All Day, Golazos, Pinnacle, UFC Strike — with their cohort distribution, the top wallets and the Top Shot sets they actually collect.",
    publicApi: true,
  },
  {
    slug: "deals",
    kind: "dataset",
    name: "Below FMV — Top Shot, All Day, Pinnacle, Candy MLB + Panini Deals vs Fair Value",
    // ⚠ This description once ended "Refreshes continuously." — a liveness claim
    // retired everywhere on 2026-08-29, and structured data is the WORST place
    // for one (machine-read, not merely displayed). The board reports per-row
    // ask ages; the description says what the board IS.
    description:
      "Ranks NBA Top Shot, NFL All Day and Disney Pinnacle editions listed below a fair value priced from recent corroborated sales, by discount. Every ask carries the time we last confirmed it.",
    publicApi: true,
  },
  {
    slug: "first-mint",
    kind: "dataset",
    name: "Top Shot First-Mint Trophy Tracker",
    description:
      "Quantifies the first-mint trophy thesis on NBA Top Shot — every serial #1 sale of the last 90 days with the multiplier vs the average-serial price. Refreshes hourly.",
    publicApi: true,
  },
  {
    slug: "market",
    kind: "dataset",
    name: "The RPC Index",
    description:
      "A tier-segmented daily market index for NBA Top Shot built from real secondary-market sales. Each tier is normalized to 100 at the start of the window.",
    publicApi: true,
  },
  {
    slug: "allday-market",
    kind: "dataset",
    name: "The RPC Index · NFL All Day",
    description:
      "A tier-segmented daily market index for NFL All Day built from real secondary-market sales. Each tier (Legendary, Rare, Uncommon, Common) is normalized to 100 at the start of the window.",
    // Its JSON is /api/public/insights/market?collection=nfl-all-day — a required param, so no default DataDownload.
    publicApi: false,
  },
  {
    slug: "allday-serial-premiums",
    kind: "dataset",
    name: "NFL All Day Serial Premiums",
    description:
      "What NFL All Day collectors actually paid for the #1 mint and the perfect mint versus the edition's typical (180-day median) price — real sales, ranked by premium.",
    // Its JSON is /api/public/insights/serial-premiums?collection=nfl-all-day — a required param, so no default DataDownload.
    publicApi: false,
  },
  {
    slug: "allday-version-premiums",
    kind: "dataset",
    name: "NFL All Day Version Premiums",
    description:
      "What the scarcer versions of an NFL All Day play sell for against the widest one — a /25 parallel against its /299, a Legendary /30 against its Rare /300 — the median of real sales over 180 days on each side.",
    publicApi: true,
  },
  {
    slug: "market-cap",
    kind: "dataset",
    name: "Market Cap — Flow digital collectibles",
    description:
      "Market cap for each Flow digital-collectible collection and for its players, teams, sets, series, tiers and badges: fair market value times collector-held supply (minted minus burned minus issuer-held).",
    publicApi: true,
  },
  {
    slug: "drops",
    kind: "dataset",
    name: "Pack Drops This Week",
    description:
      "Every pack drop open now or starting in the next 7 days across NBA Top Shot, NFL All Day, Disney Pinnacle, LaLiga Golazos, Panini and Candy MLB — retail price and when pre-orders close or the drop opens, in Pacific Time.",
    // Its JSON is /api/public/insights/pack-calendar (a different slug), so no DataDownload here.
    publicApi: false,
  },
  {
    slug: "market-pulse",
    kind: "dataset",
    name: "Market Pulse",
    description: "Per-collection Flow secondary-market volume, sales, buyers and sellers across 24h/7d/30d.",
    publicApi: true,
  },
  {
    slug: "new-collectors",
    kind: "dataset",
    name: "New Collectors — Top Shot Acquisition Funnel",
    description:
      "Tracks who is entering NBA Top Shot — new vs returning buyers, first-buy price, gateway sets and players, and monthly cohort retention and LTV — from buyer-resolved on-chain sales.",
    publicApi: true,
  },
  {
    slug: "whales",
    kind: "dataset",
    name: "Whale Watch — Biggest Spenders Across Collections",
    description:
      "Tracks the collectors behind each collection's biggest monthly sales across NBA Top Shot, NFL All Day, Panini, Candy MLB, Disney Pinnacle, LaLiga Golazos and UFC Strike — their 7- and 30-day purchase spend, latest big buys and largest single purchases.",
    publicApi: true,
  },
  {
    slug: "pulls",
    kind: "dataset",
    name: "Pulls — Pack Rips Ranked by Pack",
    description:
      "Opened packs on NBA Top Shot, Disney Pinnacle, NFL All Day and LaLiga Golazos over the last 7 days, valued at current fair market value and ranked against every other valued opening of the same pack — the latest standout rips, the best-ranked of the last 24 hours and the week's biggest — plus the most valuable Panini cards seen pulled from packs this week.",
    publicApi: true,
  },
  {
    slug: "offer-spread",
    kind: "dataset",
    name: "Bid vs Floor — Top Shot Offer/Ask Spread",
    // Same "Refreshes continuously." history as `deals` above.
    description:
      "Ranks NBA Top Shot editions by how tightly the top standing offer meets the floor ask. Every floor ask carries the time we last confirmed it.",
    publicApi: true,
  },
  {
    slug: "pack-drops",
    kind: "dataset",
    name: "Pack Drops — Re-Pack Value Scanner",
    description:
      "Scores Vaultopolis re-pack drops of real NBA Top Shot moments against RPC FMV — RPC pool, pack expected value vs the FLOW listing price, value concentration, and published odds.",
    publicApi: true,
  },
  {
    slug: "pack-reality",
    kind: "dataset",
    name: "Top Shot Pack Reality",
    description:
      "Audits every NBA Top Shot pack ripped in the last 60 days. Pull-value histogram, KPIs, and an honest +EV pack ranker that shows how many rips each verdict rests on.",
    publicApi: true,
  },
  {
    slug: "pack-sniper",
    kind: "dataset",
    name: "Pack Sniper — Sealed Pack Deals vs Expected Value",
    description:
      "Ranks currently-listed NBA Top Shot (and NFL All Day) sealed packs by live secondary ask versus drop-weighted expected pull value. Refreshes every few minutes.",
    publicApi: true,
  },
  {
    slug: "panini-new-collectors",
    kind: "dataset",
    name: "Panini New Collectors",
    description:
      "Collectors making their first Panini Blockchain marketplace purchase each month, what they spend, the products and players that bring them in, and how many come back — from every Panini sale RPC has on record since 2021.",
    publicApi: true,
  },
  {
    slug: "panini-top-of-market",
    kind: "dataset",
    name: "Panini Top of Market",
    description:
      "The 50 most valuable Panini Blockchain digital cards by RPC's published price, listed only when at least three sales stand behind it and the price is at or under their median — with each card's sales on record, last sale and lowest confirmed ask.",
    publicApi: true,
  },
  {
    slug: "panini-premiums",
    kind: "dataset",
    name: "Panini Premiums",
    description:
      "Ranks Panini digital-card parallels by the premium their FMV commands over the player's common base parallel, and #1 / perfect-mint serial sales by their multiple over the edition's typical sale.",
    publicApi: false,
  },
  {
    slug: "panini-set-completers",
    kind: "dataset",
    name: "Panini Set Completers",
    description:
      "Every Panini Blockchain set ranked by how many collectors hold a card of every player in it, how many are one card away, and who leads — read from Panini's own serial pages, so every count is a floor.",
    publicApi: true,
  },
  {
    slug: "panini-squeeze",
    kind: "dataset",
    name: "Panini WC Prizm Squeeze",
    description:
      "Which 2026 Panini Prizm World Cup Soccer cards are still sealed in packs — remaining supply, rip %, FMV and sealed-dollar exposure across every player and parallel. A floor, not a census.",
    publicApi: true,
  },
  {
    slug: "parallel-premiums",
    kind: "dataset",
    name: "Parallel Premiums",
    description:
      "Ranks NBA Top Shot parallel (subedition) editions by the premium their FMV commands over the Standard base edition of the same play.",
    publicApi: true,
  },
  {
    slug: "pinnacle-market",
    kind: "dataset",
    name: "The RPC Index · Disney Pinnacle",
    description:
      "An edition-type-segmented daily market index for Disney Pinnacle built from real secondary-market sales. Limited and Open pins are each normalized to 100 at the start of the window.",
    // Its JSON is /api/public/insights/market?collection=disney-pinnacle — a required param, so no default DataDownload.
    publicApi: false,
  },
  {
    slug: "pinnacle-serial-premiums",
    kind: "dataset",
    name: "Disney Pinnacle Serial Premiums",
    description:
      "Every #1 and perfect-serial (#N of N) Disney Pinnacle sale on record, with the median price of the same pin's other serials sold around the same time and the premium.",
    publicApi: true,
  },
  {
    slug: "pinnacle-set-locks",
    kind: "dataset",
    name: "Disney Pinnacle Set Locks",
    description:
      "Every Disney Pinnacle set that can be locked for a current event, what each lock earns under the official rules, and what one of every design costs at the lowest live listings.",
    publicApi: true,
  },
  {
    slug: "mfl-player-prices",
    kind: "dataset",
    name: "MFL Player Prices",
    description:
      "What MFL (Metaverse Football League) Players sell for by rating and age, how just-pulled Players compare with the rest, and what age does to a price, from sales recorded on the Flow blockchain.",
    publicApi: true,
  },
  {
    slug: "pinnacle-burns",
    kind: "dataset",
    name: "Disney Pinnacle Burns",
    description:
      "Disney Pinnacle pins destroyed on the Flow blockchain since December 10, 2026: per day, per finish and per pin, with the share of each pin's mint that is gone.",
    publicApi: true,
  },
  {
    slug: "pinnacle-squeeze",
    kind: "dataset",
    name: "Disney Pinnacle Squeeze Board",
    description:
      "Disney Pinnacle pins ranked by the share of their collector-held copies listed for sale, from a complete sweep of the marketplace, with floor, FMV and 30-day sales.",
    publicApi: true,
  },
  {
    slug: "pinnacle-pack-reality",
    kind: "dataset",
    name: "Disney Pinnacle Pack Reality",
    description:
      "Every Disney Pinnacle pack drop since September 2026: the retail price against what its opened packs' pins were worth when opened and are worth today, from every on-chain pack open, with the share of packs worth at least the price.",
    publicApi: true,
  },
  {
    slug: "pinnacle-scarcity",
    kind: "dataset",
    name: "Disney Pinnacle Scarcity Board",
    description:
      "Disney Pinnacle pins ranked by how far their mint sits below the average for their finish, with copies burned, copies left and the share of each mint that is gone.",
    publicApi: true,
  },
  {
    slug: "rookie-board",
    kind: "dataset",
    name: "Rookie Board — 2025 & 2026 Classes",
    description:
      "Breaks every 2025 and 2026 NBA Top Shot rookie edition out by parallel with per-parallel FMV, circulation, ask, burn and lock rates from real on-chain data.",
    publicApi: true,
  },
  {
    slug: "rookies",
    kind: "dataset",
    name: "NBA Rookie Class Index — 2025 & 2026",
    description:
      "Per-player 30-day GMV, lock-rate, and first-mint trophy presence for the 2025 and 2026 NBA rookie classes on Top Shot. Refreshes hourly.",
    publicApi: true,
  },
  {
    slug: "serial-premiums",
    kind: "dataset",
    name: "Serial Premiums — #1 Watch",
    description:
      "Ranks NBA Top Shot editions by how much more the #1 serial sold for than the edition's typical price, using real on-chain sales.",
    publicApi: true,
  },
  {
    slug: "set-completers",
    kind: "dataset",
    name: "Set Completers — 2025 Rookie Set Completion",
    description:
      "Tracks how many collectors have completed each 2025 NBA Top Shot rookie set (base-play completion) from the indexed on-chain ownership graph — completers, holders, and completion rate per set.",
    publicApi: true,
  },
  {
    slug: "set-squeeze",
    kind: "dataset",
    name: "Top Shot Set Squeeze Leaderboard",
    description:
      "NBA Top Shot sets ranked by average lock + burn squeeze across their editions — the drill-down companion to the per-edition squeeze board.",
    publicApi: true,
  },
  {
    slug: "squeeze",
    kind: "dataset",
    name: "Top Shot Lock-Rate Squeeze Board",
    description:
      "Ranks NBA Top Shot editions by effective supply (circulation minus locked minus burned). Refreshes hourly.",
    publicApi: true,
  },
  {
    slug: "squeeze-check",
    kind: "tool",
    name: "What's Liquid In Your Bag?",
    description:
      "Paste a Flow wallet and see how much of its Top Shot or NFL All Day collection is actually liquid vs sitting in challenge-locked or burned editions.",
    publicApi: false,
  },
  {
    slug: "tc-report",
    kind: "tool",
    name: "Top Collector Report",
    description:
      "Full bag analytics for any Flow wallet — squeeze exposure, set completion, cross-collection footprint, rookie + WNBA coverage, and recent acquisitions.",
    publicApi: false,
  },
  {
    slug: "top-sales",
    kind: "dataset",
    name: "Top Sales — Whale Watch",
    description:
      "Ranks the biggest recent sales across NBA Top Shot, NFL All Day, Disney Pinnacle, LaLiga Golazos, Panini and Candy MLB, with the buyer and seller resolved to their marketplace username where known.",
    publicApi: true,
  },
  {
    slug: "topshot-pack-market",
    kind: "dataset",
    name: "NBA Top Shot Pack Market",
    description:
      "Ranks NBA Top Shot sealed packs by what they actually resell for on the secondary market vs their original drop price, from the complete on-chain sale history. Packs with 5+ secondary sales qualify.",
    publicApi: true,
  },
  {
    slug: "trophies",
    kind: "dataset",
    name: "The Trophy Room",
    description:
      "Ranks the rarest editions across every collection RPC tracks — every 1-of-1 and Ultimate-tier moment — by fair market value.",
    publicApi: true,
  },
  {
    slug: "underpriced-serials",
    kind: "dataset",
    name: "Underpriced #1s & Perfect Mints",
    description:
      "Lists NBA Top Shot headline serials (#1 mint and perfect mint) that are currently listed below their serial-FMV estimate, ranked by discount.",
    publicApi: true,
  },
]

const BY_SLUG: ReadonlyMap<string, InsightsBoard> = new Map(INSIGHTS_BOARDS.map((b) => [b.slug, b]))

/** Own-key lookup (a Map, so a crafted slug like "constructor" cannot hit a prototype member). */
export function getInsightsBoard(slug: string): InsightsBoard | undefined {
  return BY_SLUG.get(slug)
}

/**
 * The /insights hub as a schema.org CollectionPage whose mainEntity is an
 * ItemList of the boards it links (2026-10-14: the hub was the one major page
 * with no page-level JSON-LD). `liveSlugs` is the caller's list of boards that
 * are PUBLIC right now — pass lib/sitemap-data `INSIGHT_ROUTES`, which already
 * applies the launch flags — so a staged board is never advertised here.
 * Slugs without a registry entry are skipped, never named by their slug.
 */
export function insightsHubJsonLd(liveSlugs: readonly string[], siteUrl: string): Record<string, unknown> {
  const boards = liveSlugs.map((s) => BY_SLUG.get(s)).filter((b): b is InsightsBoard => !!b)
  const hubUrl = `${siteUrl}/insights`
  return {
    "@context": "https://schema.org",
    "@type": "CollectionPage",
    "@id": hubUrl,
    url: hubUrl,
    name: "Rip Packs City Public Insights",
    description: "Free, no-signup boards on digital collectibles: supply, pack reality, scarcity, premiums, sales and wallet tools.",
    isPartOf: { "@type": "WebSite", name: "Rip Packs City", url: siteUrl },
    mainEntity: {
      "@type": "ItemList",
      numberOfItems: boards.length,
      itemListElement: boards.map((b, i) => ({
        "@type": "ListItem",
        position: i + 1,
        name: b.name,
        url: `${siteUrl}/insights/${b.slug}`,
      })),
    },
  }
}
