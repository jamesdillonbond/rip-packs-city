// lib/ia.ts — the information architecture registry (IA Phase 2, 2026-11-06).
//
// ONE taxonomy of features, grouped by the collector's JOB; the header
// (TopNav), the mobile bar (MobileNav) and the footer (SiteFooter) all render
// FROM it; the dashboard's one-line tools strip names four of its hubs by hand
// because the first-run tour anchors to one of them. No nav carries a hand-written link
// list any more — the standing rule: a hardcoded allowlist beside a registry
// goes stale silently (CLAUDE.md, testing-and-ci.md).
//
// Rules this file enforces by shape (docs/strategy/features/information-architecture-2026-11-06.md §3):
//   1. a feature ships with a home — a group here, or a dashboard tab;
//   2. collections are a SCOPE, never a destination of their own: no group
//      item is "Top Shot"; collection-scoped pages carry `{collection}` and
//      are resolved against the current / remembered collection at render;
//   3. `auth: true` items are shown to signed-in visitors only (anon would
//      302 to /login — the TopNav test checks every anon href is public).
//
// Nothing here creates a page. Every href below already exists.

import { getCollection, collectionHasPage, type CollectionPage } from "@/lib/collections"
import { GACHA_ONCHAIN_PUBLIC, SEALED_PUBLIC } from "@/lib/launch-flags"

export type IaGroupId = "market" | "packs" | "insights" | "collectors" | "trade" | "me"

export interface IaItem {
  label: string
  /** Absolute path; `{collection}` is replaced at render by `resolveHref`. */
  href: string
  /** Shown to signed-in visitors only. */
  auth?: boolean
  /** When the href is collection-scoped, the page it needs (for the fallback). */
  page?: CollectionPage
  /** One line for the footer / dropdown, optional. */
  hint?: string
}

export interface IaGroup {
  id: IaGroupId
  label: string
  /** What this group answers for the collector — the door's subtitle. */
  job: string
  /** Where the group's own link goes (its hub). */
  href: string
  page?: CollectionPage
  auth?: boolean
  items: IaItem[]
}

export const DEFAULT_COLLECTION = "nba-top-shot"

