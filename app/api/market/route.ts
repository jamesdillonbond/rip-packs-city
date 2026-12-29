// app/api/market/route.ts
//
// Phase 4 — Market browser API.
//
// Collection-aware listing feed pulled from cached_listings (which is already
// fully denormalized — player_name, team_name, set_name, tier, serial_number,
// ask_price, fmv, thumbnail_url, badge_slugs live on the row). Replaces the
// old NBA-only badge_editions version.
//
// Phase 4 additions:
//   - team (multi-select)
//   - badges (multi-select; intersects cached_listings.badge_slugs)
//   - specialSerials toggle (#1, last-serial)
//   - per-row editionKey derived via editions JOIN on (player_name, set_name)
//     so the client can join against /api/wallet/edition-counts for the
//     "Edition Owned / Locked" column. TS uses set_id_onchain:play_id_onchain
//     (matches the integer form in wallet_moments_cache); other collections
//     use editions.external_id (already the canonical wmc edition_key shape).
//
// Outlier clamp:
//   cached_listings on thin-volume collections (notably LaLiga Golazos) gets
//   polluted by $1M sentinel ask prices — real user listings priced against
//   an unattainable floor to troll or reserve. We apply hard tier-based
//   ceilings server-side to every collection, not just Golazos, since these
//   leak into every feed. Ceilings follow the Phase 3 spec: Common < $500,
//   Rare < $50K, Legendary < $250K, Ultimate < $1M. Fandom/Uncommon/Contender
//   follow their nearest analog (< $500 / < $50K).
//
// Pagination:
//   Server-side via range(). Max 1000 rows per query, default page size 50.
//   Response includes { total, page, hasMore } so the client doesn't have to
//   eat a 1000-row payload for UI-side paging.

import { pinnacleListThumb } from "@/lib/pinnacle/image-url"
import { postgrestOrIlike } from "@/lib/postgrest-or-ilike"
import { paniniAssetUrl } from "@/lib/panini/assets"
import { cleanScopeSlug, paniniSetIdOf } from "@/lib/panini/scope"
import { fmvCannotAnchorDiscount } from "@/lib/sniper/fmv-staleness";
import { NextRequest, NextResponse } from "next/server"
import { supabaseAdmin } from "@/lib/supabase"
import { EDITION_MARKET_ARMS, DB_FILTERED_MARKET_COLLECTION_IDS } from "@/lib/market/edition-market-arms"
import { loadTopshotFmvGuard, guardTopshotFmv, type FmvGuardMap } from "@/lib/fmv-display-guard"
import { apiErrorResponse, errorLogDetail } from "@/lib/api-error"
import { readPaniniCoverage } from "@/lib/panini/coverage"
import { cleanProductSlug } from "@/lib/panini/catalogue"
import { readPaniniProduct } from "@/lib/panini/product"
import { PANINI_BOARD_LIVE, PANINI_BOARD_STORED, PANINI_MARKET_CACHE_CONTROL, paniniStoredBoardIsFresh } from "@/lib/panini/market-board"
import { boundedRead } from "@/lib/api/bounded-read"
import { readTopshotListedCounts } from "@/lib/market/topshot-listed-counts"
import { candyMarketBoardSource } from "@/lib/candy/stored-market-board"
import { readCappedByEditionId, readCappedByExternalId } from "@/lib/fmv-capped"
import { readCanonicalBadgeTitles, filterRowsByBadges } from "@/lib/market/canonical-badges"
import { getCollectionUuid } from "@/lib/collections"
import { normalizeAddress } from "@/lib/address"
import { collectMarketFacets } from "@/lib/market/facets"
import { expandFranchiseLabels } from "@/lib/market/franchise-teams"
import { withAccentFallback } from "@/lib/market/player-match"
import { CATALOG_PLAYER_COLLECTIONS, resolveCatalogPlayer } from "@/lib/market/catalog-player"
import { resolvePlayerName, singleRetryLabel } from "@/lib/concierge/player-identity"

export const dynamic = "force-dynamic"
// AllDay's get_allday_market_listings was rewritten for LIMIT-pushdown (~62ms), but
// the TS leg (get_topshot_sniper_deals) still evaluates a per-edition FMV lateral for
// its ~3k badge_editions rows to rank by discount (~12s cold, ~2s warm) — that sort is
// fundamental to the deal feed and the RPC is shared with /api/sniper-feed, so it is
// left as-is. 10s was below its cold latency and 504'd; 30 fits under service_role's
// 30s DB statement_timeout while the s-maxage=90 CDN cache absorbs cold hits.
export const maxDuration = 30

const TS_COLLECTION_ID = "95f28a17-224a-4025-96ad-adf8a4c63bfd"

// PANINI'S BOARD IS SERVED STALE-WHILE-REVALIDATE (2026-11-19). `panini_market_board`
// aggregates every listed serial on each read (~500k buffers; pg_stat_statements:
// mean 1.6 s, worst 29.9 s over 5,595 reads), so a read on a cold cache passes the
// 8 s bound and the page's first load 503s (register R152; re-measured 11-19: 1 cold
// 503 in the mobile sweep, 1 of 4 curls). With the 90 s / 60 s window every visit
// more than 2.5 min after the last one paid that read. Panini asks are walk-confirmed
// (the board keeps an ask for 7 days and each row carries `ask_confirmed_at`), so a
// copy up to an hour old states nothing the board does not already disclose: the CDN
// answers from it at once and refreshes behind the visitor. A failed refresh keeps
// the previous copy (the 503 below is `no-store`). Every other collection keeps 90/60.

// Tier ceilings — ask prices above these are treated as sentinels and dropped.
// Keys are upper-cased raw tier strings as stored in cached_listings.tier.
const TIER_CEILING: Record<string, number> = {
  COMMON:     500,
  FANDOM:     500,
  UNCOMMON:   500,
  CONTENDER:  500,
  RARE:       50_000,
  EPIC:       50_000,
  // CONTENDER / CHALLENGER: legacy RPC-fabricated UFC labels (2026-10-18).
  CHALLENGER: 50_000,
  LEGENDARY:  250_000,
  CHAMPION:   250_000,
  ULTIMATE:   1_000_000,
}

// Absolute maximum across all tiers. Anything past this is always a sentinel.
const ABSOLUTE_CEILING = 1_000_000

const MAX_LIMIT = 1000
const DEFAULT_LIMIT = 50

type SortKey =
  | "price_asc" | "price_desc"
  | "discount_asc" | "discount_desc"
  | "fmv_asc" | "fmv_desc"
  | "recent"

const ALLOWED_SORTS: Set<SortKey> = new Set([
  "price_asc", "price_desc",
  "discount_asc", "discount_desc",
  "fmv_asc", "fmv_desc",
  "recent",
])

function computeDiscount(ask: number | null, fmv: number | null): number | null {
  if (ask == null || fmv == null || fmv <= 0) return null
  return Math.round(((fmv - ask) / fmv) * 1000) / 10
}

function normJoinKey(player: string | null | undefined, set: string | null | undefined): string | null {
  if (!player || !set) return null
  return `${String(player).trim().toLowerCase()}|${String(set).trim().toLowerCase()}`
}

// Collapse per-listing (serial-grain) enriched rows into one row per edition
// (Trevor's Market=edition / Sniper=serial split). Used on the legacy
// cached_listings path (Golazos / UFC — tiny feeds where an in-memory group-by
// is fine; AllDay/TS/Pinnacle aggregate at their source instead). Floor ask =
// the group's minimum ask, listedCount = the group size, discount recomputed off
// the floor. Per-serial affordances (serial, single-moment buy link) are dropped
// — those belong on Sniper.
function collapseToEditions(rows: any[]): any[] {
  const groups = new Map<string, any[]>()
  for (const r of rows) {
    const key: string =
      r.editionKey ||
      (r.playerName && r.setName
        ? `${String(r.playerName).toLowerCase().trim()}|${String(r.setName).toLowerCase().trim()}|${String(r.tier ?? "").toLowerCase()}`
        : String(r.id))
    const g = groups.get(key)
    if (g) g.push(r)
    else groups.set(key, [r])
  }
  const out: any[] = []
  for (const g of groups.values()) {
    let rep = g[0]
    let floor: number | null = rep.askPrice
    let fmv: number | null = null
    let listedAt: string | null = rep.listedAt
    for (const r of g) {
      if (r.askPrice != null && (floor == null || r.askPrice < floor)) { floor = r.askPrice; rep = r }
      if (r.fmv != null && (fmv == null || r.fmv > fmv)) fmv = r.fmv
      if (r.listedAt && (!listedAt || Date.parse(r.listedAt) > Date.parse(listedAt))) listedAt = r.listedAt
    }
    out.push({
      ...rep,
      askPrice: floor,
      fmv,
      discount: computeDiscount(floor, fmv),
      listedCount: g.length,
      serialNumber: null,
      // Carry the REPRESENTATIVE (floor-ask) listing's special-serial flag, so
      // ?specialSerials=true means the same thing here as on the modern path:
      // "this edition's headline listing is a #1 or a perfect (#N/N) mint".
      // Before 2026-08-02 this was hardcoded false while the specialSerials
      // predicate ran AFTER the collapse, so the filter could only ever return
      // an EMPTY board on this path (Golazos / UFC). serialNumber stays null —
      // Market is edition-grain and the per-serial affordances still belong on
      // Sniper; this is a flag, not a serial.
      isSpecialSerial: !!rep.isSpecialSerial,
      flowId: null,   // no single on-chain moment at edition grain
      buyUrl: null,   // per-serial listing link belongs on Sniper
      listedAt,
    })
  }
  return out
}

interface EditionRow {
  external_id: string | null
  collection_id: string
  player_name: string | null
  set_name: string | null
  set_id_onchain: number | null
  play_id_onchain: number | null
  badges: string[] | null
}

// Per-collection edition-metadata lookup, keyed by normJoinKey(player, set). It
// backfills the on-chain edition key (TS integer form) + edition-wide badges
// onto market rows that don't carry their own (TS sniper rows arrive with
// edition_key/badge_slugs null — for them this lookup is load-bearing).
//
// PostgREST caps an unbounded select at 1,000 rows, so the old bare .limit(50000)
// silently returned only 1,000 of a collection's editions (TS has ~19k, AllDay
// ~6k) and left most rows un-enriched (null edition links, no badges). The whole
// catalog is now paged in with .range(). The completed map is memoized per
// collection (10-min TTL) so a hot Market surface doesn't rebuild it every
// request — net FEWER queries than the old one-per-request fetch. A partial map
// from a mid-page error is returned but NOT cached, so the next request retries.
const editionLookupCache = new Map<string, { expiresAt: number; map: Map<string, EditionRow> }>()
const EDITION_LOOKUP_TTL_MS = 10 * 60 * 1000
// Disabled under test so each case rebuilds from its own mock (no cross-case bleed).
const EDITION_LOOKUP_MEMO = process.env.NODE_ENV !== "test"

async function loadEditionLookup(collectionId: string): Promise<Map<string, EditionRow>> {
  const nowMs = Date.now()
  if (EDITION_LOOKUP_MEMO) {
    const cached = editionLookupCache.get(collectionId)
    if (cached && cached.expiresAt > nowMs) return cached.map
  }
  const map = new Map<string, EditionRow>()
  const PAGE = 1000
  let complete = true
  try {
    for (let from = 0; from < 60_000; from += PAGE) {
      const { data, error } = await boundedRead((supabaseAdmin as any)
        .from("editions")
        .select("external_id, collection_id, player_name, set_name, set_id_onchain, play_id_onchain, badges")
        .eq("collection_id", collectionId)
        .order("external_id", { ascending: true })
        .range(from, from + PAGE - 1), "api/market/editions")
      if (error) {
        console.log("[/api/market] editions lookup error: " + error.message)
        complete = false
        break
      }
      const rows = (data ?? []) as EditionRow[]
      for (const r of rows) {
        const k = normJoinKey(r.player_name, r.set_name)
        if (!k) continue
        // Keep the most-resolved row when collisions happen — prefer the one
        // with both onchain ids populated.
        const existing = map.get(k)
        const incomingOnchain = r.set_id_onchain != null && r.play_id_onchain != null
        const existingOnchain = existing && existing.set_id_onchain != null && existing.play_id_onchain != null
        if (!existing || (incomingOnchain && !existingOnchain)) map.set(k, r)
      }
      if (rows.length < PAGE) break
    }
  } catch (err) {
    console.log("[/api/market] editions lookup threw: " + (err instanceof Error ? err.message : String(err)))
    complete = false
  }
  if (EDITION_LOOKUP_MEMO && complete) {
    editionLookupCache.set(collectionId, { expiresAt: nowMs + EDITION_LOOKUP_TTL_MS, map })
  }
  return map
}


// ── Modern listings helper (Phase 3.5, 2026-05-26) ──────────────────────────
// The legacy `cached_listings` table the route below reads from is post-Flowty-
// teardown dead for TS (0 rows) and stale for AllDay (~2 weeks). Modern data
// lives in `badge_editions` (TS) and `cached_listings_v2` (AllDay/Golazos/UFC).
// This helper dispatches to the same sniper RPCs the /api/sniper-feed route
// uses and emits rows in the legacy cached_listings response shape so the
// downstream clamp / discount / sort / paginate logic stays untouched.

