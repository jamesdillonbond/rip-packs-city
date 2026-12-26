// lib/insights/top-sales.ts
//
// Shared fetch + @handle-enrichment for the public Top Sales / Whale Watch
// surface (/insights/top-sales). Used by BOTH the API route
// (app/api/public/insights/top-sales/route.ts) and the server page
// (app/insights/top-sales/page.tsx) so the query shape, validation, and the
// buyer/seller username resolution can never drift between them.
//
// Backing view: public.v_insights_top_sales (shipped Cowork
// `audit_20260613_v_insights_top_sales`, security_invoker=on, granted anon).
// Bounded: price_usd >= 100, last 30d, thumbnail present (~600 rows). The
// buyer/seller @handle resolution — RPC's dapper.market moat — is the reason
// this surface is differentiated, so it's done here, server-side, and lands in
// the raw HTML.
//
// IMPORTANT keying note: the view's `moment_id` is NULL across the board;
// `nft_id` is the on-chain moment id (numeric for TS) and is 100% populated.
// So the per-moment media CDN URL and the /moment/<id> drill-down both key on
// `nft_id`, not `moment_id`. (The 06-13 handoff said moment_id — that column is
// empty in this view; nft_id is the correct, populated id.)

import { supabaseAdmin } from "@/lib/supabase"
import { resolveUsernames, displayName } from "@/lib/flowty-username"
import { errorKeepingCode } from "@/lib/error-keeping-code"

export type TopSaleRow = {
  sale_id: string
  edition_id: string | null
  external_id: string | null
  collection: string | null
  collection_id: string | null
  player_name: string | null
  set_name: string | null
  /** A Top Shot parallel's name; null for a standard print (2026-10-29). Absent on rows cached before it. */
  subedition_name?: string | null
  team_name: string | null
  tier: string | null
  circulation_count: number | null
  thumbnail_url: string | null
  nft_id: string | null
  serial_number: number | null
  price_usd: number | null
  sold_at: string | null
  buyer_address: string | null
  seller_address: string | null
  marketplace: string | null
  // Enriched server-side:
  buyer_name: string | null
  seller_name: string | null
}

/**
 * Panini sales v_panini_top_sales DROPS — no bridged edition, or no thumbnail (2026-11-23). The
 * board cannot render them (no name, no art), but they are real sales: on 11-23 the week's two
 * biggest ($10,000, $7,500) were here, and the Monday X draft published a top 10 without them.
 * Three states, never two: "ok" (read, count may be 0) · "unread" (the read failed — never
 * shown as 0) · "not_applicable" (the board was not asked for Panini).
 */
export type UncataloguedSales =
  | { status: "ok"; count: number; rows: { sku: string; price_usd: number | null; sold_at: string | null }[] }
  | { status: "unread"; error: string }
  | { status: "not_applicable" }

export type TopSalesWindow = "7d" | "30d"
export type TopSalesSort = "price" | "recent"

export const TOP_SALES_VALID_COLLECTIONS = new Set([
  "nba_top_shot",
  "nfl_all_day",
  "laliga_golazos",
  "disney_pinnacle",
  "ufc_strike",
  // candy_mlb added 2026-09-19. This set is a 400-gate on ?collection=, and it
  // was narrower than the view it guards: `v_insights_top_sales` already carries
  // Candy rows (7 in the 30d window, top sale $203.72, measured that day), so
  // /api/public/insights/top-sales?collection=candy_mlb answered
  // "collection must be one of …" for rows it was ALREADY serving under
  // collection=all. A filter that rejects data the endpoint returns is a bug in
  // the filter, not a policy.
  "candy_mlb",
  // panini_blockchain added 2026-10-10. Its rows come from a SECOND view,
  // v_panini_top_sales (service-role only: panini_sales is not anon-readable, so it
  // cannot join the anon-granted v_insights_top_sales), merged below with the same
  // filters and order. Its buyer/seller are Panini USERNAMES, shown as-is.
  "panini_blockchain",
])

export const PANINI_TOP_SALES_COLLECTION = "panini_blockchain"

