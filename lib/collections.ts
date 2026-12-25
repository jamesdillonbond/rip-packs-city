// lib/collections.ts
// Single source of truth for every collection RPC supports.
//
// Publish state: read each entry's `published` flag below; it is the truth.
// (A dated list here went stale: UFC Strike was listed unpublished long after
// it was published with its marketplace closed — see lib/market-closed.ts.)
//
// "market" and "analytics" pages are in the enum so every collection
// can expose a sortable marketplace browser and an ecosystem analytics
// tab distinct from overview.
import { ownLookup } from "@/lib/safe-lookup"

export type CollectionPage =
  | "overview"
  | "collection"
  | "packs"
  | "pack-sniper"
  | "fast-break"
  | "road-to-the-ring"
  | "sniper"
  | "badges"
  | "sets"
  | "challenges"
  | "hot-floors"
  | "market"
  | "browse"
  | "play"
  | "analytics"
  | "teams"
  | "traits"

/**
 * Mirrors the Postgres `chain_type` enum in `public.collections.chain`.
 * This is the AUTHORITATIVE chain identifier for chain-aware dispatch —
 * branch on `dbChain`, not the partner/roadmap `chain` label below.
 * Expand via `ALTER TYPE chain_type ADD VALUE '<name>'` when a new
 * target chain is approved (e.g. "base" when Beezie is promoted).
 */
export type ChainType =
  | "flow"
  | "ethereum"
  | "polygon"
  | "solana"
  | "flow_evm"

export interface Collection {
  id: string
  label: string
  shortLabel: string
  sport: string
  /** Partner / roadmap label — NOT the DB chain. Use `dbChain` for chain dispatch. */
  chain: "flow" | "evm" | "panini" | "candy" | "rwa"
  /**
   * Authoritative chain identifier mirroring `collections.chain` in Postgres.
   * `null` for unpublished placeholders that aren't seeded in the DB yet.
   * Chain-aware code should branch on this, not `chain`.
   * Optional so any Collection literal outside this registry stays valid
   * (additive, zero caller-breakage); every entry here populates it explicitly.
   */
  dbChain?: ChainType | null
  /**
   * Display-only chain chip text, for a collection that lives on more than one chain
   * (UFC Strike: Flow + Aptos, 2026-11-26). Never branch on it — use `dbChain`.
   */
  chainDisplay?: string
  /**
   * Chain names this collection adds to the SITE-WIDE "BUILT ON …" badge (footer + default OG
   * card), when they differ from what `dbChain` alone would say. Display-only, like
   * `chainDisplay`: UFC Strike is Flow + Aptos, and Panini Blockchain runs on Panini's own
   * chain, which has no `chain_type` value (dbChain null). Added 2026-12-14 after the link
   * preview read "BUILT ON FLOW + SOLANA" while RPC also covers Aptos and the Panini chain.
   */
  badgeChains?: string[]
  partner: string
  accent: string
  /** Secondary accent for hover states + tier chips. Defaults to accent. */
  accentSoft?: string
  icon: string
  pages: CollectionPage[]
  published: boolean
  graphqlUrl?: string
  flowContractName?: string
  openSeaSlug?: string
  contractAddress?: string
  contractName?: string
  flowtyCollectionFilter?: string
  gqlEndpoint?: string
  gqlProxyPath?: string
  mediaCdnBase?: string
  cadenceCollectionPath?: string
  /** Supabase collections.id — canonical UUID for multi-collection queries. */
  supabaseCollectionId?: string
  /** Short plain-English pitch used by SEO + empty states. */
  pitch?: string
  /** Optional release-stage badge — rendered on the homepage card and overview header. */
  badge?: "BETA" | "ALPHA"
  /** Per-collection news feed — rendered on overview. Keep 3-6 items. */
  news?: Array<{ title: string; date: string; summary: string; url: string }>
  /**
   * Has /[collection]/team/[slug] checklist pages — i.e. `league_collections`
   * maps a league to it (NBA + WNBA → Top Shot, NFL → All Day, LALIGA →
   * Golazos, MLB → Candy MLB; checked 2026-10-24). Drives the Overview's "Team
   * checklists" link. A new league mapping needs this flag in the same change.
   */
  teamPages?: true
  /**
   * Has /[collection]/product/[slug] pages — a Panini PRODUCT (2026 Prizm World Cup, 2022-23 Prizm
   * Basketball…), the Panini counterpart of a Top Shot series (2026-10-25 parity pass). Read from
   * panini_product_rollup; any collection without the flag 404s on that route.
   */
  productPages?: true
  /**
   * Has /[collection]/property/[slug] pages — one per league / brand the publisher covers (2026-11-26).
   * The value names the reader: Panini's products (lib/panini/properties.ts) or Candy's collections
   * (lib/candy/properties.ts). "property" is a URL / code word only — never rendered.
   */
  propertyPages?: "panini" | "candy"
  /**
   * "item": every NFT is one of a kind (no edition, no serial) — MFL players / clubs / packs and
   * BALLERZ avatars (2026-11-28). Rows live in flow_items / flow_item_sales (lib/flow-items), and
   * the shared pages render the item-grain views for these entries. Absent = edition grain.
   */
  grain?: "item"
}