const TS_COLLECTION_ID_FOR_DISPATCH = "95f28a17-224a-4025-96ad-adf8a4c63bfd"
const ALLDAY_COLLECTION_ID_FOR_DISPATCH = "dee28451-5d62-409e-a1ad-a83f763ac070"
const PINNACLE_COLLECTION_ID_FOR_DISPATCH = "7dd9dd11-e8b6-45c4-ac99-71331f959714"
const GOLAZOS_COLLECTION_ID_FOR_DISPATCH = "06248cc4-b85f-47cd-af67-1855d14acd75"
const CANDY_COLLECTION_ID_FOR_DISPATCH = "209ade70-32c5-4470-bc7c-4793d660f713"
const PANINI_COLLECTION_ID_FOR_DISPATCH = "d1a0a7f5-609a-49f4-a1a7-4eaac55b020b"

// Pinnacle Market source (edition-level, 2026-07-18). Trevor's Market=edition /
// Sniper=serial split: Market shows ONE row per Pinnacle render (= edition) with
// its aggregate market, not individual listed pins. `pinnacle_catalog` is the
// canonical render-grain table and already carries a fresh, direct-chain
// (studio-platform-gql) `floor_ask` per render plus render-keyed FMV — a far more
// complete edition-grain source (~2,095 priced renders) than the live-Flowty
// sniper feed (capped ~96 listed NFTs). We read it directly and reshape into the
// legacy cached_listings row shape so the downstream clamp / discount / sort /
// paginate pipeline stays untouched. editionKey = render_id (the
// /disney-pinnacle/edition/<render_id> route redirects to /pinnacle/moment/<id>).
async function fetchPinnacleModernListings(
  collectionId: string,
  filters: {
    tier: string
    maxPrice: number
    sortBy: string
    // 🚨 ADDED 2026-09-20. These four were parsed from the query string and then
    // applied ONLY in the legacy `cached_listings` fall-through below — which a
    // modern arm never reaches. So Set / Series / Character / Min-price were
    // silently DROPPED here while the UI showed them as active filters.
    //
    // Measured on production before fixing: asking Pinnacle for
    // `set=Pixar Animation Studios • Toy Story Vol.1` returned rows from Beauty
    // and the Beast, Star Wars Alphabet, The Jungle Book and Cats & Dogs — not
    // one row from the requested set, `diagnostics.source: "modern"`.
    // ⚠ The same probe on Top Shot (`set=Base Set`) returned "WNBA Base Set" and
    // "Archive Set 2014-19", so this is NOT Pinnacle-specific; the Top Shot and
    // All Day arms are RPCs and need their own fix (known-issues).
    sets: string[]
    seriesList: string[]
    player: string
    minPrice: number
  },
): Promise<any[] | null> {
  try {
    const s = filters.sortBy
    const build = () => {
    let q = (supabaseAdmin as any)
      .from("pinnacle_catalog")
      .select("render_id, character_name, set_name, series_name, variant, total_minted, floor_ask, fmv_usd, fmv_confidence, thumbnail_url, floor_ask_updated_at")
      .not("floor_ask", "is", null)
      .gt("floor_ask", 0)
      // Only surface renders whose floor is currently maintained — a stale floor
      // whose listing has since been pulled shouldn't render as a live market row.
      .gte("floor_ask_updated_at", new Date(Date.now() - 3 * 24 * 60 * 60 * 1000).toISOString())
    // The variant ("Golden"), which this row reports as its tier. Until 2026-12-28 it was accepted and ignored: a
    // `?tier=Golden` link opened the whole board. The caller upper-cases it, so the match ignores case; a typed
    // % or _ is a literal.
    if (filters.tier && filters.tier !== "all") q = q.ilike("variant", filters.tier.replace(/[\\%_]/g, "\\$&"))
    if (filters.maxPrice > 0) q = q.lte("floor_ask", filters.maxPrice)
    // ⚠ `ilike %name%` and NOT `.in("set_name", …)`. `pinnacle_catalog.set_name`
    // carries stray leading/trailing whitespace on 22 of its 169 distinct names
    // (" Lucasfilm Ltd. • Star Wars Alphabet Vol.1", "… Mandalorian Vol.1 "),
    // while the row this API returns — and therefore the value the UI sends
    // back as a filter — is TRIMMED. An equality filter would silently match
    // nothing for those 22 and render as "no listings in this set".
    //
    // ⛔ A substring pattern can over-match ("Vol.1" inside a future "Vol.10"),
    // so the DB filter only NARROWS and the exact trim-equality pass below
    // decides. Measured today: 169 trimmed names, 0 substring collisions — but
    // that is a dated sample, and the in-memory pass is what makes it safe
    // regardless.
    q = applyBrowseFilters(q, { set: "set_name", player: "character_name", price: "floor_ask", series: "series_name" }, filters)
    // PostgREST hard-caps reads at 1,000 rows, so order the fetch by the SAME
    // dimension the UI sort leads with — otherwise a fixed cheapest-first window
    // would hide the expensive renders under "Price ↓" / "FMV ↓". Final ordering
    // is still applied authoritatively in-memory downstream.
    if (s === "price_desc") q = q.order("floor_ask", { ascending: false, nullsFirst: false })
    else if (s === "fmv_desc") q = q.order("fmv_usd", { ascending: false, nullsFirst: false })
    else if (s === "fmv_asc") q = q.order("fmv_usd", { ascending: true, nullsFirst: false })
    else if (s === "recent" || s === "listed_desc") q = q.order("floor_ask_updated_at", { ascending: false, nullsFirst: false })
    else q = q.order("floor_ask", { ascending: true, nullsFirst: false }) // price_asc + discount (computed downstream)
    // Deterministic tiebreak on the table's unique key (paging needs it).
    return q.order("render_id", { ascending: true })
    }

    // ⚠ DISCOUNT SORTS READ THE WHOLE LIVE CATALOG (#146 (1), 2026-09-26).
    // pinnacle_catalog has no discount column to order by, so a discount sort
    // took the 1,000 CHEAPEST renders and ranked those — 1,357 of the 2,357 live
    // renders (measured) could never appear under "Discount ↓/↑". The live
    // population is small enough to page in full; the downstream mapper
    // computes discount and sorts authoritatively.
    // ⛔ A failed read returns NULL, never [] — cached_listings holds ZERO
    // Pinnacle rows, so [] fell through to a confident "no listings".
    // 2026-09-28: EVERY sort pages the whole live catalog, not only discount.
    // A single 1,000-row page capped the board's total at 1,000 and left pages
    // past row 1,000 empty while 2,413 pins were listed (measured).
    const PAGE = 1000
    const MAX_PAGES = 10
    const data: any[] = []
    for (let page = 0; page < MAX_PAGES; page++) {
      const { data: rows, error } = await boundedRead(
        build().range(page * PAGE, page * PAGE + PAGE - 1),
        "api/market/pinnacle_catalog",
      )
      if (error) {
        console.log("[/api/market] pinnacle catalog fetch err:", error.message ?? String(error))
        return null
      }
      data.push(...(rows ?? []))
      if ((rows?.length ?? 0) < PAGE) break
      // A read that fills every page is a PARTIAL population presented as
      // whole — refuse it rather than publish it (4× today's live count).
      if (page === MAX_PAGES - 1) {
        console.log(`[/api/market] pinnacle catalog exceeded ${MAX_PAGES * PAGE} rows — refusing a partial board`)
        return null
      }
    }
    // EXACT pass. The DB filters above narrow; these decide, on the same
    // trimmed value the caller sent. Multi-select sets are handled here rather
    // than in the query because PostgREST cannot express "trim(col) IN (…)".
    const rows: any[] = exactSetMatch(data ?? [], filters.sets, "set_name")
    return rows.map((r: any) => ({
      id: `pinnacle:${r.render_id}`,
      flow_id: null,                 // edition-grain row — no single on-chain moment
      moment_id: null,
      edition_key: r.render_id,      // canonical Pinnacle edition key
      player_name: r.character_name ?? null,
      team_name: null,
      set_name: r.set_name != null ? String(r.set_name).trim() : null,
      series_name: r.series_name ?? null,
      tier: r.variant ?? null,       // Pinnacle variant type (Standard / Colored Enamel / …)
      serial_number: null,
      circulation_count: r.total_minted != null ? Number(r.total_minted) : null,
      ask_price: r.floor_ask != null ? Number(r.floor_ask) : null,
      fmv: r.fmv_usd != null ? Number(r.fmv_usd) : null,
      adjusted_fmv: r.fmv_usd != null ? Number(r.fmv_usd) : null,
      discount: null,                // recomputed downstream from floor vs fmv
      confidence: r.fmv_confidence ?? null,
      source: "pinnacle",
      buy_url: null,
      // List thumbnail: the cropped render (~4x lighter than the full 2880px PNG
      // a Market page otherwise loads 50 of). Only our own resolver URL gets the
      // variant; anything else passes through unchanged.
      thumbnail_url: pinnacleListThumb(r.thumbnail_url),
      badge_slugs: null,             // Pinnacle has no edition-wide badges
      listed_count: null,            // catalog floor is a floor, not a live-count
      listing_resource_id: null,
      storefront_address: null,
      is_locked: false,
      raw_data: null,
      listed_at: r.floor_ask_updated_at ?? null,
      cached_at: r.floor_ask_updated_at ?? null,
      collection_id: collectionId,
    }))
  } catch (err) {
    console.log("[/api/market] pinnacle catalog fetch threw:", err instanceof Error ? err.message : String(err))
    return null
  }
}

// AllDay Market source (edition-level, 2026-07-18). Same Market=edition split:
// one row per AllDay edition with an active listing, carrying floor ask, live
// listed-count, edition-wide badges, and render-keyed FMV. Backed by the
// service-role-only get_allday_market_editions RPC (aggregates 80k+ active
// cached_listings_v2 rows in SQL — grouping the 500-capped per-listing feed
// in-route would miss floors for ~90% of editions). editionKey = external_id
// (the canonical wmc edition_key shape for AllDay).
// A Top Shot / All Day modern read that FAILED (error or timeout). Thrown rather
// than returned as [] (indistinguishable from "no listings", and the legacy
// fall-through then served a dead/stale cached_listings board at HTTP 200 with
// the 90 s success cache) or as null (which already means "this collection has
// no modern arm"). The handler answers 503 no-store, like Candy/Panini/Pinnacle.
class MarketModernReadFailed extends Error {}

type OwnedParam = "owned" | "not_owned" | null

type EditionMarketFilters = {
  tier: string; maxPrice: number; sortBy: string; limit: number
  sets: string[]; seriesList: string[]; player: string; minPrice: number
  teams: string[]; badges: string[]; hasBadges: boolean; ownedWallet: string | null; owned: OwnedParam
}

// EDITION_MARKET_ARMS lives in lib/market/edition-market-arms.ts, shared with
// /api/market/filter-options.

async function fetchAllDayMarketEditions(filters: EditionMarketFilters): Promise<any[]> {
  return fetchEditionMarketEditions(EDITION_MARKET_ARMS.allday, filters)
}

async function fetchEditionMarketEditions(
  arm: (typeof EDITION_MARKET_ARMS)[keyof typeof EDITION_MARKET_ARMS],
  filters: EditionMarketFilters,
): Promise<any[]> {
  let rpcSort: string
  if (filters.sortBy === "recent" || filters.sortBy === "listed_desc") rpcSort = "listed_desc"
  else if (filters.sortBy.startsWith("price")) rpcSort = filters.sortBy
  else if (filters.sortBy === "fmv_desc") rpcSort = "fmv_desc"
  else if (filters.sortBy === "discount_desc") rpcSort = "discount_desc"
  // #146 (1), 2026-09-26: the ascending keys have their own ORDER BY branches
  // (migration audit_20260926_market_rpcs_take_fmv_asc_and_discount_asc). They
  // used to fall to listed_desc, so the window was cut by the wrong key.
  else if (filters.sortBy === "fmv_asc") rpcSort = "fmv_asc"
  else if (filters.sortBy === "discount_asc") rpcSort = "discount_asc"
  else rpcSort = "listed_desc"

  const { data, error } = await boundedRead((supabaseAdmin as any).rpc(arm.rpc, {
    p_min_discount: 0,
    p_max_price: filters.maxPrice > 0 ? filters.maxPrice : 0,
    p_rarity: filters.tier && filters.tier !== "all" ? filters.tier : "all",
    p_team: "all",
    p_sort_by: rpcSort,
    p_limit: Math.max(filters.limit, 500),
    ...rpcBrowseFilterArgs(filters),
  }), `api/market/${arm.rpc}`)
  if (error) {
    console.log(`[/api/market] ${arm.source} editions fetch err:`, error.message)
    throw new MarketModernReadFailed(`${arm.rpc}: ${error.message}`)
  }
  const cappedByEdition = await readCappedByEditionId(
    (data ?? []).map((r: any) => ({ key: r.edition_id, fmv: r.fmv_usd, confidence: r.confidence })),
  )
  return (data ?? []).map((r: any) => ({
    id: `${arm.source}-ed:${r.external_id ?? r.edition_id}`,
    flow_id: null,                 // edition-grain — no single moment / per-serial listing
    moment_id: null,
    edition_key: r.external_id ?? null,
    player_name: r.player_name ?? null,
    team_name: r.team_name ?? null,
    set_name: r.set_name ?? null,
    series_name: r.series_name ?? null,
    tier: r.tier ? String(r.tier).replace("MOMENT_TIER_", "") : null,
    serial_number: null,
    circulation_count: r.circulation_count != null ? Number(r.circulation_count) : null,
    ask_price: r.floor_ask != null ? Number(r.floor_ask) : null,
    fmv: r.fmv_usd != null ? Number(r.fmv_usd) : null,
    adjusted_fmv: r.fmv_usd != null ? Number(r.fmv_usd) : null,
    discount: r.discount_pct != null ? Number(r.discount_pct) : null,
    confidence: r.confidence ?? null,
    source: arm.source,
    buy_url: null,
    thumbnail_url: r.thumbnail_url ?? null,
    badge_slugs: Array.isArray(r.badges) ? r.badges : null,   // edition-wide badges from the RPC
    listed_count: r.listed_count != null ? Number(r.listed_count) : null,
    listing_resource_id: null,
    storefront_address: null,
    is_locked: false,
    raw_data: null,
    listed_at: r.last_listed_at ?? null,
    // The ask-age stamp is the FLOOR row's last on-chain verification
    // (`floor_ask_verified_at`, 2026-10-20), never `last_listed_at`: that is the
    // edition's NEWEST listing's posting time, not the floor ask's, and both arms'
    // stamp kind is "checked", so it would claim a check that never happened.
    // NULL (no floor row ever verified) renders no stamp.
    cached_at: r.floor_ask_verified_at ?? null,
    collection_id: arm.collectionId,
    // #215: true when this ASK_ONLY price is capped at the edition's sales
    // (_salescap / _histcap). null = not checked (or not ASK_ONLY).
    fmv_capped: r.edition_id ? (cappedByEdition.get(String(r.edition_id)) ?? null) : null,
  }))
}