export const IA_GROUPS: readonly IaGroup[] = [
  {
    id: "market",
    label: "Market",
    job: "What is it worth, what should I buy",
    href: "/market",
    items: [
      { label: "Market", href: "/market", hint: "Floors, asks and sales across every collection" },
      { label: "Sniper", href: "/sniper", hint: "Listings below FMV, live" },
      { label: "Hot floors", href: "/{collection}/hot-floors", page: "hot-floors" },
      { label: "Offer spread", href: "/insights/offer-spread" },
      { label: "Underpriced serials", href: "/insights/underpriced-serials" },
      { label: "Serial premiums", href: "/insights/serial-premiums" },
      { label: "Top sales", href: "/insights/top-sales" },
      { label: "MFL Player prices", href: "/insights/mfl-player-prices", hint: "What rating, age and a fresh pull do to a price" },
      { label: "Big nights", href: "/insights/big-nights", hint: "Last night's best lines and their Moments" },
      { label: "Big weeks (NFL)", href: "/insights/allday-big-weeks", hint: "This week's best NFL lines and their Moments" },
      { label: "Road to the Super Bowl", href: "/insights/allday-playoff-race", hint: "NFL teams still alive, and their Moments" },
      { label: "Market pulse", href: "/insights/market-pulse" },
      { label: "Market cap", href: "/insights/market-cap" },
    ],
  },
  {
    id: "packs",
    label: "Packs",
    job: "Should I rip, and what did I pull",
    href: "/{collection}/packs",
    page: "packs",
    items: [
      { label: "Pack EV", href: "/{collection}/packs", page: "packs", hint: "Expected value per pack, by drop" },
      { label: "Drops this week", href: "/insights/drops", hint: "Every pack drop open now or starting this week" },
      { label: "Pinnacle set locks", href: "/insights/pinnacle-set-locks", hint: "Which sets earn a draw entry, and what they cost" },
      { label: "Pack drops", href: "/insights/pack-drops" },
      { label: "Pulls", href: "/insights/pulls", hint: "The week's best rips, ranked against every rip of the pack" },
      { label: "Pack reality", href: "/insights/pack-reality" },
      { label: "Top Shot pack market", href: "/insights/topshot-pack-market" },
      { label: "All Day pack market", href: "/insights/allday-pack-market" },
      // STAGED: rides GACHA_ONCHAIN_PUBLIC (lib/launch-flags.ts), like the hub card and sitemap slug.
      ...(GACHA_ONCHAIN_PUBLIC ? [{ label: "Courtyard pull returns", href: "/insights/gacha", hint: "Public on-chain records: what pulls paid and got back" }] : []),
      // Rides SEALED_PUBLIC (lib/launch-flags.ts), like the /insights hub card and the llms.txt line.
      ...(SEALED_PUBLIC ? [{ label: "Sealed vs MSRP", href: "/sealed", hint: "Booster boxes and ETBs: market price against the launch price" }] : []),
      { label: "My pack history", href: "/dashboard/packs", auth: true },
    ],
  },
  {
    id: "insights",
    label: "Insights",
    job: "What the marketplaces won't tell you",
    href: "/insights",
    items: [
      { label: "All insights", href: "/insights" },
      { label: "Squeeze board", href: "/insights/squeeze" },
      { label: "Below FMV", href: "/insights/deals" },
      { label: "Rookie index", href: "/insights/rookies" },
      { label: "First-mint trophies", href: "/insights/first-mint" },
      { label: "Set completers", href: "/insights/set-completers" },
      { label: "Autographs", href: "/insights/autographs" },
      { label: "Parallel premiums", href: "/insights/parallel-premiums" },
      { label: "The RPC Index", href: "/insights/market" },
      { label: "Analytics", href: "/analytics" },
      { label: "Blog", href: "/blog" },
    ],
  },
  {
    id: "collectors",
    label: "Collectors",
    job: "People, teams, players, challenges",
    href: "/teams",
    items: [
      // (There is no /players index page — players are reached by search and
      // from every team / edition page; the hub is Teams.)
      { label: "Teams", href: "/teams", hint: "Franchise hubs across every collection" },
      // 2026-11-26: the coverage map — one tile per league / brand, listing every collection that has it.
      { label: "Leagues and brands", href: "/leagues", hint: "Everything RPC covers, and where it lives" },
      { label: "Candy collections", href: "/candy-mlb/browse", hint: "MLB ICONs, DC comics and every other Candy set" },
      { label: "My teams", href: "/my-teams", auth: true },
      { label: "Blazers Legends: 3J challenge", href: "/trophy-challenges/blazers-legends-3j" },
      { label: "Special-serial owners", href: "/special-serial-owners", auth: true },
      { label: "Fast Break optimizer", href: "/nba-top-shot/fast-break", auth: true },
    ],
  },
  {
    id: "trade",
    label: "Trade",
    job: "Swap, post, trade in",
    // The browse page is public; the room itself is signed-in.
    href: "/trades/block",
    items: [
      { label: "Trade Block", href: "/trades/block", hint: "What collectors would move" },
      { label: "Compare collections", href: "/trades/compare", hint: "What two collectors could swap" },
      { label: "Trade room", href: "/trades", auth: true, hint: "Two wallets, one signed swap, no custody" },
      { label: "Top Shot This trade-in", href: "/insights/trade-in" },
      { label: "Trade-in auction values", href: "/insights/trade-in-auctions", hint: "Bid value per dollar, your Moments' bid" },
      { label: "What a Trade Ticket buys", href: "/insights/topshot-rewards-store", hint: "Top Shot rewards store prices, and what they are worth" },
      { label: "Trade in or sell?", href: "/insights/trade-in-or-sell", hint: "Which of your Moments count for more traded in" },
    ],
  },
  {
    id: "me",
    label: "Me",
    job: "My collection",
    href: "/dashboard",
    auth: true,
    items: [
      { label: "Dashboard", href: "/dashboard", auth: true },
      { label: "Trophy cases", href: "/dashboard?tab=trophy", auth: true },
      { label: "Alerts", href: "/alerts", auth: true },
      { label: "Email settings", href: "/dashboard/notifications", auth: true },
      { label: "Edit profile", href: "/profile/edit", auth: true },
      { label: "Help", href: "/help" },
    ],
  },
]

/**
 * The groups the mobile bar shows beside HOME (and before MY BINDER), in header
 * order. Trade is NOT here on purpose: it has no public hub a phone visitor needs
 * in the bar. (11-07: it used to be listed and every consumer filtered it back
 * out — a registry value nothing rendered.)
 */
export const MOBILE_GROUP_IDS: readonly IaGroupId[] = ["market", "packs", "insights"]

/**
 * A page a collection keeps at another address (2026-12-24). MFL's Packs are a section of its Market, so the menu's
 * and the phone bar's Packs must open that, not read as "MFL has no packs page".
 */