export const COLLECTIONS: Collection[] = [
  {
    id: "nba-top-shot",
    label: "NBA Top Shot",
    shortLabel: "Top Shot",
    sport: "NBA",
    chain: "flow",
    dbChain: "flow",
    partner: "Dapper Labs",
    accent: "#E03A2F",
    accentSoft: "#FF4D40",
    icon: "\u{1F3C0}",
    pages: ["overview", "collection", "market", "packs", "pack-sniper", "sniper", "play", "sets", "challenges", "hot-floors", "analytics"],
    teamPages: true,
    published: true,
    graphqlUrl: "https://public-api.nbatopshot.com/graphql",
    flowContractName: "TopShot",
    contractAddress: "0x0b2a3299cc857e29",
    contractName: "TopShot",
    flowtyCollectionFilter: "0x0b2a3299cc857e29/TopShot",
    gqlEndpoint: "https://public-api.nbatopshot.com/graphql",
    gqlProxyPath: "/topshot",
    mediaCdnBase: "https://assets.nbatopshot.com",
    cadenceCollectionPath: "/public/MomentCollection",
    supabaseCollectionId: "95f28a17-224a-4025-96ad-adf8a4c63bfd",
    pitch: "Wallet analysis, FMV pricing, set completion, pack EV, and live sniper deals for NBA Top Shot collectors.",
    news: [
      // 2026-10-25: the January items had gone stale (one named "LAVA tools integration live");
      // these are dated RPC changes, each in the ledger. Keep them true, not promotional.
      { title: "Buyback purchases tagged in Activity", date: "2026-10-25", summary: "Edition and moment Activity tables now mark Top Shot buyback purchases. Sale counts and FMV on those pages already leave them out.", url: "/nba-top-shot/market" },
      { title: "2026 rookie class on the rookie boards", date: "2026-10-22", summary: "Rookies and Rookie Board gain a 2026 class tab, filled from Series 9 Rookie Debut editions as they mint.", url: "/insights/rookie-board?class=2026" },
      { title: "Series 9 (2026-27) tracked from its first mint", date: "2026-10-21", summary: "The first Series 9 editions were picked up the day they minted; a new player's page appears within about an hour.", url: "/nba-top-shot/market" },
    ],
  },
  {
    id: "nfl-all-day",
    label: "NFL All Day",
    shortLabel: "All Day",
    sport: "NFL",
    chain: "flow",
    dbChain: "flow",
    partner: "Dapper Labs",
    accent: "#4F94D4",
    accentSoft: "#6FAEF0",
    icon: "\u{1F3C8}",
    // 2026-10-26 — HOT FLOORS added (tab-bar hidden like Top Shot's): sweeps over sales_market — one
    // collector taking 3+ copies within 60-minute gaps (All Day sales carry no Quick-Buy proposer), buyers
    // counted never named (get_allday_hot_floors). Linked from the Sniper tab.
    pages: ["overview", "collection", "market", "packs", "pack-sniper", "sniper", "sets", "analytics", "hot-floors"],
    teamPages: true,
    published: true,
    graphqlUrl: "https://public-api.nflallday.com/graphql",
    flowContractName: "AllDay",
    contractAddress: "0xe4cf4bdc1751c65d",
    contractName: "AllDay",
    flowtyCollectionFilter: "0xe4cf4bdc1751c65d/AllDay",
    gqlEndpoint: "https://public-api.nflallday.com/graphql",
    mediaCdnBase: "https://assets.nflallday.com",
    cadenceCollectionPath: "/public/AllDayNFTCollection",
    supabaseCollectionId: "dee28451-5d62-409e-a1ad-a83f763ac070",
    pitch: "Wallet analytics, pack EV, and live marketplace intelligence for NFL All Day collectors on Flow.",
    news: [
      // 2026-10-25: was a January item naming a stale sales rate; dated RPC changes (ledger).
      // 2026-12-11: the closed catalogue (lib/allday-final-supply.ts) — the site had never said it.
      { title: "Road to the Super Bowl", date: "2026-12-24", summary: "A new board lists every NFL team still alive, how many of its Moments sold this fortnight against the last, and what the last four playoff runs did to prices. Winning it all has mattered; just making the playoffs has not.", url: "/insights/allday-playoff-race" },
      { title: "Big Weeks: who went off, and what his Moments cost", date: "2026-12-24", summary: "A new board puts every NFL player's box-score line beside his All Day market: his cheapest live Moment, and how many of his Moments sold in the 48 hours after kickoff against the week before. Every game week since October 1.", url: "/insights/allday-big-weeks" },
      { title: "Every version of a play, and what the scarcer one sells for", date: "2026-12-11", summary: "Edition pages now list the other versions of the same play (a Rare /300 beside a Legendary /30, or parallels /299 · /50 · /25), and a new board shows what each scarcer version actually sells for against the widest one.", url: "/insights/allday-version-premiums" },
      { title: "Supply is final", date: "2026-12-11", summary: "No NFL All Day Moments have been minted since Dapper ended issuance on May 13, 2026. Market cap cards now say so and show All Day's issuer-held Moments as what they are: still sealed in packs. RPC now keeps a daily record of burns and sealed-pack counts.", url: "/nfl-all-day/overview" },
      { title: "Ask-based prices capped at recent sales", date: "2026-10-22", summary: "Where an edition has no recent sale to price from and RPC uses its lowest ask, the price no longer sits above what that edition has recently sold for.", url: "/nfl-all-day/market" },
      { title: "Floor asks dated by their last on-chain check", date: "2026-10-20", summary: "Edition pages say when the floor ask was last verified on chain, not when the newest listing appeared.", url: "/nfl-all-day/market" },
    ],
  },
  {
    id: "disney-pinnacle",
    label: "Disney Pinnacle",
    shortLabel: "Pinnacle",
    sport: "Entertainment",
    chain: "flow",
    dbChain: "flow",
    partner: "Dapper Labs",
    accent: "#A855F7",
    accentSoft: "#C084FC",
    icon: "✨",
    // `sets` added 2026-09-20: Pinnacle's Set Tracker is backed by
    // /api/pinnacle-set-progress (pinnacle_catalog's 169 set_render_ids joined
    // to wallet_moments_cache.render_id), not the editions/sets tables it has
    // zero rows in. It was the last per-collection gap on this tab.
    // `hot-floors` added 2026-10-26 (Top Shot parity): get_pinnacle_hot_floors over pinnacle_sales —
    // a collector buying 3+ copies of a pin in a row (Pinnacle sales carry no Quick-Buy proposer).
    pages: ["overview", "collection", "packs", "market", "sniper", "sets", "analytics", "hot-floors"],
    published: true,
    flowContractName: "Pinnacle",
    contractAddress: "0xedf9df96c92f4595",
    contractName: "Pinnacle",
    flowtyCollectionFilter: "0xedf9df96c92f4595/Pinnacle",
    cadenceCollectionPath: "/public/PinnacleCollection",
    supabaseCollectionId: "7dd9dd11-e8b6-45c4-ac99-71331f959714",
    // No counts here (2026-09-28): this is present-tense page copy (a meta
    // description), and the 07-02 figures it quoted (2,272 renders / 168K sales)
    // had gone stale.
    // `news` was emptied 2026-09-29: the one item was our own 07-02 coverage
    // stats, not news, and its "168K+ sales" counted 25,793 studio-history
    // twins of on-chain sales since removed (#159). No item beats a false one.
    // Refilled 2026-10-26 with dated RPC changes only (below).
    pitch: "Wallet analytics and marketplace intelligence for Disney Pinnacle — every pin priced by its own sales, live listings, character and franchise pages.",
    // 2026-10-26: dated RPC changes, each in the ledger (the 09-29 rule above stands — no coverage
    // stats dressed as news). Keep them true, not promotional.
    news: [
      { title: "Collectors are burning pins: here's how many", date: "2026-12-24", summary: "Pins have been destroyed by the thousand since the week Disney Pinnacle announced The Forge. A new board reads every burn from the blockchain: how many a day, which finishes and pins, and what share of each mint is gone.", url: "/insights/pinnacle-burns" },
      { title: "Which sets can you lock, and what do they cost?", date: "2026-12-24", summary: "Pinnacle's Holiday 2026 draws need a complete set locked for a year, by Tue Dec 29, 9 AM PT. A new board lists every set that qualifies, what each lock earns, and what the set costs at today's lowest listings. Add your wallet to see which ones you already hold.", url: "/insights/pinnacle-set-locks" },
      { title: "Mystery capsule odds and what a capsule is worth", date: "2026-12-06", summary: "Set pages for capsule releases now show Disney Pinnacle's own odds for each finish, what the average capsule is worth at today's prices, and what one of every design costs at live listings. Pin pages show each pin's chance per capsule.", url: "/disney-pinnacle/set/walt-disney-animation-studios-winnie-the-pooh-gingerbread-vol-1" },
      { title: "Three new Pinnacle boards: index, serial premiums, squeeze", date: "2026-11-23", summary: "The RPC Index now tracks Disney Pinnacle by edition type; a serial board shows what #1 and perfect serials really sell for; and a squeeze board ranks pins by how few collectors are listing them.", url: "/insights/pinnacle-market" },
      { title: "Did the packs pay? Pinnacle Pack Reality", date: "2026-11-23", summary: "A new board puts every Pinnacle drop since September side by side: the price, what the opened packs' pins were worth when opened, what they're worth today, and how many packs beat their price.", url: "/insights/pinnacle-pack-reality" },
      { title: "Character and franchise checklists", date: "2026-11-23", summary: "Every character and franchise page now lists all of its pins. Track a Dapper wallet to see which you own, which you're missing, and what the rest would cost at today's live listings.", url: "/disney-pinnacle/character/mickey-mouse" },
      { title: "Lowest-ask history on pin pages", date: "2026-11-23", summary: "Each pin's price chart now shows its lowest Disney Pinnacle listing over time beside its FMV, from the marketplace sweeps RPC has kept since Oct 19.", url: "/disney-pinnacle/market" },
      { title: "Hot Floors for Disney Pinnacle", date: "2026-10-26", summary: "A new board lists the pins collectors are buying in bulk — three or more copies in a row — over the last seven days, with each pin's floor and when it was last checked.", url: "/disney-pinnacle/hot-floors" },
      { title: "Pin pages show live listings and pack pulls", date: "2026-10-26", summary: "Each pin page lists the cheapest live listings from RPC's latest marketplace sweep, linked to Disney Pinnacle, and the packs RPC has seen it pulled from.", url: "/disney-pinnacle/market" },
      { title: "Pinnacle on the Top Sales board", date: "2026-10-26", summary: "Disney Pinnacle sales of $100 or more now appear on the cross-collection Top Sales board, with their own filter.", url: "/insights/top-sales" },
      { title: "Busy pins priced from their latest sales", date: "2026-10-23", summary: "A pin that trades often is now priced from the median of its five most recent sales, which tracked realised prices more closely than the longer-window median.", url: "/legal/fmv-methodology" },
    ],
  },
  {
    id: "laliga-golazos",
    label: "LaLiga Golazos",
    shortLabel: "Golazos",
    sport: "Soccer",
    chain: "flow",
    dbChain: "flow",
    partner: "Dapper Labs",
    accent: "#22C55E",
    accentSoft: "#4ADE80",
    icon: "⚽",
    // Packs surface re-enabled 2026-07-07: the compute-golazos-pack-ev pipeline
    // (edge fn + pg_cron jobid 44, supply/circulation-weighted EV, AllDay v8
    // playbook) now populates real EV — 16 priced dists in mv_pack_ev_latest.
    // (Removed 2026-05-19 when the old compute-laliga-pack-ev cron had 0 rows.)
    pages: ["overview", "collection", "market", "packs", "sniper", "sets", "analytics"],
    teamPages: true,
    published: true,
    graphqlUrl: "https://public-api.laligagolazos.com/graphql",
    flowContractName: "Golazos",
    contractAddress: "0x87ca73a41bb50ad5",
    contractName: "Golazos",
    flowtyCollectionFilter: "0x87ca73a41bb50ad5/Golazos",
    gqlEndpoint: "https://public-api.laligagolazos.com/graphql",
    cadenceCollectionPath: "/public/GolazosNFTCollection",
    mediaCdnBase: "https://assets.laligagolazos.com",
    supabaseCollectionId: "06248cc4-b85f-47cd-af67-1855d14acd75",
    // 2026-11-22: dropped "581 editions tracked, dual-source listing sweep" — the count was a
    // dated sample (575 live) and the second listing source (Flowty) retired 10-30.
    pitch: "Wallet analytics and FMV intelligence for LaLiga Golazos on Flow.",
    news: [
      // 2026-10-25: was a January item; dated RPC changes (ledger).
      { title: "Ask-based prices capped at recent sales", date: "2026-10-23", summary: "Where an edition has no recent sale to price from and RPC uses its lowest ask, the price no longer sits above what that edition has recently sold for.", url: "/laliga-golazos/market" },
      { title: "Floor asks dated by their last on-chain check", date: "2026-10-20", summary: "Edition pages now show when a floor ask was last verified on chain.", url: "/laliga-golazos/market" },
    ],
  },
  {
    id: "ufc",
    label: "UFC Strike",
    chainDisplay: "Flow + Aptos",
    badgeChains: ["FLOW", "APTOS"],
    shortLabel: "Strike",
    sport: "MMA",
    chain: "flow",
    dbChain: "flow",
    partner: "Concept Labs",
    accent: "#EF4444",
    icon: "\u{1F94A}",
    // SNIPER: retired 2026-09-06 (Flow market closed 13 May 2026), BACK 2026-11-26 as a board of live
    // Aptos (Rarible) asks, each tagged Aptos (lib/sniper/ufc-aptos.ts). ⭐ THIS ARRAY IS THE SWITCH:
    // the tab bar, overview Tools card and Sniper panel, mobile bottom bar, sitemap URL and folded-tab
    // canonical all derive from it (pinned in __tests__/ufc-sniper-is-retired.test.ts).
    pages: ["overview", "collection", "sniper", "sets", "analytics"],
    published: true,
    badge: "BETA",
    flowContractName: "UFC_NFT",
    contractAddress: "0x329feb3ab062d289",
    contractName: "UFC_NFT",
    flowtyCollectionFilter: "0x329feb3ab062d289/UFC_NFT",
    cadenceCollectionPath: "/public/UFC_NFTCollection",
    supabaseCollectionId: "9b4824a8-736d-4a96-b450-8dcc0c46b023",
    pitch: "UFC Strike across Flow and Aptos — sales, asks and holdings from both chains, each tagged with where it lives.",
  },
  {
    id: "panini-blockchain",
    label: "Panini Blockchain",
    shortLabel: "Panini",
    // Badge says PANINI (its own chain), never ETHEREUM — see the dbChain note below.
    badgeChains: ["PANINI"],
    // 2026-10-10 — "Soccer" → "Multi-Sport": since the 09-28 multi-product admission the
    // walk covers Soccer, Basketball, Football, Womens Basketball and Baseball
    // (panini_products.last_grid_sport), and Soccer is under 40 % of the catalogue.
    sport: "Multi-Sport",
    chain: "panini",
    // 2026-09-20 — dbChain "ethereum" → null. This is a CORRECTION, and the
    // reason is measured, not stylistic.
    //
    // Two planes carry the Panini name. The OpenSea Ethereum BRIDGE (contract
    // 0x23ae7a05…, opened 2026-03-30) carries only Toikido "Bad Eggs"; RPC holds
    // ZERO rows from it. The WC Prizm plane on nft.paniniamerica.net is the one
    // we actually ingest (5,074 editions / 58k FMV rows), and #64 decided on
    // 2026-09-06 that IT is the collection. Its chain identity is a private
    // permissioned platform (our 06-08 and 06-25 research read it as Hyperledger
    // Sawtooth) — no public RPC, no wallet concept, and NOT a chain_type value.
    //
    // Leaving dbChain at "ethereum" made the registry name the plane we do not
    // hold, and that leaks off this entry. `publishedChainsBadge()` renders the
    // SITE-WIDE footer + default OG provenance claim from the dbChain of every
    // published collection, so the pending `published` flip would have changed
    // every page on the site from "BUILT ON FLOW + SOLANA" to
    // "BUILT ON FLOW + ETHEREUM + SOLANA" — measured, not predicted, by flipping
    // the flag in a probe. RPC would have claimed an Ethereum provenance on the
    // strength of a bridge it deliberately never ingested.
    //
    // null is the established "chain identity not established" value (see `rwa`
    // below) and it makes all three consumers right at once: the badge skips
    // Panini, the CollectionBanner pill falls back to the roadmap tag
    // ("Panini Chain"), and chainKindForDbChain(null) gives Panini no wallet
    // address shape — correct, since its owners are usernames, not addresses.
    // Zero user-visible change today: Panini is unpublished (so it is outside
    // the badge) and its static route dirs mount no CollectionBanner.
    //
    // Restore "ethereum" ONLY if the bridge plane itself becomes the product.
    // Monitor-only until a public-chain remint or sports content getting bridged.
    dbChain: null,
    partner: "Panini America",
    accent: "#C084FC",
    icon: "\u{1F0CF}",
    // 2026-09-25 — PUBLISHED on the shared [collection] routes, Overview + Market
    // (Trevor: "do all of this"). Its data is the WC Prizm plane bridged into the
    // shared tables by sync_panini_bridge (known-issues #64). Every Panini surface
    // carries the listing-gated coverage disclosure (components/collection/
    // PaniniCoverageNote.tsx): Panini publishes no checklist, so RPC sees a card
    // only once it has been listed — a floor, not a census. The static
    // app/(collections)/panini-blockchain/ dirs (OpenSea bridge plane, no data)
    // were deleted in the same change; they shadowed [collection]/overview.
    // `collections.is_active` is TRUE since 2026-10-19 (known-issues #64): every
    // DB rollup that would read Panini from `sales` / `wallet_moments_cache` either
    // arms it from Panini's own tables or excludes it by slug — `sales` still holds
    // zero Panini rows. Published status is THIS registry's, not that flag.
    //
    // 2026-09-27 — PACKS added, on Panini's NATIVE pack plane (/api/panini-pack-
    // market → panini_pack_ev_board / panini_pack_state / _history), the Candy
    // pattern: the Flow pack board reads pack_distributions, where Panini has zero
    // rows. Two products (Hobby, FOTL); typical pull leads, the coverage note
    // renders on the tab, and stats overdue for a re-read say so beside the price.
    //
    // 2026-09-27 — SETS added, with its own backend (/api/panini-set-progress →
    // panini_set_progress): the shared Set Tracker keys on a wallet ADDRESS and
    // `editions` set membership. Counts are editions SEEN (listing-gated), cost to
    // finish is at confirmed 7-day asks with unpriced editions counted apart, and
    // an optional Panini USERNAME shows what RPC has seen that collector holding.
    //
    // 2026-09-27 — COLLECTION added (Trevor: "proceed with all"), by USERNAME:
    // /api/panini-collection → panini_owner_cards. It is "cards RPC has seen
    // under this username" — RPC learns a holder only when a card is listed, so
    // for most collectors it shows their listings — and the tab says so.
    //
    // 2026-09-28 — SNIPER added: the hourly `panini-boards` deal snapshot (the same
    // rows /insights/panini-squeeze's Deals tab shows), its own component — the
    // shared Sniper is a Flow feed. Candy has NO sniper on purpose: its FMV is
    // capped at the cheapest confirmed ask (lib/fmv-candy-ceiling.ts), so a
    // listing below FMV cannot exist (0 of 1,881 active asks, 2026-09-28).
    //
    // 2026-09-28 — ANALYTICS added: sales analytics over panini_sales (every sale the
    // walk reads, kept since 2026-09-28) via panini_sales_analytics, with per-day
    // coverage so a day is called complete only when it is. Its own component.
    // 2026-10-25 — HOT FLOORS added (tab-bar hidden like Top Shot's): sweeps over panini_sales, buyers counted
    // never named (get_panini_hot_floors). Linked from the Sniper tab.
    pages: ["overview", "market", "collection", "packs", "sets", "sniper", "analytics", "hot-floors", "challenges"],
    // 2026-10-25 — PRODUCT pages (/panini-blockchain/product/<set_id>-<slug>), the series-page counterpart.
    productPages: true,
    propertyPages: "panini",
    published: true,
    // 2026-11-23 (Panini parity pass): dated RPC changes, each in the ledger — the same rule as the other
    // collections' news (no coverage stats dressed as news).
    news: [
      { title: "Panini challenges, with what they cost", date: "2026-12-24", summary: "Every live Panini challenge now shows the cards it needs and what the missing ones cost at today's lowest asks. Enter your Panini username to see how close you are.", url: "/panini-blockchain/challenges" },
      { title: "Browse Panini", date: "2026-12-24", summary: "A Browse Panini bar on every page jumps between leagues, brands and products, and the products page is now card art you can search and filter.", url: "/panini-blockchain/product" },
      { title: "Top of Market", date: "2026-12-13", summary: "A new board ranks the most valuable Panini cards by RPC's price. A card is listed only when at least three sales stand behind it, and each row shows its last sale and lowest confirmed ask.", url: "/insights/panini-top-of-market" },
      { title: "New Collectors", date: "2026-12-11", summary: "A new board tracks who is entering Panini each month: collectors making their first marketplace purchase, what they spend, the products and players that bring them in, and how many come back.", url: "/insights/panini-new-collectors" },
      { title: "Set Completers and your rank in every set", date: "2026-12-11", summary: "See who is closest to finishing each Panini set, on a new board and on every set page. Enter your Panini username on the Sets tab to see how many players you hold in each set and where you rank.", url: "/insights/panini-set-completers" },
      { title: "Rookie cards board", date: "2026-11-23", summary: "A new Rookie cards tab ranks every player whose Panini cards are flagged rookie card — across every product and sport — with their FMV total, cheapest live ask and last 30 days of sales.", url: "/insights/panini-squeeze?tab=rookies" },
      { title: "Product pages: market cap and top players", date: "2026-11-23", summary: "Each product page now shows the product's market cap and its top players by FMV, and player pages show ESPN season stats.", url: "/panini-blockchain/product" },
      { title: "Team checklists on franchise hubs", date: "2026-11-23", summary: "Each team hub's Panini panel now lists every card placed on that team. Enter your Panini username to see which you own and what the rest would cost.", url: "/teams/nba/blazers" },
      { title: "Player checklists", date: "2026-11-23", summary: "Every Panini player page now lists all of that player's cards. Enter your Panini username to see which you own, which you're missing, and what the rest would cost at today's confirmed asks.", url: "/panini-blockchain/player/damian-lillard" },
      { title: "Parallel printings on card pages", date: "2026-11-23", summary: "Each card page now lines up the card's other parallels with each one's mint count and FMV.", url: "/panini-blockchain/market" },
      { title: "Featured in Insights on card pages", date: "2026-11-23", summary: "Card pages now link the Panini boards a card is on: below FMV, still sealed in packs, a 7-day floor move, or a strong bid against the floor.", url: "/insights/panini-squeeze" },
    ],
    openSeaSlug: "paniniblockchain",
    supabaseCollectionId: "d1a0a7f5-609a-49f4-a1a7-4eaac55b020b",
    pitch: "Panini's digital cards on Panini's own platform — soccer, NBA, NFL, WNBA, MLB and NASCAR products, from 2026 Prizm World Cup back through Panini's earlier releases. Every edition RPC has seen, priced, with live asks. Listing-based coverage: a floor, not a census.",
  },
  {
    id: "candy-mlb",
    label: "Candy",
    shortLabel: "Candy",
    // 2026-12-06 — "MLB" → "Sports & Entertainment": Candy's 401 collections span nine brands (MLB, DC,
    // NASCAR, WWE, Netflix, Getty …), and this word prints on the header chip, the home card, the OG card
    // and in the concierge's context on every Candy page — a Batman page read "Candy Digital · MLB".
    sport: "Sports & Entertainment",
    chain: "candy",
    // 2026-11-26 — a page per league / brand Candy covers (MLB, DC, NASCAR, WWE, Netflix …), from the brand
    // code in each collection's official metadata (migration 20261126201654).
    propertyPages: "candy",
    // Solana / Metaplex Core under new owner Candy Digital (Tad Smith).
    // The old "Root Network / Futureverse" plan is dead — Candy migrated
    // off Futureverse to Solana in mid-2026. dbChain is the authoritative
    // dispatch key; the `chain` label above stays the partner/roadmap tag.
    dbChain: "solana",
    partner: "Candy Digital",
    accent: "#FB923C",
    icon: "⚾",
    // 2026-09-06 — LIVE, thin: the overview tab only (Trevor delegated the
    // decision; go-live-2026-09.md §4 C3). The Collection / Packs / Sniper tabs
    // are Flow-dispatched components with zero Solana arms, and a dead tab is
    // worse than no tab; the full board lives at /insights/candy-mlb and the
    // overview links it. Re-add tabs here only WITH their Solana dispatch.
    //
    // 2026-09-12 — MARKET added, and strictly on that condition: /api/market now
    // has a real Solana arm (`fetchCandyMarketListings` → `candy_market_board`),
    // so this tab is not a Flow component pointed at a Solana collection. The
    // feed measured 1,821 active listings the day it shipped, every one carrying
    // a price, a serial, an FMV and a thumbnail — MarketClient renders it with
    // no Candy-specific branch.
    //
    // 2026-09-19 — COLLECTION added (Trevor's call), after a route-by-route
    // sweep of every endpoint CollectionTabClient calls. The bar this entry set
    // was "re-add tabs only WITH their Solana dispatch", and the sweep found the
    // DATA path never needed one — what needed fixing were Flow-shaped GATES in
    // front of it. Verified live against a real Candy wallet:
    //   collection-moments    503 -> 200, total_count 5 (Misiorowski #149 $6.53)
    //   wallet/edition-counts  editionCount 0 (folded address) -> 5, verbatim
    //   sets                  500 -> 200 `set_tracking_unavailable` (typed)
    //   cost-basis            bare [] -> `cost_basis_unavailable` (typed)
    //   collection-series     reads the table instead of short-circuiting
    //   cache-refresh         diagnoses the collection, not the address
    //   wallet-summary        base58 read as an address, not a username
    // Clean on inspection: fmv, best-offers, wallet-cache, seeded-wallets,
    // wallet-packs. Badges is correctly scoped — the client passes Candy's UUID,
    // so no Top Shot badge can bleed onto a Candy moment.
    //
    // ⚠ WHAT DEGRADES, AND IT DEGRADES TO ABSENCE RATHER THAN TO A ZERO, which
    // is the condition that made this shippable: the sets strip does not render
    // (`nearCompleteSets()` returns [] for both null and []), per-row cost basis
    // is a Map lookup that misses (not $0), the series filter is honestly empty,
    // and the background cache-refresh 400 is swallowed by the same
    // fire-and-forget branch that already swallows it for Golazos, Pinnacle and
    // UFC. No panel states a fabricated zero about a Candy wallet.
    //
    // 2026-09-20 — ANALYTICS added, and like `collection` it needed GATES removed
    // rather than an arm written, plus ONE real data gap closed. Every panel was
    // measured live against Candy before the tab was enabled, not assumed:
    //   market-analytics (volume/tiers/top sales/series/period)  real — 31 daily
    //     rows, 1,564 sales / $7,063 in 30 d, top sale $203.72 (Caminero /15)
    //   FMV tier pulse       real — LEGENDARY 24 eds, COMMON 100
    //   liquidity heatmap    real — 125 editions, 0 cold
    //   whale leaderboard    real — 60+ base58 wallets, top buyer $1,534
    //   badge premium        2026-10-26: get_badge_premium reads Candy's own
    //                        designations (editions.badges Rookie / First Mint,
    //                        20261027031432) — it returned NULL ("No data") before
    //   pack EV              2026-10-26: reads Candy's own model
    //                        (`/api/candy-pack-market`) — `pack_distributions` has
    //                        zero Candy rows, so the shared card's "not yet
    //                        available" was false beside a live /candy-mlb/packs
    //   /api/ready           readiness_collection_stats lists Candy,
    //                        thin_volume=false, so no false thin-volume banner
    //
    // 🚨 THE TWO THINGS THAT HAD TO BE FIXED FIRST, both silent-empty, not 500s:
    //   1. `shortSlug("candy-mlb")` returned the HYPHEN slug from a five-entry
    //      hardcoded map beside this registry, while the analytics_* RPCs key on
    //      `candy_mlb`. EVERY card would have rendered its empty state. Now
    //      derived from `toDbSlug` (lib/analytics/format.ts).
    //   2. `analytics_listings_summary` read only `cached_listings`, where Candy
    //      has 0 rows — its ~1,900 live asks are in `candy_listings`. The Order
    //      Book card renders count===0 as "No live listings.", a false claim
    //      about the market. Migration 20260920153900 adds the Candy arm;
    //      verified 1,939 asks, median $4.44.
    //
    // ⛔ PACKS and SNIPER stay absent, and not for want of dispatch: Candy has
    // ZERO rows in `pack_distributions`, and the Sniper's job is now done by the
    // Candy leg on /insights/deals (41 editions). Either would be a tab built
    // for its own sake. (Candy DOES have a native pack plane — `candy_packs`
    // 2,501 rows, `candy_pack_ev_model` — but it is surfaced on
    // /insights/candy-mlb and is not what the shared Packs tab reads.)
    //
    // 2026-09-25 — SETS added, with its own Solana backend
    // (/api/candy-set-progress), because the generic /api/sets-db was wrong for
    // Candy twice over: it `.toLowerCase()`s the wallet (a base58 key then
    // matches nothing, so every wallet would read "0 of 100"), and it counts
    // EDITIONS as slots (125) where the house rule — Top Shot's DISTINCT play,
    // Pinnacle's shape_render_id — counts SUBJECTS: Candy's one set is 100
    // players, and the five-colour Rainbow cards are parallels of five of them.
    // Cost to finish is the troll-capped `candy_listing_floor`, quoted only while
    // that map is fresh on its own stamp (12 h against a 3-hourly writer).
    // Measured against the largest live holders before enabling: 1,896 rows /
    // 124 editions, all joined (0 orphan `edition_key`s estate-wide).
    //
    // 2026-09-25 — PACKS added, on Candy's NATIVE pack plane (/api/candy-pack-
    // market → candy_pack_market / _ev_model / _listings / _sales / candy_packs),
    // not the Flow pack_distributions board the note above rules out. Shipped the
    // same evening the pack floor was found to be a July listing whose token had
    // sold (retired by migration 20260926020528); the tab leads with the floor
    // over asks CONFIRMED in the last 12 h and lists unconfirmed ones last.
    // 2026-12-24 — BROWSE added (Trevor: "a smooth UI for navigating all of the Candy collections"): the catalogue
    // browser, /candy-mlb/browse. Candy is ~390 collections across nine brands; every other collection is one brand
    // whose sets already have series pages, so the page is Candy-only until another catalogue needs it.
    pages: ["overview", "browse", "market", "collection", "packs", "sets", "analytics"],
    teamPages: true,
    published: true,
    supabaseCollectionId: "209ade70-32c5-4470-bc7c-4793d660f713",
    pitch: "Wallet analytics, FMV, and pack/edition intelligence for Candy MLB on Solana — Metaplex Core, secondary on Magic Eden and OpenSea.",
  },
  {
    // 2026-11-28 (Trevor: "go live with both collections"). ITEM grain: an MFL Player, Club or Pack
    // is one NFT, priced by comparable Players (rating × position), not edition FMV. Data: the
    // flow-items-indexer lane. Published BETA 2026-11-28 once the go-live checklist in
    // docs/strategy/collections/mfl.md read met.
    id: "mfl",
    label: "MFL",
    shortLabel: "MFL",
    sport: "Soccer",
    chain: "flow",
    dbChain: "flow",
    partner: "MFL",
    accent: "#14B8A6",
    accentSoft: "#2DD4BF",
    icon: "\u{1F3DF}\u{FE0F}",
    pages: ["overview", "market", "collection"],
    grain: "item",
    published: true,
    badge: "BETA",
    contractAddress: "0x8ebcbfd516b1da27",
    contractName: "MFLPlayer",
    cadenceCollectionPath: "/public/MFLPlayerCollection",
    supabaseCollectionId: "46701f87-dc58-4edd-b38a-7b44d7acf6d4",
    pitch: "Sales, comparable-player prices and wallet views for MFL (Metaverse Football League) Players, Clubs and Packs on Flow.",
  },
  {
    // 2026-11-28. ITEM grain: 9,902 minted one-of-a-kind Ballerz (Gaia sets 1-3; 10,024 templates,
    // 122 never minted). Community-run since 2024; the backfill found a burst of Offers sales in
    // March-April 2026 and none since, so no price is published — catalog, traits, sales and
    // wallet views, and an honest "not priced" where a price would be.
    id: "ballerz",
    label: "BALLERZ",
    shortLabel: "Ballerz",
    sport: "Basketball",
    chain: "flow",
    dbChain: "flow",
    partner: "BALLERZ community",
    accent: "#F97316",
    accentSoft: "#FB923C",
    icon: "\u{1F3C0}",
    pages: ["overview", "market", "teams", "traits", "collection"],
    grain: "item",
    published: true,
    badge: "BETA",
    contractAddress: "0x8b148183c28ff88f",
    contractName: "Gaia",
    cadenceCollectionPath: "/public/GaiaCollection001",
    supabaseCollectionId: "8ea6e910-7755-4130-8372-59693ee9b187",
    pitch: "The full BALLERZ catalog — 9,902 Ballerz with team, traits and ratings — plus wallet views and sales on Flow.",
  },
  {
    id: "rwa",
    label: "RWA Vaulted",
    shortLabel: "RWA",
    sport: "Multi-Sport",
    chain: "rwa",
    dbChain: null,
    // A FUTURE ADD, not a current one (Trevor, 2026-10-17: "RWA can be a future
    // add, but not right now"). No partner is chosen: Beezie is retired and
    // Courtyard was never evaluated, so naming either on the signed-in "Coming
    // Soon" banner claimed something nothing backs. Pick the partner when the
    // collection is actually scoped (docs/strategy/collections/rwa-vaulted.md).
    partner: "Real-world assets",
    accent: "#F59E0B",
    icon: "\u{1F3C5}",
    // Only the two tabs the Coming Soon shell can stand behind. "sniper" (a
    // deal-finder on a venue RPC does not index) and "vault" (no route ever
    // existed) were listed here until 2026-12-23 with nothing behind them.
    pages: ["overview", "collection"],
    published: false,
    pitch: "Reserved for real-world-asset vaulted card coverage.",
  },
]

