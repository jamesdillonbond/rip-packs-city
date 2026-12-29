"use client"

// Phase 4 — Market page (client body; the server shell is page.tsx).
//
// Split out of page.tsx so the component coverage gate measures it — a
// `page.tsx` matches neither gate's include, so the filter/sort/pagination
// state machine and the listing renderers were unmeasured by construction.
//
// Sortable / filterable browser of every listing in the active collection.
// Distinct from /sniper (deal-focused) and /collection (wallet-focused).
//
// Phase 4 changes:
//   - Default view is now "table" (the grid card view is still toggleable)
//   - Series column added between Tier and Set
//   - Edition Owned/Locked column ("3 / 2") for signed-in users
//   - Badges render as inline images via <BadgeIcon>
//   - New filters: Set / Series / Player typeahead / Owned-or-not / Team /
//     Tier / Specific Badges / Special Serials, all URL-persisted

import PaniniScopeBar, { usePaniniScope } from "@/components/collection/PaniniScopeBar"
import { cleanProductSlug } from "@/lib/panini/catalogue"
import { PaniniProductStrip } from "@/components/panini/PaniniProductScope"
import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react"
import Link from "next/link"
import { useRouter, useSearchParams } from "next/navigation"
import { useCollectionContext } from "@/lib/hooks/useCollectionContext"
import { getOwnerKeyForChain, ownerKeyMatchesChain } from "@/lib/owner-key"
import { useOwnFlowWallet } from "@/lib/hooks/useOwnFlowWallet"
import { slugifyName } from "@/lib/entity-labels"
import { seriesDisplay } from "@/lib/series-label"
import { momentSubjectHref, pinnacleRenderHref, editionRouteHref, momentSubjectName, setEntityHref } from "@/lib/entity-href"
import { getEntityLabels } from "@/lib/entity-labels"
import { COLLECTION_TIERS } from "@/lib/collection-tiers"
import { PINNACLE_VARIANTS } from "@/lib/pinnacle/variants"
import { PINNACLE_VARIANT_COLORS } from "@/lib/pinnacle/pinnacleTypes"
import { useMarketFilterOptions } from "@/lib/hooks/useMarketFilterOptions"
import type { MarketFacets } from "@/lib/market/facets"
import { parseList, fmtDiscount, resolveListingUrl, fmtUsd, TIER_COLORS, tierColor, ownLockLabel } from "@/lib/market-format"
import { filterListingsByOwned, countActiveFilters } from "@/lib/market/filters"
import { useNarrowViewport } from "@/lib/hooks/use-narrow-viewport"
import BadgeIcon from "@/components/BadgeIcon"
import MultiSelect from "@/components/filters/MultiSelect"
import Autocomplete from "@/components/filters/Autocomplete"
import PlayerResolvedNote from "@/components/filters/PlayerResolvedNote"
import ActiveFilterPills from "@/components/filters/ActiveFilterPills"
import { accentOnlyMatches } from "@/lib/market/player-match"
import { trackOutboundClick } from "@/lib/track-click"
import { collectionHasPage, dapperMarketMomentUrl, getCollection, getCollectionUuid, collectionHasLocking, collectionHasBadges } from "@/lib/collections"
import IpfsImg from "@/components/media/IpfsImg"
import { resizedThumb } from "@/lib/pack-lifecycle-format"
import { paniniSubjectIsPlayer } from "@/lib/panini/subjects"
import { fmvBasis } from "@/lib/fmv-basis"
import { askAgeStamp } from "@/lib/market/ask-freshness"
import { PackSubNav, subSectionFromParams } from "@/components/collection/PackSubNav"
import PackMarketView from "@/components/packs/PackMarketView"
import PaniniCoverageNote from "@/components/collection/PaniniCoverageNote"
import type { PaniniCoverage } from "@/lib/panini/coverage"
import { getCollectionByUrlSlug, isPinnacleUrlSlug } from "@/lib/collection-slug"
import { accentText, labelOn, accentFill } from "@/lib/accent-text"
import { saysUnknownProduct, UnknownProductCard } from "./unknown-product"

// ── Ask age ─────────────────────────────────────────────────────────────────
//
// ⛔ 2026-09-19 — THE MARKET TAB RENDERED EVERY ASK UNQUALIFIED, on every
// collection. `cachedAt` was already in the `Listing` type and already emitted
// by all four arms of /api/market (Pinnacle `floor_ask_updated_at`, All Day
// `last_listed_at`, Candy `last_seen_at`, legacy `listed_at`) — the only two
// mentions of it in this file were the type declaration and the mapper. So a
// 55-day-old ask and one seen four minutes ago printed identically, with
// nothing on the page saying which.
//
// ⭐ This is the same defect the EDITION page fixed on 2026-08-29, and the
// tell is structural: on this very row the FMV cell already carries a
// provenance sub-line (`fmvBasis`) while the ask cell beside it carried none.
// Same row, same object — one side qualified, the other not.
//
// 🚨 IT MATTERS MOST ON CANDY, where it is not a nicety. Candy deactivation is
// EVIDENCE-BASED, never absence-based (an absence-based sweep destroyed 419
// standing asks on 2026-07-27), and Magic Eden listings carry no expiry —
// measured 2026-09-19: `expiry IS NULL` on 217 of 217. So a listing whose
// ending event fell outside the bounded activities walk stays active forever:
// **217 of 1,997 active Candy listings (10.9%) unseen for 7+ days, 216 of them
// 30+ days, the oldest 55 days, $46,385 of ask value.** ⛔ The fix for that is
// NOT to deactivate on absence — that is the refuted approach — it is to say
// how old the number is.
//
// ⚠ PROVENANCE GATE, not defensiveness: the stamp renders only when there IS an
// ask for it to describe. Stamping a missing ask with a real-looking age is a
// claim the reader cannot falsify, which is strictly worse than silence —
// `lib/market/ask-freshness.ts` carries the long form of that argument.
// 2026-09-24: get_topshot_sniper_deals returns `e.series::text` — the raw
// on-chain number — so the Top Shot market table read "SERIES 2 / 5 / 6 / 8"
// while every other page says "Series 2 / Series 4 / Series 2023-24 /
// Series 2025-26". The VALUE stays raw (the RPC filters on `e.series::text =
// ANY(p_series)`); only what the reader sees is mapped. Other collections'
// series names are already labels and pass through.
// 2026-11-24: NFL All Day's market feed ALSO sends the bare on-chain number (153 of
// 200 live rows read "7"), so its cards said "· 7". It decodes through its contract's
// own names now ("2024 Season"); an unmapped number or a phrase still passes through.
export function marketSeriesLabel(raw: string, collectionId: string): string {
  if (collectionId !== "nba-top-shot" && collectionId !== "nfl-all-day") return raw
  const n = Number(raw)
  return Number.isInteger(n) && /^\d+$/.test(raw.trim()) ? seriesDisplay(n, collectionId) : raw
}

function AskAge({ cachedAt, askPrice, collectionSlug }: {
  cachedAt: string | null
  askPrice: number | null
  collectionSlug: string | null | undefined
}) {
  const stamp = askAgeStamp(cachedAt, askPrice, collectionSlug)
  if (!stamp) return null
  return (
    <div
      className="rpc-mono"
      title={stamp.title}
      style={{
        fontSize: 9,
        letterSpacing: "0.04em",
        color: stamp.stale ? "var(--rpc-warning-text)" : "var(--rpc-text-muted)",
        fontWeight: stamp.stale ? 700 : 400,
        whiteSpace: "nowrap",
      }}
    >
      {stamp.label}
    </div>
  )
}

type Listing = {
  id: string
  flowId: string | null
  momentId: string | null
  playerName: string | null
  /** The item's own name when it has no player (a Candy comic or ticket). */
  itemName?: string | null
  teamName: string | null
  setName: string | null
  seriesName: string | null
  tier: string | null
  parallel: string | null
  serialNumber: number | null
  circulationCount: number | null
  listedCount: number | null
  askPrice: number | null
  fmv: number | null
  discount: number | null
  lowConfidenceFmv?: boolean | null
  confidence: string | null
  /** #215: the ASK_ONLY price is capped at the edition's sales. null = not checked. */
  fmvCapped?: boolean | "comparables" | "offers" | null
  source: string | null
  buyUrl: string | null
  thumbnailUrl: string | null
  badgeSlugs: string[]
  editionKey: string | null
  isSpecialSerial: boolean
  listingResourceId: string | null
  storefrontAddress: string | null
  isLocked: boolean | null
  listedAt: string | null
  cachedAt: string | null
  collectionId: string
}

type MarketResponse = {
  listings: Listing[]
  // totalIsExact=false: `total` counts only the rows the route's window could
  // see (e.g. Panini's 500-row window over a 4,650-row board), so it is a FLOOR.
  pagination: { total: number; page: number; limit: number; hasMore: boolean; totalIsExact?: boolean }
  clamp: { applied: boolean; ceilings: Record<string, number> }
  diagnostics: { rawCount: number; postClampCount: number; postFilterCount: number }
  // Panini only (published 2026-09-25): the listing-gated coverage disclosure.
  coverage?: PaniniCoverage | null
  coverage_failed?: boolean
  /** Panini only: the one product the list was narrowed to (?product=). */
  product?: { slug: string; name: string }
  // Options present across the route's whole fetched window (lib/market/facets.ts).
  facets?: MarketFacets
  // #207: the Player search matched nothing as typed and the route retried it
  // with the one catalog name it matches accent-blind. The page MUST say so.
  playerResolved?: { from: string; to: string }
  // true = /api/market applied Owned / Not owned over the whole market (Top Shot,
  // All Day); the page must not re-filter its own 50 rows.
  ownedApplied?: boolean
}