const COLLECTION_PAGE_ADDRESS: Partial<Record<string, Partial<Record<CollectionPage, string>>>> = {
  mfl: { packs: "/mfl/market?view=packs" },
}

export function collectionPageAddress(collectionId: string | null | undefined, page: CollectionPage | undefined): string | null {
  return (collectionId && page && COLLECTION_PAGE_ADDRESS[collectionId]?.[page]) || null
}

/**
 * Resolve a registry href for a collection. A `{collection}` href lands on the
 * current collection when it has that page, else on the default collection —
 * never on a page that would soft-404 (the MobileNav "inert tab" rule is the
 * other half of this: a tab for a page the collection lacks is disabled, not
 * substituted; a global menu has no inert state, so it falls back instead).
 */
export function resolveHref(href: string, collectionId: string | null | undefined, page?: CollectionPage): string {
  if (!href.includes("{collection}")) return href
  const kept = collectionPageAddress(collectionId, page)
  if (kept) return kept
  const wanted = collectionId && getCollection(collectionId) ? collectionId : DEFAULT_COLLECTION
  const ok = page ? collectionHasPage(wanted, page) : true
  return href.replace("{collection}", ok ? wanted : DEFAULT_COLLECTION)
}

export function iaGroup(id: IaGroupId): IaGroup {
  const g = IA_GROUPS.find((x) => x.id === id)
  if (!g) throw new Error(`unknown IA group ${id}`)
  return g
}

/** Items a visitor may see: anon loses every `auth` item (and auth-only groups). */
export function visibleItems(group: IaGroup, signedIn: boolean): IaItem[] {
  return group.items.filter((i) => signedIn || !i.auth)
}

export function visibleGroups(signedIn: boolean): IaGroup[] {
  return IA_GROUPS.filter((g) => signedIn || !g.auth)
}

/** Collection pages owned by a group even when no menu item names that page. */
const COLLECTION_PAGE_GROUP: Record<string, IaGroupId> = {
  market: "market",
  sniper: "market",
  "hot-floors": "market",
  packs: "packs",
  "pack-sniper": "packs",
}

/**
 * Public boards that belong to a group but are not one of its menu items — the
 * insights hub files their cards by `groupForPath`. Until 2026-11-07
 * `/insights/pack-sniper` reached Packs only through the template bug below
 * (any first segment matched `{collection}`), while its sibling
 * `/insights/allday-pack-reality` fell to Insights although the Top Shot
 * `/insights/pack-reality` IS a Packs item. Named here, on purpose.
 */
const BOARD_PATH_GROUP: Record<string, IaGroupId> = {
  "/insights/allday-pack-reality": "packs",
}

/** The group whose hub or items own this path (first match in header order). */
export function groupForPath(pathname: string): IaGroupId | null {
  const p = pathname.split("?")[0]
  const seg = p.split("/").filter(Boolean)
  if (seg.length === 2 && getCollection(seg[0]) && COLLECTION_PAGE_GROUP[seg[1]]) return COLLECTION_PAGE_GROUP[seg[1]]
  // An EXACT item match in any group wins over a hub-prefix match in an earlier
  // one — /insights/trade-in is Trade's board, not merely "under /insights".
  for (const g of IA_GROUPS) {
    if (g.items.some((i) => i.href.split("?")[0] === p && !i.href.includes("{collection}"))) return g.id
  }
  if (BOARD_PATH_GROUP[p]) return BOARD_PATH_GROUP[p]
  // Every challenge board is a Collectors page; the menu links only the current one (12-12: 3J replaced Dame Time).
  if (p.startsWith("/trophy-challenges/")) return "collectors"
  for (const g of IA_GROUPS) {
    const hrefs = [g.href, ...g.items.map((i) => i.href)].map((h) => h.split("?")[0])
    for (const h of hrefs) {
      if (h.includes("{collection}")) {
        const tail = h.slice(h.indexOf("{collection}") + "{collection}".length) // e.g. /packs
        // ⚠ Only when the first segment IS a collection: /analytics/packs,
        // /blog/packs and /teams/packs all matched "/{collection}/packs" and lit
        // Packs (2026-11-07 review).
        const m = p.match(/^\/([^/]+)(\/.*)?$/)
        if (m && getCollection(m[1]) && (m[2] ?? "") === tail) return g.id
      } else if (p === h || p.startsWith(h + "/")) {
        return g.id
      }
    }
  }
  return null
}