/** The browse filters as RPC arguments, for the two arms served by an RPC
 *  (`get_topshot_sniper_deals_v3`, `get_allday_market_editions_v4`, migrations
 *  `audit_20260923_market_rpcs_take_the_browse_filters`,
 *  `audit_20261014_market_rpcs_v2_multi_team_and_badges` and
 *  `audit_20261015_market_rpcs_v3_owned_filter`). The RPC applies them
 *  BEFORE its LIMIT, which is the only place they can be honest (register #129).
 *
 * ⚠ A key is sent ONLY when its filter is set, so an unfiltered request makes
 * exactly the call it always made — nothing new can fail on the default path.
 * Sets are sent trimmed; the RPC compares them to a trimmed `set_name`.
 *
 * Teams (2026-10-14): ALL selected teams go as `p_teams` — the v1 RPCs took one
 * `p_team`, so a 2-team pick filtered by the first only. Badges: `p_badges` /
 * `p_has_badges` filter against market_edition_badges (the canonical rule,
 * refreshed hourly) before the LIMIT; they used to run only in memory over the
 * ≤500-row window, so a badge carried outside it answered "no listings". The
 * route still re-checks badges live on the rows it gets back. */
function rpcBrowseFilterArgs(f: {
  sets: string[]; seriesList: string[]; player: string; minPrice: number
  teams: string[]; badges: string[]; hasBadges: boolean; ownedWallet: string | null; owned: OwnedParam
}): Record<string, unknown> {
  const args: Record<string, unknown> = {}
  const sets = f.sets.map((x) => x.trim()).filter(Boolean)
  if (sets.length > 0) args.p_sets = sets
  if (f.seriesList.length > 0) args.p_series = f.seriesList
  if (f.player) args.p_player = f.player
  if (f.minPrice > 0) args.p_min_price = f.minPrice
  const teams = f.teams.map((x) => x.trim()).filter(Boolean)
  if (teams.length > 0) args.p_teams = teams
  if (f.badges.length > 0) args.p_badges = f.badges
  else if (f.hasBadges) args.p_has_badges = true
  // Owned / Not owned (2026-10-15): checked against the wallet's moments in the
  // RPC, over the whole market — it used to run in the browser over the page.
  if (f.owned && f.ownedWallet) {
    args.p_wallet = f.ownedWallet
    args.p_owned = f.owned
  }
  return args
}

/** The browse filters the modern arms used to DROP (register #129), applied to a
 *  PostgREST query over whatever this arm's columns happen to be called.
 *
 * 🚨 ONE IMPLEMENTATION, DELIBERATELY. The Pinnacle and Candy arms need the same
 * four filters against different column names (`character_name` vs
 * `player_name`, `floor_ask` vs `ask_usd`), and CLAUDE.md's rule for exactly
 * this shape is that a second copy drifts — it has cost this repo five times.
 * Add an arm by passing its column map, never by pasting the body.
 *
 * ⚠ THE SET FILTER ONLY NARROWS. A `%name%` pattern is used because a stored
 * name may carry stray leading/trailing whitespace while the row this API
 * returns — and therefore the value the UI sends back — is TRIMMED, so equality
 * would match NOTHING for those rows and render as "no listings in this set"
 * (22 of Pinnacle's 169 names are like this). A pattern can over-match, so
 * `exactSetMatch` below DECIDES. Never use one without the other.
 */
function applyBrowseFilters(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  q: any,
  /** `item`: a second name column searched with the player, for boards whose rows can have no player (Candy comics). */
  cols: { set: string; player: string; price: string; series?: string; item?: string },
  f: { sets: string[]; seriesList: string[]; player: string; minPrice: number },
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
): any {
  if (f.minPrice > 0) q = q.gte(cols.price, f.minPrice)
  // A single set can be narrowed in the DB; a multi-select cannot, because
  // PostgREST has no "trim(col) IN (…)". Both are settled by exactSetMatch.
  if (f.sets.length === 1) q = q.ilike(cols.set, `%${f.sets[0]}%`)
  // ⚠ 2026-11-14: and a MULTI-select is narrowed too — as an OR of the same substring matches.
  // Unnarrowed, the arm read the board's price-ordered window (500 of ~4.6k Panini editions) and
  // filtered THAT in memory, so two expensive parallels outside the window answered "No listings
  // match these filters" (#129's shape). Each value is double-quoted for PostgREST's or() grammar
  // (a set name can carry commas and parentheses); `"` and `\` are backslash-escaped. Over-matches
  // ("Vol.1" in "Vol.10") are still dropped by exactSetMatch.
  else if (f.sets.length > 1) {
    q = q.or(postgrestOrIlike(cols.set, f.sets))
  }
  if (f.player) {
    q = cols.item
      ? q.or([cols.player, cols.item].map((c) => postgrestOrIlike(c, [f.player])).join(","))
      : q.ilike(cols.player, `%${f.player}%`)
  }
  if (cols.series && f.seriesList.length > 0) q = q.in(cols.series, f.seriesList)
  return q
}

/** The EXACT half of the set filter — compares on the same trimmed value the
 *  caller sent, so a substring over-match ("Vol.1" inside "Vol.10") is dropped. */
function exactSetMatch<T extends Record<string, unknown>>(
  rows: T[],
  sets: string[],
  setCol: string,
): T[] {
  if (sets.length === 0) return rows
  const want = new Set(sets.map((x) => x.trim()))
  return rows.filter((r) => want.has(String(r[setCol] ?? "").trim()))
}

// Candy MLB (Solana / Metaplex Core) — the ONLY non-Flow arm in this route.
//
// ⚠ THE REST OF THIS FILE IS FLOW-SHAPED, and Candy has none of the Flow
// furniture: no `flow_id`, no listing resource id, no storefront address, no
// lock. Those fields are emitted as NULL rather than filled with a plausible
// stand-in — `token_mint` is the Solana per-serial identity and putting it in
// `flow_id` would make a Solana mint address flow into every downstream reader
// that believes that column names a Flow NFT.
//
// ⚠ SOURCE IS candy_market_board, NOT candy_deals_board. The deals view keeps
// only listings priced below BOTH FMV and the median sale — measured
// 2026-09-12, 233 of the 1,821 active listings. Browsing a market through a
// deals filter would publish "the Candy market" about 13% of it with the
// expensive 87% silently gone, and nothing on the page would say so.
//
// ⚠ `source` IS PER ROW, from `candy_listings.venue` (2026-10-10). Until then
// every Candy ask came from the Magic Eden sweep (census 2026-09-12: all 1,821
// active at one auction house, Magic Eden v2). Candy became an OpenSea Solana
// launch partner on 2026-08-31, and /api/candy-opensea-listings-indexer now
// writes venue='opensea' rows; each row names and links the venue that
// reported it. See docs/reference/chain-strategy.md.
/** A Candy listing is live when the whole-book sweep re-saw it within this window of its newest sweep. */
const CANDY_MARKET_RESEEN_HOURS = 12