// ⛔ A collection with NO entity pages (Panini: no /edition, /player or /set
// routes — lib/collection-slug.ts has no record for it) must not render those
// links: each one would be a 404. Its rows link OUT to the listing instead.
function hasEntityPages(collectionUrlSlug: string): boolean {
  return getCollectionByUrlSlug(collectionUrlSlug) != null
}

// Mirrors /api/ready's per_collection rows. `sales_24h` is nullable on
// purpose: the route emits null rather than a fabricated 0 when the count is
// missing (deep-audit R44). `fmv_coverage_pct` was dropped from the route —
// it was never measured there and nothing read it.
type HealthPerCollection = {
  slug: string
  name: string
  /** ⚠ Bounded probe: exact when <= 10, NULL above. Not a volume figure. */
  sales_24h: number | null
  /** The thin-volume answer itself. null = unknown, and unknown is not thin. */
  thin_volume: boolean | null
  last_sale_at: string | null
}

type SortKey =
  | "recent"
  | "price_asc" | "price_desc"
  | "discount_asc" | "discount_desc"
  | "fmv_asc" | "fmv_desc"

type OwnedFilter = "all" | "owned" | "not_owned"

const SORT_LABELS: Record<SortKey, string> = {
  recent:         "Recently listed",
  price_asc:      "Price ↑",
  price_desc:     "Price ↓",
  discount_desc:  "Discount ↓",
  discount_asc:   "Discount ↑",
  fmv_asc:        "FMV ↑",
  fmv_desc:       "FMV ↓",
}

// The page's default sort; Reset returns here.
const DEFAULT_SORT: SortKey = "price_asc"

// ⛔ No "Recently listed" on Top Shot (2026-09-26, #146 (1)). Top Shot's market
// source is edition-grain `badge_editions`, whose only timestamp is a REFRESH
// stamp: the 500 "most recent" editions measured fell in ONE 4-minute refresh
// tick. There is no listing time to sort by, so the option could only ever
// show an arbitrary refresh batch under a label that promised recency — and
// "Recently repriced" would be just as false. Dropped rather than relabelled.
// ⛔ Disney Pinnacle too (2026-09-28): its market rows are pinnacle_catalog
// floors, whose `floor_ask_updated_at` is the marketplace SWEEP's stamp — all
// 2,413 listed pins carried ONE identical timestamp (measured).
const NO_LISTING_TIME = new Set(["nba-top-shot", "disney-pinnacle"])
export function sortKeysFor(collectionId: string | null | undefined): SortKey[] {
  const keys = Object.keys(SORT_LABELS) as SortKey[]
  return collectionId != null && NO_LISTING_TIME.has(collectionId) ? keys.filter((k) => k !== "recent") : keys
}

// TIER_COLORS extracted to @/lib/market-format (imported above).

// COLLECTION_TIERS moved to @/lib/collection-tiers (imported above) so the Market
// filter and the Sniper tier chips read ONE list. The local copy had drifted from
// the DB: it omitted UNCOMMON for NFL All Day (630 editions unreachable through the
// filter) and carried a dead FANDOM chip for LaLiga Golazos (0 rows).

// fmtUsd extracted to @/lib/market-format (imported above).

// fmtDiscount extracted to @/lib/market-format (imported below).

// parseList extracted to @/lib/market-format (imported below).

// Resolve the outbound marketplace URL for a listing. Flowty links are dead,
// so prefer a live native link: the listing's own buyUrl when it isn't a
// Flowty URL, otherwise the collection's native moment page.
// Log an outbound "View Listing" / "Dapper" click to outbound_clicks.
// Fire-and-forget. `collection` is the board's registry id (the match key the
// click-attribution job pairs with momentId — a moment id is unique only
// within a collection); `href` is the URL ACTUALLY opened.
//
// destination: the Dapper link is "dapper_market_listing" (it was logged as
// "topshot_listing" before, on every collection); the native link is the
// listing's own marketplace URL ("<collection>_listing") when one was used,
// else the collection's native moment page.
function trackListingClick(
  listing: Listing,
  href: string,
  collection: string,
  kind: "listing" | "dapper",
) {
  const isNativeMarketplace = !!listing.buyUrl?.trim() && !listing.buyUrl.includes("flowty.io")
  trackOutboundClick({
    surface: "market",
    collection,
    linkKind: kind,
    destination:
      kind === "dapper"
        ? "dapper_market_listing"
        : isNativeMarketplace
          ? `${collection}_listing`
          : "native_moment_page",
    editionKey: listing.editionKey,
    // The ON-CHAIN id (what `sales.nft_id` holds), not listing.momentId —
    // cached_listings.moment_id is an edition-grain key on several arms. Null
    // at edition grain, where the attribution job falls back to editionKey.
    momentId: listing.flowId ?? null,
    playerName: listing.playerName,
    setName: listing.setName,
    tier: listing.tier,
    serial: listing.serialNumber,
    askPrice: listing.askPrice,
    fmv: listing.fmv,
    discount: listing.discount,
    buyUrl: href,
  })
}

// resolveListingUrl extracted to @/lib/market-format (imported below).

// Second-marketplace (dapper.market) link rendered alongside the native one.
// listing.flowId is the on-chain moment id for per-moment listings (AllDay /
// Golazos); it's null on TS edition-level browse rows, so no link renders
// there. The builder also returns null for non-dapper collections (Pinnacle /
// UFC), so callers can render unconditionally and the link self-hides.
function resolveDapperListingUrl(
  listing: Listing,
  collectionUrlSlug: string,
): string | null {
  return dapperMarketMomentUrl(collectionUrlSlug, listing.flowId)
}