// ── Helpers ────────────────────────────────────────────────────────────────

/**
 * Published EDITION-grain collections — what every data consumer (wallet fan-outs, FMV,
 * dashboards, trophies, sniper, concierge coverage, marketing copy that says "priced at
 * live FMV") iterates. ⚠ ITEM-grain collections (MFL, BALLERZ: `grain: "item"`) are left
 * out BY DEFAULT: they have no editions, wallet_moments_cache rows or FMV, so a consumer
 * fanning out over them would manufacture a "0 moments" tile. Navigation opts in with
 * listedCollections(). 2026-11-28.
 */
export function publishedCollections(): Collection[] {
  return COLLECTIONS.filter(c => c.published && c.grain !== "item")
}

/**
 * Every published collection a visitor can navigate to, item grain included: the
 * collection switcher, top-nav menu, footer and sitemap. Use publishedCollections() for
 * anything that reads collection data.
 */
export function listedCollections(): Collection[] {
  return COLLECTIONS.filter(c => c.published)
}

const CHAIN_BADGE_LABELS: Record<string, string> = {
  flow: "FLOW",
  solana: "SOLANA",
  ethereum: "ETHEREUM",
  base: "BASE",
}

/**
 * Chain-attribution badge text for site-wide chrome (footer badge, default OG
 * card, sign-in page), derived from the LISTED collections rather than hardcoded.
 *
 * Each collection contributes its `badgeChains` when set (UFC Strike: Flow +
 * Aptos; Panini Blockchain: Panini's own chain), otherwise its `dbChain`. FLOW
 * always leads, then chains in registry order. Today:
 * "BUILT ON FLOW + APTOS + PANINI + SOLANA" (was "FLOW + SOLANA" until
 * 2026-12-14, which left out two chains RPC covers). ETHEREUM never appears
 * from Panini: its dbChain is null on purpose (the OpenSea bridge plane is not
 * what RPC ingests). Falls back to "BUILT ON FLOW" so it can never dangle.
 */