// disney_pinnacle (2026-10-26): it was always in TOP_SALES_VALID_COLLECTIONS, but its sales live in
// pinnacle_sales, never in `sales`, so v_insights_top_sales held 0 Pinnacle rows and
// `?collection=disney_pinnacle` answered "no sales" while 147 Pinnacle sales >= $100 sat in the 30-day
// window. Its rows come from v_pinnacle_top_sales (service-role only, like Panini's), merged below.
// external_id there is the pin's render_id, which is what its page is keyed on.
export const PINNACLE_TOP_SALES_COLLECTION = "disney_pinnacle"

/**
 * Collections whose rows come from their OWN view rather than v_insights_top_sales. A collection
 * listed here is never asked of the shared view (it holds none of its rows).
 */
const OWN_VIEW: Record<string, string> = {
  [PANINI_TOP_SALES_COLLECTION]: "v_panini_top_sales",
  [PINNACLE_TOP_SALES_COLLECTION]: "v_pinnacle_top_sales",
}

/** Service-role view of the Panini sales v_panini_top_sales drops (migration 20261123164857). */
export const UNCATALOGUED_VIEW = "v_panini_top_sales_uncatalogued"

// moment_id intentionally omitted — it is NULL in the view (see header note).
const SELECT_COLS =
  "sale_id, edition_id, external_id, collection, collection_id, player_name, set_name, team_name, tier, circulation_count, thumbnail_url, nft_id, serial_number, price_usd, sold_at, buyer_address, seller_address, marketplace, subedition_name"

export function parseWindow(raw: string | null | undefined): TopSalesWindow {
  return raw === "30d" ? "30d" : "7d"
}

export function parseSort(raw: string | null | undefined): TopSalesSort {
  return raw === "recent" ? "recent" : "price"
}

/**
 * A league / brand scope the ROUTE has already verified (2026-11-26): Panini as the league's product ids,
 * Candy as a publisher_properties slug. Only meaningful with that publisher's `collection`.
 */
export type TopSalesScope = { paniniSetIds: number[] } | { candyProperty: string }

export type FetchTopSalesOpts = {
  collection?: string | null
  scope?: TopSalesScope | null
  window?: TopSalesWindow
  sort?: TopSalesSort
  limit?: number
}