function MarketInner() {
  const router = useRouter()
  const searchParams = useSearchParams()
  const { collection, collectionId, supabaseCollectionId, accent, momentUrl } = useCollectionContext()

  // Resilient collection UUID. `supabaseCollectionId` has NO fallback in
  // buildContext (it's `collection?.supabaseCollectionId ?? null`) while
  // `collectionId` DOES fall back to the first published collection — so during
  // the logged-in first-commit window (extra auth/profile/wallet fetches race
  // useParams() resolution) there is a moment where collectionId is set but
  // supabaseCollectionId is null. The old fetch effect hard-gated on
  // supabaseCollectionId, so it committed the filter UI but never issued
  // /api/market (no error, just a stranded skeleton). Deriving the UUID from
  // the already-fallback-resolved collectionId (always a valid published slug →
  // always a non-null UUID) means the fetch can never be gated off. Anon loads
  // resolved params synchronously and never hit the window, which is why only
  // logged-in loads stuck. Corrects the handoff's supabaseCollectionId premise.
  const resolvedCollectionUuid = supabaseCollectionId ?? getCollectionUuid(collectionId)

  // ── View state (table / grid) — table is the Phase 4 default ──────────
  // 2026-12-25 (phone design pass): at phone width the table's Floor Ask and FMV columns are off
  // the right edge, so the first screen of a market showed no price. A phone with no choice made
  // gets the grid, whose cards carry the price; a desktop keeps the table. `viewChoice` is what
  // the visitor (or the link they followed) picked; null = no pick, so the width decides.
  const [viewChoice, setView] = useState<"grid" | "table" | null>(() => {
    const v = searchParams.get("view")
    return v === "grid" || v === "table" ? v : null
  })
  const phoneWidth = useNarrowViewport()
  const view: "grid" | "table" = viewChoice ?? (phoneWidth ? "grid" : "table")

  // ── Filters — initialized from URL so deep-linking works ─────────────
  const [tiersSel, setTiersSel] = useState<string[]>(() => parseList(searchParams.get("tier")))
  const [setsSel, setSetsSel] = useState<string[]>(() => parseList(searchParams.get("set")))
  const [seriesSel, setSeriesSel] = useState<string[]>(() => parseList(searchParams.get("series")))
  const [teamsSel, setTeamsSel] = useState<string[]>(() => parseList(searchParams.get("team")))
  const [badgesSel, setBadgesSel] = useState<string[]>(() => parseList(searchParams.get("badges")))
  const [minPrice, setMinPrice] = useState<string>(searchParams.get("minPrice") ?? "")
  const [maxPrice, setMaxPrice] = useState<string>(searchParams.get("maxPrice") ?? "")
  const [minDiscount, setMinDiscount] = useState<string>(searchParams.get("minDiscount") ?? "")
  const [playerQuery, setPlayerQuery] = useState<string>(searchParams.get("player") ?? "")
  const [ownedFilter, setOwnedFilter] = useState<OwnedFilter>(() => {
    const v = searchParams.get("owned")
    return v === "owned" || v === "not_owned" ? v : "all"
  })
  const [sort, setSort] = useState<SortKey>(() => {
    // Market defaults to cheapest-first (Trevor, 2026-07-18): Market is the browse
    // surface (lowest ask up top), while the Sniper tab owns the recently-listed
    // deal-flow default. (The old "recent" default was also misleading on TopShot —
    // its sniper RPC ignored the recency sort and silently ranked by discount.)
    const v = (searchParams.get("sort") as SortKey) ?? DEFAULT_SORT
    return (Object.keys(SORT_LABELS) as SortKey[]).includes(v) ? v : DEFAULT_SORT
  })
  // Derived, never written back: `collectionId` can briefly read the fallback
  // collection before params resolve, so a sort this collection does not offer
  // is DISPLAYED and FETCHED as the default without destroying the chosen value.
  const sortKeys = sortKeysFor(collectionId)
  const effectiveSort: SortKey = sortKeys.includes(sort) ? sort : DEFAULT_SORT
  const [page, setPage] = useState<number>(() => {
    const v = parseInt(searchParams.get("page") ?? "1", 10)
    return Number.isFinite(v) && v > 0 ? v : 1
  })

  // Debounced player query so we don't hammer the API on every keystroke.
  const [debouncedPlayer, setDebouncedPlayer] = useState(playerQuery)
  useEffect(() => {
    const h = setTimeout(() => setDebouncedPlayer(playerQuery.trim()), 350)
    return () => clearTimeout(h)
  }, [playerQuery])

  // Any time an active filter CHANGES, snap back to page 1.
  //
  // ⚠ Skip the first run. A `useEffect` fires on mount as well as on change, so
  // without this guard the reset discarded the `?page=` deep link on every
  // load: `useState` read page 3 out of the URL, the effect immediately set it
  // back to 1, and the URL-sync effect below then REWROTE the address without
  // the param — so a shared link silently lost its page and nothing on screen
  // said so. This page advertises deep-linking as a feature ("Push filter/sort/
  // page state into the URL so deep-links work"), which is precisely why the
  // param has to survive the mount.
  const filtersMountedRef = useRef(false)
  useEffect(() => {
    if (!filtersMountedRef.current) { filtersMountedRef.current = true; return }
    setPage(1)
  }, [
    tiersSel.join(","), setsSel.join(","), seriesSel.join(","), teamsSel.join(","), badgesSel.join(","),
    minPrice, maxPrice, minDiscount, debouncedPlayer, ownedFilter, effectiveSort,
  ])

  // ── Owner key + edition counts (powers Owned filter + Owned/Locked col) ──
  const [deviceOwnerKey, setOwnerKey] = useState<string | null>(null)
  const [editionStats, setEditionStats] = useState<Map<string, { owned: number; locked: number }>>(new Map())
  // ⛔ 2026-09-19 — BOTH LINES BELOW WERE FLOW-SHAPED, AND THE SECOND ONE IS WHY
  // A FIX THAT SHIPPED EARLIER TODAY WAS INERT. `/api/wallet/edition-counts` was
  // repaired to read a base58 wallet (verified live: editionCount 0 → 5 for a
  // real Candy wallet), but this effect never CALLED it for one — the
  // `startsWith("0x")` gate returned first, so Candy's Owned/Locked column and
  // Owned filter were empty no matter what the reader had searched. Fixing a
  // route does not fix the surface until its caller can reach it.
  //
  // ⚠ The key is read from the collection's OWN chain slot, not the single
  // global `rpc_owner_key` — see lib/owner-key.ts for why one slot cannot hold
  // two chains. `ownerKeyMatchesChain` then refuses to send a Cadence address to
  // a Solana collection's counts (or the reverse), which is what keeps this from
  // becoming a cross-chain query that returns an honest-looking zero. ⚠ Its
  // Cadence arm stays the loose `startsWith("0x")` this line already used, so
  // no Flow collector loses counts to a stricter shape test.
  const ownerKeyChain = getCollection(collectionId)?.dbChain
  // 2026-09-28: the device key is written only by a search on THIS device, so a
  // signed-in reader on a new device got no Owned column. Their profile's Flow
  // wallet is the fallback — on a Flow collection only (it holds nothing elsewhere).
  const own = useOwnFlowWallet()
  const ownerKey = deviceOwnerKey || (ownerKeyChain === "flow" ? own.wallet : null)
  const ownedWallet = ownerKey && ownerKeyMatchesChain(ownerKey, ownerKeyChain) ? ownerKey : null
  useEffect(() => {
    setOwnerKey(getOwnerKeyForChain(ownerKeyChain))
  }, [ownerKeyChain])
  useEffect(() => {
    if (!ownerKey || !collectionId || !ownerKeyMatchesChain(ownerKey, ownerKeyChain)) return
    let cancelled = false
    fetch(`/api/wallet/edition-counts?wallet=${encodeURIComponent(ownerKey)}&collection=${encodeURIComponent(collectionId)}`, {
      cache: "no-store",
      signal: AbortSignal.timeout(15000),
    })
      .then(r => r.ok ? r.json() : null)
      .then((j: { editions?: Record<string, { owned: number; locked: number }> } | null) => {
        if (cancelled || !j) return
        const next = new Map<string, { owned: number; locked: number }>()
        for (const [k, v] of Object.entries(j.editions ?? {})) {
          next.set(k, { owned: Number(v.owned) || 0, locked: Number(v.locked) || 0 })
        }
        setEditionStats(next)
      })
      .catch(() => { /* silent */ })
    return () => { cancelled = true }
  }, [ownerKey, collectionId, ownerKeyChain])

  // ── Data ─────────────────────────────────────────────────────────────
  const [data, setData] = useState<MarketResponse | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  // 2026-12-25: the address named a Panini product RPC has no row for. An answer, not a failed read.
  const [unknownProduct, setUnknownProduct] = useState(false)

  // 2026-11-26: Panini's league / brand scope (shared with its other tabs). Called BEFORE the URL-writing
  // effect below so the `?property=` a visitor arrived with is read before that effect rewrites the query.
  // 2026-11-26: Candy has the same bar (its own index and remembered choice; the API filters on the server).
  const scopeSource = collectionId === "candy-mlb" ? "candy" : "panini"
  const hasScope = collectionId === "panini-blockchain" || collectionId === "candy-mlb"
  const paniniScope = usePaniniScope(hasScope, scopeSource)
  // 2026-12-24: one Panini product (?product=<slug>, linked from its page). Read from the address, never
  // remembered, and narrower than the league, so the league is not sent beside it.
  const productSlug = collectionId === "panini-blockchain" ? cleanProductSlug(searchParams.get("product")) : ""
  const paniniProperty = !productSlug && hasScope && paniniScope.index ? paniniScope.slug : ""
  // A changed scope is a new list: back to page 1. Not on mount, and not when the index merely finishes
  // loading for a scope the visitor arrived with (that would discard a deep-linked ?page=).
  const lastPaniniScope = useRef<string | null>(null)
  useEffect(() => {
    const now = `${productSlug}|${paniniScope.slug}`
    if (lastPaniniScope.current !== null && lastPaniniScope.current !== now) setPage(1)
    lastPaniniScope.current = now
  }, [paniniScope.slug, productSlug])

  const fetchKey = useMemo(() => {
    const params = new URLSearchParams()
    if (resolvedCollectionUuid) params.set("collectionId", resolvedCollectionUuid)
    if (productSlug) params.set("product", productSlug)
    if (paniniProperty) params.set("property", paniniProperty)
    if (tiersSel.length > 0) params.set("tier", tiersSel.join(","))
    if (setsSel.length > 0) params.set("set", setsSel.join(","))
    if (seriesSel.length > 0) params.set("series", seriesSel.join(","))
    if (teamsSel.length > 0) params.set("team", teamsSel.join(","))
    if (badgesSel.length > 0) params.set("badges", badgesSel.join(","))
    if (minPrice) params.set("minPrice", minPrice)
    if (maxPrice) params.set("maxPrice", maxPrice)
    if (minDiscount) params.set("minDiscount", minDiscount)
    if (debouncedPlayer) params.set("player", debouncedPlayer)
    // Owned / Not owned goes to the server, which checks the wallet's moments over
    // the whole market (Top Shot, All Day) instead of the 50 rows on this page.
    if (ownedFilter !== "all" && ownedWallet) {
      params.set("owned", ownedFilter)
      params.set("wallet", ownedWallet)
    }
    params.set("sort", effectiveSort)
    params.set("page", String(page))
    params.set("limit", "50")
    return params.toString()
  }, [resolvedCollectionUuid, productSlug, paniniProperty, tiersSel, setsSel, seriesSel, teamsSel, badgesSel, minPrice, maxPrice, minDiscount, debouncedPlayer, ownedFilter, ownedWallet, effectiveSort, page])

  useEffect(() => {
    if (!resolvedCollectionUuid) { setLoading(false); return }
    let cancelled = false
    setLoading(true)
    setError(null)
    // The /api/market response is public + non-user-specific (owned filtering
    // is applied client-side below) and already carries s-maxage=30,SWR=60, so
    // let the CDN serve repeat/cross-user loads instead of forcing every load to
    // the cold origin. `no-store` here defeated that edge cache — the dominant
    // cause of the "5-8s to first data" on the common (default-filter) view.
    fetchMarketOnceRetried(`/api/market?${fetchKey}`, () => cancelled)
      .then(async (r): Promise<MarketResponse | null> => {
        if (r.ok) return r.json()
        // null = the route's "unknown product" answer (./unknown-product.tsx); every other status is a failed read.
        if (await saysUnknownProduct(r)) return null
        return Promise.reject(new Error(`HTTP ${r.status}`))
      })
      .then((j) => {
        if (cancelled) return
        setUnknownProduct(j === null)
        // null also drops the rows of the product shown before. Nothing on screen reads them in this state
        // (the card replaces the list and the strip is hidden; both tested), so this is a second guard only.
        setData(j)
      })
      .catch((e) => { if (!cancelled) setError(e instanceof Error ? e.message : String(e)) })
      .finally(() => { if (!cancelled) setLoading(false) })
    return () => { cancelled = true }
  }, [fetchKey, resolvedCollectionUuid])


  // Push filter/sort/page state into the URL so deep-links work + back/forward
  // navigation preserves filter state.
  useEffect(() => {
    const sp = new URLSearchParams()
    if (tiersSel.length > 0) sp.set("tier", tiersSel.join(","))
    if (setsSel.length > 0) sp.set("set", setsSel.join(","))
    if (seriesSel.length > 0) sp.set("series", seriesSel.join(","))
    if (teamsSel.length > 0) sp.set("team", teamsSel.join(","))
    if (badgesSel.length > 0) sp.set("badges", badgesSel.join(","))
    if (minPrice) sp.set("minPrice", minPrice)
    if (maxPrice) sp.set("maxPrice", maxPrice)
    if (minDiscount) sp.set("minDiscount", minDiscount)
    if (debouncedPlayer) sp.set("player", debouncedPlayer)
    if (ownedFilter !== "all") sp.set("owned", ownedFilter)
    if (productSlug) sp.set("product", productSlug)
    else if (hasScope) {
      // Keep the scope in the query (Panini AND Candy — this said Panini only until 11-26, so a Candy pick
      // filtered the list and vanished from the address on the next write). Until the scope index has loaded, keep whatever the visitor arrived
      // with — this effect runs on the first paint and must not strip a deep-linked ?property=.
      let scopeSlug = paniniScope.slug
      if (!scopeSlug && !paniniScope.index) {
        try { scopeSlug = new URLSearchParams(window.location.search).get("property") ?? "" } catch { scopeSlug = "" }
      }
      if (scopeSlug) sp.set("property", scopeSlug)
    }
    // Always written. It used to be omitted for "recent" — which is not the
    // default — so a chosen "Recently listed" read back as Price ↑ on reload.
    sp.set("sort", effectiveSort)
    if (page > 1) sp.set("page", String(page))
    // Only a PICK is written: a phone's default grid stays out of the address, so a link shared
    // from a phone still opens as the table on a desktop. A table picked on a phone is written,
    // or the next load there would fall back to the grid.
    if (viewChoice === "grid") sp.set("view", "grid")
    else if (viewChoice === "table" && phoneWidth) sp.set("view", "table")
    const qs = sp.toString()
    try { router.replace(qs ? `?${qs}` : "?", { scroll: false }) } catch { /* ignore */ }
  }, [tiersSel, setsSel, seriesSel, teamsSel, badgesSel, minPrice, maxPrice, minDiscount, debouncedPlayer, ownedFilter, effectiveSort, page, viewChoice, phoneWidth, router, collectionId, hasScope, productSlug, paniniScope.slug, paniniScope.index])

  // ── Thin-volume notice — reads /api/ready's per_collection array ─────
  const [healthRow, setHealthRow] = useState<HealthPerCollection | null>(null)
  useEffect(() => {
    let cancelled = false
    fetch("/api/ready", { cache: "no-store" })
      .then(r => r.ok ? r.json() : null)
      .then(j => {
        if (cancelled || !j?.per_collection) return
        const row = (j.per_collection as HealthPerCollection[]).find(r => r.slug === collectionId)
        setHealthRow(row ?? null)
      })
      .catch(() => { /* swallow — not critical */ })
    return () => { cancelled = true }
  }, [collectionId])

  // ⚠ READS `thin_volume`, NOT `sales_24h`. Since 2026-08-23 `sales_24h` is a
  // BOUNDED PROBE — exact when <= 10, NULL above — so the old
  // `(sales_24h ?? 0) < 10` would coerce "busy" to 0 and render
  // "THIN-VOLUME ECOSYSTEM" on Top Shot. The server does the comparison now
  // because only the server knows the probe's bound.
  // `=== true` is deliberate: null means UNKNOWN and must not claim thin.
  const thinVolume = healthRow?.thin_volume === true

  // ── Filter dropdown options (lib/hooks/useMarketFilterOptions.ts) ────
  // Pinnacle's are its variants: the API reads them from the same `tier` parameter.
  const isPinnacle = isPinnacleUrlSlug(collectionId)
  const availableTiers: readonly string[] = isPinnacle ? PINNACLE_VARIANTS : COLLECTION_TIERS[collectionId] ?? []
  const baseListings = useMemo(() => data?.listings ?? [], [data])
  const { setOptions, seriesOptions, teamOptions, badgeOptions, playerSuggestions } = useMarketFilterOptions({
    collectionUuid: resolvedCollectionUuid,
    facets: data?.facets,
    listings: baseListings,
    selected: { sets: setsSel, series: seriesSel, teams: teamsSel, badges: badgesSel },
  })

  // Owned filter is applied client-side because the join lives on the
  // browser anyway (we already loaded /api/wallet/edition-counts above).
  const filteredListings = useMemo(
    () => data?.ownedApplied ? baseListings : filterListingsByOwned(baseListings, ownedFilter, ownerKey, editionStats),
    [data?.ownedApplied, baseListings, ownedFilter, ownerKey, editionStats],
  )

  // ── Filter controls ──────────────────────────────────────────────────
  const toggleTier = useCallback((t: string) => {
    setTiersSel(prev => prev.includes(t) ? prev.filter(x => x !== t) : [...prev, t])
  }, [])

  const clearFilters = useCallback(() => {
    setTiersSel([])
    setSetsSel([])
    setSeriesSel([])
    setTeamsSel([])
    setBadgesSel([])
    setMinPrice("")
    setMaxPrice("")
    setMinDiscount("")
    setPlayerQuery("")
    setOwnedFilter("all")
    setSort(DEFAULT_SORT)
    setPage(1)
  }, [])

  const activeFilterCount = useMemo(
    () => countActiveFilters({ tiersSel, setsSel, seriesSel, teamsSel, badgesSel, minPrice, maxPrice, minDiscount, debouncedPlayer, ownedFilter }),
    [tiersSel, setsSel, seriesSel, teamsSel, badgesSel, minPrice, maxPrice, minDiscount, debouncedPlayer, ownedFilter],
  )

  // 2026-12-25 (phone design pass): at phone width the filter card ran ~450px above the first
  // listing. A phone keeps the tier chips, the sort and the name search, and folds the price,
  // discount, set / series / team / badge and owned controls behind one "Filters" button
  // (rules: app/rpc-tokens.css, .rpc-phone-fold). A desktop shows every control and no button.
  // The button carries the count of filters set INSIDE the fold, so a folded filter that is
  // narrowing the list is never invisible.
  const [filtersOpen, setFiltersOpen] = useState(false)
  const foldedFilterCount = useMemo(
    () => countActiveFilters({ tiersSel: [], setsSel, seriesSel, teamsSel, badgesSel, minPrice, maxPrice, minDiscount, debouncedPlayer: "", ownedFilter }),
    [setsSel, seriesSel, teamsSel, badgesSel, minPrice, maxPrice, minDiscount, ownedFilter],
  )

  // ── Render ───────────────────────────────────────────────────────────
  if (!collection) {
    return <div className="rpc-mono" style={{ padding: 24, color: "var(--rpc-text-muted)" }}>Unknown collection.</div>
  }

  const total = data?.pagination.total ?? 0
  // A windowed total is printed as a floor ("500+"), never as the market's size.
  const totalPlus = data?.pagination.totalIsExact === false ? "+" : ""
  // Candy's Market is LISTING grain (one row per listed card — it has no Sniper to
  // carry serials), so its count is listings: "50 OF 500+ EDITIONS" claimed 500+
  // of a 125-edition collection (2026-10-26). Every other arm is edition grain.
  // Disney Pinnacle's rows are PINS (one `pinnacle_catalog` row each): "EDITIONS" there named a
  // grain the collection does not use anywhere else on the site (2026-12-23 sweep).
  const rowNoun = collectionId === "candy-mlb" ? "LISTING" : collectionId === "disney-pinnacle" ? "PIN" : "EDITION"
  const hasMore = data?.pagination.hasMore ?? false
  const showOwnedColumn = !!ownerKey && editionStats.size > 0
  const showOwnedFilter = !!ownerKey

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>

      {/* ── Thin-volume notice ── */}
      {thinVolume && (
        <div
          className="rpc-mono"
          style={{
            padding: "8px 14px",
            background: "rgba(245,158,11,0.08)",
            border: "1px solid rgba(245,158,11,0.3)",
            borderRadius: "var(--radius-sm)",
            fontSize: 11,
            color: "var(--rpc-warning-text)",
            letterSpacing: "0.06em",
          }}
        >
          THIN-VOLUME ECOSYSTEM — analytics directional only. Treat discounts loosely.
        </div>
      )}

      {/* ── Panini: the listing-gated coverage disclosure rides every tab ── */}
      {collectionId === "panini-blockchain" && (
        <PaniniCoverageNote coverage={data?.coverage} failed={data?.coverage_failed === true || error != null} />
      )}
      {productSlug && unknownProduct && !loading && !error ? null : productSlug ? (
        <PaniniProductStrip
          collection={collectionId}
          slug={productSlug}
          name={data?.product?.slug === productSlug ? data.product.name : null}
          clear={`/${collectionId}/market`}
        />
      ) : hasScope ? <PaniniScopeBar scope={paniniScope} /> : null}

      {/* ── Alerts front door ── turn a below-FMV listing you're watching into a
          standing alert. Auth-gated (/alerts); anon bounces to login.
          ⛔ Not on Panini: alerts have no Panini arm, and RPC never offers an
          action the product lacks. */}
      {collectionId !== "panini-blockchain" && (
      <div style={{ display: "flex", justifyContent: "flex-end" }}>
        <Link
          href="/alerts"
          className="rpc-chip"
          style={{ textDecoration: "none", color: "var(--rpc-red-text)", borderColor: "var(--rpc-red)" }}
          title="Get notified when listings drop below FMV"
        >
          🔔 ALERT ME ON DEALS →
        </Link>
      </div>
      )}

      {/* ── Filter bar ── */}
      <section
        className="rpc-card rpc-thead-scanline"
        // ⚠ NO overflow:hidden here — it clipped every MultiSelectChip listbox to the
        // card's bottom edge (Team dropdown cut off mid-list, 2026-09-29 mobile report).
        style={{ padding: "14px 16px", display: "flex", flexDirection: "column", gap: 12, position: "relative" }}
      >
        {/* Row 1: tier chips + sort + view toggle */}
        <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
          {/* 2026-12-23: a collection with no tier filter printed the label and a
              dash, "VARIANT —", which read as a control that had failed to load. No options, no label. */}
          {availableTiers.length === 0 ? null : <span className="rpc-label">{getEntityLabels(collectionId).tier}</span>}
          {availableTiers.map(t => {
            const on = tiersSel.includes(t)
            const color = isPinnacle ? PINNACLE_VARIANT_COLORS[t] ?? "#9CA3AF" : TIER_COLORS[t] ?? "var(--rpc-text-muted)"
            return (
              <button
                key={t}
                type="button"
                onClick={() => toggleTier(t)}
                className="rpc-chip"
                style={{
                  // brand-exception: white text on the selected tier-colour fill
                  color: on ? "#fff" : accentText(color),
                  borderColor: on ? color : "var(--rpc-border-hover)",
                  background: on ? color + "22" : "transparent",
                  fontWeight: on ? 700 : 500,
                }}
                aria-pressed={on}
              >
                {t}
              </button>
            )
          })}

          {/* flexWrap + minWidth 0: Sort + select + TABLE/GRID is ~297px wide and did not
              wrap, so at 320px it widened the page by 10px (and a phone's layout viewport
              to 375px) on every collection's market (2026-10-26 mobile sweep). */}
          <div style={{ marginLeft: "auto", display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap", minWidth: 0, maxWidth: "100%" }}>
            <span className="rpc-label">Sort</span>
            <select
              value={effectiveSort}
              onChange={(e) => setSort(e.target.value as SortKey)}
              aria-label="Sort editions"
              className="rpc-mono"
              style={{
                padding: "5px 10px",
                background: "var(--rpc-surface-raised)",
                border: "1px solid var(--rpc-border)",
                borderRadius: "var(--radius-sm)",
                color: "var(--rpc-text-primary)",
                fontSize: 11,
              }}
            >
              {sortKeys.map(k => (
                <option key={k} value={k}>{SORT_LABELS[k]}</option>
              ))}
            </select>

            <div style={{ display: "flex", border: "1px solid var(--rpc-border)", borderRadius: "var(--radius-sm)", overflow: "hidden" }}>
              {(["table", "grid"] as const).map(v => (
                <button
                  key={v}
                  type="button"
                  aria-pressed={view === v}
                  onClick={() => setView(v)}
                  style={{
                    padding: "5px 12px",
                    fontFamily: "var(--font-mono)",
                    fontSize: 10,
                    letterSpacing: "0.12em",
                    textTransform: "uppercase",
                    background: view === v ? accentFill(accent) : "transparent",
                    // brand-exception: white text on the selected accent fill
                    color: view === v ? labelOn(accent) : "var(--rpc-text-muted)",
                    border: "none",
                    cursor: "pointer",
                  }}
                >
                  {v}
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* Row 2: price / discount / player */}
        <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
          <div className="rpc-phone-fold" id="market-more-filters-price" data-open={filtersOpen ? "true" : "false"}>
          <span className="rpc-label">Price</span>
          <input
            type="number"
            inputMode="decimal"
            placeholder="Min"
            aria-label="Minimum price"
            value={minPrice}
            onChange={(e) => setMinPrice(e.target.value)}
            style={inputStyle}
          />
          <span style={{ color: "var(--rpc-text-muted)" }}>–</span>
          <input
            type="number"
            inputMode="decimal"
            placeholder="Max"
            aria-label="Maximum price"
            value={maxPrice}
            onChange={(e) => setMaxPrice(e.target.value)}
            style={inputStyle}
          />

          <span className="rpc-label" style={{ marginLeft: 12 }}>Min discount %</span>
          <input
            type="number"
            inputMode="decimal"
            placeholder="e.g. 20"
            aria-label="Minimum discount percent"
            value={minDiscount}
            onChange={(e) => setMinDiscount(e.target.value)}
            style={inputStyle}
          />
          </div>

          <span className="rpc-label rpc-mkt-player-label">{getEntityLabels(collectionId).player}</span>
          <Autocomplete
            label={`Search by ${getEntityLabels(collectionId).player.toLowerCase()}`}
            placeholder="Search…"
            value={playerQuery}
            onChange={setPlayerQuery}
            suggestions={playerSuggestions}
            // Narrower on a phone so the Filters button fits beside it instead of taking its own row.
            inputStyle={{ ...inputStyle, width: phoneWidth ? 120 : 180 }}
          />

          <button
            type="button"
            className="rpc-chip rpc-phone-fold-toggle"
            data-testid="market-filters-toggle"
            aria-expanded={filtersOpen}
            aria-controls="market-more-filters"
            onClick={() => setFiltersOpen((o) => !o)}
            style={{ marginLeft: "auto" }}
          >
            Filters{foldedFilterCount > 0 ? ` · ${foldedFilterCount}` : ""} {filtersOpen ? "\u25B4" : "\u25BE"}
          </button>

          {activeFilterCount > 0 && (
            <button
              type="button"
              onClick={clearFilters}
              className="rpc-chip rpc-accent-border"
              style={{ marginLeft: "auto", color: accentText(accent), borderColor: accent }}
            >
              Clear {activeFilterCount} filter{activeFilterCount === 1 ? "" : "s"}
            </button>
          )}
        </div>

        {/* Row 3: multi-select dropdowns + special serials + owned filter */}
        <div className="rpc-phone-fold" id="market-more-filters" data-open={filtersOpen ? "true" : "false"}>
        <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
          <MultiSelect label="Set" selected={setsSel} options={setOptions} onChange={setSetsSel} />
          <MultiSelect label="Series" selected={seriesSel} options={seriesOptions} onChange={setSeriesSel} formatOption={(v) => marketSeriesLabel(v, collectionId)} />
          <MultiSelect label={getEntityLabels(collectionId).team} selected={teamsSel} options={teamOptions} onChange={setTeamsSel} />
          {collectionHasBadges(collectionId) && (
            <MultiSelect label="Badges" selected={badgesSel} options={badgeOptions} onChange={setBadgesSel} />
          )}

          {showOwnedFilter && (
            <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
              <span className="rpc-label">Owned</span>
              {(["all", "owned", "not_owned"] as const).map((v) => (
                <button
                  key={v}
                  type="button"
                  onClick={() => setOwnedFilter(v)}
                  className="rpc-chip"
                  style={{
                    // brand-exception: white text on the selected accent fill
                    color: ownedFilter === v ? "var(--rpc-text-primary)" : "var(--rpc-text-muted)",
                    borderColor: ownedFilter === v ? accent : "var(--rpc-border-hover)",
                    background: ownedFilter === v ? accent + "22" : "transparent",
                    fontWeight: ownedFilter === v ? 700 : 500,
                  }}
                  aria-pressed={ownedFilter === v}
                >
                  {v === "all" ? "All" : v === "owned" ? "Owned" : "Not owned"}
                </button>
              ))}
            </div>
          )}
        </div>
        </div>

        {/* Row 3b: one removable pill per multi-select pick — "3 selected" on a chip hides which. */}
        <ActiveFilterPills groups={[
          { label: "Set", values: setsSel, onRemove: (v) => setSetsSel(setsSel.filter((x) => x !== v)) },
          { label: "Series", values: seriesSel, onRemove: (v) => setSeriesSel(seriesSel.filter((x) => x !== v)), format: (v) => marketSeriesLabel(v, collectionId) },
          { label: getEntityLabels(collectionId).team, values: teamsSel, onRemove: (v) => setTeamsSel(teamsSel.filter((x) => x !== v)) },
          { label: "Badge", values: badgesSel, onRemove: (v) => setBadgesSel(badgesSel.filter((x) => x !== v)) },
        ]} />

        {/* Row 4: result summary */}
        <div className="rpc-mono" style={{ fontSize: 10, color: "var(--rpc-text-muted)", letterSpacing: "0.08em" }}>
          {loading ? "LOADING…" : error ? `ERROR — ${error}` : unknownProduct ? "NO SUCH PRODUCT" :
            `${filteredListings.length.toLocaleString("en-US")} OF ${total.toLocaleString("en-US")}${totalPlus} ${rowNoun}${total === 1 && !totalPlus ? "" : "S"}` +
            (data?.diagnostics && data.diagnostics.rawCount > data.diagnostics.postClampCount
              ? ` · ${(data.diagnostics.rawCount - data.diagnostics.postClampCount).toLocaleString("en-US")} OUTLIERS CLAMPED`
              : "")
          }
        </div>
      </section>

      {!loading && !error && data?.playerResolved && (
        <PlayerResolvedNote resolved={data.playerResolved} onUse={setPlayerQuery} />
      )}

      {/* ── Results ── */}
      {loading ? (
        <div className="rpc-card" style={{ padding: 40, textAlign: "center" }}>
          <div className="rpc-skeleton" style={{ width: "40%", height: 20, margin: "0 auto" }} />
        </div>
      ) : error ? (
        <div className="rpc-card" style={{ padding: 20, borderLeft: "3px solid #EF4444" }}>
          <span className="rpc-mono" style={{ color: accentText("#FCA5A5") }}>Couldn&apos;t load market — {error}</span>
        </div>
      ) : unknownProduct ? (
        <UnknownProductCard collectionId={collectionId} />
      ) : filteredListings.length === 0 && baseListings.length > 0 && ownedFilter !== "all" ? (
        // ⚠ The Owned filter runs over THIS PAGE's listings only (known-issues
        // #146). An empty result here says nothing about the market, so it must
        // not fall through to the collection's "nothing is listed" empty state.
        <div className="rpc-card" style={{ padding: 24, textAlign: "center" }} data-testid="owned-filter-page-empty">
          <span className="rpc-mono" style={{ fontSize: 12, color: "var(--rpc-text-muted)", lineHeight: 1.7 }}>
            None of the {baseListings.length.toLocaleString("en-US")} listings on this page {ownedFilter === "owned" ? "are editions you own" : "are editions you don't own"}.
            The Owned filter applies to the current page only — try the next page, or clear the filter.
          </span>
        </div>
      ) : filteredListings.length === 0 && page > 1 ? (
        // 2026-12-25: a page PAST THE END of the list (a link kept from when the market was longer, or a
        // typed ?page=) came back empty and fell through to the collection's empty state: "No listings" on a
        // 137-listing market, and on Pinnacle "No Disney Pinnacle pins are listed at the moment". An empty
        // page other than the first says nothing about the market, so say only what is true and offer the way
        // back; pagination is hidden on an empty page, so without this there was none. Page 1 keeps the real
        // empty state.
        <div className="rpc-card" style={{ padding: 24, textAlign: "center", display: "flex", flexDirection: "column", gap: 10, alignItems: "center" }} data-testid="market-page-past-end">
          <span className="rpc-mono" style={{ fontSize: 12, color: "var(--rpc-text-muted)", lineHeight: 1.7 }}>
            Nothing on page {page.toLocaleString("en-US")}.
            {total > 0 ? ` This list has ${Math.max(1, Math.ceil(total / 50)).toLocaleString("en-US")}${totalPlus} page${Math.ceil(total / 50) === 1 && !totalPlus ? "" : "s"}.` : ""}
          </span>
          <button type="button" className="rpc-chip" onClick={() => setPage(1)}>
            Back to page 1
          </button>
        </div>
      ) : filteredListings.length === 0 ? (
        <>
          <SpellingHint typed={debouncedPlayer} names={playerSuggestions} onPick={setPlayerQuery} />
          <EmptyState collectionId={collectionId} thinVolume={thinVolume} filtersActive={activeFilterCount > 0} />
        </>
      ) : view === "grid" ? (
        <div className="rpc-binder">
          {filteredListings.map((l) => (
            <ListingCard
              key={l.id}
              listing={l}
              accent={accent}
              momentUrl={momentUrl}
              editionStats={editionStats}
              showOwned={showOwnedColumn}
              collectionUrlSlug={collectionId}
              badgeCollectionId={resolvedCollectionUuid}
            />
          ))}
        </div>
      ) : (
        <ListingTable
          listings={filteredListings}
          accent={accent}
          momentUrl={momentUrl}
          editionStats={editionStats}
          showOwnedColumn={showOwnedColumn}
          collectionUrlSlug={collectionId}
          badgeCollectionId={resolvedCollectionUuid}
        />
      )}

      {/* ── Pagination ── */}
      {!loading && !error && filteredListings.length > 0 && (
        <div style={{ display: "flex", gap: 10, alignItems: "center", justifyContent: "center", padding: "8px 0 20px" }}>
          <button
            type="button"
            disabled={page <= 1}
            onClick={() => setPage(p => Math.max(1, p - 1))}
            className="rpc-chip"
            style={{ opacity: page <= 1 ? 0.4 : 1 }}
          >
            ← Prev
          </button>
          <span className="rpc-mono" style={{ fontSize: 11, color: "var(--rpc-text-muted)", letterSpacing: "0.08em" }}>
            PAGE {page} / {Math.max(1, Math.ceil(total / 50))}{totalPlus}
          </span>
          <button
            type="button"
            disabled={!hasMore}
            onClick={() => setPage(p => p + 1)}
            className="rpc-chip"
            style={{ opacity: hasMore ? 1 : 0.4 }}
          >
            Next →
          </button>
        </div>
      )}
    </div>
  )
}

// ── Sub-components ──────────────────────────────────────────────────────

// collectDistinct extracted to @/lib/market-format (imported below).

const inputStyle: React.CSSProperties = {
  padding: "5px 10px",
  background: "var(--rpc-surface-raised)",
  border: "1px solid var(--rpc-border)",
  borderRadius: "var(--radius-sm)",
  color: "var(--rpc-text-primary)",
  fontFamily: "var(--font-mono)",
  fontSize: 11,
  width: 90,
  outline: "none",
}

// tierColor / ownLockLabel extracted to @/lib/market-format (imported above).

function ListingCard({ listing, accent, momentUrl, editionStats, showOwned, collectionUrlSlug, badgeCollectionId }: {
  listing: Listing; accent: string; momentUrl: (id: string) => string | null
  editionStats: Map<string, { owned: number; locked: number }>; showOwned: boolean
  collectionUrlSlug: string
  badgeCollectionId: string | null
}) {
  const tier = (listing.tier ?? "").toUpperCase()
  const dot = tierColor(tier)
  const discount = fmtDiscount(listing.discount)
  const buy = resolveListingUrl(listing, momentUrl)
  const dapper = resolveDapperListingUrl(listing, collectionUrlSlug)
  // Full-card click target: navigate to the edition entity page; the outbound
  // listing moves to an explicit "View Listing →" button below.
  const editionHref = listing.editionKey && hasEntityPages(collectionUrlSlug)
    ? editionRouteHref(collectionUrlSlug, listing.editionKey)
    : null
  const hasThumb = !!listing.thumbnailUrl
  const stats = listing.editionKey ? editionStats.get(listing.editionKey) : null

  return (
    <a
      href={editionHref ?? buy ?? "#"}
      target={editionHref ? undefined : buy ? "_blank" : undefined}
      rel={editionHref ? undefined : buy ? "noopener noreferrer" : undefined}
      onClick={editionHref ? undefined : buy ? () => trackListingClick(listing, buy, collectionUrlSlug, "listing") : undefined}
      className="rpc-binder-slot"
      style={{
        textDecoration: "none",
        display: "flex",
        flexDirection: "column",
        position: "relative",
        cursor: editionHref || buy ? "pointer" : "default",
      }}
      onMouseEnter={(e) => {
        e.currentTarget.style.boxShadow = `0 0 0 1px ${accent}, 0 0 18px ${accent}33`
      }}
      onMouseLeave={(e) => {
        e.currentTarget.style.boxShadow = "none"
      }}
    >
      <div style={{ aspectRatio: "1 / 1", background: "var(--rpc-surface)", position: "relative", overflow: "hidden" }}>
        {hasThumb ? (
          <IpfsImg
            src={resizedThumb(listing.thumbnailUrl, 512) ?? undefined}
            alt={listing.playerName ?? ""}
            style={{ width: "100%", height: "100%", objectFit: "cover", display: "block" }}
          />
        ) : (
          <div style={{ width: "100%", height: "100%", display: "flex", alignItems: "center", justifyContent: "center", color: "var(--rpc-text-muted)", fontFamily: "var(--font-mono)" }}>—</div>
        )}
        {listing.serialNumber != null && (
          <div className="rpc-serial-pill">
            #{listing.serialNumber}{listing.circulationCount ? `/${listing.circulationCount}` : ""}
          </div>
        )}
      </div>
      <div style={{ padding: "10px 12px", display: "flex", flexDirection: "column", gap: 4 }}>
        <div style={{ fontFamily: "var(--font-display)", fontWeight: 800, fontSize: 13, color: "var(--rpc-text-primary)", letterSpacing: "0.02em", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
          {momentSubjectName(listing.playerName, listing.teamName, listing.itemName ?? listing.setName)}
        </div>
        <div className="rpc-mono" style={{ fontSize: 10, color: "var(--rpc-text-muted)", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", letterSpacing: "0.04em" }}>
          <span style={{ color: accentText(dot) }}>{tier || "—"}</span>
          {listing.seriesName ? <> · {marketSeriesLabel(listing.seriesName, collectionUrlSlug)}</> : null}
          {listing.setName ? <> · {listing.setName}</> : null}
          {listing.parallel && listing.parallel !== "Base" ? (
            <> · <span style={{ color: accentText("#c084fc"), fontWeight: 600 }}>{listing.parallel}</span></>
          ) : null}
        </div>
        {listing.badgeSlugs.length > 0 && (
          <div style={{ display: "flex", flexWrap: "wrap", gap: 4 }}>
            {Array.from(new Set(listing.badgeSlugs)).slice(0, 4).map(slug => (
              <BadgeIcon key={slug} title={slug} size={20} collectionId={badgeCollectionId} />
            ))}
          </div>
        )}
        <div style={{ display: "flex", alignItems: "baseline", gap: 8, marginTop: 2 }}>
          <span style={{ fontFamily: "var(--font-display)", fontWeight: 800, fontSize: 15, color: "var(--rpc-text-primary)" }}>
            {fmtUsd(listing.askPrice)}
          </span>
          <AskAge cachedAt={listing.cachedAt} askPrice={listing.askPrice} collectionSlug={collectionUrlSlug} />
          {/* 2026-10-18 (Trevor): no user-facing pricing confidence — a
              thin-data FMV's discount is shown plain, no "thin data" label. */}
          <span className="rpc-mono" style={{ fontSize: 10, color: accentText(discount.color), fontWeight: 700, letterSpacing: "0.04em" }}>
            {discount.text}
          </span>
        </div>
        <div className="rpc-mono" style={{ fontSize: 9, color: "var(--rpc-text-muted)", letterSpacing: "0.08em", textTransform: "uppercase", display: "flex", gap: 6, flexWrap: "wrap" }}>
          <span>FMV {fmtUsd(listing.fmv)}</span>
          {(() => { const b = fmvBasis(listing.confidence, listing.fmvCapped ?? null); return b ? <span title={b.title}>· {b.label}</span> : null })()}
          {listing.listedCount != null && (
            <>
              <span>·</span>
              <span>{listing.listedCount.toLocaleString("en-US")} listed</span>
            </>
          )}
          {listing.circulationCount != null && (
            <>
              <span>·</span>
              <span>{listing.circulationCount.toLocaleString("en-US")} mint</span>
            </>
          )}
          {showOwned && (
            <>
              <span>·</span>
              <span>OWN {ownLockLabel(stats, collectionHasLocking(collectionUrlSlug))}</span>
            </>
          )}
        </div>
        {editionHref && buy && (
          // The outbound listing CTA, surfaced as a button now that the card
          // body navigates to the edition page. role=link span (not a nested
          // <a>, invalid inside the outer anchor) opening the listing in a new tab.
          <span
            role="link"
            tabIndex={0}
            onClick={(e) => { e.preventDefault(); e.stopPropagation(); trackListingClick(listing, buy, collectionUrlSlug, "listing"); window.open(buy, "_blank", "noopener,noreferrer") }}
            onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); e.stopPropagation(); trackListingClick(listing, buy, collectionUrlSlug, "listing"); window.open(buy, "_blank", "noopener,noreferrer") } }}
            className="rpc-mono"
            style={{ marginTop: 6, alignSelf: "flex-start", fontSize: 10, letterSpacing: "0.08em", textTransform: "uppercase", color: "var(--rpc-text-primary)", border: `1px solid ${accent}`, borderRadius: 4, padding: "3px 8px", cursor: "pointer" }}
          >
            View Listing →
          </span>
        )}
        {dapper && (
          // Second-marketplace link. Rendered as a role=link span (not a nested
          // <a>, which is invalid inside the card's outer anchor) that opens
          // dapper.market in a new tab without triggering the card's native link.
          <span
            role="link"
            tabIndex={0}
            onClick={(e) => { e.preventDefault(); e.stopPropagation(); trackListingClick(listing, dapper, collectionUrlSlug, "dapper"); window.open(dapper, "_blank", "noopener,noreferrer") }}
            onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); e.stopPropagation(); trackListingClick(listing, dapper, collectionUrlSlug, "dapper"); window.open(dapper, "_blank", "noopener,noreferrer") } }}
            className="rpc-mono"
            style={{ marginTop: 6, alignSelf: "flex-start", fontSize: 10, letterSpacing: "0.08em", textTransform: "uppercase", color: accentText(accent), border: `1px solid ${accent}40`, borderRadius: 4, padding: "3px 8px", cursor: "pointer" }}
          >
            Dapper ↗
          </span>
        )}
      </div>
    </a>
  )
}