export function publishedChains(): string[] {
  const seen: string[] = []
  for (const c of listedCollections()) {
    const labels = c.badgeChains ?? (c.dbChain ? [CHAIN_BADGE_LABELS[c.dbChain]] : [])
    for (const label of labels) if (label && !seen.includes(label)) seen.push(label)
  }
  if (seen.length === 0) return ["FLOW"]
  return seen.includes("FLOW") ? ["FLOW", ...seen.filter(l => l !== "FLOW")] : seen
}

export function publishedChainsBadge(): string {
  return `BUILT ON ${publishedChains().join(" + ")}`
}

/** Title-case form for running text: "Flow + Aptos + Panini + Solana". */
export function publishedChainsText(): string {
  return publishedChains()
    .map(l => l.charAt(0) + l.slice(1).toLowerCase())
    .join(" + ")
}

export function getCollection(id: string): Collection | undefined {
  return COLLECTIONS.find(c => c.id === id)
}

export function getCollectionByUuid(uuid: string): Collection | undefined {
  if (!uuid) return undefined
  return COLLECTIONS.find(c => c.supabaseCollectionId === uuid)
}

export function getPublishedCollection(id: string): Collection | undefined {
  return publishedCollections().find(c => c.id === id)
}

export function requirePublishedCollection(id: string): Collection {
  const c = getPublishedCollection(id)
  if (!c) throw new Error(`Collection not published or not found: ${id}`)
  return c
}