async function fetchCandyMarketListings(
  filters: {
    tier: string; maxPrice: number; sortBy: string; limit: number
    // Register #129 — dropped here too until 2026-09-20. ⓘ Candy's Set chip was
    // the harmless one: `candy_market_board` carries exactly ONE distinct
    // set_name over 2,144 rows, so filtering by it returned everything, which
    // happened to be right. The Player typeahead and Min price were NOT
    // harmless. ⚠ No `series_name` column exists on this board, so no series
    // filter is offered — the chip has no options to build from, which is the
    // honest outcome rather than a silent no-op.
    sets: string[]; seriesList: string[]; player: string; minPrice: number
    /** 2026-11-26: the league / brand scope (?property=) — a publisher_properties slug the caller VERIFIED; null = every brand. */
    candyProperty?: string | null
  }
): Promise<any[] | null> {
  // ⚠ 2026-10-26: candy_market_board keeps every `is_active` row, and the 3-hourly
  // whole-book sweep does NOT always flip a listing it stopped seeing — measured:
  // 108 of 1,498 board rows last re-seen 3+ days ago (oldest 07-26), all shown as
  // live asks. The edition page's "% Listed", the floor CTA and candy_listing_floor
  // already gate on "re-seen within 12 h"; this arm now does too, RELATIVE TO THE
  // BOOK'S OWN NEWEST SWEEP — so a sweep outage shows the last complete book (each
  // row still carries its own age) instead of an empty market.
  const { data: newest, error: newestErr } = await boundedRead(
    (supabaseAdmin as any)
      .from("candy_listings")
      .select("last_seen_at")
      .eq("is_active", true)
      .not("last_seen_at", "is", null)
      .order("last_seen_at", { ascending: false })
      .limit(1),
    "api/market/candy_book_newest",
  )
  if (newestErr) {
    console.log("[/api/market] candy book-age read err:", newestErr.message)
    return null
  }
  const bookNewest = (newest ?? [])[0]?.last_seen_at as string | undefined
  const reSeenSince = bookNewest
    ? new Date(Date.parse(bookNewest) - CANDY_MARKET_RESEEN_HOURS * 3600_000).toISOString()
    : null

  // Scoped: candy_market_board_for_property(slug) returns the view's own rows for that brand (migration
  // 20261126211340), so every filter, sort and limit below applies unchanged.
  const candyDb = supabaseAdmin as any
  // 2026-12-11: the stored copy of the board while its refresh stamp is fresh, the
  // live view otherwise — see lib/candy/stored-market-board.ts (same rows; the view
  // costs ~63k buffers per request and its first cold read failed at the 8 s bound).
  const board = await candyMarketBoardSource(candyDb)
  let q = (filters.candyProperty
    ? candyDb.rpc(board.propertyRpc, { p_slug: filters.candyProperty })
    : candyDb.from(board.table))
    .select(
      "token_mint, edition_id, external_id, player_name, edition_name, set_name, team_name, tier, circulation_count, thumbnail_url, serial_number, ask_usd, fmv_usd, confidence, discount_pct, seller, first_seen_at, last_seen_at, venue, venue_url"
    )
  if (reSeenSince) q = q.gte("last_seen_at", reSeenSince)
  if (filters.tier && filters.tier !== "all") q = q.eq("tier", filters.tier.toUpperCase())
  if (filters.maxPrice > 0) q = q.lte("ask_usd", filters.maxPrice)
  // 2026-12-29: 4,540 of 7,488 live Candy asks were comics, tickets and collectibles with no player, so
  // "Batman" (1,005 asks) answered "no listings". The item's own name is searched too.
  q = applyBrowseFilters(q, { set: "set_name", player: "player_name", price: "ask_usd", item: "edition_name" }, filters)

  // Sort is pushed to Postgres so the limit below takes the RIGHT rows, not an
  // arbitrary 500 that the client then sorts into a wrong answer.
  if (filters.sortBy === "price_desc") q = q.order("ask_usd", { ascending: false })
  else if (filters.sortBy === "fmv_desc") q = q.order("fmv_usd", { ascending: false, nullsFirst: false })
  else if (filters.sortBy === "discount_desc") q = q.order("discount_pct", { ascending: false, nullsFirst: false })
  // "FMV ↑" / "Discount ↑" used to fall to ask ascending, so the 500-row window
  // was the 500 cheapest listings (of ~1,900) re-sorted — not the market's lowest
  // FMV or smallest discount (#146 (1), 2026-09-26).
  else if (filters.sortBy === "fmv_asc") q = q.order("fmv_usd", { ascending: true, nullsFirst: false })
  else if (filters.sortBy === "discount_asc") q = q.order("discount_pct", { ascending: true, nullsFirst: false })
  else if (filters.sortBy === "recent" || filters.sortBy === "listed_desc") q = q.order("first_seen_at", { ascending: false, nullsFirst: false })
  else q = q.order("ask_usd", { ascending: true })

  const { data, error } = await boundedRead(q.limit(Math.max(filters.limit, 500)), `api/market/${board.table}`)
  if (error) {
    console.log("[/api/market] candy fetch err:", error.message)
    // ⚠ null, NOT []. An empty array reads as "the Candy market is empty" and
    // falls through to the legacy cached_listings query, which holds no Candy
    // rows at all — so a failed read would render as a confidently empty market.
    return null
  }

  // The exact half of the set filter — see applyBrowseFilters. A no-op when no
  // set was requested, and the only thing that makes the `%name%` narrowing safe.
  // ⚠ Compares `set_name`, which is what the row below reports as `setName`
  // (its `?? edition_name` fallback is a DISPLAY fallback and must not become a
  // second thing the filter matches on — that would let an edition name satisfy
  // a set filter).
  const rows = exactSetMatch(data ?? [], filters.sets, "set_name")

  // Candy's edition designations (Rookie / First Mint, from Candy's published
  // checklist — lib/chains/solana/candy-checklist.ts) ride editions.badges, which
  // candy_market_board does not carry. One extra read for the editions on this
  // page. The Rainbow colour is NOT repeated here: it is the parallel, which the
  // row already names. A failed read degrades to NO badges — an absence, never a
  // claim — and never fails the market read.
  const badgesByEdition = new Map<string, string[]>()
  const editionIds = [...new Set(rows.map((r: any) => r.edition_id).filter(Boolean))]
  if (editionIds.length > 0) {
    const { data: eds, error: edErr } = await boundedRead(
      (supabaseAdmin as any).from("editions").select("id, badges").in("id", editionIds),
      "api/market/candy_edition_badges",
    )
    if (edErr) console.log("[/api/market] candy badges read err:", edErr.message)
    for (const e of (eds ?? []) as { id: string; badges: string[] | null }[]) {
      const b = (e.badges ?? []).filter((t) => typeof t === "string" && !/^Rainbow \(/.test(t))
      if (b.length) badgesByEdition.set(e.id, b)
    }
  }

  // "# Listed" (2026-10-26): copies of the row's EDITION listed and re-seen in
  // 12 h — candy_listing_floor.confirmed_listing_count, the count the edition
  // page's "% Listed" uses. The column read "—" on every Candy row. A failed read
  // leaves it null ("—", unknown), never 0; an edition absent from the view (no
  // confirmed listing) cannot be on this board, so it is null too, not 0.
  const listedByEdition = new Map<string, number>()
  if (editionIds.length > 0) {
    const { data: fl, error: flErr } = await boundedRead(
      (supabaseAdmin as any).from(board.listedCountTable).select("edition_id, confirmed_listing_count").in("edition_id", editionIds),
      "api/market/candy_listed_counts",
    )
    if (flErr) console.log("[/api/market] candy listed-count read err:", flErr.message)
    for (const f of (fl ?? []) as { edition_id: string; confirmed_listing_count: number | null }[]) {
      const n = f.confirmed_listing_count != null ? Number(f.confirmed_listing_count) : NaN
      if (Number.isFinite(n) && n > 0) listedByEdition.set(f.edition_id, n)
    }
  }

  return rows.map((r: any) => ({
    id: r.token_mint ?? `${CANDY_COLLECTION_ID_FOR_DISPATCH}:${r.edition_id}`,
    flow_id: null,
    moment_id: r.token_mint ?? null,
    // ⛔ The row's OWN edition key (2026-09-25). Without it the shared mapper falls
    // back to a player+set lookup, and every Candy printing of a player shares
    // both — the lookup keeps the base card, so a Mike Trout PINK listing linked to
    // /candy-mlb/edition/mike-trout and showed the base card's edition stats.
    edition_key: r.external_id ?? null,
    player_name: r.player_name ?? null,
    item_name: r.edition_name ?? null,
    team_name: r.team_name ?? null,
    set_name: r.set_name ?? r.edition_name ?? null,
    series_name: null,
    tier: r.tier ? String(r.tier).toUpperCase() : null,
    subedition_name: null,
    serial_number: r.serial_number ?? null,
    circulation_count: r.circulation_count ?? null,
    ask_price: r.ask_usd != null ? Number(r.ask_usd) : null,
    fmv: r.fmv_usd != null ? Number(r.fmv_usd) : null,
    adjusted_fmv: r.fmv_usd != null ? Number(r.fmv_usd) : null,
    discount: r.discount_pct != null ? Number(r.discount_pct) : null,
    confidence: r.confidence ?? null,
    // Per-row venue (2026-10-10). Anything not reported by the OpenSea feed —
    // including every row from before the column existed — is a Magic Eden ask,
    // which is what the column defaults to.
    // ⚠ An OpenSea ask links ONLY to the item URL OpenSea itself returned
    // (`venue_url`, stored by the OpenSea indexer). With none stored the CTA is
    // omitted — never a Magic Eden link it is not listed at, never a built
    // OpenSea URL (RPC could not verify the Solana item-page format).
    // 2026-12-06: the chain lane now stores opensea.io/item/solana/<asset id> (format measured that day:
    // lib/candy/opensea-chain-listings.ts), so these rows carry a buy link from its next run.
    source: r.venue === "opensea" ? "opensea" : "magic_eden",
    buy_url:
      r.venue === "opensea"
        ? (typeof r.venue_url === "string" && r.venue_url ? r.venue_url : null)
        : r.token_mint
          ? `https://magiceden.io/item-details/${r.token_mint}`
          : null,
    thumbnail_url: r.thumbnail_url ?? null,
    badge_slugs: badgesByEdition.get(r.edition_id) ?? null,
    listed_count: listedByEdition.get(r.edition_id) ?? null,
    listing_resource_id: null,
    storefront_address: null,
    is_locked: false,
    raw_data: null,
    listed_at: r.first_seen_at ?? null,
    cached_at: r.last_seen_at ?? null,
    collection_id: CANDY_COLLECTION_ID_FOR_DISPATCH,
  }))
}

// ── Panini Market source (2026-09-25, published with Overview + Market) ──────
// `panini_market_board` (migration 20260926041904): one row per bridged Panini
// edition with at least one ask CONFIRMED by a walk in the last 7 days — lowest
// ask, listed-serial count, when it was last confirmed, and the edition's FMV
// from edition_fmv_current. Edition grain, like All Day and Pinnacle.
//
// ⚠ LISTING-GATED BY CONSTRUCTION: Panini publishes no checklist, so a card
// exists to RPC only once it has been listed. The response carries `coverage`
// (panini_coverage_summary) and the Market tab renders it beside the rows.
//
// ⚠ PANINI IS NOT A CHAIN WITH WALLETS, and the Flow furniture is NULL rather
// than filled with a stand-in: no flow_id, no moment id, no storefront, no lock.
// `buy_url` is the edition's page on Panini's own marketplace, where the psku
// (`external_id`) is the recorded identifier the ingest walk itself navigates to.
async function fetchPaniniMarketListings(
  filters: {
    tier: string; maxPrice: number; sortBy: string; limit: number
    sets: string[]; seriesList: string[]; player: string; minPrice: number
    // 2026-11-26: the league / brand scope (?property=) as Panini set ids; null = every product.
    paniniSetIds?: number[] | null
  }
): Promise<any[] | null> {
  const window = Math.max(filters.limit, 500)
  // ⭐ STORED COPY FIRST (2026-11-19, `mv_panini_market_board`, refreshed hourly):
  // the live view aggregates every listed serial per read (~500k buffers; cold reads
  // passed the 8 s bound and 503'd the tab — register R152). `readBoard(STORED)` runs
  // the same filters and order on the copy; the live view is read only when the copy
  // errors, carries no `computed_at`, or is older than PANINI_BOARD_MAX_AGE_MS — a
  // stalled refresher costs speed, never truth.
  const readBoard = async (source: string): Promise<{ data: any[] | null; error: { message: string } | null }> => {
  const build = () => {
    const q = (supabaseAdmin as any)
      .from(source)
      .select(
        "external_id, player_name, set_name, tier, circulation_count, thumbnail_url, low_ask_usd, listed_count, ask_confirmed_at, fmv_usd, confidence, discount_pct"
          + (source === PANINI_BOARD_STORED ? ", computed_at" : "")
      )
    let f = q
    if (filters.tier && filters.tier !== "all") f = f.eq("tier", filters.tier.toUpperCase())
    if (filters.maxPrice > 0) f = f.lte("low_ask_usd", filters.maxPrice)
    // The scope is narrowed AT THE SOURCE (register #129: never by filtering the truncated window). A card
    // key is `packcard-<setId>_…`; LIKE's `_` is a one-character wildcard, so the exact set id is re-checked
    // on the rows below (paniniSetIdOf) — an over-match can cost a row of window, never a wrong row shown.
    if (filters.paniniSetIds) f = f.or(filters.paniniSetIds.map((id) => `external_id.like.packcard-${id}_*`).join(","))
    return applyBrowseFilters(f, { set: "set_name", player: "player_name", price: "low_ask_usd" }, filters)
  }
  const order = (q: any) => {
    if (filters.sortBy === "price_desc") q = q.order("low_ask_usd", { ascending: false })
    else if (filters.sortBy === "fmv_desc") q = q.order("fmv_usd", { ascending: false, nullsFirst: false })
    else if (filters.sortBy === "discount_desc") q = q.order("discount_pct", { ascending: false, nullsFirst: false })
    else if (filters.sortBy === "discount_asc") q = q.order("discount_pct", { ascending: true, nullsFirst: false })
    else if (filters.sortBy === "recent" || filters.sortBy === "listed_desc") q = q.order("ask_confirmed_at", { ascending: false, nullsFirst: false })
    else q = q.order("low_ask_usd", { ascending: true })
    // Deterministic tiebreak on the view's unique key.
    return q.order("external_id", { ascending: true })
  }

  // ⚠ DISCOUNT SORTS FETCH THE NON-LOW WINDOW FIRST (2026-09-25). The shared
  // mapper demotes LOW-confidence rows below verified ones, but it only reorders
  // the rows it was GIVEN: ordering the whole board by discount filled the
  // 500-row window with LOW rows (312 of the top 500), so ~109 of the 293
  // non-LOW editions with a real discount could not be reached under
  // "Discount ↓". The LOW rows ride in a second window, after.
  const discountSort = filters.sortBy === "discount_desc" || filters.sortBy === "discount_asc"
  let data: any[] | null
  let error: { message: string } | null
  if (discountSort) {
    const [hi, lo] = await Promise.all([
      boundedRead(order(build().neq("confidence", "LOW")).limit(window), `api/market/${source}`),
      boundedRead(order(build().eq("confidence", "LOW")).limit(window), `api/market/${source}_low`),
    ])
    error = hi.error ?? lo.error ?? null
    data = error ? null : [...(hi.data ?? []), ...(lo.data ?? [])]
  } else {
    const r = await boundedRead(order(build()).limit(window), `api/market/${source}`)
    error = r.error
    data = r.data
  }
  return { data, error }
  }

  let { data, error } = await readBoard(PANINI_BOARD_STORED)
  const storedUsable = !error && paniniStoredBoardIsFresh(data, Date.now())
  if (!storedUsable) {
    if (error) console.log("[/api/market] panini stored board err, reading live:", error.message)
    ;({ data, error } = await readBoard(PANINI_BOARD_LIVE))
  }
  if (error) {
    console.log("[/api/market] panini fetch err:", error.message)
    // null, NOT []: an empty array would read as "the Panini market is empty".
    return null
  }
  const scopeIds = filters.paniniSetIds ? new Set(filters.paniniSetIds) : null
  const rows = exactSetMatch(data ?? [], filters.sets, "set_name").filter((r: { external_id?: string | null }) => {
    if (!scopeIds) return true
    const id = paniniSetIdOf(r.external_id)
    return id !== null && scopeIds.has(id)
  })
  return rows.map((r: any) => ({
    id: `${PANINI_COLLECTION_ID_FOR_DISPATCH}:${r.external_id}`,
    flow_id: null,
    moment_id: null,
    edition_key: r.external_id ?? null,
    player_name: r.player_name ?? null,
    team_name: null, // a nation is not a team (go-live doc gap 3)
    set_name: r.set_name ?? null,
    series_name: null,
    tier: r.tier ? String(r.tier).toUpperCase() : null,
    subedition_name: null,
    serial_number: null,
    circulation_count: r.circulation_count ?? null,
    listed_count: r.listed_count ?? null,
    ask_price: r.low_ask_usd != null ? Number(r.low_ask_usd) : null,
    fmv: r.fmv_usd != null ? Number(r.fmv_usd) : null,
    adjusted_fmv: r.fmv_usd != null ? Number(r.fmv_usd) : null,
    discount: r.discount_pct != null ? Number(r.discount_pct) : null,
    confidence: r.confidence ?? null,
    // LOW is Panini's MOST COMMON confidence (2,491 of 5,094 editions,
    // 2026-09-25) and its discounts read absurdly on live data — a $2 ask
    // against a $72.92 LOW FMV rendered as −97% at the top of discount sort.
    // Flagged so the shared mapper demotes it and shows "⚠ thin data", the
    // treatment ASK_ONLY already gets.
    fmv_low_confidence: String(r.confidence ?? "").toUpperCase() === "LOW",
    source: "panini",
    buy_url: r.external_id
      ? `https://nft.paniniamerica.net/marketplace-details/${encodeURIComponent(r.external_id)}.html`
      : null,
    // Panini's stored thumbnails are RELATIVE paths ("pack/1038/thumbnail/…").
    // Until 2026-09-27 no host was known and this was NULL (a relative src 404s
    // on our domain). The host is now MEASURED — 50 of 50 sampled paths resolve
    // on assets.paniniamerica.net/catalog/product/ (lib/panini/assets.ts) — and
    // anything that is not a safe relative path still maps to null.
    thumbnail_url: paniniAssetUrl(r.thumbnail_url),
    badge_slugs: null,
    listing_resource_id: null,
    storefront_address: null,
    is_locked: false,
    raw_data: null,
    listed_at: r.ask_confirmed_at ?? null,
    cached_at: r.ask_confirmed_at ?? null,
    collection_id: PANINI_COLLECTION_ID_FOR_DISPATCH,
  }))
}

async function fetchModernListings(
  collectionId: string,
  filters: {
    tier: string; maxPrice: number; minDiscount: number; sortBy: string; limit: number
    // Top Shot / All Day only (RPC arguments); the other arms have no team or
    // badge filter at the source.
    teams: string[]; badges: string[]; hasBadges: boolean; ownedWallet: string | null; owned: OwnedParam
    // Every modern arm honours these AT THE SOURCE (register #129): Pinnacle and
    // Candy in their PostgREST query, Top Shot and All Day as RPC parameters
    // (`rpcBrowseFilterArgs`). ⛔ Never by filtering an RPC's rows in memory —
    // its output is an already-truncated window, so that would turn "filter
    // ignored" into a confident "no listings in this set".
    sets: string[]; seriesList: string[]; player: string; minPrice: number
    // Panini only (2026-11-26): the league / brand scope as set ids; null = every product.
    paniniSetIds?: number[] | null
    candyProperty?: string | null
  }
): Promise<any[] | null> {
  // The three TABLE arms fetch a window and page in code, so an empty player
  // search can be retried accent-tolerantly and re-checked exactly (#207,
  // lib/market/player-match.ts). Rows carry the matched name as `player_name`.
  const nameOf = (r: { player_name?: string | null }) => r.player_name
  // Candy also matches the item's own name (see applyBrowseFilters `item`), so the fold checks both.
  const candyNameOf = (r: { player_name?: string | null; item_name?: string | null }) => [r.player_name, r.item_name].filter(Boolean).join(" ")
  if (collectionId === PANINI_COLLECTION_ID_FOR_DISPATCH) {
    return withAccentFallback(filters.player, (player) => fetchPaniniMarketListings({
      tier: filters.tier, maxPrice: filters.maxPrice, sortBy: filters.sortBy, limit: filters.limit,
      sets: filters.sets, seriesList: filters.seriesList, player, minPrice: filters.minPrice,
      paniniSetIds: filters.paniniSetIds ?? null,
    }), nameOf, Math.max(filters.limit, 500)) // the arm's window (see withAccentFallback)
  }
  if (collectionId === CANDY_COLLECTION_ID_FOR_DISPATCH) {
    return withAccentFallback(filters.player, (player) => fetchCandyMarketListings({
      tier: filters.tier, maxPrice: filters.maxPrice, sortBy: filters.sortBy, limit: filters.limit,
      sets: filters.sets, seriesList: filters.seriesList, player, minPrice: filters.minPrice,
      candyProperty: filters.candyProperty ?? null,
    }), candyNameOf, Math.max(filters.limit, 500)) // the arm's window (see withAccentFallback)
  }
  if (collectionId === PINNACLE_COLLECTION_ID_FOR_DISPATCH) {
    return withAccentFallback(filters.player, (player) => fetchPinnacleModernListings(collectionId, {
      tier: filters.tier, maxPrice: filters.maxPrice, sortBy: filters.sortBy,
      sets: filters.sets, seriesList: filters.seriesList, player, minPrice: filters.minPrice,
    }), nameOf)
  }
  // AllDay Market is edition-level (Trevor, 2026-07-18): one row per edition via
  // get_allday_market_editions (SQL aggregate over 80k+ active listings), NOT the
  // per-listing get_allday_market_listings feed.
  if (collectionId === ALLDAY_COLLECTION_ID_FOR_DISPATCH) {
    return fetchAllDayMarketEditions({
      tier: filters.tier, maxPrice: filters.maxPrice, sortBy: filters.sortBy, limit: filters.limit,
      sets: filters.sets, seriesList: filters.seriesList, player: filters.player, minPrice: filters.minPrice,
      teams: filters.teams, badges: filters.badges, hasBadges: filters.hasBadges,
      ownedWallet: filters.ownedWallet, owned: filters.owned,
    })
  }
  if (collectionId === GOLAZOS_COLLECTION_ID_FOR_DISPATCH) {
    return fetchEditionMarketEditions(EDITION_MARKET_ARMS.golazos, {
      tier: filters.tier, maxPrice: filters.maxPrice, sortBy: filters.sortBy, limit: filters.limit,
      sets: filters.sets, seriesList: filters.seriesList, player: filters.player, minPrice: filters.minPrice,
      teams: filters.teams, badges: filters.badges, hasBadges: filters.hasBadges,
      ownedWallet: filters.ownedWallet, owned: filters.owned,
    })
  }
  let rpcName: string | null = null
  // TS continues to use the FMV-required sniper RPC: its data source is
  // badge_editions, one row per edition (already edition-grain), which only has
  // rows with low_ask + a matching FMV snapshot, so gating on FMV drops nothing.
  if (collectionId === TS_COLLECTION_ID_FOR_DISPATCH) rpcName = "get_topshot_sniper_deals_v3"
  if (!rpcName) return null

  // Map Market's SortKey to a value the dispatched RPC understands. The sort
  // vocabulary mirrors /api/sniper-feed: "price_asc", "price_desc",
  // "fmv_desc", "discount_desc", "listed_desc". The AllDay market RPC defaults
  // to "listed_desc"; Market's "recent" default maps onto it. price + fmv +
  // discount pass through; everything else falls back to listed_desc.
  let rpcSort: string
  if (filters.sortBy === "recent" || filters.sortBy === "listed_desc") rpcSort = "listed_desc"
  else if (filters.sortBy.startsWith("price")) rpcSort = filters.sortBy
  else if (filters.sortBy === "fmv_desc") rpcSort = "fmv_desc"
  else if (filters.sortBy === "discount_desc") rpcSort = "discount_desc"
  // #146 (1), 2026-09-26: the ascending keys have their own ORDER BY branches
  // (migration audit_20260926_market_rpcs_take_fmv_asc_and_discount_asc). They
  // used to fall to listed_desc, so the window was cut by the wrong key.
  else if (filters.sortBy === "fmv_asc") rpcSort = "fmv_asc"
  else if (filters.sortBy === "discount_asc") rpcSort = "discount_asc"
  else rpcSort = "listed_desc"

  const { data, error } = await boundedRead((supabaseAdmin as any).rpc(rpcName, {
    p_min_discount: 0, // Market should NOT pre-filter by discount; that filter is applied later in-app
    p_max_price: filters.maxPrice > 0 ? filters.maxPrice : 0,
    p_rarity: filters.tier && filters.tier !== "all" ? filters.tier : "all",
    p_team: "all",
    p_sort_by: rpcSort,
    // Pull enough so downstream pagination has headroom. ⚠ DISCOUNT SORTS PULL
    // 1,000 (known-issues #146): the RPC ranks by RAW discount and this route
    // demotes thin / stale / ask-only FMV only AFTER the fetch, so a 500-row
    // window held 261 of the 353 HIGH/MEDIUM positive-discount editions — 92
    // real deals could not be reached under "Discount ↓" (measured 2026-09-25).
    // 1,000 (PostgREST's row cap) holds 349, for ~+35 % buffers (11.6k -> ~15k).
    p_limit: rpcSort.startsWith("discount") ? Math.max(filters.limit, 1000) : Math.max(filters.limit, 500),
    ...rpcBrowseFilterArgs(filters),
  }), `api/market/${rpcName}`)
  if (error) {
    console.log(`[/api/market] modern fetch err (${rpcName}):`, error.message)
    throw new MarketModernReadFailed(`${rpcName}: ${error.message}`)
  }

  // #215: Top Shot rows carry their exact edition in moment_id (editions.external_id,
  // parallels included) — lib/fmv-capped.ts resolves and flags the ASK_ONLY ones.
  const tsCapped = await readCappedByExternalId(
    collectionId,
    (data ?? []).map((r: any) => ({ key: r.moment_id, fmv: r.fmv_usd, confidence: r.confidence })),
  )
  // Reshape sniper RPC rows into the cached_listings field shape the rest of
  // the handler expects.
  return (data ?? []).map((r: any) => ({
    id: r.listing_resource_id ?? `${collectionId}:${r.moment_id ?? r.flow_id ?? Math.random()}`,
    flow_id: r.flow_id ?? null,
    moment_id: r.moment_id ?? null,
    player_name: r.player_name ?? null,
    team_name: r.team_name ?? null,
    set_name: r.set_name ?? null,
    series_name: r.series_name ?? null,
    // Strip the AllDay GQL MOMENT_TIER_ prefix so downstream TIER_CEILING
    // lookups + UI tier-filter behavior match the canonical short form
    // ("COMMON" / "RARE" / "LEGENDARY" / "ULTIMATE").
    tier: r.tier ? String(r.tier).replace("MOMENT_TIER_", "") : null,
    subedition_name: r.subedition_name ?? null,   // TS parallel printing name (Hexwave/Jukebox/…)
    serial_number: r.serial_number ?? null,
    circulation_count: r.circulation_count ?? null,
    ask_price: r.ask_price != null ? Number(r.ask_price) : null,
    fmv: r.fmv_usd != null ? Number(r.fmv_usd) : null,
    adjusted_fmv: r.fmv_usd != null ? Number(r.fmv_usd) : null,
    discount: r.discount_pct != null ? Number(r.discount_pct) : null,
    confidence: r.confidence ?? null,
    source: r.source ?? null,
    buy_url: r.buy_url ?? null,
    thumbnail_url: r.thumbnail_url ?? null,
    badge_slugs: null,
    listing_resource_id: r.listing_resource_id ?? null,
    storefront_address: null,
    is_locked: false,
    raw_data: null,
    listed_at: r.listed_at ?? null,
    cached_at: r.listed_at ?? null,
    collection_id: collectionId,
    fmv_capped: r.moment_id ? (tsCapped.get(String(r.moment_id)) ?? null) : null,
  }))
}


const MARKET_UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

// ── #207: accent-blind player resolution for the catalog arms ──────────────
// lib/market/catalog-player.ts (shared with /api/sniper-feed).

export async function GET(req: NextRequest) {
  const sp = req.nextUrl.searchParams

  const collectionParam = (sp.get("collectionId") || sp.get("collection_id") || "").trim()
  if (!collectionParam) {
    return NextResponse.json(
      { error: "collectionId is required" },
      { status: 400 }
    )
  }
  // A collection SLUG names the same subject as its UUID, so it resolves; any
  // other non-UUID value is a 400. It used to reach a uuid column raw:
  // `?collectionId=disney-pinnacle` → 22P02 → a 500 (production, 2026-09-26).
  const collectionId = MARKET_UUID_RE.test(collectionParam)
    ? collectionParam.toLowerCase()
    : getCollectionUuid(collectionParam)
  if (!collectionId) {
    return NextResponse.json(
      { error: "unknown collection: " + collectionParam },
      { status: 400 }
    )
  }

  // ── Panini league / brand scope (2026-11-26) ──────────────────────────────
  // `?property=<slug>` narrows the Panini board to that league's or brand's products. An unknown slug is a
  // 400, never the whole board under the league's name (a fallback that swaps the SUBJECT); a failed lookup
  // is a 503. Ignored for every other collection (they have no such scope).
  let paniniSetIds: number[] | null = null
  const propertyRaw = (sp.get("property") || "").trim()
  if (propertyRaw && collectionId === PANINI_COLLECTION_ID_FOR_DISPATCH) {
    const slug = cleanScopeSlug(propertyRaw)
    if (!slug) return NextResponse.json({ error: "unknown league or brand", code: "bad_request", retryable: false }, { status: 400 })
    const scopeDb = supabaseAdmin as unknown as { rpc: (fn: string, args: Record<string, unknown>) => PromiseLike<unknown> }
    const ids = await boundedRead(scopeDb.rpc("panini_property_set_ids", { p_slug: slug }), "api/market/panini_property_set_ids")
    if (ids.error) return apiErrorResponse(ids.error, "api/market", "The market is unavailable right now.")
    const list = (Array.isArray(ids.data) ? ids.data : []).map(Number).filter((n: number) => Number.isSafeInteger(n))
    if (list.length === 0) return NextResponse.json({ error: "unknown league or brand", code: "bad_request", retryable: false }, { status: 400 })
    paniniSetIds = list
  }
  // `?product=<slug>` (2026-12-24) narrows Panini to one product, by the same rules: unknown = 400, failed
  // lookup = 503. It is narrower than a league, so it wins when both are asked.
  let paniniProduct: { slug: string; name: string } | null = null
  const productRaw = (sp.get("product") || "").trim()
  if (productRaw && collectionId === PANINI_COLLECTION_ID_FOR_DISPATCH) {
    const slug = cleanProductSlug(productRaw)
    if (!slug) return NextResponse.json({ error: "unknown product", code: "bad_request", retryable: false }, { status: 400 })
    const read = await readPaniniProduct(slug, supabaseAdmin)
    if (!read.ok) return apiErrorResponse(new Error("panini product lookup failed"), "api/market", "The market is unavailable right now.")
    if (!read.product) return NextResponse.json({ error: "unknown product", code: "bad_request", retryable: false }, { status: 400 })
    // A product with no set id cannot be narrowed to; the whole board under its name would be a false answer.
    if (read.product.product_set_ids.length === 0) return apiErrorResponse(new Error("panini product has no set id"), "api/market", "The market is unavailable right now.")
    paniniSetIds = read.product.product_set_ids
    paniniProduct = { slug: read.product.slug, name: read.product.name }
  }
  // Candy's scope (2026-11-26): the same contract — the slug must be one of Candy's publisher_properties
  // rows (an unknown one is a 400; a failed lookup a 503), then the board is read through
  // candy_market_board_for_property.
  let candyProperty: string | null = null
  if (propertyRaw && collectionId === CANDY_COLLECTION_ID_FOR_DISPATCH) {
    const slug = cleanScopeSlug(propertyRaw)
    if (!slug) return NextResponse.json({ error: "unknown league or brand", code: "bad_request", retryable: false }, { status: 400 })
    const known = await boundedRead(
      (supabaseAdmin as unknown as { from: (t: string) => { select: (c: string) => { eq: (c: string, v: string) => { eq: (c: string, v: string) => { limit: (n: number) => PromiseLike<unknown> } } } } })
        .from("publisher_properties").select("slug").eq("publisher", "candy").eq("slug", slug).limit(1),
      "api/market/candy_property",
    )
    if (known.error) return apiErrorResponse(known.error, "api/market", "The market is unavailable right now.")
    if (!Array.isArray(known.data)) return apiErrorResponse(new Error("candy property lookup returned no list"), "api/market", "The market is unavailable right now.")
    if (known.data.length === 0) return NextResponse.json({ error: "unknown league or brand", code: "bad_request", retryable: false }, { status: 400 })
    candyProperty = slug
  }

  // ── Filters ─────────────────────────────────────────────────────────────
  const tierRaw = sp.get("tier") || ""
  const tiers = tierRaw
    ? tierRaw.split(",").map(t => t.trim().toUpperCase()).filter(Boolean)
    : []

  const minPrice = parseFloat(sp.get("minPrice") || "")
  const maxPrice = parseFloat(sp.get("maxPrice") || "")
  const minDiscount = parseFloat(sp.get("minDiscount") || "")
  const hasMinDiscountFilter = Number.isFinite(minDiscount) && minDiscount > 0
  const maxDiscount = parseFloat(sp.get("maxDiscount") || "")
  const playerTyped = (sp.get("player") || "").trim()
  // #207: may become the catalog spelling when the typed text matched nothing
  // as typed (see the resolution after the arms run). Reported as playerResolved.
  let player = playerTyped
  let playerResolved: { from: string; to: string } | null = null
  const setRaw = sp.get("set") || ""
  const sets = setRaw
    ? setRaw.split(",").map(s => s.trim()).filter(Boolean)
    : []
  const seriesRaw = sp.get("series") || ""
  const seriesList = seriesRaw
    ? seriesRaw.split(",").map(s => s.trim()).filter(Boolean)
    : []
  const teamRaw = sp.get("team") || ""
  const teams = teamRaw
    ? teamRaw.split(",").map(t => t.trim()).filter(Boolean)
    : []
  const badgeRaw = sp.get("badges") || ""
  const badges = badgeRaw
    ? badgeRaw.split(",").map(b => b.trim()).filter(Boolean)
    : []
  const hasBadges = sp.get("hasBadges") === "true" || badges.length > 0
  // ?owned=owned|not_owned&wallet=… — the Owned filter, applied at the source by
  // the Top Shot / All Day RPCs (other arms leave it to the page; see ownedApplied).
  const ownedRaw = sp.get("owned")
  const owned: OwnedParam = ownedRaw === "owned" || ownedRaw === "not_owned" ? ownedRaw : null
  const ownedWalletRaw = (sp.get("wallet") || "").trim()
  const ownedWallet = owned && ownedWalletRaw ? normalizeAddress(ownedWalletRaw) : null
  const specialSerials = sp.get("specialSerials") === "true"
  const parallel = (sp.get("parallel") || "").trim()

  // ── Pagination + sort ──────────────────────────────────────────────────
  const rawLimit = parseInt(sp.get("limit") || `${DEFAULT_LIMIT}`, 10)
  const limit = Math.max(1, Math.min(MAX_LIMIT, Number.isFinite(rawLimit) ? rawLimit : DEFAULT_LIMIT))
  const rawPage = parseInt(sp.get("page") || "1", 10)
  const page = Math.max(1, Number.isFinite(rawPage) ? rawPage : 1)
  const offset = (page - 1) * limit

  // Default cheapest-first (Trevor, 2026-07-18) — Market is the browse surface;
  // the client sends an explicit sort, so this only governs direct/no-sort calls.
  const sortRaw = (sp.get("sort") || "price_asc") as SortKey
  const sort: SortKey = ALLOWED_SORTS.has(sortRaw) ? sortRaw : "price_asc"

  try {
    // P1a display guard — Top Shot only. Clamps fake discounts (ask below an
    // FMV that exceeds the edition's own 90d max sale) and flags thin-data FMV.
    const isTopShotColl = collectionId === TS_COLLECTION_ID
    const fmvGuard: FmvGuardMap = isTopShotColl
      ? await loadTopshotFmvGuard(supabaseAdmin as any)
      : new Map()

    // Owned / Not owned is an EXISTS against wallet_moments_cache, which cannot
    // tell "owns none of these" from "this wallet has no indexed moments here"
    // (never loaded, or not yet backfilled). The second used to render as "you own
    // none of the listed editions" (and "Not owned" labelled the whole market).
    // Apply it only once the wallet is known to the cache for this collection; a
    // failed or empty probe leaves the filter to the page, which fails open.
    // Every RPC arm that takes p_owned: Top Shot's sniper RPC plus each
    // EDITION_MARKET_ARMS entry — derived from the registry, so a new arm cannot
    // be left out (Golazos was, for one deploy). The page still re-filters the
    // non-Top Shot / All Day arms (ownedApplied below, unchanged).
    const ownedEligible = !!(owned && ownedWallet) && DB_FILTERED_MARKET_COLLECTION_IDS.has(collectionId)
    let ownedKnown = false
    if (ownedEligible) {
      const { data: probe, error: probeErr } = await (supabaseAdmin as any)
        .from("wallet_moments_cache")
        .select("wallet_address")
        .eq("wallet_address", ownedWallet)
        .eq("collection_id", collectionId)
        .limit(1)
      ownedKnown = !probeErr && Array.isArray(probe) && probe.length > 0
    }

    // Modern-source dispatch (Phase 3.5). TS + AllDay come from sniper RPCs
    // that read badge_editions / cached_listings_v2 respectively. Other
    // collections fall through to the legacy cached_listings query below.
    let modernRows: any[] | null
    try {
      // Tier is a multi-select, but every arm takes ONE tier, so a 2-tier pick
      // used to filter by the first only (as Team did until 2026-10-14). One
      // call per selected tier, in parallel: tiers are disjoint, so the union of
      // the per-tier windows holds every row the union's own window would.
      const tierList = tiers.length > 1 ? tiers : [tiers[0] ?? "all"]
      // A team pick covers its franchise's every label (lib/market/franchise-teams.ts).
      // Only the two RPC arms filter by team at the source.
      const franchise = teams.length > 0 && (collectionId === TS_COLLECTION_ID_FOR_DISPATCH || collectionId === ALLDAY_COLLECTION_ID_FOR_DISPATCH)
        ? await expandFranchiseLabels(supabaseAdmin, collectionId, teams)
        : { labels: teams, degraded: false }
      if (franchise.degraded) console.log("[/api/market] franchise labels unavailable — filtering by the picked labels only")
      const runArms = (playerQuery: string) => Promise.all(tierList.map((tier) => fetchModernListings(collectionId, {
        tier,
        paniniSetIds,
        candyProperty,
        teams: franchise.labels,
        badges,
        hasBadges,
        owned: ownedKnown ? owned : null,
        ownedWallet: ownedKnown ? ownedWallet : null,
        maxPrice: Number.isFinite(maxPrice) ? maxPrice : 0,
        minDiscount: Number.isFinite(minDiscount) ? minDiscount : 0,
        sortBy: sort,
        // ⚠ A Min-discount filter runs IN APP over the fetched window (the RPCs take
        // p_min_discount 0 — a serial-adjusted FMV can raise a row's discount above
        // the RPC's, so pre-filtering there would drop real matches). With Price ↑ +
        // Min 30 % the window was the 500 cheapest editions, and the page showed only
        // the 30 %-off rows among THOSE (known-issues #146 (2)). Pull the full 1,000
        // (PostgREST's cap) whenever the filter is set; the total stays a floor.
        limit: hasMinDiscountFilter ? MAX_LIMIT : limit,
        sets,
        seriesList,
        player: playerQuery,
        minPrice: Number.isFinite(minPrice) ? minPrice : 0,
      })))
      let parts = await runArms(player)
      // #207: a catalog-arm player search that matched NOTHING as typed is
      // retried once with the single catalog name it matches accent-blind
      // ("luka doncic" → "Luka Dončić"), and the swap is reported, never silent.
      // A search that matched anything — or failed — is left exactly as it was.
      // 2026-10-23: the TABLE arms (Candy, Panini, Pinnacle) too — their in-arm
      // widened-ilike fallback cannot form a pattern for a short name ("acuna":
      // every letter can carry an accent), and live "acuna" answered 0 Candy
      // listings while "Acuña" answered 5. They resolve through resolve_player_name.
      if (playerTyped && parts.every((p) => p !== null && p.length === 0)) {
        const to = CATALOG_PLAYER_COLLECTIONS.has(collectionId)
          ? await resolveCatalogPlayer(collectionId, playerTyped, "api/market")
          : singleRetryLabel(await resolvePlayerName(supabaseAdmin, collectionId, playerTyped), playerTyped)
        if (to) {
          const again = await runArms(to)
          if (again.every((p) => p !== null) && again.some((p) => p!.length > 0)) {
            parts = again
            player = to
            playerResolved = { from: playerTyped, to }
          }
        }
      }
      modernRows = parts.some((p) => p === null) ? null : parts.flat() as any[]
    } catch (e) {
      if (!(e instanceof MarketModernReadFailed)) throw e
      return NextResponse.json(
        { error: "market_unavailable", retry: true, collection_id: collectionId },
        { status: 503, headers: { "Cache-Control": "no-store" } }
      )
    }
    // Fall through to the legacy cached_listings query when modern returns
    // empty — now Top Shot only (and collections with no arm). All Day and
    // Golazos are edition-grain index arms and never fall through (guard below).
    if (modernRows !== null && modernRows.length === 0) {
      console.log(`[/api/market] modern returned 0 rows for ${collectionId} — falling through to cached_listings`)
    }
    // ⛔ CANDY NEVER FALLS THROUGH, and this guard is the whole reason the Candy
    // arm can exist safely. The fall-through below re-queries `cached_listings`,
    // which is a FLOW table holding ZERO Candy rows — so for Candy it cannot
    // return anything but an empty array. A failed read would therefore render
    // as "no listings", a confident, correct-looking claim about a market that
    // had 1,821 active listings the day this shipped. That is the honesty shape
    // this codebase exists to refuse, and it would be invisible: an empty market
    // and a broken market look identical on the page.
    //
    // A genuine zero short-circuits here too — not because it would be wrong to
    // fall through, but because spending a second query to reach the same empty
    // answer only widens the window in which the two can disagree.
    // Panini's listing-gated coverage rides every Panini response (overview +
    // market carry the same disclosure). A failed read drops the FIGURES; the
    // client still renders the principle.
    const isPanini = collectionId === PANINI_COLLECTION_ID_FOR_DISPATCH
    const paniniCoverage = isPanini ? await readPaniniCoverage(supabaseAdmin, "api/market/panini_coverage") : null
    const coverageField = isPanini ? { coverage: paniniCoverage?.ok ? paniniCoverage.coverage : null, coverage_failed: !paniniCoverage?.ok, ...(paniniProduct ? { product: paniniProduct } : {}) } : {}
    // ⛔ PANINI NEVER FALLS THROUGH either — same reason as Candy below:
    // `cached_listings` holds ZERO Panini rows, so a fall-through can only turn a
    // failed read into a confident "no listings".
    // ⛔ PINNACLE NEVER FALLS THROUGH either (2026-09-26): `cached_listings` holds
    // ZERO Pinnacle rows (measured), so a failed catalog read became "no listings".
    const isPinnacle = collectionId === PINNACLE_COLLECTION_ID_FOR_DISPATCH
    // ⛔ ALL DAY AND GOLAZOS NEVER FALL THROUGH either (2026-10-18): their v1
    // `cached_listings` rows are Flowty's book alone (108 / 100 rows; All Day's
    // held the $1M troll asks the ghost fix retired), so an empty on-chain answer
    // — a filter matching nothing — would have been "answered" from Flowty.
    const isIndexEditionArm = collectionId === ALLDAY_COLLECTION_ID_FOR_DISPATCH || collectionId === GOLAZOS_COLLECTION_ID_FOR_DISPATCH
    if ((collectionId === CANDY_COLLECTION_ID_FOR_DISPATCH || isPanini || isPinnacle || isIndexEditionArm) && (modernRows === null || modernRows.length === 0)) {
      if (modernRows === null) {
        return NextResponse.json(
          { error: "market_unavailable", retry: true, collection_id: collectionId },
          { status: 503, headers: { "Cache-Control": "no-store" } }
        )
      }
      // ⚠ The SAME envelope the modern branch returns. MarketClient reads
      // `pagination.total` / `.hasMore`; a flat `{total, has_more}` here would
      // leave those undefined and the page would render its loading skeleton
      // forever on a legitimately empty market.
      return NextResponse.json({
        listings: [],
        pagination: { total: 0, page, limit, hasMore: false, totalIsExact: true, matchedBeforeFilters: null },
        clamp: { applied: true, ceilings: TIER_CEILING },
        diagnostics: { rawCount: 0, postClampCount: 0, postFilterCount: 0, source: isPanini ? "panini_market_board" : isPinnacle ? "pinnacle_catalog" : isIndexEditionArm ? "onchain_market_editions" : "candy_market_board", windowTruncated: false },
        ...coverageField,
      }, {
        headers: { "Cache-Control": "public, s-maxage=90, stale-while-revalidate=60" },
      })
    }
    if (modernRows !== null && modernRows.length > 0) {
      // Reuse the existing edition-lookup + clamp + discount + sort + paginate
      // pipeline by stuffing modernRows into the same `data` variable the
      // downstream code consumes. The DB query is short-circuited.
      const data = modernRows
      const count = modernRows.length
      // Panini rows carry their own edition key and no Panini edition has a badge, so the lookup gave them
      // nothing and cost a cold instance 60 paged reads of `editions` (8-11 s, measured live 2026-12-24).
      const editionLookup = collectionId === PANINI_COLLECTION_ID_FOR_DISPATCH
        ? new Map<string, EditionRow>()
        : await loadEditionLookup(collectionId)

      const clamped = (data ?? []).filter((r: any) => {
        const tier = typeof r.tier === "string" ? r.tier.toUpperCase() : null
        const ceiling = tier ? TIER_CEILING[tier] : null
        if (ceiling != null && Number(r.ask_price) >= ceiling) return false
        return true
      })

      const isTopShot = collectionId === TS_COLLECTION_ID

      // ONE derivation of a row's edition key, used by the canonical-badge
      // pre-pass AND the row mapping below, so the two cannot key differently.
      const editionFor = (r: any) => {
        const lookupKey = normJoinKey(r.player_name, r.set_name)
        return lookupKey ? editionLookup.get(lookupKey) : null
      }
      const editionKeyFor = (r: any, ed: any): string | null => {
        // Prefer the row's own edition key when the source carries one (AllDay
        // editions RPC → external_id; Pinnacle catalog → render_id); otherwise
        // derive it from the editions-table lookup (TS on-chain integer form).
        let editionKey: string | null = r.edition_key ?? null
        if (!editionKey && ed) {
          if (isTopShot && ed.set_id_onchain != null && ed.play_id_onchain != null) {
            editionKey = `${ed.set_id_onchain}:${ed.play_id_onchain}`
          } else if (!isTopShot && ed.external_id) {
            editionKey = ed.external_id
          } else if (ed.external_id && /^\d+:\d+$/.test(ed.external_id)) {
            editionKey = ed.external_id
          }
        }
        return editionKey
      }
      // The key the canonical badge read is keyed by. Top Shot rows carry their
      // EXACT edition in moment_id (get_topshot_sniper_deals_v3 returns
      // e.external_id, parallels included: "257:8869::17"). editionKeyFor's
      // set:play form is the WALLET join key and drops the "::17" — when no base
      // "257:8869" edition row exists, the badge read found nothing and the row
      // rendered (and was badge-filtered as) badgeless: 58 of 500 Three-Star
      // Rookie rows, 2026-10-14. One derivation for the pre-pass AND the mapping.
      const badgeKeyFor = (r: any, ed: any): string | null =>
        isTopShot && typeof r.moment_id === "string" && r.moment_id ? r.moment_id : editionKeyFor(r, ed)

      // Canonical edition badges (R104, 2026-10-13) — see lib/market/canonical-badges.ts.
      // Both sources this branch used to read (`badge_slugs: null` → editions.badges
      // for TS; `e.badges` via the All Day RPC) are the always-empty column, so every
      // Top Shot and All Day row rendered "no badges". Read for the whole fetched
      // window, because the badge FILTER below runs over the window, not the page.
      const usesCanonicalBadges = isTopShot || collectionId === ALLDAY_COLLECTION_ID_FOR_DISPATCH
      const canonicalBadges = usesCanonicalBadges
        ? await readCanonicalBadgeTitles(
            supabaseAdmin as any,
            collectionId,
            clamped.map((r: any) => badgeKeyFor(r, editionFor(r))),
          )
        : null
      if (canonicalBadges && !canonicalBadges.ok) {
        console.log(`[/api/market] canonical badges read err: ${canonicalBadges.error}`)
        // A badge FILTER over a failed badge read can only answer falsely: an
        // empty list ("nothing carries this badge") or the unfiltered list (the
        // chip active over rows that do not match). Refuse like a failed market
        // read. Without a badge filter, the listings are still true — degrade to
        // no badges and say so in diagnostics.
        if (hasBadges) {
          return NextResponse.json(
            { error: "market_unavailable", retry: true, collection_id: collectionId },
            { status: 503, headers: { "Cache-Control": "no-store" } }
          )
        }
      }

      const enriched = clamped.map((r: any) => {
        const ask = r.ask_price != null ? Number(r.ask_price) : null
        const rawFmv = r.fmv != null ? Number(r.fmv) : null
        const ed = editionFor(r)
        const editionKey = editionKeyFor(r, ed)
        // P1a: clamp FMV to the 90d max sale when it overshoots, then compute
        // the discount off the honest figure so no fake bargain surfaces.
        const g = isTopShot
          ? guardTopshotFmv(fmvGuard, r.moment_id ?? editionKey, rawFmv)
          : { effectiveFmv: rawFmv ?? 0, lowConfidenceFmv: false }
        const fmv = rawFmv == null ? null : g.effectiveFmv
        const discount = computeDiscount(ask, fmv)
        // Edition-wide badges. Top Shot / All Day: the canonical titles read above
        // (an edition absent from a CLEAN read genuinely has none). Otherwise, or
        // when that read failed: the row's own, else the editions-table lookup —
        // the pre-2026-10-13 behaviour. Market never shows special-serial badges.
        const rowBadges = Array.isArray(r.badge_slugs) ? r.badge_slugs : []
        const editionBadges = ed && Array.isArray(ed.badges) ? ed.badges : []
        const badgeSlugs: string[] = canonicalBadges?.ok
          ? (() => { const k = badgeKeyFor(r, ed); return k ? canonicalBadges.titles.get(k) ?? [] : [] })()
          : rowBadges.length > 0 ? rowBadges : editionBadges
        const listedCount = r.listed_count != null ? Number(r.listed_count) : null
        const serial = r.serial_number != null ? Number(r.serial_number) : null
        const circ = r.circulation_count != null ? Number(r.circulation_count) : null
        const isSpecialSerial =
          (serial != null && serial === 1) ||
          (serial != null && circ != null && circ > 0 && serial === circ)
        return {
          id: r.id,
          flowId: r.flow_id,
          momentId: r.moment_id,
          playerName: r.player_name,
          // The item's own name, only where there is no player to name it by.
          itemName: r.player_name ? null : (r.item_name ?? null),
          teamName: r.team_name,
          setName: r.set_name,
          seriesName: r.series_name,
          tier: r.tier,
          // TopShot parallel/subedition printing name (Hexwave, Jukebox, …) from
          // editions.subedition_name via get_topshot_sniper_deals; null for base
          // editions and non-TS collections (no parallel concept).
          parallel: r.subedition_name ?? null,
          serialNumber: serial,
          circulationCount: circ,
          listedCount,
          askPrice: ask,
          fmv,
          discount,
          // Treat ASK_ONLY FMV as thin data: its "FMV" is derived from an ask
          // (low_ask×0.9), never from sales, so ANY discount vs it is ask-vs-ask,
          // not a real deal (a stale $700 ask → $385 FMV makes a fresh $12
          // listing render "−97%"). Flagging it flows through the same "⚠ thin
          // data" chip + discount-sort demotion the P2.5 guard already applies.
          lowConfidenceFmv: g.lowConfidenceFmv || fmvCannotAnchorDiscount(r.confidence) || r.fmv_low_confidence === true,
          confidence: r.confidence,
          fmvCapped: r.fmv_capped ?? null,
          source: r.source,
          buyUrl: r.buy_url,
          thumbnailUrl: r.thumbnail_url,
          badgeSlugs,
          editionKey,
          isSpecialSerial,
          listingResourceId: r.listing_resource_id,
          storefrontAddress: r.storefront_address,
          isLocked: r.is_locked,
          listedAt: r.listed_at,
          cachedAt: r.cached_at,
          collectionId: r.collection_id,
        }
      })

      const facets = collectMarketFacets(enriched, !canonicalBadges || canonicalBadges.ok)
      const hasMinDiscount = Number.isFinite(minDiscount)
      const hasMaxDiscount = Number.isFinite(maxDiscount)
      let postFiltered = enriched
      if (hasMinDiscount || hasMaxDiscount) {
        postFiltered = postFiltered.filter(r => {
          if (r.discount == null) return false
          if (hasMinDiscount && r.discount < minDiscount) return false
          if (hasMaxDiscount && r.discount > maxDiscount) return false
          return true
        })
      }
      if (specialSerials) postFiltered = postFiltered.filter(r => r.isSpecialSerial)
      // ?badges= / ?hasBadges= (R104, 2026-10-13). This branch IGNORED both — the
      // chip showed as active over an unfiltered list. Applied over the fetched
      // window, so `total` stays a floor whenever `windowTruncated` is true.
      postFiltered = filterRowsByBadges(postFiltered, badges, hasBadges)
      // Authoritatively order the modern feed in-memory so the shown order ALWAYS
      // matches the selected sort — the upstream sniper RPCs don't reliably honor
      // every sort value (e.g. get_topshot_sniper_deals silently ignores
      // "listed_desc" and falls back to discount), which used to make the label lie.
      // discount sort also demotes thin-data (lowConfidenceFmv) below verified rows
      // so a real 30%-off deal outranks a fake 91%-off thin common.
      const listedTs = (v: string | null | undefined) => (v ? Date.parse(v) || 0 : 0)
      switch (sort) {
        case "price_asc":
          postFiltered.sort((a, b) => (a.askPrice ?? Infinity) - (b.askPrice ?? Infinity)); break
        case "price_desc":
          postFiltered.sort((a, b) => (b.askPrice ?? -Infinity) - (a.askPrice ?? -Infinity)); break
        case "fmv_asc":
          postFiltered.sort((a, b) => (a.fmv ?? Infinity) - (b.fmv ?? Infinity)); break
        case "fmv_desc":
          postFiltered.sort((a, b) => (b.fmv ?? -Infinity) - (a.fmv ?? -Infinity)); break
        case "discount_desc":
          postFiltered.sort((a, b) => Number(!!a.lowConfidenceFmv) - Number(!!b.lowConfidenceFmv) || (b.discount ?? -Infinity) - (a.discount ?? -Infinity)); break
        case "discount_asc":
          postFiltered.sort((a, b) => Number(!!a.lowConfidenceFmv) - Number(!!b.lowConfidenceFmv) || (a.discount ?? Infinity) - (b.discount ?? Infinity)); break
        case "recent":
        default:
          postFiltered.sort((a, b) => listedTs(b.listedAt) - listedTs(a.listedAt)); break
      }

      // Unlike the legacy branch below, `count` here is just modernRows.length —
      // the sniper RPC is already called with `limit`, so this branch only ever
      // sees ONE page and can never observe rows beyond it. `total` is therefore
      // exact for what was fetched but is a floor whenever the RPC returned a
      // full page (there may be more upstream). Flagged rather than implied.
      const total = postFiltered.length
      const paged = postFiltered.slice(offset, offset + limit)
      const hasMore = offset + limit < total
      // "# Listed" for Top Shot (2026-12-18): Top Shot's OWN count for each row's edition, read
      // for the PAGE only (no sort or filter uses it). get_topshot_sniper_deals_v3 returns no
      // count, so before this the column was an em-dash on every Top Shot row. A failed read,
      // an edition with no fresh count, and a zero beside an ask all leave the em-dash — see
      // lib/market/topshot-listed-counts.ts for why none of those is "0 listed".
      const topshotListed = isTopShot
        ? await readTopshotListedCounts(supabaseAdmin as any, paged.map((r: any) => r.momentId))
        : null
      if (topshotListed && !topshotListed.ok) {
        console.log(`[/api/market] topshot listed counts read err: ${topshotListed.error}`)
      } else if (topshotListed) {
        for (const r of paged as any[]) {
          if (r.listedCount != null || typeof r.momentId !== "string") continue
          const n = topshotListed.counts.get(r.momentId)
          if (n != null) r.listedCount = n
        }
      }
      // ⚠ 2026-11-14: compared with the PAGE size (50), so 120 fully-fetched editions read "50 OF 120+".
      // Every modern arm reads a window of at least max(limit, 500) rows (the sniper RPCs' p_limit,
      // fetchPaniniMarketListings' `window`), so a read can only have been CUT when it returned at
      // least that many. Conservative by construction: it may still say "+" for an arm that pages
      // its whole catalog, but it can never call a truncated read exact.
      const MIN_ARM_WINDOW = 500
      const modernPageFull = (data?.length ?? 0) >= Math.max(limit, MIN_ARM_WINDOW)

      return NextResponse.json({
        listings: paged,
        // #207: the search was retried with this catalog spelling; the page must say so.
        ...(playerResolved ? { playerResolved } : {}),
        pagination: {
          total,
          page,
          limit,
          hasMore,
          totalIsExact: !modernPageFull,
          matchedBeforeFilters: null,
        },
        clamp: { applied: true, ceilings: TIER_CEILING },
        diagnostics: { rawCount: count, postClampCount: clamped.length, postFilterCount: total, source: "modern", windowTruncated: modernPageFull, ...(canonicalBadges && !canonicalBadges.ok ? { badgesUnavailable: true } : {}), ...(topshotListed && !topshotListed.ok ? { listedCountsUnavailable: true } : {}) },
        ...coverageField,
        facets,
        // true = the Owned / Not owned filter was applied by the RPC over the whole
        // market, so the page must not re-filter its 50 rows.
        ownedApplied: ownedKnown && (isTopShot || collectionId === ALLDAY_COLLECTION_ID_FOR_DISPATCH),
      }, {
        headers: { "Cache-Control": isPanini ? PANINI_MARKET_CACHE_CONTROL : "public, s-maxage=90, stale-while-revalidate=60" },
      })
    }

    // Primary query — pull up to MAX_LIMIT rows for this collection with
    // filters applied. We then compute discount in app code, apply the
    // discount filter + discount sort, and slice for pagination.
    let q = supabaseAdmin
      .from("cached_listings")
      .select("*", { count: "exact" })
      .eq("collection_id", collectionId)
      .not("ask_price", "is", null)
      .lte("ask_price", ABSOLUTE_CEILING)

    if (tiers.length > 0) q = q.in("tier", tiers)
    if (Number.isFinite(minPrice) && minPrice > 0) q = q.gte("ask_price", minPrice)
    if (Number.isFinite(maxPrice) && maxPrice > 0) q = q.lte("ask_price", maxPrice)
    if (player) q = q.ilike("player_name", `%${player}%`)
    if (sets.length > 0) q = q.in("set_name", sets)
    if (seriesList.length > 0) q = q.in("series_name", seriesList)
    if (teams.length > 0) q = q.in("team_name", teams)
    if (hasBadges) q = q.not("badge_slugs", "is", null)
    if (badges.length > 0) q = q.overlaps("badge_slugs", badges)
    if (parallel) q = q.ilike("raw_data->>parallel", `%${parallel}%`)

    // DB-level sort only for columns PostgREST can order on directly.
    // Discount sort happens in memory after discount + clamp filter.
    const nullsLast = { nullsFirst: false } as const
    switch (sort) {
      case "price_asc":  q = q.order("ask_price", { ascending: true,  ...nullsLast }); break
      case "price_desc": q = q.order("ask_price", { ascending: false, ...nullsLast }); break
      case "fmv_asc":    q = q.order("fmv",       { ascending: true,  ...nullsLast }); break
      case "fmv_desc":   q = q.order("fmv",       { ascending: false, ...nullsLast }); break
      case "discount_asc":
      case "discount_desc":
      case "recent":
      default:
        q = q.order("listed_at", { ascending: false, ...nullsLast }); break
    }

    // Fetch a larger window when discount sort is active so in-memory sort
    // gives a stable ordering across pagination.
    // A Min-discount filter also pulls the full window: it runs in app, after the fetch (#146 (2)).
    const fetchLimit = sort.startsWith("discount") || hasMinDiscountFilter ? MAX_LIMIT : Math.min(MAX_LIMIT, offset + limit + 100)
    q = q.range(0, fetchLimit - 1)

    // Run editions lookup in parallel with the main query.
    // ⚠ BOUNDED (2026-09-13). The modern path above is bounded at 8 s and,
    // when it times out, falls through HERE — where this read ran with no
    // bound and the lambda was killed at its 30 s wall: measured on the
    // 2026-09-13 production deploy, `get_topshot_sniper_deals` "read exceeded
    // 8000ms" → "falling through to cached_listings" → "Task timed out after
    // 30 seconds", a 504 in place of the honest 503 three lines below (12 of
    // 587 /api/market responses in 24 h were 504s). A read that is merely slow
    // errors nowhere on its own; this makes it reach the branch that exists.
    const [{ data, error, count }, editionLookup] = await Promise.all([
      boundedRead(q, "api/market/cached_listings"),
      loadEditionLookup(collectionId),
    ])

    if (error) {
      console.log("[/api/market] query error:", error.message)
      return apiErrorResponse(error, "api/market")
    }

    // ── Tier-based outlier clamp + edition enrichment + discount ─────────
    const clamped = (data ?? []).filter((r: any) => {
      const tier = typeof r.tier === "string" ? r.tier.toUpperCase() : null
      const ceiling = tier ? TIER_CEILING[tier] : null
      if (ceiling != null && Number(r.ask_price) >= ceiling) return false
      return true
    })

    const isTopShot = collectionId === TS_COLLECTION_ID

    const enriched = clamped.map((r: any) => {
      const ask = r.ask_price != null ? Number(r.ask_price) : null
      const rawFmv = r.fmv != null ? Number(r.fmv) : null
      const lookupKey = normJoinKey(r.player_name, r.set_name)
      const ed = lookupKey ? editionLookup.get(lookupKey) : null
      // editionKey: TS uses on-chain integers (matches wmc); others use the
      // editions.external_id slug (also matches wmc for those collections).
      let editionKey: string | null = null
      if (ed) {
        if (isTopShot && ed.set_id_onchain != null && ed.play_id_onchain != null) {
          editionKey = `${ed.set_id_onchain}:${ed.play_id_onchain}`
        } else if (!isTopShot && ed.external_id) {
          editionKey = ed.external_id
        } else if (ed.external_id && /^\d+:\d+$/.test(ed.external_id)) {
          editionKey = ed.external_id
        }
      }
      // P1a: clamp FMV to the 90d max sale when it overshoots (see modern path).
      const g = isTopShot
        ? guardTopshotFmv(fmvGuard, r.moment_id ?? editionKey, rawFmv)
        : { effectiveFmv: rawFmv ?? 0, lowConfidenceFmv: false }
      const fmv = rawFmv == null ? null : g.effectiveFmv
      const discount = computeDiscount(ask, fmv)
      // Fall back to editions.badges if cached_listings.badge_slugs is empty.
      const cachedBadges = Array.isArray(r.badge_slugs) ? r.badge_slugs : []
      const editionBadges = ed && Array.isArray(ed.badges) ? ed.badges : []
      const badgeSlugs = cachedBadges.length > 0 ? cachedBadges : editionBadges
      const serial = r.serial_number != null ? Number(r.serial_number) : null
      const circ = r.circulation_count != null ? Number(r.circulation_count) : null
      const isSpecialSerial =
        (serial != null && serial === 1) ||
        (serial != null && circ != null && circ > 0 && serial === circ)
      return {
        id: r.id,
        flowId: r.flow_id,
        momentId: r.moment_id,
        playerName: r.player_name,
        teamName: r.team_name,
        setName: r.set_name,
        seriesName: r.series_name,
        tier: r.tier,
        parallel: r.subedition_name ?? null,
        serialNumber: serial,
        circulationCount: circ,
        listedCount: null,
        askPrice: ask,
        fmv,
        discount,
        // ASK_ONLY FMV is ask-derived (no sales anchor) → thin data; see the
        // modern-path note above. Suppresses fake ask-vs-ask discounts.
        lowConfidenceFmv: g.lowConfidenceFmv || fmvCannotAnchorDiscount(r.confidence),
        confidence: r.confidence,
        source: r.source,
        buyUrl: r.buy_url,
        thumbnailUrl: r.thumbnail_url,
        badgeSlugs,
        editionKey,
        isSpecialSerial,
        listingResourceId: r.listing_resource_id,
        storefrontAddress: r.storefront_address,
        isLocked: r.is_locked,
        listedAt: r.listed_at,
        cachedAt: r.cached_at,
        collectionId: r.collection_id,
      }
    })

    // Market is edition-level (Trevor, 2026-07-18): collapse the per-listing
    // cached_listings rows (Golazos / UFC) into one row per edition before
    // filtering/sorting/paginating. TS/AllDay/Pinnacle aggregate at their source.
    // Discount filter happens after computation.
    const hasMinDiscount = Number.isFinite(minDiscount)
    const hasMaxDiscount = Number.isFinite(maxDiscount)
    const facets = collectMarketFacets(enriched)
    let postFiltered = collapseToEditions(enriched)
    if (hasMinDiscount || hasMaxDiscount) {
      postFiltered = postFiltered.filter(r => {
        if (r.discount == null) return false
        if (hasMinDiscount && r.discount < minDiscount) return false
        if (hasMaxDiscount && r.discount > maxDiscount) return false
        return true
      })
    }

    // Special-serials filter (server-side because the hint columns are
    // already on the row). Defined as serial == 1 OR serial == circulation_count.
    // Runs AFTER collapseToEditions, so it reads the representative (floor-ask)
    // listing's flag that the collapse now carries through — see the note there.
    if (specialSerials) {
      postFiltered = postFiltered.filter(r => r.isSpecialSerial)
    }

    // Apply discount sort in memory. P2.5 — demote thin-data (lowConfidenceFmv)
    // listings below verified ones so fake thin-FMV discounts don't lead.
    if (sort === "discount_desc") {
      postFiltered.sort((a, b) =>
        Number(!!a.lowConfidenceFmv) - Number(!!b.lowConfidenceFmv) || (b.discount ?? -Infinity) - (a.discount ?? -Infinity))
    } else if (sort === "discount_asc") {
      postFiltered.sort((a, b) =>
        Number(!!a.lowConfidenceFmv) - Number(!!b.lowConfidenceFmv) || (a.discount ?? Infinity) - (b.discount ?? Infinity))
    }

    // ── Honest total (fixed 2026-08-01) ────────────────────────────────────
    // This route asks PostgREST for { count: "exact" } — the true number of
    // rows matching the DB-level filters, uncapped — and then threw it away,
    // reporting `postFiltered.length` as `total`. That is NOT a total:
    //   * the fetch window is bounded by `fetchLimit`, which for every
    //     non-discount sort is only `offset + limit + 100`, so `total` was
    //     effectively the WINDOW SIZE, and
    //   * for discount sorts it is capped at MAX_LIMIT (1000).
    // Once a collection had more matching rows than the window, `total` and
    // `hasMore` under-reported and the UI stopped paginating early.
    //
    // `count` alone is not the answer either: the clamp + discount + special-
    // serial filters run in app code, so they can drop rows `count` still
    // includes. So resolve the three cases explicitly and SAY which one it is
    // rather than emitting a silently-capped number:
    //   1. the window held every matching row  -> post-filter count is exact
    //   2. window truncated, but nothing was dropped in app -> count is exact
    //   3. window truncated AND rows were dropped in app -> report a FLOOR
    const fetchedCount = data?.length ?? 0
    const dbMatched = typeof count === "number" ? count : null
    const windowHeldEverything = dbMatched !== null && dbMatched <= fetchedCount
    const droppedInApp = fetchedCount - postFiltered.length

    let total: number
    let totalIsExact: boolean
    if (windowHeldEverything) {
      total = postFiltered.length
      totalIsExact = true
    } else if (dbMatched !== null && droppedInApp === 0) {
      total = dbMatched
      totalIsExact = true
    } else {
      total = postFiltered.length
      totalIsExact = false
    }

    const paged = postFiltered.slice(offset, offset + limit)
    const hasMore = offset + limit < total

    return NextResponse.json({
      listings: paged,
      // #207: the search was retried with this catalog spelling; the page must say so.
      ...(playerResolved ? { playerResolved } : {}),
      pagination: {
        total,
        page,
        limit,
        hasMore,
        // false => `total` is a LOWER BOUND: the result set was truncated by the
        // fetch window AND in-app filters removed rows, so an exact count is not
        // knowable without fetching the whole collection. Consumers should render
        // it as "N+" rather than "N".
        totalIsExact,
        // Exact count of rows matching the DB-level filters, before the in-app
        // clamp / discount / special-serial filters. null if PostgREST omitted it.
        matchedBeforeFilters: dbMatched,
      },
      clamp: {
        applied: true,
        ceilings: TIER_CEILING,
      },
      // Diagnostic: count before clamp vs after, so the Market page can
      // show a muted "N listings filtered as outliers" line when relevant.
      facets,
      diagnostics: {
        rawCount: count ?? (data?.length ?? 0),
        postClampCount: clamped.length,
        postFilterCount: postFiltered.length,
        fetchedCount,
        fetchLimit,
        windowTruncated: !windowHeldEverything,
      },
    }, {
      headers: {
        // Listing cache refreshes every few minutes — 90s CDN cache with
        // 60s SWR keeps page loads snappy without serving badly stale data.
        "Cache-Control": "public, s-maxage=90, stale-while-revalidate=60",
      },
    })
  } catch (err) {
    console.log("[/api/market] error:", errorLogDetail(err))
    return apiErrorResponse(err, "market", "The market board isn't available right now.")
  }
}