function ListingTable({ listings, accent, momentUrl, editionStats, showOwnedColumn, collectionUrlSlug, badgeCollectionId }: {
  listings: Listing[]; accent: string; momentUrl: (id: string) => string | null
  editionStats: Map<string, { owned: number; locked: number }>; showOwnedColumn: boolean
  collectionUrlSlug: string
  badgeCollectionId: string | null
}) {
  const router = useRouter()
  const showBadges = collectionHasBadges(collectionUrlSlug)
  // Candy's rows are single listed cards (see rowNoun), so each one has its own serial.
  const showSerial = collectionUrlSlug === "candy-mlb"
  return (
    <div className="rpc-card" style={{ padding: 0, overflow: "auto" }}>
      <table style={{ width: "100%", borderCollapse: "collapse", fontFamily: "var(--font-mono)", fontSize: 11 }}>
        <thead className="rpc-thead-scanline">
          <tr style={{ borderBottom: "1px solid var(--rpc-border)", color: "var(--rpc-text-muted)", fontSize: 9, textTransform: "uppercase", letterSpacing: "0.14em" }}>
            <th scope="col" style={th}>{getEntityLabels(collectionUrlSlug).player}</th>
            <th scope="col" style={th}>{getEntityLabels(collectionUrlSlug).tier}</th>
            <th scope="col" style={th}>Series</th>
            <th scope="col" style={th}>Set</th>
            {showBadges && <th scope="col" style={th}>Badges</th>}
            <th scope="col" style={{ ...th, textAlign: "right" }}># Listed</th>
            <th scope="col" style={{ ...th, textAlign: "right" }}>{showSerial ? "Serial / Mint" : "Mint"}</th>
            {showOwnedColumn && <th scope="col" style={{ ...th, textAlign: "right" }}>{collectionHasLocking(collectionUrlSlug) ? "Own / Lock" : "Own"}</th>}
            <th scope="col" style={{ ...th, textAlign: "right" }}>Floor Ask</th>
            <th scope="col" style={{ ...th, textAlign: "right" }}>FMV</th>
            <th scope="col" style={{ ...th, textAlign: "right" }}>Discount</th>
            <th scope="col" style={th}></th>
          </tr>
        </thead>
        <tbody>
          {listings.map((l) => {
            const tier = (l.tier ?? "").toUpperCase()
            const dot = tierColor(tier)
            const discount = fmtDiscount(l.discount)
            const buy = resolveListingUrl(l, momentUrl)
            const dapper = resolveDapperListingUrl(l, collectionUrlSlug)
            const stats = l.editionKey ? editionStats.get(l.editionKey) : null
            const uniqueBadges = Array.from(new Set(l.badgeSlugs))
            const entityLinks = hasEntityPages(collectionUrlSlug)
            const editionHref = l.editionKey && entityLinks ? editionRouteHref(collectionUrlSlug, l.editionKey) : null
            return (
              <tr
                key={l.id}
                onClick={(e) => { const t = e.target as HTMLElement; if (t.closest("a,button")) return; if (editionHref) router.push(editionHref) }}
                style={{ borderBottom: "1px solid var(--rpc-border)", transition: "background 0.15s", cursor: editionHref ? "pointer" : "default" }}
                onMouseEnter={(e) => { e.currentTarget.style.background = `${accent}11` }}
                onMouseLeave={(e) => { e.currentTarget.style.background = "transparent" }}
              >
                <td style={{ ...td, color: "var(--rpc-text-primary)", fontFamily: "var(--font-display)", fontWeight: 700 }}>
                  <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                  {/* Thumb sits LEFT of the name, as on Sniper + Collection. ⚠ SIZED:
                      the raw Top Shot art is a 2880px multi-MB PNG — 50 of them per
                      page failed/stalled on iOS and IpfsImg rendered nothing (the
                      column showed empty). resizedThumb → Top Shot's resize CDN. */}
                  <div style={{ width: 56, height: 56, flexShrink: 0, borderRadius: 6, background: "var(--rpc-surface)", overflow: "hidden" }}>
                    {l.thumbnailUrl ? (
                      <IpfsImg src={resizedThumb(l.thumbnailUrl, 160) ?? undefined} alt="" width={56} height={56} style={{ width: 56, height: 56, objectFit: "cover", display: "block" }} />
                    ) : null}
                  </div>
                  <span style={{ minWidth: 0 }}>
                  {l.playerName && (!entityLinks || (collectionUrlSlug === "panini-blockchain" && !paniniSubjectIsPlayer(l.playerName, l.setName))) ? (
                    // Panini dual-player cards, Team Badges and World Cup Posters
                    // have no player page (2026-09-27) — name, no 404 link.
                    l.playerName
                  ) : l.playerName ? (
                    <Link
                      // ⚠ Pinnacle: the row IS one pin (render), so its name opens that
                      // pin. The name shown is the RENDER name ("Just Keep Swimming"),
                      // not the character-page key (the Characters trait, "Dory"), so a
                      // character link built from it 404'd for 1,535 of 2,357 live rows
                      // (measured 2026-09-26). Corrected 09-26: an earlier note here
                      // blamed missing `players` rows alone — that counted render names.
                      href={
                        (isPinnacleUrlSlug(collectionUrlSlug) && l.editionKey
                          ? pinnacleRenderHref(l.editionKey)
                          : momentSubjectHref(collectionUrlSlug, l.playerName, l.teamName)) ?? "#"
                      }
                      prefetch={false}
                      style={{ color: "inherit", textDecoration: "none" }}
                    >
                      {l.playerName}
                    </Link>
                  ) : l.itemName && l.editionKey && entityLinks ? (
                    <Link href={editionRouteHref(collectionUrlSlug, l.editionKey)} prefetch={false} style={{ color: "inherit", textDecoration: "none" }}>
                      {l.itemName}
                    </Link>
                  ) : (
                    l.itemName ?? "—"
                  )}
                  </span>
                  </div>
                </td>
                <td style={{ ...td, color: accentText(dot) }}>{tier || "—"}</td>
                <td style={{ ...td, color: "var(--rpc-text-muted)" }}>{l.seriesName ? marketSeriesLabel(l.seriesName, collectionUrlSlug) : "—"}</td>
                <td style={{ ...td, color: "var(--rpc-text-muted)" }}>
                  {l.setName && !entityLinks ? (
                    l.setName
                  ) : l.setName ? (
                    <Link
                      href={setEntityHref(collectionUrlSlug, l.setName, l.editionKey) ?? `/${collectionUrlSlug}/set/${slugifyName(l.setName)}`}
                      prefetch={false}
                      style={{ color: "inherit", textDecoration: "none" }}
                    >
                      {l.setName}
                    </Link>
                  ) : (
                    "—"
                  )}
                  {l.parallel && l.parallel !== "Base" && (
                    <span
                      style={{ marginLeft: 6, color: accentText("#c084fc"), fontWeight: 600, border: "1px solid rgba(192,132,252,0.4)", background: "rgba(192,132,252,0.10)", borderRadius: 3, padding: "0 4px" }}
                    >
                      {l.parallel}
                    </span>
                  )}
                </td>
                {showBadges && (
                  <td style={td}>
                    {uniqueBadges.length === 0 ? (
                      <span style={{ color: "var(--rpc-text-muted)" }}>—</span>
                    ) : (
                      <div style={{ display: "flex", gap: 3, flexWrap: "wrap" }}>
                        {uniqueBadges.slice(0, 3).map(slug => (
                          <BadgeIcon key={slug} title={slug} size={20} collectionId={badgeCollectionId} />
                        ))}
                        {uniqueBadges.length > 3 && (
                          <span style={{ fontSize: 10, color: "var(--rpc-text-muted)" }}>+{uniqueBadges.length - 3}</span>
                        )}
                      </div>
                    )}
                  </td>
                )}
                <td style={{ ...td, textAlign: "right", color: "var(--rpc-text-muted)" }}>
                  {l.listedCount != null ? l.listedCount.toLocaleString("en-US") : "—"}
                </td>
                <td style={{ ...td, textAlign: "right", color: "var(--rpc-text-muted)" }}>
                  {showSerial && l.serialNumber != null ? <span style={{ color: "var(--rpc-text-primary)" }}>#{l.serialNumber.toLocaleString("en-US")}{" / "}</span> : null}
                  {l.circulationCount != null ? l.circulationCount.toLocaleString("en-US") : "—"}
                </td>
                {showOwnedColumn && (
                  <td style={{ ...td, textAlign: "right", color: stats && stats.owned > 0 ? "var(--rpc-success-text)" : "var(--rpc-text-muted)" }}
                      title={stats && stats.owned > 0 ? (collectionHasLocking(collectionUrlSlug) ? `${stats.owned} owned · ${stats.locked} locked` : `${stats.owned} owned`) : undefined}>
                    {ownLockLabel(stats, collectionHasLocking(collectionUrlSlug))}
                  </td>
                )}
                <td style={{ ...td, textAlign: "right", color: "var(--rpc-text-primary)", fontWeight: 700 }}>
                  {fmtUsd(l.askPrice)}
                  <AskAge cachedAt={l.cachedAt} askPrice={l.askPrice} collectionSlug={collectionUrlSlug} />
                </td>
                <td style={{ ...td, textAlign: "right", color: "var(--rpc-text-muted)" }}>
                  {fmtUsd(l.fmv)}
                  {(() => { const b = fmvBasis(l.confidence, l.fmvCapped ?? null); return b ? <div title={b.title} style={{ fontSize: 9, color: "var(--rpc-text-muted)" }}>{b.label}</div> : null })()}
                </td>
                <td style={{ ...td, textAlign: "right", color: accentText(discount.color), fontWeight: 700 }}>{discount.text}</td>
                <td style={td}>
                  <div style={{ display: "flex", gap: 6, alignItems: "center", justifyContent: "flex-end", flexWrap: "wrap" }}>
                    {buy ? (
                      <a
                        href={buy}
                        target="_blank"
                        rel="noopener noreferrer"
                        onClick={() => trackListingClick(l, buy, collectionUrlSlug, "listing")}
                        className="rpc-chip"
                        style={{ color: accentText(accent), borderColor: accent, background: `${accent}14` }}
                      >
                        View Listing →
                      </a>
                    ) : null}
                    {dapper ? (
                      <a
                        href={dapper}
                        target="_blank"
                        rel="noopener noreferrer"
                        onClick={() => trackListingClick(l, dapper, collectionUrlSlug, "dapper")}
                        className="rpc-chip"
                        style={{ color: accentText(accent), borderColor: `${accent}40`, background: "transparent" }}
                      >
                        Dapper ↗
                      </a>
                    ) : null}
                  </div>
                </td>
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}

const th: React.CSSProperties = {
  textAlign: "left",
  padding: "9px 12px",
  fontWeight: 700,
}
const td: React.CSSProperties = {
  padding: "9px 12px",
  verticalAlign: "middle",
  // `height` on a table cell acts as a MIN row height, so the 56px moment thumb
  // beside the name sits comfortably and thumbnail-less rows keep the same
  // vertical rhythm instead of crowding.
  height: 72,
}

// The route matches the Player box with an accent-SENSITIVE ilike. Since #207 it
// retries an empty search itself when exactly ONE catalog name matches
// accent-blind (and says so — PlayerResolvedNote). This hint covers what the route
// cannot decide: two or more candidates, or an arm whose names the route could
// not resolve. Offered ONLY for names differing from the typed text by accents —
// a name the route would already have matched has, truly, no listings here.
function SpellingHint({ typed, names, onPick }: { typed: string; names: string[]; onPick: (n: string) => void }) {
  const alts = accentOnlyMatches(typed, names).slice(0, 5)
  if (alts.length === 0) return null
  return (
    <div className="rpc-card" role="status" style={{ padding: "12px 16px", marginBottom: 10, display: "flex", flexWrap: "wrap", alignItems: "center", gap: 8 }}>
      <span className="rpc-mono" style={{ fontSize: 12, color: "var(--rpc-text-muted)" }}>
        Nothing matches &ldquo;{typed.trim()}&rdquo; as typed. Did you mean
      </span>
      {alts.map((n) => (
        <button key={n} type="button" className="rpc-chip" onClick={() => onPick(n)} style={{ color: "var(--rpc-text-primary)" }}>
          {n}
        </button>
      ))}
    </div>
  )
}

function EmptyState({ collectionId, thinVolume, filtersActive = false }: { collectionId: string; thinVolume: boolean; filtersActive?: boolean }) {
  // Pinnacle's Pins feed is edition-level (/api/market → pinnacle_catalog, one row
  // per render with a fresh direct-chain floor_ask), so it normally shows every
  // priced edition. This empty state is the fallback for when no renders carry a
  // maintained floor / the upstream is briefly unavailable — point to Sniper
  // (pins listed below their recent sales — a Pinnacle price is held to the pin's
  // lowest live ask, so nothing there is "below FMV"; 2026-12-06) + the Packs
  // sub-view rather than a bare "no listings".
  // ⚠ With a filter or search on, an empty page says nothing about the market:
  // "No Disney Pinnacle pins are listed" was a false conclusion from a search
  // that simply matched nothing (2026-09-27 live sweep). Say what is true.
  if (collectionId === "disney-pinnacle" && filtersActive) {
    return (
      <div className="rpc-card" style={{ padding: 24, textAlign: "center" }} data-testid="pinnacle-market-filter-empty">
        <span className="rpc-mono" style={{ fontSize: 12, color: "var(--rpc-text-muted)", lineHeight: 1.7 }}>
          No pins match these filters. Clear a filter or broaden the search to see more listings.
        </span>
      </div>
    )
  }
  if (collectionId === "disney-pinnacle") {
    return (
      <div className="rpc-card" style={{ padding: 40, textAlign: "center", display: "flex", flexDirection: "column", gap: 10, alignItems: "center" }}>
        <div style={{ fontSize: 32, color: "var(--rpc-text-muted)" }}>✨</div>
        <div className="rpc-heading" style={{ fontSize: 16 }}>No pin listings right now</div>
        <div className="rpc-mono" style={{ fontSize: 11, color: "var(--rpc-text-muted)", maxWidth: 500, lineHeight: 1.7 }}>
          No Disney Pinnacle pins are listed at the moment. Check the <strong>Sniper</strong> tab for pins
          listed below their recent sales and the <strong>Packs</strong> sub-view above for pack EV — or come back
          shortly as new listings land.
        </div>
        <div style={{ display: "flex", gap: 8, marginTop: 8 }}>
          <Link href={`/${collectionId}/sniper`} className="rpc-chip" style={{ color: "var(--rpc-accent, var(--rpc-red))" }}>
            Open Pinnacle Sniper →
          </Link>
          <Link href={`/${collectionId}/overview`} className="rpc-chip">
            Overview
          </Link>
        </div>
      </div>
    )
  }

  const copy = thinVolume
    ? "Thin-volume ecosystem — treat discounts directionally."
    : "No listings match these filters."
  return (
    <div className="rpc-card" style={{ padding: 40, textAlign: "center", display: "flex", flexDirection: "column", gap: 10, alignItems: "center" }}>
      <div style={{ fontSize: 32, color: "var(--rpc-text-muted)" }}>◌</div>
      <div className="rpc-heading" style={{ fontSize: 16 }}>No listings</div>
      <div className="rpc-mono" style={{ fontSize: 11, color: "var(--rpc-text-muted)", maxWidth: 480, lineHeight: 1.7 }}>
        {copy}
      </div>
      <Link href={`/${collectionId}/overview`} className="rpc-chip" style={{ marginTop: 8 }}>
        Back to overview
      </Link>
    </div>
  )
}

// ── Market section (Moments | Packs sub-toggle) ─────────────────────────
// After the 2026-07-18 IA reorg the Market tab carries a Moments|Packs
// sub-toggle (?section=packs) for collections that have a pack board. Moments
// is the existing market browser (<MarketInner/>); Packs is the shared
// <PackMarketView/> (pack-EV board). Collections without packs (UFC — which
// also has no market tab) render Moments-only with no sub-nav.
function MarketSection() {
  const { collectionId, accent } = useCollectionContext()
  const searchParams = useSearchParams()
  const section = subSectionFromParams(searchParams)
  const showPacks = collectionHasPage(collectionId, "packs")
  const packsActive = showPacks && section === "packs"

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      {showPacks && (
        <div style={{ display: "flex" }}>
          <PackSubNav
            accent={accent}
            active={packsActive ? "packs" : "moments"}
            momentsLabel={getEntityLabels(collectionId).units}
          />
        </div>
      )}
      {packsActive ? <PackMarketView collection={collectionId} /> : <MarketInner />}
    </div>
  )
}

// ── Page wrapper ────────────────────────────────────────────────────────
// A 503/504 from /api/market is almost always a bounded read that ran out of time on
// COLD pages (Panini's default view: 4 of 8 cold loads 503'd at ~8 s on 2026-11-15
// while the same read takes ~1 s warm). The abandoned query keeps running server-side
// and warms those pages, so ONE retry after a short pause usually succeeds. A second
// failure is surfaced exactly as before ("Couldn't load market — HTTP 503"); other
// statuses are never retried. Exported for tests.
export const MARKET_RETRY_DELAY_MS = 600

export async function fetchMarketOnceRetried(url: string, isCancelled: () => boolean): Promise<Response> {
  const first = await fetch(url)
  if ((first.status !== 503 && first.status !== 504) || isCancelled()) return first
  await new Promise((resolve) => setTimeout(resolve, MARKET_RETRY_DELAY_MS))
  if (isCancelled()) return first
  return fetch(url)
}

export default function MarketClient() {
  return (
    <Suspense fallback={<div className="rpc-mono" style={{ padding: 24, color: "var(--rpc-text-muted)" }}>Loading market…</div>}>
      <MarketSection />
    </Suspense>
  )
}