// ── Locking ─────────────────────────────────────────────────────────────────
// Collections that show NO lock UI. Disney Pinnacle has no collector-facing
// locking (Trevor, 2026-09-27), so every lock figure, column, filter and caption
// is HIDDEN for it — not "—", which says "unknown" when there is nothing to know.
//
// 2026-12-24: collectors now DO lock sets in the Disney Pinnacle app (draw entries), but whose pins are locked is held
// by the issuer, not on chain and not in any public read, so a wallet's locked split still cannot be shown. The issuer's
// locked count per pin (atlas_edition_supply.locked) feeds /insights/pinnacle-set-locks only.
//
// ⚠ THE DATA IS NOT WRONG — DO NOT "FIX" THE LOCK LANE. `is_locked = true` on
// ~375 Pinnacle rows (09-27) is the contract's own `Pinnacle.NFT.isLocked()`:
// a pin from a maturing edition cannot move until its maturity date
// (app/api/cron/lock-check-batch). Trevor chose, 09-27, to KEEP that data and
// the daily check, and only hide it. Clearing the rows or dropping
// disney_pinnacle from the lane would delete a true on-chain fact.
//
// LaLiga Golazos and UFC Strike (2026-10-10) cannot be locked at all, so a lock
// figure there is never "unknown" — there is nothing to know. Verified on
// mainnet, not inferred: neither contract has moment-level locking (Golazos'
// only `lock` is SET locking — no new editions), and Dapper's generic
// NFTLocker (0xb6f2481eba4df97b) has never held either type —
// `getNFTLockerDetails(id:0, nftType: Type<@Golazos.NFT>())` and the UFC_NFT
// equivalent panic on the force-unwrap of `lockedTokens[nftType]`, an entry
// created on first lock and never removed. Control: the AllDay type returns
// normally. Re-check that probe before ever removing them from this set.
//
// Candy MLB (2026-10-10, Trevor): Candy cards cannot be locked. Not provable
// from chain the same way — Solana's token-account "frozen" state is how many
// NFTs are held by design, not a collector lock — so this is a product fact,
// and every wmc Candy row (25,375) had never been lock-checked anyway.
const COLLECTIONS_WITHOUT_LOCKING: ReadonlySet<string> = new Set(["disney-pinnacle", "pinnacle", "laliga-golazos", "ufc", "candy-mlb"])

