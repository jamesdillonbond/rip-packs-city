// lib/concierge/pinnacle-router.ts
//
// Centralised routing for the support-chat tools when the active collection
// is Disney Pinnacle. Pinnacle FMV now lives PER-RENDER in pinnacle_catalog
// (render_id PK, with fmv_usd / fmv_confidence / floor_ask / fmv_wap_usd
// denormalized onto each render). The legacy per-edition blend in
// pinnacle_fmv_snapshots is retired — every concierge answer quotes the
// per-render FMV.
//
// Character-correctness is non-negotiable: legacy_edition_key is SET-LEVEL
// (e.g. STAR-OEV1-SWAL:Golden:1 spans all 26 Star Wars characters), so any
// lookup that has a character signal gates on it. (character, set, variant)
// is 1:1 with a render in pinnacle_catalog, so once character is fixed the
// match is exact; where multiple renders remain (a key with no further
// signal) we collapse to a representative — most-traded over 30d, tiebreak
// highest FMV — mirroring the DB helper get_pinnacle_edition_fmv_collapsed,
// and surface fmv_min/fmv_max/render_count so the spread is never hidden.
//
// Each function here returns a JSON-shaped string identical to its unified
// counterpart in app/api/support-chat/route.ts so the LLM sees a consistent
// tool result regardless of which path produced it.

import { retryEmptyWithAccentRegex } from "@/lib/search/accent-regex"
import { PINNACLE_MARKETPLACE_URL } from "@/lib/pinnacle/pinnacleTypes"
import { textIncludes } from "@/lib/filter-match"
import { finishProgress } from "@/lib/pinnacle/finish-progress"

const PINNACLE_COLLECTION_ID = "disney-pinnacle"

export function isPinnacle(collectionId: string | null | undefined): boolean {
  return collectionId === PINNACLE_COLLECTION_ID
}

/**
 * The honest answer for a Top-Shot-only tool asked on a Disney Pinnacle page (2026-10-26).
 *
 * ⛔ Before this, seven tools (special-serial owners, serial deals, hot floors, set completion cost,
 * cheapest sets, challenges, rookies) carried a Candy or Panini refusal but no Pinnacle one, so a
 * Pinnacle question was answered with TOP SHOT rows — the substitution face of the honesty canon
 * (CLAUDE.md): every helper satisfied, the subject swapped. Mirrors candyNotApplicable.
 */
export function pinnacleNotApplicable(tool: string, why: string, instead?: string): string {
  return JSON.stringify({
    status: "not_applicable",
    collection: PINNACLE_COLLECTION_ID,
    tool,
    message: `${why}${instead ? ` ${instead}` : ""} Do not answer with Top Shot data on a Disney Pinnacle question. If the user explicitly asked about Top Shot, call this tool again with collectionId "nba-top-shot".`,
  })
}