// Fetch the board rows from the view, then resolve buyer + seller addresses to
// Top Shot @handles in one batched call and attach them as buyer_name /
// seller_name (truncated address when unresolved). Returns enriched rows.
export async function fetchTopSales(
  opts: FetchTopSalesOpts = {}
): Promise<{ rows: TopSaleRow[]; fetchedAt: string; uncatalogued: UncataloguedSales }> {
  const collection = opts.collection ?? null
  const window = opts.window ?? "7d"
  const sort = opts.sort ?? "price"
  const limit = Math.max(1, Math.min(200, opts.limit ?? 100))

  const since = window === "7d" ? new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString() : null
  const scope = opts.scope ?? null
  const paniniIds = scope && "paniniSetIds" in scope && collection === PANINI_TOP_SALES_COLLECTION ? scope.paniniSetIds : null
  const candyProperty = scope && "candyProperty" in scope && collection === "candy_mlb" ? scope.candyProperty : null
  // One query shape for both views, so the merge below compares like with like.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const build = (view: string, eqCollection: string | null): PromiseLike<{ data: any[] | null; error: { message: string } | null }> => {
    // Candy under a brand scope reads the view's own rows for that brand (migration 20261126222256).
    const viaBrand = candyProperty && view === "v_insights_top_sales"
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const db = supabaseAdmin as any
    let q = (viaBrand ? db.rpc("insights_top_sales_for_candy_property", { p_slug: candyProperty }) : db.from(view)).select(SELECT_COLS)
    if (eqCollection) q = q.eq("collection", eqCollection)
    // Panini under a league scope: narrowed by product-id prefix here, re-checked exactly below.
    if (paniniIds && view === OWN_VIEW[PANINI_TOP_SALES_COLLECTION]) q = q.or(paniniIds.map((id) => `external_id.like.packcard-${id}_*`).join(","))
    // Default board window is 7d (fresher, the "this week's whales" framing); the
    // views themselves are already bounded to 30d so the 30d branch needs no filter.
    if (since) q = q.gte("sold_at", since)
    if (sort === "recent") {
      q = q.order("sold_at", { ascending: false, nullsFirst: false })
    } else {
      q = q
        .order("price_usd", { ascending: false, nullsFirst: false })
        .order("sold_at", { ascending: false, nullsFirst: false })
    }
    return q.limit(limit)
  }

  const known = collection && TOP_SALES_VALID_COLLECTIONS.has(collection) ? collection : null
  const wantFlow = known === null || !(known in OWN_VIEW)
  const ownViews = Object.entries(OWN_VIEW).filter(([coll]) => known === null || known === coll)
  const wantPanini = ownViews.some(([coll]) => coll === PANINI_TOP_SALES_COLLECTION)
  const readUncatalogued = async (): Promise<UncataloguedSales> => {
    if (!wantPanini) return { status: "not_applicable" }
    // Under a league scope the count would be the whole collection's — a different subject. Unknown, not 0.
    if (paniniIds) return { status: "unread", error: "not split by league or brand" }
    try {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      let q = (supabaseAdmin as any).from(UNCATALOGUED_VIEW).select("sku, price_usd, sold_at", { count: "exact" })
      if (since) q = q.gte("sold_at", since)
      const r = await q
        .order("price_usd", { ascending: false, nullsFirst: false })
        .order("sku", { ascending: true })
        .limit(50)
      if (r.error) return { status: "unread", error: r.error.message }
      // The exact count, never rows.length (PostgREST clamps); a missing count is unknown, not 0.
      if (typeof r.count !== "number") return { status: "unread", error: "no count returned" }
      return { status: "ok", count: r.count, rows: r.data ?? [] }
    } catch (e) {
      return { status: "unread", error: e instanceof Error ? e.message : String(e) }
    }
  }
  const [uncatalogued, flow, ...own] = await Promise.all([
    readUncatalogued(),
    wantFlow ? build("v_insights_top_sales", known) : Promise.resolve({ data: [], error: null }),
    ...ownViews.map(([, view]) => build(view, null)),
  ])
  // Any read failing fails the board: a merged list missing one source would
  // publish "the top sales" with a collection silently absent.
  if (flow.error) throw errorKeepingCode(flow.error)
  own.forEach((r, i) => {
    if (r.error) throw new Error(`${ownViews[i][1]}: ${r.error.message}`)
  })

  const byOrder = (a: { price_usd: number | null; sold_at: string | null }, b: { price_usd: number | null; sold_at: string | null }) => {
    const t = (x: string | null) => (x ? Date.parse(x) : -Infinity)
    if (sort === "recent") return t(b.sold_at) - t(a.sold_at)
    return (Number(b.price_usd ?? -Infinity) - Number(a.price_usd ?? -Infinity)) || t(b.sold_at) - t(a.sold_at)
  }
  const flowRaw = (flow.data ?? []) as Omit<TopSaleRow, "buyer_name" | "seller_name">[]
  const idSet = paniniIds ? new Set(paniniIds) : null
  const ownRaw = own
    .flatMap((r) => (r.data ?? []) as Omit<TopSaleRow, "buyer_name" | "seller_name">[])
    // LIKE's `_` is a wildcard, so a longer product id sharing the prefix can come back — keep exact ids only.
    .filter((r) => {
      if (!idSet || r.collection !== PANINI_TOP_SALES_COLLECTION) return true
      const m = /^packcard-(\d+)_/.exec(String(r.external_id ?? ""))
      return !!m && idSet.has(Number(m[1]))
    })
  const raw = [...flowRaw, ...ownRaw].sort(byOrder).slice(0, limit)

  // Only chain addresses go to the resolver; a Panini username is already a name.
  const names = await resolveUsernames(
    raw
      .filter((r) => r.collection !== PANINI_TOP_SALES_COLLECTION)
      .flatMap((r) => [r.buyer_address, r.seller_address])
      .filter(Boolean) as string[]
  )

  const nameOf = (r: Omit<TopSaleRow, "buyer_name" | "seller_name">, a: string | null) =>
    !a ? null : r.collection === PANINI_TOP_SALES_COLLECTION ? a : displayName(a, names)
  const rows: TopSaleRow[] = raw.map((r) => ({
    ...r,
    buyer_name: nameOf(r, r.buyer_address),
    seller_name: nameOf(r, r.seller_address),
  }))

  return { rows, fetchedAt: new Date().toISOString(), uncatalogued }
}