/** False for a collection whose NFTs cannot be locked — render no lock UI at all. */
export function collectionHasLocking(id: string): boolean {
  return !COLLECTIONS_WITHOUT_LOCKING.has(id)
}

// Which collections have a per-wallet pack history the Collection tab's Packs
// sub-tab (WalletPacksView → get_wallet_pack_summary / _history) can show
// honestly. 2026-10-18: this was a literal "Top Shot || All Day" in
// CollectionTabClient, which hid it for LaLiga Golazos, whose opens are
// attributed to collectors (78,830 opens across 23,325 wallets; marketplace
// pack sales in golazos_pack_sales_history). ⛔ Disney Pinnacle stays OUT, but
// NOT for attribution: the 11,851 opens credited to the custodian
// 0xedf9df96c92f4595 are 99.3 % platform batches (≥20 in one drop-hour, e.g.
// 131 packs in 30 s), so collector rips are complete. The gap is the money side:
// RPC holds NO Pinnacle pack buys or sales (the top opener reads 2,651 rips,
// 0 purchases, $0 spent), so the tab would be rips-only with every P&L figure
// withheld or equal to the gross rip value. Add it once a buy source exists.
const WALLET_PACK_HISTORY_COLLECTIONS: ReadonlySet<string> = new Set(["nba-top-shot", "nfl-all-day", "laliga-golazos"])