// Unified row shape returned to the model — match the keys used in the
// non-Pinnacle branches so the LLM doesn't see drift.
interface DealRow {
  player: string | null
  set: string | null
  tier: string | null
  serial: number | null
  price: number
  fmv: number | null
  discount_pct: number | null
  source: string
  buy_url: string
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Supabase = any

// A single priced render pulled from pinnacle_catalog.
interface CatalogRender {
  render_id: string
  character_name: string | null
  set_name: string | null
  variant: string | null
  legacy_edition_key: string | null
  fmv_usd: number
  fmv_confidence: string | null
  fmv_wap_usd: number | null
  floor_ask: number | null
  fmv_sales_count_30d: number | null
  fmv_days_since_sale: number | null
  fmv_computed_at: string | null
  fmv_algo_version: string | null
  total_minted: number | null
}

// Collapse one-or-more renders to a representative (most-traded 30d, tiebreak
// highest FMV) plus the full-set spread. Mirrors get_pinnacle_edition_fmv_collapsed.
function collapseRenders(rows: CatalogRender[]): {
  rep: CatalogRender
  fmv_min: number
  fmv_max: number
  render_count: number
} | null {
  const priced = rows.filter((r) => r.fmv_usd != null)
  if (!priced.length) return null
  const sorted = [...priced].sort((a, b) => {
    const sa = a.fmv_sales_count_30d ?? -1
    const sb = b.fmv_sales_count_30d ?? -1
    if (sb !== sa) return sb - sa
    return (b.fmv_usd ?? 0) - (a.fmv_usd ?? 0)
  })
  const fmvs = priced.map((r) => Number(r.fmv_usd))
  return {
    rep: sorted[0],
    fmv_min: Math.min(...fmvs),
    fmv_max: Math.max(...fmvs),
    render_count: priced.length,
  }
}

const CATALOG_FMV_COLUMNS =
  "render_id, character_name, set_name, variant, legacy_edition_key, fmv_usd, fmv_confidence, fmv_wap_usd, floor_ask, fmv_sales_count_30d, fmv_days_since_sale, fmv_computed_at, fmv_algo_version, total_minted"

// Pinnacle deal-finding reads the per-render spine pinnacle_catalog directly:
// (character, set, variant) is 1:1 with a render, and each render carries its
// own live floor_ask (refreshed daily from the Pinnacle studio GraphQL) and
// its own per-render fmv_usd. The legacy pinnacle_cached_listings table was
// sourced from Flowty, which shut down 2026-05-13 and now serves a frozen
// 2026-05-27 snapshot — reading it produced fabricated discounts off stale /
// uniform-$1 asks. Reading the catalog row keeps ask, FMV, and the discount on
// the SAME render, so character/FMV can never leak across pins.
const CATALOG_DEAL_COLUMNS =
  "render_id, character_name, set_name, variant, floor_ask, fmv_usd, fmv_confidence"

interface CatalogDealRow {
  render_id: string
  character_name: string | null
  set_name: string | null
  variant: string | null
  floor_ask: number | null
  fmv_usd: number | null
  fmv_confidence: string | null
}

/**
 * Price drops for the same filters (2026-12-06): live listings 10%+ under the MEDIAN of the pin's own
 * sales in the last 30 days, for pins with 3+ sales — the Sniper page's board (lib/sniper/pinnacle.ts).
 * A Pinnacle price is held to the lowest live ask, so `discount_pct` on the listing rows is ~0 by
 * construction; this is the comparison a collector can act on. A failed read is reported as
 * `price_drops_error`, never as an empty list.
 */
async function readPinnaclePriceDrops(
  input: { player?: string; tier?: string; maxPrice?: number },
): Promise<Record<string, unknown>> {
  try {
    const { computePinnacleSniperFeed } = await import("@/lib/sniper/pinnacle")
    const feed = await computePinnacleSniperFeed({
      playerFilter: input.player ?? "",
      maxPrice: input.maxPrice ?? 0,
      sortBy: "discount",
    })
    const tier = (input.tier ?? "").trim()
    const rows = feed.deals
      .filter((d) => d.priceAnchor === "recent_sales")
      .filter((d) => !tier || textIncludes(String(d.tier ?? ""), tier))
      .slice(0, 5)
      .map((d) => ({
        pin: d.playerName,
        set: d.setName,
        finish: d.tier,
        ask: d.askPrice,
        recent_sales_median: d.adjustedFmv,
        below_recent_sales_pct: d.discount,
        pin_url: d.renderId ? `/pinnacle/moment/${encodeURIComponent(String(d.renderId))}` : null,
      }))
    return {
      price_drops: rows,
      price_drops_note:
        "Listings 10%+ below the median of the pin's own sales in the last 30 days (pins with 3+ sales). Say 'below its recent sales', never 'below FMV'. Not a buy call; the seller fee on Disney Pinnacle is 7.5% with a $0.50 minimum.",
    }
  } catch (err) {
    return { price_drops: null, price_drops_error: err instanceof Error ? err.message : "price drops read failed" }
  }
}

export async function searchPinnacleDeals(
  supabase: Supabase,
  input: { player?: string; tier?: string; maxPrice?: number; minDiscount?: number; limit?: number },
  opts: { source: "live" | "catalog" } = { source: "live" }
): Promise<string> {
  try {
    const cap = Math.min(Math.max(input.limit ?? 8, 1), 20)
    // Built per read (a builder mutates in place): the #207 retry swaps the
    // character ilike for the accent-blind regex ("padme" → "Padmé Amidala").
    const dealsRead = (character: (q: any) => any) => {
      let query = supabase
        .from("pinnacle_catalog")
        .select(CATALOG_DEAL_COLUMNS)
        // floor_ask present = the render is currently listed on the marketplace.
        .not("floor_ask", "is", null)
        .order("floor_ask", { ascending: true })
        .limit(cap)
      // Pinnacle uses character_name (not player_name) and variant (not tier).
      query = character(query)
      if (input.tier) query = query.ilike("variant", `%${input.tier}%`)
      if (input.maxPrice) query = query.lte("floor_ask", input.maxPrice)
      return query
    }
    const { data: rows, error } = await retryEmptyWithAccentRegex(
      input.player,
      await dealsRead((q: any) => (input.player ? q.ilike("character_name", `%${input.player}%`) : q)),
      (rx) => dealsRead((q: any) => q.filter("character_name", "imatch", rx)),
    )
    if (error) return JSON.stringify({ status: "error", message: (error as { message?: string }).message })
    if (!rows || rows.length === 0) {
      return JSON.stringify({ status: "no_results", message: "No Pinnacle listings found matching those criteria." })
    }
    const enriched: DealRow[] = (rows as CatalogDealRow[]).map((r) => {
      const ask = Number(r.floor_ask)
      const fmv = r.fmv_usd != null ? Number(r.fmv_usd) : null
      const discount_pct = fmv != null && fmv > 0 ? Math.round(((fmv - ask) / fmv) * 100) : null
      return {
        player: r.character_name,
        set: r.set_name,
        tier: r.variant,
        serial: null,
        price: ask,
        fmv,
        discount_pct,
        source: opts.source === "live" ? "pinnacle" : "catalog",
        buy_url: PINNACLE_MARKETPLACE_URL,
      }
    })
    let results = enriched
    if (input.minDiscount) {
      results = results.filter(d => d.discount_pct != null && d.discount_pct >= input.minDiscount!)
    }
    if (results.length === 0) {
      return JSON.stringify({ status: "no_results", message: "No Pinnacle listings matched the discount threshold." })
    }
    const drops = await readPinnaclePriceDrops(input)
    return JSON.stringify({
      status: "ok",
      results: results.slice(0, input.limit ?? 8),
      total: results.length,
      collectionId: PINNACLE_COLLECTION_ID,
      source: opts.source === "live" ? "pinnacle_native" : "pinnacle_catalog",
      ...drops,
    })
  } catch (err) {
    return JSON.stringify({
      status: "error",
      message: err instanceof Error ? err.message : "pinnacle search failed",
    })
  }
}

// Resolve per-render FMV for a legacy edition_key. The key is set-level and
// can span characters/renders, so we collapse to a representative and report
// the spread. Returns null when no priced render exists for the key.
async function fetchRenderFmvByKey(
  supabase: Supabase,
  editionKey: string
): Promise<{ rep: CatalogRender; fmv_min: number; fmv_max: number; render_count: number } | null> {
  const { data: rows } = await supabase
    .from("pinnacle_catalog")
    .select(CATALOG_FMV_COLUMNS)
    .eq("legacy_edition_key", editionKey)
    .not("fmv_usd", "is", null)
  return collapseRenders((rows ?? []) as CatalogRender[])
}

export async function getPinnacleFmv(
  supabase: Supabase,
  input: { editionKey?: string; playerName?: string }
): Promise<string> {
  try {
    if (input.editionKey) {
      const collapsed = await fetchRenderFmvByKey(supabase, input.editionKey)
      if (!collapsed) {
        return JSON.stringify({
          status: "no_data",
          message: "No FMV snapshot yet for that Pinnacle edition.",
          edition: { edition: input.editionKey },
        })
      }
      const rep = collapsed.rep
      return JSON.stringify({
        status: "ok",
        edition: input.editionKey,
        player: rep.character_name,
        set: rep.set_name,
        tier: rep.variant,
        fmv: Number(rep.fmv_usd),
        confidence: (rep.fmv_confidence ?? "LOW").toString().toLowerCase(),
        wap_usd: rep.fmv_wap_usd != null ? Number(rep.fmv_wap_usd) : null,
        floor_usd: rep.floor_ask != null ? Number(rep.floor_ask) : null,
        sales_count_30d: rep.fmv_sales_count_30d ?? null,
        days_since_sale: rep.fmv_days_since_sale ?? null,
        // The legacy key can span multiple renders/characters — surface the
        // per-render spread so the quoted number is never mistaken for a blend.
        fmv_render_range: collapsed.render_count > 1
          ? { min: collapsed.fmv_min, max: collapsed.fmv_max, renders: collapsed.render_count }
          : null,
        updatedAt: rep.fmv_computed_at,
        collectionId: PINNACLE_COLLECTION_ID,
      })
    }
    if (input.playerName) {
      const fmvRead = (character: (q: any) => any) =>
        character(supabase.from("pinnacle_catalog").select(CATALOG_FMV_COLUMNS))
          .not("fmv_usd", "is", null)
          .order("fmv_sales_count_30d", { ascending: false })
          .limit(50)
      // #207: an accent-only miss ("lumiere") is re-run accent-blind.
      const { data: rows } = await retryEmptyWithAccentRegex(
        input.playerName,
        await fmvRead((q: any) => q.ilike("character_name", `%${input.playerName}%`)),
        (rx) => fmvRead((q: any) => q.filter("character_name", "imatch", rx)),
      )
      if (!rows || rows.length === 0) {
        return JSON.stringify({ status: "not_found", message: "No priced Pinnacle renders found for that character." })
      }
      return JSON.stringify({
        status: "ok",
        results: (rows as CatalogRender[]).slice(0, 5).map((r) => ({
          player: r.character_name,
          set: r.set_name,
          tier: r.variant,
          low_ask: r.floor_ask != null ? Number(r.floor_ask) : null,
          fmv: Number(r.fmv_usd),
          confidence: (r.fmv_confidence ?? "LOW").toString().toLowerCase(),
        })),
        collectionId: PINNACLE_COLLECTION_ID,
      })
    }
    return JSON.stringify({ status: "error", message: "Provide editionKey or playerName." })
  } catch (err) {
    return JSON.stringify({
      status: "error",
      message: err instanceof Error ? err.message : "pinnacle fmv lookup failed",
    })
  }
}

export async function explainPinnacleFmv(
  supabase: Supabase,
  input: { editionKey: string }
): Promise<string> {
  try {
    if (!input.editionKey) return JSON.stringify({ status: "error", message: "editionKey is required" })
    const collapsed = await fetchRenderFmvByKey(supabase, input.editionKey)
    if (!collapsed) {
      return JSON.stringify({ status: "no_data", message: "No FMV snapshot yet for that Pinnacle edition." })
    }
    const rep = collapsed.rep
    const computedAgo = rep.fmv_computed_at
      ? `${Math.round((Date.now() - new Date(rep.fmv_computed_at).getTime()) / 60000)} minutes ago`
      : "unknown"
    const salesNote = rep.fmv_sales_count_30d ? `across ${rep.fmv_sales_count_30d} recent sales` : "with limited sales data"
    const fmv = Number(rep.fmv_usd)
    const wap = rep.fmv_wap_usd != null ? Number(rep.fmv_wap_usd) : 0
    const floor = rep.floor_ask != null ? Number(rep.floor_ask) : 0
    const rangeNote = collapsed.render_count > 1
      ? ` This key spans ${collapsed.render_count} renders ranging $${collapsed.fmv_min.toFixed(2)}–$${collapsed.fmv_max.toFixed(2)}; the figure above is the most-traded render.`
      : ""
    // Never surface the internal confidence enum (HIGH/MEDIUM/LOW/…) in a
    // user-facing answer — policy per lib/fmv-basis.ts; the sales note below
    // already discloses the basis in plain words. The structured `confidence`
    // field is still returned for the model to reason about, just not echoed.
    const explanation = `Pinnacle FMV is $${fmv.toFixed(2)} based on a 30-day average sales price of $${wap.toFixed(2)} ${salesNote}. Floor is $${floor.toFixed(2)}. Last computed ${computedAgo}.${rangeNote}`
    return JSON.stringify({
      status: "ok",
      player_name: rep.character_name ?? null,
      set_name: rep.set_name ?? null,
      tier: rep.variant ?? null,
      fmv_usd: rep.fmv_usd,
      confidence: rep.fmv_confidence,
      wap_usd: rep.fmv_wap_usd,
      floor_price_usd: rep.floor_ask,
      computed_at: rep.fmv_computed_at,
      explanation,
      collectionId: PINNACLE_COLLECTION_ID,
    })
  } catch (err) {
    return JSON.stringify({
      status: "error",
      message: err instanceof Error ? err.message : "pinnacle explain_fmv failed",
    })
  }
}

// Used by search_across_collections to fold Pinnacle results into the
// combined cross-collection group payload.
export async function searchPinnacleByName(
  supabase: Supabase,
  name: string,
  perCollection: number
): Promise<{
  collection: string
  collectionId: string
  results: Array<{
    player: string | null
    set: string | null
    tier: string | null
    serial: number | null
    price: number | null
    fmv: number | null
    discount_pct: number | null
    buy_url: string
  }>
  /** true when the read FAILED: `results: []` is then unknown, not "no listings". */
  failed?: boolean
}> {
  // Per-render spine (pinnacle_catalog), same rationale as searchPinnacleDeals:
  // floor_ask + fmv_usd live on the same render row, so no cross-pin leak and
  // no dependency on the frozen dead-Flowty pinnacle_cached_listings table.
  const byName = (character: (q: any) => any) =>
    character(supabase.from("pinnacle_catalog").select(CATALOG_DEAL_COLUMNS).not("floor_ask", "is", null))
      .order("floor_ask", { ascending: true })
      .limit(perCollection)
  // #207: an accent-only miss ("walle" → "WALL•E") is re-run accent-blind.
  const { data: rows, error } = await retryEmptyWithAccentRegex(
    name,
    await byName((q: any) => q.ilike("character_name", `%${name}%`)),
    (rx) => byName((q: any) => q.filter("character_name", "imatch", rx)),
  )
  if (error) return { collection: "Disney Pinnacle", collectionId: PINNACLE_COLLECTION_ID, results: [], failed: true }
  return {
    collection: "Disney Pinnacle",
    collectionId: PINNACLE_COLLECTION_ID,
    results: ((rows ?? []) as CatalogDealRow[]).map((r) => {
      const ask = r.floor_ask != null ? Number(r.floor_ask) : null
      const fmv = r.fmv_usd != null ? Number(r.fmv_usd) : null
      const discount_pct =
        fmv != null && fmv > 0 && ask != null ? Math.round(((fmv - ask) / fmv) * 100) : null
      return {
        player: r.character_name,
        set: r.set_name,
        tier: r.variant,
        serial: null,
        price: ask,
        fmv,
        discount_pct,
        buy_url: PINNACLE_MARKETPLACE_URL,
      }
    }),
  }
}

// ── get_edition_listings, Pinnacle arm ───────────────────────────────────────
//
// Pinnacle could not answer "what's the cheapest one listed?" through the
// unified path: that branch resolves the edition out of the `editions` table
// and then reads an edition-keyed floor view, and Pinnacle is in NEITHER.
// Measured 2026-08-15: all 16,231 of its open rows in `cached_listings_v2`
// carry a NULL `edition_id`, so the view the other collections use returns
// nothing for it — which would have rendered as "no open ask" on a collection
// with sixteen thousand live listings. `pinnacle_listings_direct` is not the
// answer either: it holds ZERO rows.
//
// The real per-render ask is `pinnacle_catalog.floor_ask` — the same column
// searchPinnacleDeals reads, on the same row as that render's own fmv_usd, so
// ask and FMV can never leak across pins.
//
// ⚠ THE FLOOR HERE IS A PERIODIC SNAPSHOT, NOT A LIVE QUERY. Top Shot goes out
// to the marketplace on every call; this column is refreshed in bulk from the
// Pinnacle studio GraphQL (measured: newest update ~4h old, and no ask older
// than 24h). Reporting it with the same "live" wording would overstate it, so
// the note carries floor_ask_updated_at and says what it is.
//
// ⚠ RENDERS ARE DELIBERATELY NOT COLLAPSED HERE, unlike the FMV path.
// collapseRenders() picks a representative to answer "what is this worth",
// which is reasonable for a value estimate across a set. An ASK is a property
// of ONE pin: attaching the representative's floor to a render the user did
// not ask about is a wrong price on a specific object. Ambiguity returns the
// candidates instead — the same rule the unified branch follows, and the
// character-correctness invariant this module opens with.
const CATALOG_LISTING_COLUMNS =
  "render_id, character_name, set_name, variant, total_minted, floor_ask, floor_ask_updated_at, fmv_usd, fmv_confidence"

interface CatalogListingRow {
  render_id: string
  character_name: string | null
  set_name: string | null
  variant: string | null
  total_minted: number | null
  floor_ask: number | null
  floor_ask_updated_at: string | null
  fmv_usd: number | null
  fmv_confidence: string | null
}

export async function getPinnacleEditionListings(
  supabase: Supabase,
  input: { renderId?: string; characterName?: string; setName?: string; variant?: string },
  siteBase: string
): Promise<string> {
  try {
    if (!input.renderId && !input.characterName && !input.setName && !input.variant) {
      return JSON.stringify({
        status: "error",
        message: "Provide renderId, or characterName and/or setName for a Pinnacle pin.",
      })
    }
    const listingsRead = (character: (q: any) => any) => {
      let q = supabase.from("pinnacle_catalog").select(CATALOG_LISTING_COLUMNS)
      if (input.renderId) {
        q = q.eq("render_id", input.renderId)
      } else {
        q = character(q)
        if (input.setName) q = q.ilike("set_name", `%${input.setName}%`)
        if (input.variant) q = q.ilike("variant", `%${input.variant}%`)
      }
      return q.limit(25)
    }
    // #207: an accent-only character miss ("hector rivera") is re-run accent-blind.
    const { data, error } = await retryEmptyWithAccentRegex(
      input.renderId ? null : input.characterName,
      await listingsRead((q: any) => (input.characterName ? q.ilike("character_name", `%${input.characterName}%`) : q)),
      (rx) => listingsRead((q: any) => q.filter("character_name", "imatch", rx)),
    )
    // supabase-js RETURNS errors rather than throwing, so this must branch on
    // `error` and not on whether rows came back — otherwise a statement timeout
    // becomes "nothing is listed", the conflation this whole tool exists to stop.
    if (error) {
      return JSON.stringify({
        status: "ok",
        listings_status: "unavailable",
        listings_note:
          "We could NOT read the Pinnacle catalog to check listings. Say the live check failed — do NOT say nothing is listed, and do NOT present fmv as a listing price.",
      })
    }
    const rows = (data ?? []) as CatalogListingRow[]
    if (rows.length === 0) {
      return JSON.stringify({
        status: "no_results",
        message:
          "No Pinnacle render matches that character/set. This is a CATALOG miss, not a market claim — do not say it isn't listed.",
      })
    }
    if (rows.length > 1) {
      return JSON.stringify({
        status: "ambiguous",
        message:
          "More than one Pinnacle render matches. Pinnacle asks are per-render, so ask the user which and call again with that renderId — do not quote one render's floor for another.",
        candidates: rows.slice(0, 10).map((r) => ({
          renderId: r.render_id,
          character: r.character_name,
          set: r.set_name,
          variant: r.variant,
          minted: r.total_minted,
        })),
        total_matches: rows.length,
      })
    }

    const r = rows[0]
    const ask = r.floor_ask != null ? Number(r.floor_ask) : null
    const fmv = r.fmv_usd != null ? Number(r.fmv_usd) : null
    const listed = ask != null && ask > 0
    return JSON.stringify({
      status: "ok",
      edition: {
        renderId: r.render_id,
        player: r.character_name,
        set: r.set_name,
        tier: r.variant,
        circulation: r.total_minted,
      },
      listings_status: listed ? "listed" : "none_listed",
      listings_note: listed
        ? `floor_ask is the lowest ask recorded for THIS render, refreshed periodically from the Pinnacle marketplace (see floor_listed_at) — it is a snapshot, not a live quote, so say when it was last checked.`
        : `The Pinnacle catalog carries no ask for this render right now, which means it is not currently listed. This is a real answer about the market — say it plainly.`,
      floor_ask: listed ? ask : null,
      // Pinnacle's marketplace has no per-pin permalink we have verified, so
      // there is no depth count and no per-listing buy link — only the venue.
      listings_count: null,
      floor_listed_at: listed ? r.floor_ask_updated_at : null,
      floor_buy_url: listed ? PINNACLE_MARKETPLACE_URL : null,
      fmv,
      fmv_confidence: r.fmv_confidence,
      fmv_note:
        "fmv is a modelled per-render estimate, NOT an ask. Never present it as a price something is listed at.",
      discount_pct:
        listed && fmv != null && fmv > 0 ? Math.round(((fmv - ask!) / fmv) * 1000) / 10 : null,
      edition_url: `${siteBase.replace(/\/+$/, "")}/pinnacle/moment/${encodeURIComponent(r.render_id)}`,
      special_serials_listed: [],
      special_serials_note:
        "Chase-serial listings are a Top Shot feed; Pinnacle asks are per-render, not per-serial.",
    })
  } catch (err) {
    return JSON.stringify({
      status: "error",
      message: err instanceof Error ? err.message : "pinnacle listings lookup failed",
    })
  }
}

// ── Set completion (get_set_completion_cost / get_cheapest_sets_to_complete) ─
// 2026-10-26: both tools read Top Shot's `sets` (Pinnacle has 0 rows there), so a Pinnacle question
// answered "No Top Shot set matches" or ranked the collector's Top Shot sets. Pinnacle's own Set
// Tracker backend (/api/pinnacle-set-progress, render-keyed, one slot per CHARACTER) answers instead.

const num = (v: unknown): number | null => (v == null || v === "" || !Number.isFinite(Number(v)) ? null : Number(v))

export async function readPinnacleSetCompletionForConcierge(
  base: string,
  wallet: string,
  opts: { setName?: string | null; limit?: number } = {},
  fetchImpl: typeof fetch = fetch,
): Promise<string> {
  const failed = JSON.stringify({ status: "error", message: "The Disney Pinnacle set read failed — say the check failed; never say this wallet has no set progress." })
  try {
    const res = await fetchImpl(`${base}/api/pinnacle-set-progress?wallet=${encodeURIComponent(wallet)}`, { signal: AbortSignal.timeout(20_000) })
    if (!res.ok) return failed
    const body = (await res.json()) as Record<string, unknown>
    const all = Array.isArray(body.sets) ? (body.sets as Record<string, unknown>[]) : null
    if (!all) return failed
    const want = (opts.setName ?? "").trim()
    // textIncludes, not toLowerCase().includes(): accent-insensitive like every other search box.
    const matched = want ? all.filter((s) => textIncludes(String(s.setName ?? ""), want)) : all
    if (want && matched.length === 0) {
      return JSON.stringify({
        status: "no_match",
        collection: PINNACLE_COLLECTION_ID,
        message: `No Disney Pinnacle set name contains "${opts.setName}". Pinnacle set names look like "Lucasfilm Ltd. • Star Wars Alphabet Vol.1" — call again without setName to list this wallet's sets.`,
      })
    }
    const limit = Math.min(Math.max(Math.trunc(Number(opts.limit ?? 10)) || 10, 1), 25)
    // Started sets first (closest to done), then the rest — the tool is asked "what should I finish".
    const ranked = [...matched].sort((a, b) => {
      const ao = Number(a.ownedCount ?? 0) > 0 ? 1 : 0
      const bo = Number(b.ownedCount ?? 0) > 0 ? 1 : 0
      if (ao !== bo) return bo - ao
      return Number(b.completionPct ?? 0) - Number(a.completionPct ?? 0)
    })
    const piece = (p: Record<string, unknown>) => ({
      character: p.playerName ?? null,
      variant: p.tier ?? null,
      ask_usd: num(p.lowestAsk),
      fmv_usd: num(p.fmv),
      pin_url: typeof p.topshotUrl === "string" ? `${base}${p.topshotUrl}` : null,
    })
    return JSON.stringify({
      status: "ok",
      collection: PINNACLE_COLLECTION_ID,
      wallet,
      sets_total: num(body.totalSets),
      sets_complete: num(body.completeSets),
      sets_in_progress: num(body.inProgressSets),
      asks_as_of: body.asksAsOf ?? null,
      sets: ranked.slice(0, limit).map((s) => ({
        set: s.setName,
        slots_total: num(s.totalEditions),
        slots_owned: num(s.ownedCount),
        slots_missing: num(s.missingCount),
        completion_pct: num(s.completionPct),
        missing_with_live_ask: num(s.listedCount),
        cost_to_finish_usd: num(s.totalMissingCost),
        every_missing_slot_priced: s.costConfidence === "high",
        bottleneck: s.bottleneckPrice != null ? { character: s.bottleneckPlayerName ?? null, ask_usd: num(s.bottleneckPrice) } : null,
        printings_owned: num(s.ownedPrintings),
        printings_total: num(s.totalPrintings),
        cheapest_missing: Array.isArray(s.missing) ? (s.missing as Record<string, unknown>[]).slice(0, 8).map(piece) : [],
      })),
      sets_tab_url: `${base}/disney-pinnacle/sets?wallet=${encodeURIComponent(wallet)}`,
      how_to_read:
        "A Disney Pinnacle set slot is a CHARACTER; its variants (Standard, Golden, Digital Display …) are extra printings — depth, not slots. cost_to_finish sums the cheapest live ask per missing character; when every_missing_slot_priced is false, some missing characters have no live ask, so the cost is a lower bound — say so. Quote the numbers; never call a set cheap or a good buy.",
      note: "RPC is read-only — link the Sets tab; never offer to buy.",
    })
  } catch {
    return failed
  }
}

// ── Hot floors (get_hot_floors on Disney Pinnacle, 2026-10-26) ─────────────
// get_pinnacle_hot_floors: one collector taking 3+ copies of a PIN (render_id) with no gap over 60 min, over
// on-chain pinnacle_sales. Pinnacle sales carry no Quick-Buy proposer, so this is not Top Shot's Quick-Buy
// test, and the note says so. Replaces the pass-1 not_applicable (which was true until this board existed).
export async function readPinnacleHotFloorsForConcierge(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  db: any,
  base: string,
  opts: { days: number; limit: number },
): Promise<string> {
  const days = Math.min(Math.max(Math.trunc(opts.days) || 7, 1), 30)
  const limit = Math.min(Math.max(Math.trunc(opts.limit) || 15, 1), 40)
  const failed = (why: string) =>
    JSON.stringify({ status: "error", collection: PINNACLE_COLLECTION_ID, message: `Disney Pinnacle hot floors read failed: ${why} This says nothing about the market — never say no pins are being swept.` })
  try {
    const { data, error } = await db.rpc("get_pinnacle_hot_floors", { p_days: days })
    if (error) return failed(error.message ?? "unknown error.")
    const rows = data?.editions
    if (!Array.isArray(rows)) return failed("unexpected shape.")
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const pins = rows.slice(0, limit).map((e: any) => {
      const swept = num(e.swept_sales) ?? 0
      const spend = num(e.swept_spend)
      return {
        pin: e.external_id,
        character: e.player_name,
        set: e.set_name,
        variant: e.tier,
        minted: num(e.circulation_count),
        sweep_buyers: num(e.sweep_buyers),
        swept_sales: swept,
        avg_paid_usd: swept > 0 && spend != null ? Math.round((spend / swept) * 100) / 100 : null,
        floor_ask_usd: num(e.floor_ask),
        floor_ask_last_checked_at: e.floor_ask_verified_at ?? null,
        fmv_usd: num(e.fmv_usd),
        last_swept_at: e.last_swept_at ?? null,
        pin_url: e.external_id ? `${base}/pinnacle/moment/${encodeURIComponent(String(e.external_id))}` : null,
      }
    })
    return JSON.stringify({
      status: "ok",
      collection: PINNACLE_COLLECTION_ID,
      window_days: days,
      count: pins.length,
      hot_floors: pins,
      board_url: `${base}/${PINNACLE_COLLECTION_ID}/hot-floors`,
      note: "Disney Pinnacle pins being swept: one collector buying 3+ copies with no gap over 60 minutes, ranked by distinct sweepers. Pinnacle sales record no Quick-Buy path, so this is not Top Shot's Quick-Buy measure — say 'bought in bulk', not 'Quick Buy'. Collectors are counted, never named. floor_ask_usd is null when no open listing was seen in the latest sweep; floor_ask_last_checked_at is that sweep's time.",
    })
  } catch (err) {
    return failed(err instanceof Error ? err.message : String(err))
  }
}

// ── Checklists (get_team_checklist on Disney Pinnacle, 2026-11-23) ──────────
// The franchise / character checklist the pages render (get_pinnacle_checklist, 20261123214500): every pin of the
// subject, owned vs missing for a wallet, cost to complete split by price source. Replaces "Disney Pinnacle has no
// teams" — its FRANCHISES are its teams (the team pages are franchise pages). Three honest states: read failed
// (error, never "you own none"), wallet not indexed (ownership unknown), subject has no pins (no_results).
export async function readPinnacleChecklistForConcierge(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  db: any,
  base: string,
  opts: { kind: "franchise" | "character" | "set"; name: string; wallet: string | null; missingLimit: number },
): Promise<string> {
  const failed = (why: string) =>
    JSON.stringify({ status: "error", collection: PINNACLE_COLLECTION_ID, message: `Disney Pinnacle ${opts.kind} checklist read failed: ${why} Ownership and cost are unknown — never say the collector owns none.` })
  const missingLimit = Math.min(Math.max(Math.trunc(opts.missingLimit) || 15, 1), 40)
  try {
    // 2026-12-06 — kind "set": the set page's checklist. The reader wants the set's FULL name
    // ("<Studio> • <Set>"); a collector says "Gingerbread Vol.1". Resolve it against the catalog first:
    // one match is used, several are offered back, none is "no such set" — never a guess.
    let name = opts.name
    if (opts.kind === "set") {
      const like = `%${opts.name.replace(/[%_\\]/g, "").trim()}%`
      const { data: sets, error: setErr } = await db.from("pinnacle_catalog").select("set_name").ilike("set_name", like).order("set_name", { ascending: true }).limit(400)
      if (setErr) return failed(setErr.message ?? "set lookup failed.")
      const names = [...new Set(((sets ?? []) as Array<{ set_name: string | null }>).map((r) => (r.set_name ?? "").trim()).filter(Boolean))]
      const exact = names.filter((n) => n.toLowerCase() === opts.name.trim().toLowerCase() || n.toLowerCase().endsWith(`• ${opts.name.trim().toLowerCase()}`))
      const pick = exact.length === 1 ? exact : names
      if (pick.length === 0) {
        return JSON.stringify({ status: "no_results", collection: PINNACLE_COLLECTION_ID, kind: "set", name: opts.name, message: `No Disney Pinnacle set matches "${opts.name}". Ask for the set's name as the site shows it.` })
      }
      if (pick.length > 1) {
        return JSON.stringify({ status: "ambiguous", collection: PINNACLE_COLLECTION_ID, kind: "set", name: opts.name, candidates: pick.slice(0, 12), message: "More than one set matches — ask which, then call again with that exact set name." })
      }
      name = pick[0]
    }
    const { data, error } = await db.rpc("get_pinnacle_checklist", { p_kind: opts.kind, p_name: name, p_wallet: opts.wallet })
    if (error) return failed(error.message ?? "unknown error.")
    const slugPart = encodeURIComponent(
      name.replace(/[™®©]/g, "").trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, ""),
    )
    const pageUrl = `${base}/${PINNACLE_COLLECTION_ID}/${opts.kind === "franchise" ? "team" : opts.kind === "set" ? "set" : "character"}/${slugPart}`
    if (data == null) {
      return JSON.stringify({ status: "no_results", collection: PINNACLE_COLLECTION_ID, kind: opts.kind, name: opts.name, message: `No Disney Pinnacle pins match the ${opts.kind} "${opts.name}". Ask for the exact ${opts.kind} name as Disney Pinnacle spells it.` })
    }
    if (!Array.isArray(data.pins)) return failed("unexpected shape.")
    const walletUnindexed = opts.wallet != null && data.wallet_cached === false
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const missing = (data.pins as any[])
      .filter((p) => opts.wallet != null && !walletUnindexed && Number(p.owned_count) === 0)
      .sort((a, b) => (num(b.cost_usd) ?? -1) - (num(a.cost_usd) ?? -1))
      .slice(0, missingLimit)
      .map((p) => ({
        pin: p.name,
        variant: p.variant,
        edition_type: p.edition_type,
        set: p.set_name,
        cost_usd: num(p.cost_usd),
        cost_source: p.cost_source ?? null,
        pin_url: `${base}/pinnacle/moment/${encodeURIComponent(String(p.render_id))}`,
      }))
    return JSON.stringify({
      status: "ok",
      collection: PINNACLE_COLLECTION_ID,
      kind: opts.kind,
      name,
      total_pins: num(data.total),
      wallet: opts.wallet,
      wallet_indexed: opts.wallet == null ? null : !walletUnindexed,
      owned: walletUnindexed ? null : num(data.owned),
      missing: walletUnindexed ? null : num(data.missing),
      cost: {
        at_live_asks_usd: num(data.cost_at_ask_usd),
        pins_at_live_asks: num(data.priced_at_ask),
        at_fmv_usd: num(data.cost_at_fmv_usd),
        pins_at_fmv: num(data.priced_at_fmv),
        never_sold_listed_usd: num(data.cost_ask_no_fmv_usd),
        never_sold_listed_pins: num(data.priced_ask_no_fmv),
        unpriced_pins: num(data.unpriced),
      },
      most_valuable_missing: missing,
      // A set only: the same per-finish numbers the set page's "Set Checklist" shows. Disney Pinnacle
      // rewards holding every design of a set in ONE finish, so the answer a collector wants is per finish.
      ...(opts.kind === "set"
        ? {
            by_finish: finishProgress(data.pins, opts.wallet != null && !walletUnindexed).map((f) => ({
              finish: f.variant,
              designs: f.designs,
              designs_held: f.owned,
              designs_to_buy: f.needed,
              cost_usd: f.cost_usd,
              not_priced: f.not_included,
            })),
            by_finish_note:
              "cost_usd = the designs still to buy in that finish (all of them without a wallet), at live asks within 3x FMV, else FMV; not_priced pins are not in it. Completed finishes lead, then cheapest first.",
          }
        : {}),
      page_url: pageUrl,
      how_to_read:
        "Without a wallet the cost is the whole set at today's prices; with one, only the missing pins. The headline cost = at_live_asks_usd + at_fmv_usd (a live ask is used only within 3x the pin's FMV, else the FMV). never_sold_listed_usd is asks on pins that have never sold (often 1-of-1 grails) — quote it SEPARATELY, never inside the headline; unpriced pins are not counted, so the headline is a lower bound when unpriced_pins > 0. If wallet_indexed is false, RPC has not loaded that wallet's Pinnacle pins — say ownership is unknown and link the Collection tab; never say they own none.",
      note: "RPC is read-only — link the page; never offer to buy.",
    })
  } catch (err) {
    return failed(err instanceof Error ? err.message : String(err))
  }
}