/** True when the Collection tab may show a per-wallet Packs history for this collection. */
export function collectionHasWalletPackHistory(id: string): boolean {
  return WALLET_PACK_HISTORY_COLLECTIONS.has(id)
}

// Disney Pinnacle has no Top Shot-style badge program (2026-09-27): a "Badges" column or
// filter on its Market tab is an empty column that implies one exists. ⚠ It DOES have its own
// pin badges (Open / Limited / Starter Edition, First / Single Printing, Chaser) with its own
// art — rendered on pin pages and checklists from lib/pinnacle/pin-badges.ts (2026-11-23), not
// through this switch.
const COLLECTIONS_WITHOUT_BADGES: ReadonlySet<string> = new Set(["disney-pinnacle", "pinnacle"])

/** False for a collection with no badge program — render no badge column or filter. */
export function collectionHasBadges(id: string): boolean {
  return !COLLECTIONS_WITHOUT_BADGES.has(id)
}

export function collectionHasPage(id: string, page: CollectionPage): boolean {
  const c = getCollection(id)
  return !!c && c.pages.includes(page)
}

/**
 * True when the collection's Collection tab is keyed on a WALLET address.
 * ⚠ Not the same as `collectionHasPage(id, "collection")` since 2026-09-27:
 * Panini's Collection tab is keyed on a USERNAME (dbChain null — no wallet
 * concept), so a caller that hands the tab or its export a wallet must use this,
 * or it sends a `?wallet=` to a page that cannot read one (and an export that
 * could only ever come back empty — a fabricated "no moments").
 */
export function collectionHasWalletTab(c: Pick<Collection, "pages" | "dbChain"> | null | undefined): boolean {
  return !!c && c.pages.includes("collection") && c.dbChain != null
}

// ── Top-level tab bar (2026-07-18 IA reorg) ─────────────────────────────────
// These pages still EXIST as routes (deep-linkable, SEO-indexed, gated via
// collectionHasPage) but are surfaced through sub-navigation rather than their
// own top-level tab: Packs / Pack Sniper fold into the Market / Sniper
// "Moments | Packs" sub-toggle (?section=packs); Challenges + Hot Floors fold
// into the Play hub / a Sniper filter. Keeping them in `pages[]` (a superset)
// means every gate, capability check, and collection-switch keeps working —
// only the tab bar hides them.
//
// ⭐ 2026-11-07: `packs` is a TOP-LEVEL TAB again. The 11-06 IA made Packs one of
// the five job pillars with its own bottom-bar tab landing on /<c>/packs — and
// that page's own collection strip then showed NO active tab (a phone visitor
// tapped PACKS and the collection said they were nowhere). Pack Sniper, Hot
// Floors and Challenges stay folded (sub-toggle / Sniper filter / Play hub).
export const TAB_BAR_HIDDEN_PAGES: ReadonlySet<CollectionPage> = new Set<CollectionPage>([
  "pack-sniper",
  "hot-floors",
  "challenges",
])

/** The ordered top-level tabs to render for a collection after the IA reorg. */
export function tabBarPages(c: Collection): CollectionPage[] {
  return c.pages.filter((p) => !TAB_BAR_HIDDEN_PAGES.has(p))
}

// ── Marketplace URL builders ────────────────────────────────────────────────
// Standalone helpers (not methods on Collection) so Collection objects stay
// serializable across the RSC boundary — server components can freely pass
// a Collection to client components without triggering "Functions cannot be
// passed directly to Client Components".

const MARKETPLACE_MOMENT_URL_TEMPLATES: Record<string, (id: string) => string> = {
  "nba-top-shot":    (id) => `https://nbatopshot.com/moment/${id}`,
  "nfl-all-day":     (id) => `https://nflallday.com/moments/${id}`,
  "laliga-golazos":  (id) => `https://laligagolazos.com/moments/${id}`,
  "disney-pinnacle": (id) => `https://disneypinnacle.com/pin/${id}`,
  // Candy MLB (Solana / Metaplex Core) — `id` is the Solana mint address.
  // Secondary market is Magic Eden.
  "candy-mlb":       (id) => `https://magiceden.io/item-details/${id}`,
  // Panini bridged subset (Ethereum / OpenSea). Per-asset links need the
  // bridge contract address (NULL until discovery), so no moment template yet.
}

const MARKETPLACE_WALLET_URL_TEMPLATES: Record<string, (addr: string) => string> = {
  "nba-top-shot":    (addr) => `https://nbatopshot.com/user/${addr}`,
  "nfl-all-day":     (addr) => `https://nflallday.com/collection/${addr}`,
  "laliga-golazos":  (addr) => `https://laligagolazos.com/collection/${addr}`,
  "disney-pinnacle": (addr) => `https://disneypinnacle.com/collection/${addr}`,
  // Candy MLB (Solana) — Magic Eden user profile keyed by base58 wallet.
  "candy-mlb":       (addr) => `https://magiceden.io/u/${addr}`,
  // Panini bridged subset — OpenSea profile keyed by Ethereum address.
  "panini-blockchain": (addr) => `https://opensea.io/${addr}`,
}

export function marketplaceMomentUrl(collectionId: string, flowId: string): string | null {
  const f = MARKETPLACE_MOMENT_URL_TEMPLATES[collectionId]
  return f ? f(flowId) : null
}

// Dapper's in-house secondary marketplace (dapper.market, live 2026-06). A
// SECOND buy option rendered alongside the native marketplace link — it fills
// the UI slot Flowty used to occupy before its 2026-05-13 shutdown. The native
// links (MARKETPLACE_MOMENT_URL_TEMPLATES) are unchanged; this is purely
// additive. Keyed by the numeric on-chain moment id (the same id
// marketplaceMomentUrl takes). Only Top Shot / All Day / Golazos are on
// dapper.market — Pinnacle / UFC / Candy / Panini return null so no link renders.
const DAPPER_MARKET_LEAGUE_SEG: Record<string, string> = {
  "nba-top-shot":   "nba",
  "nfl-all-day":    "nfl",
  "laliga-golazos": "laliga",
}

export function dapperMarketMomentUrl(collectionId: string, momentId: string | null | undefined): string | null {
  const seg = DAPPER_MARKET_LEAGUE_SEG[collectionId]
  if (!seg || !momentId) return null
  return `https://dapper.market/${seg}/moment/${momentId}`
}

// dapper.market EDITION pages. Distinct from the moment deep link above:
// edition-grain (every serial of one edition) rather than one specific NFT, and
// keyed by the numeric on-chain editionID — the exact value we already store in
// `editions.external_id`. Verified 2026-08-22 against a real page: Golazos
// edition 541 (Messi / ElClásico, /11) is dapper.market/laliga/edition/541.
//
// GOLAZOS ONLY, and deliberately so:
//   - "nba-top-shot" has NO numeric editionID to link to. Its external_id is a
//     COMPOSITE of set+play ("<setUUID>:<playUUID>", or "258:9004::16" for a
//     subedition), so no /nba/edition/<id> URL is derivable from anything we
//     store. This one can never be added from external_id alone.
//   - "nfl-all-day" was UNVERIFIED until 2026-08-23 and is now confirmed by
//     rendered DOM, with a discriminating negative control so "it renders" is
//     not the whole test:
//       /nfl/edition/1472 -> "Dalvin Cook Rush - COMMON | Dapper", Base, #/10000
//       /nfl/edition/973  -> "JuJu Smith-Schuster Rush - COMMON | Dapper", #/10000
//       /nfl/edition/99999999 -> "Edition not found"
//     Both ids came from editions.external_id, so the value we paste is the
//     value dapper.market keys on. The not-found case is what rules out a
//     catch-all page that would have made any id look valid.
const DAPPER_MARKET_EDITION_SEG: Record<string, string> = {
  "laliga-golazos": "laliga",
  "nfl-all-day": "nfl",
}

// Two gates, not one. The seg map decides WHICH collections have an edition
// page at all; the numeric test decides whether THIS id can legally sit in an
// /edition/<id> path. A composite (Top Shot) or slug-form (UFC / Candy)
// external_id must never be pasted into that path, whatever the seg map grows
// to hold later.
export function dapperMarketEditionUrl(
  collectionId: string,
  editionExternalId: string | null | undefined
): string | null {
  const seg = DAPPER_MARKET_EDITION_SEG[collectionId]
  if (!seg || !editionExternalId) return null
  if (!/^[0-9]+$/.test(editionExternalId)) return null
  return `https://dapper.market/${seg}/edition/${editionExternalId}`
}

// dapper.market pack browse grid. Unlike moments (deep-linked by on-chain id),
// packs are NOT cleanly deep-linkable — dapper.market keys pack detail by an
// internal id we can't derive from distId, and the native TS /drop/<distId> page
// 404s for sold-out drops. The honest, buildable link is the league pack grid.
// NBA + NFL only — LaLiga Golazos has no packs on dapper.market.
const DAPPER_MARKET_PACK_SEG: Record<string, string> = {
  "nba-top-shot": "nba",
  "nfl-all-day": "nfl",
}

export function dapperMarketPacksBrowseUrl(collectionId: string): string | null {
  const seg = DAPPER_MARKET_PACK_SEG[collectionId]
  if (!seg) return null
  return `https://dapper.market/${seg}/search/packs?packSource=marketplace`
}

export function marketplaceWalletUrl(collectionId: string, address: string): string | null {
  const f = MARKETPLACE_WALLET_URL_TEMPLATES[collectionId]
  return f ? f(address) : null
}

// ── DB bridges ──────────────────────────────────────────────────────────────
// The frontend uses hyphen slugs ("nba-top-shot"); Postgres functions and
// `collections` rows use underscore slugs ("nba_top_shot", "ufc_strike").
// Centralise the mapping so routes and components don't drift.

export const SLUG_TO_DB_SLUG: Record<string, string> = {
  "nba-top-shot":      "nba_top_shot",
  "nfl-all-day":       "nfl_all_day",
  "laliga-golazos":    "laliga_golazos",
  "ufc":               "ufc_strike",
  "disney-pinnacle":   "disney_pinnacle",
  // Seeded but unpublished (chain-two prep) — wired so routes/components
  // can resolve the slug↔DB-slug↔UUID bridge before publish.
  "candy-mlb":         "candy_mlb",
  "panini-blockchain": "panini_blockchain",
}

export const DB_SLUG_TO_SLUG: Record<string, string> = Object.fromEntries(
  Object.entries(SLUG_TO_DB_SLUG).map(([a, b]) => [b, a])
)

export const COLLECTION_UUID_BY_SLUG: Record<string, string> = {
  "nba-top-shot":      "95f28a17-224a-4025-96ad-adf8a4c63bfd",
  "nfl-all-day":       "dee28451-5d62-409e-a1ad-a83f763ac070",
  "laliga-golazos":    "06248cc4-b85f-47cd-af67-1855d14acd75",
  "ufc":               "9b4824a8-736d-4a96-b450-8dcc0c46b023",
  "disney-pinnacle":   "7dd9dd11-e8b6-45c4-ac99-71331f959714",
  // Seeded but unpublished (chain-two prep).
  "candy-mlb":         "209ade70-32c5-4470-bc7c-4793d660f713",
  "panini-blockchain": "d1a0a7f5-609a-49f4-a1a7-4eaac55b020b",
}

export function toDbSlug(slug: string): string | null {
  return ownLookup(SLUG_TO_DB_SLUG, slug) ?? null
}

export function fromDbSlug(dbSlug: string): string | null {
  return ownLookup(DB_SLUG_TO_SLUG, dbSlug) ?? null
}

export function getCollectionUuid(slug: string): string | null {
  return ownLookup(COLLECTION_UUID_BY_SLUG, slug) ?? null
}

// ── Page labels + pitches ───────────────────────────────────────────────────

export const PAGE_LABELS: Record<CollectionPage, string> = {
  overview:            "Overview",
  // "Binder" (2026-09-28, Trevor): "collection" meant too many things — the
  // five published collections, the registry, a wallet's holdings. The page
  // that shows ONE wallet's holdings is a binder, in card-collecting terms.
  // The URL segment stays `/collection` (links, sitemap, SEO titles unchanged).
  collection:          "Binder",
  packs:               "Packs",
  "pack-sniper":       "Pack Sniper",
  "fast-break":        "Fast Break",
  "road-to-the-ring":  "Road to the Ring",
  sniper:              "Sniper",
  badges:              "Badges",
  sets:                "Sets",
  challenges:          "Challenges",
  "hot-floors":        "Hot Floors",
  market:              "Market",
  browse:              "Browse",
  play:                "Play",
  analytics:           "Analytics",
  teams:               "Teams",
  traits:              "Traits",
}

// One-line page pitches — rendered under tab hovers and in empty states.
export const PAGE_PITCHES: Record<CollectionPage, string> = {
  overview:            "Ecosystem snapshot, news, pipeline health",
  collection:          "Your binder — FMV, badges, acquisition history",
  market:              "Sort and filter every indexed listing across the collection",
  browse:              "Every collection the publisher has released, with covers, asks and sales",
  packs:               "Pack EV calculator — find drops where EV > retail",
  "pack-sniper":       "Sealed packs listed below their expected pull value",
  "fast-break":        "Build the optimal Fast Break lineup from your wallet",
  "road-to-the-ring":  "Lock ROI calculator + tier tracker + nightly pick recommendations",
  sniper:              "Real-time deals below FMV",
  badges:              "Top Shot Debut, Rookie Year, Championship, and more",
  sets:                "Completion tracking and bottleneck finder",
  challenges:          "Active Set/Crafting Challenges ranked by whether finishing is +EV",
  "hot-floors":        "Editions whose floor is being actively swept",
  play:                "Challenges, Fast Break, and Road to the Ring",
  analytics:           "Sortable ecosystem-wide intelligence",
  teams:               "Every team by rating, with its Streetball record",
  traits:              "Every look and rating, and how rare each one is",
}
