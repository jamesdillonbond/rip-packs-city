// Data-access layer for the public moment page (app/moment/[id]/page.tsx).
//
// Extracted 2026-08-13 for the same two reasons as lib/pack-dist/fetchers.ts —
// see that module's header for the general argument — but the honesty half is
// sharper here, because of WHERE this page sits.
//
// ⚠ `/moment/[id]` is the platform's most-shared URL. Every moment link a
// collector posts into Discord, Twitter or a DM lands here. And `fetchDetail`
// returned a bare `null` for BOTH "no such moment" and "the RPC failed", with
// the page answering `notFound()` — so a statement timeout told a visitor, and
// told a crawler at HTTP 404, that a moment which plainly exists does not.
// That is the same defect as `loadSet` on /analytics/sets/[set_id] and
// `fetchLifecycle` on /[collection]/pack/[id], on a far higher-traffic surface.
//
// THE CONTRACT (identical to lib/pack-dist/fetchers.ts):
//   ok: false  →  the query FAILED. The caller must not render an empty value
//                 as a fact, and must never turn it into a 404.
//   ok: true   →  the question was answered. Empty data is a real "nothing here".
//
// ⚠ ONE SUBTLETY WORTH THE WORDS. `get_moment_detail` carries its OWN `ok` flag
// in the payload, meaning "I looked and there is no such moment". That is an
// ANSWER, so it comes back as `{ data: <payload>, ok: true }` and the page is
// free to 404 on it. Only a transport/RPC failure is `ok: false`. Collapsing the
// two `ok`s is exactly the bug this module exists to prevent, so they are
// deliberately never merged.
//
// `db` is injectable (defaults to supabaseAdmin) so every branch is testable
// without a database.

import { cache } from "react"
import { supabaseAdmin } from "@/lib/supabase"
import { getCollectionUuid } from "@/lib/collections"
import { mapNotableTagsToSpecialSerials } from "@/lib/moment-special-serials"
import { withBoardBudget } from "@/lib/insights/board-page-fetch"

// ── BUDGET ──────────────────────────────────────────────────────────────────
// ⚠ Every read below already returns `ok: false` on an error, and the page
// already renders that distinction. None of it was reachable from the failure DB
// saturation actually produces: **a read that is merely SLOW errors nowhere** —
// supabase-js resolves `{ data, error }` only when the query finishes — so
// `/moment/[id]` hangs on a streaming shell that Vercel logs as a 200.
//
// ⚠ The bound REJECTS, and every call site here is already inside a `try/catch`
// that returns the honest failure. That is deliberate: routing the timeout into
// the branch each fetcher already has means bounding cannot introduce a second,
// divergent failure policy — the one risk in adding a bound to nine reads at once.
//
// ⚠ Page ceiling: `page.tsx` awaits `fetchMomentDetail` FIRST, then the other
// eight in ONE `Promise.all`. So the worst case is 4 + 4 = 8s, not 9 × 4.
// Anyone making a second sequential await must redo that arithmetic.
const MOMENT_READ_TIMEOUT_MS = 4_000

/**
 * Bound one read. Rejects on overrun, into the caller's existing catch.
 *
 * ⚠ Returns the `{ data, error }` envelope rather than a generic `T`, because
 * `Db` is `any` here (see above) — a generic would infer `unknown` and every
 * call site would stop compiling. Stating the envelope keeps the destructuring
 * at each site typed exactly as it was before the bound.
 */
function bounded(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  p: Promise<any>,
  label: string,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
): Promise<{ data: any; error: { message: string } | null }> {
  return withBoardBudget(p, label, MOMENT_READ_TIMEOUT_MS, "moment-page/")
}


// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Db = any

export interface RowResult<T> {
  data: T | null
  ok: boolean
}

export interface RowsResult<T> {
  rows: T[]
  ok: boolean
}

// ── Row shapes (moved verbatim from the page) ───────────────────────────────

export interface HighOffer {
  highest_offer: number | null
  low_ask: number | null
  updated_at: string | null
}

export interface MomentBestOffer {
  best_offer: number | null
  grain: string | null
  updated_at: string | null
}

export interface ParallelEdition {
  id: string
  external_id: string | null
  set_name: string | null
  tier: string | null
  series: number | null
  circulation_count: number | null
  thumbnail_url: string | null
  set_id_onchain: number | null
  player_name: string | null
}

export interface EditionBadge {
  id: string
  title: string
  source: string
}

export interface SpecialSerialRow {
  badge_type: string
  serial_number: number
}

export interface NotableSerialRow {
  serial: number
  tag: string
  last_sale_usd: number | null
  last_sold_at: string | null
  holder_address: string | null
  nft_id: string | null
}

export interface SubeditionSibling {
  external_id: string
  subedition_id: number | null
  subedition_name: string | null
  circulation_count: number | null
  thumbnail_url: string | null
  fmv_usd: number | null
  confidence: string | null
  is_self: boolean
}

// ── The gate ────────────────────────────────────────────────────────────────

/**
 * The RPC's payload, structurally. Its own `ok` is the "is there such a moment"
 * verdict — NOT the transport `ok` on the envelope. The page casts this to its
 * richer `MomentDetail`; keeping the full shape here would drag a dozen
 * presentation-only interfaces into the data layer for no benefit.
 */
export interface MomentDetailPayload {
  ok?: boolean
  [key: string]: unknown
}

type OwnerSerial = {
  owner_address?: string | null
  owner_from_last_sale?: boolean
  last_sale?: { sold_at?: string | null; buyer_address?: string | null } | null
}

/**
 * PURE. The serial's owner, corrected by a NEWER sale. `moments.owner_address` is a
 * hydration snapshot; 2026-10-20 live sweep: /moment/52684229 read "Owner @KIDD082003"
 * while its own Recent activity showed that seller passing #25 to @LHSknights, who
 * sold it on "today" — the snapshot (10-19 5:27 PM PT) predated both sales. When the
 * last sale is LATER than the snapshot and names a different buyer, the buyer is the
 * owner as of that sale. A snapshot newer than the sale wins (a transfer after it).
 * Unknown timestamps change nothing.
 */
export function ownerCorrectedBySale<T extends OwnerSerial>(ss: T, ownerUpdatedAt: string | null | undefined): T {
  const buyer = ss.last_sale?.buyer_address
  const soldAt = ss.last_sale?.sold_at ? Date.parse(ss.last_sale.sold_at) : NaN
  const snapAt = ownerUpdatedAt ? Date.parse(ownerUpdatedAt) : NaN
  if (!buyer || !Number.isFinite(soldAt) || !Number.isFinite(snapAt)) return ss
  if ((ss.owner_address ?? "").toLowerCase() === buyer.toLowerCase()) return ss
  if (soldAt <= snapAt) return ss
  return { ...ss, owner_address: buyer, owner_from_last_sale: true }
}

/**
 * The moment payload. `cache()`d because generateMetadata and the page component
 * both need it, and React's per-request cache collapses the two calls into one.
 *
 * ⚠ Read the class comment above before touching the two `ok`s. `data.ok === false`
 * is the RPC saying "no such moment" — an ANSWER, so this returns `ok: true`.
 * Only a transport failure is `ok: false`, and only that may stop the caller
 * from 404ing.
 */
export const fetchMomentDetail = cache(async function fetchMomentDetail(
  id: string,
  db: Db = supabaseAdmin,
): Promise<RowResult<MomentDetailPayload>> {
  try {
    const { data, error } = await bounded(db.rpc("get_moment_detail", { p_id: id }), "detail")
    if (error) {
      console.warn(`[moment-page] rpc error id=${id}: ${error.message}`)
      return { data: null, ok: false }
    }
    const payload = (data as MomentDetailPayload | null) ?? null
    // Owner correction (2026-10-20): read the snapshot's age only when a later
    // sale could contradict it. A failed read keeps the payload as it was.
    const res = payload?.resolved as { kind?: string; moment_id?: string | null } | undefined
    const ss = payload?.serial_specific as OwnerSerial | undefined
    if (payload && res?.kind === "moment" && res.moment_id && ss?.last_sale?.buyer_address &&
        (ss.owner_address ?? "").toLowerCase() !== ss.last_sale.buyer_address.toLowerCase()) {
      try {
        const m = await bounded(db.from("moments").select("updated_at").eq("id", res.moment_id).limit(1), "owner-age")
        if (!m.error) payload.serial_specific = ownerCorrectedBySale(ss, m.data?.[0]?.updated_at ?? null)
      } catch {
        /* keep the snapshot owner */
      }
    }
    return { data: payload, ok: true }
  } catch (err) {
    console.warn(
      `[moment-page] fetch threw id=${id}: ${err instanceof Error ? err.message : String(err)}`,
    )
    return { data: null, ok: false }
  }
})

// ── Auxiliary panels ────────────────────────────────────────────────────────

/** PostgREST returns either a single row or a one-element array; accept both. */
function firstRow<T>(data: unknown): T | null {
  if (Array.isArray(data)) return (data.length > 0 ? (data[0] as T) : null)
  if (data && typeof data === "object") return data as T
  return null
}

export async function fetchHighOffer(
  editionId: string,
  db: Db = supabaseAdmin,
): Promise<RowResult<HighOffer>> {
  try {
    const { data, error } = await bounded(
      db.rpc("get_edition_high_offer", { p_edition_id: editionId }),
      "high-offer",
    )
    if (error) {
      console.warn(`[moment-page] high_offer rpc: ${error.message}`)
      return { data: null, ok: false }
    }
    return { data: firstRow<HighOffer>(data), ok: true }
  } catch (err) {
    console.warn(`[moment-page] high_offer threw: ${err instanceof Error ? err.message : String(err)}`)
    return { data: null, ok: false }
  }
}

export async function fetchMomentBestOffer(
  editionId: string,
  serial: number,
  db: Db = supabaseAdmin,
): Promise<RowResult<MomentBestOffer>> {
  try {
    const { data, error } = await bounded(
      db.rpc("get_moment_best_offer", { p_edition_id: editionId, p_serial: serial }),
      "best-offer",
    )
    if (error) {
      console.warn(`[moment-page] moment_best_offer rpc: ${error.message}`)
      return { data: null, ok: false }
    }
    return { data: firstRow<MomentBestOffer>(data), ok: true }
  } catch (err) {
    console.warn(
      `[moment-page] moment_best_offer threw: ${err instanceof Error ? err.message : String(err)}`,
    )
    return { data: null, ok: false }
  }
}

export async function fetchParallels(
  editionId: string,
  db: Db = supabaseAdmin,
): Promise<RowsResult<ParallelEdition>> {
  try {
    const { data, error } = await bounded(
      db.rpc("get_edition_parallels", { p_edition_id: editionId }),
      "parallels",
    )
    if (error) {
      console.warn(`[moment-page] parallels rpc: ${error.message}`)
      return { rows: [], ok: false }
    }
    return { rows: Array.isArray(data) ? (data as ParallelEdition[]) : [], ok: true }
  } catch (err) {
    console.warn(`[moment-page] parallels threw: ${err instanceof Error ? err.message : String(err)}`)
    return { rows: [], ok: false }
  }
}

/**
 * The parallel-printing ladder for the switcher (Top Shot only).
 *
 * ⚠ `fmv_usd` arrives from PostgREST as a numeric STRING, so it is coerced here.
 * Leave it as-is and the premium math silently concatenates instead of adding.
 */
export async function fetchSubeditionSiblings(
  externalId: string,
  db: Db = supabaseAdmin,
): Promise<RowsResult<SubeditionSibling>> {
  try {
    const { data, error } = await bounded(
      db.rpc("get_edition_subedition_siblings", { p_external_id: externalId }),
      "subedition-siblings",
    )
    if (error) {
      console.warn(`[moment-page] subedition_siblings rpc: ${error.message}`)
      return { rows: [], ok: false }
    }
    if (!Array.isArray(data)) return { rows: [], ok: true }
    return {
      ok: true,
      rows: (data as SubeditionSibling[]).map((s) => ({
        ...s,
        fmv_usd: s.fmv_usd != null ? Number(s.fmv_usd) : null,
      })),
    }
  } catch (err) {
    console.warn(
      `[moment-page] subedition_siblings threw: ${err instanceof Error ? err.message : String(err)}`,
    )
    return { rows: [], ok: false }
  }
}

export async function fetchBadges(
  editionId: string,
  db: Db = supabaseAdmin,
): Promise<RowsResult<EditionBadge>> {
  try {
    const { data, error } = await bounded(
      db.rpc("get_edition_badges_unified", { p_edition_id: editionId }),
      "badges",
    )
    if (error) {
      console.warn(`[moment-page] badges rpc: ${error.message}`)
      return { rows: [], ok: false }
    }
    return { rows: Array.isArray(data) ? (data as EditionBadge[]) : [], ok: true }
  } catch (err) {
    console.warn(`[moment-page] badges threw: ${err instanceof Error ? err.message : String(err)}`)
    return { rows: [], ok: false }
  }
}

export async function fetchSpecialSerialsForSerial(
  editionId: string,
  serial: number,
  db: Db = supabaseAdmin,
): Promise<RowsResult<SpecialSerialRow>> {
  try {
    const { data, error } = await bounded(
      db.rpc("get_edition_special_serials", { p_edition_id: editionId }),
      "special-serials",
    )
    if (error) {
      console.warn(`[moment-page] special_serials: ${error.message}`)
      return { rows: [], ok: false }
    }
    if (!Array.isArray(data)) return { rows: [], ok: true }
    return {
      ok: true,
      rows: mapNotableTagsToSpecialSerials(
        data as Array<{ serial: number | null; tag: string | null }>,
        serial,
      ),
    }
  } catch (err) {
    console.warn(`[moment-page] special_serials threw: ${err instanceof Error ? err.message : String(err)}`)
    return { rows: [], ok: false }
  }
}

export async function fetchEditionNotableSerials(
  editionId: string,
  db: Db = supabaseAdmin,
): Promise<RowsResult<NotableSerialRow>> {
  try {
    const { data, error } = await bounded(
      db.rpc("get_edition_special_serials", { p_edition_id: editionId }),
      "notable-serials",
    )
    if (error) {
      console.warn(`[moment-page] notable_serials rpc: ${error.message}`)
      return { rows: [], ok: false }
    }
    return { rows: Array.isArray(data) ? (data as NotableSerialRow[]) : [], ok: true }
  } catch (err) {
    console.warn(`[moment-page] notable_serials threw: ${err instanceof Error ? err.message : String(err)}`)
    return { rows: [], ok: false }
  }
}

/**
 * The live "Listed" ask for THIS serial, from cached_listings_v2.
 *
 * ⚠ The collection scope is REQUIRED and its absence is a deliberate REFUSAL,
 * not a failure. Flow nft_ids are unique only per CONTRACT, so `flow_id` alone
 * collides across collections — without the scope a Top Shot moment whose nft_id
 * equals an All Day listing's flow_id renders that other collection's price (the
 * 2026-07-03 QA finding). An unknown collection therefore returns `ok: true`
 * with no price: we chose not to answer, which is different from failing to.
 */
export async function fetchActiveListingAsk(
  nftId: string,
  collectionId: string | null,
  db: Db = supabaseAdmin,
): Promise<RowResult<number>> {
  const flowId = Number(nftId)
  if (!Number.isFinite(flowId)) return { data: null, ok: true }
  if (!collectionId) return { data: null, ok: true }
  try {
    // ⛔ GHOST LISTINGS (2026-10-10). cached_listings_v2 closes a row only on its
    // own ListingCompleted event (or expiry). A moment that sold through a
    // DIFFERENT listing leaves the original "open" forever — 3,522 of 32,129 open
    // All Day rows on 10-10 — and this page rendered "Listed $X" for a moment
    // that had already changed hands. Two corrections:
    //   - Pinnacle reads pinnacle_live_listings, the complete-sweep replacement
    //     table the Sniper already moved to (its sales are not in `sales`, so the
    //     check below cannot see a Pinnacle resale);
    //   - every other collection drops a listing older than the NFT's latest
    //     sale. A failed sales read is a failed read, never "still listed".
    if (collectionId === getCollectionUuid("disney-pinnacle")) {
      const { data, error } = await bounded(
        Promise.resolve(
          db
            .from("pinnacle_live_listings")
            .select("price_usd")
            .eq("nft_id", String(nftId))
            .order("price_usd", { ascending: true })
            .limit(1),
        ),
        "active-listing-ask-pinnacle",
      )
      if (error) {
        console.warn(`[moment-page] pinnacle live listing: ${error.message}`)
        return { data: null, ok: false }
      }
      const p = Array.isArray(data) && data.length > 0 ? Number(data[0]?.price_usd) : NaN
      return { data: Number.isFinite(p) && p > 0 ? p : null, ok: true }
    }

    // Top Shot has NO rows in cached_listings_v2 (measured 2026-10-25: open rows
    // only for All Day / Golazos / Pinnacle), so every Top Shot moment page read
    // "Listed —" while the Sniper quoted the same serial's live ask from
    // ts_listings ($222 on moment 52683944). ts_listings is the Atlas-firehose
    // window (listings re-reported in the last 24 h) — a hit is a positive, an
    // absence is NOT proof the serial is unlisted, so the dash stays a dash.
    const isTopShot = collectionId === getCollectionUuid("nba-top-shot")
    const { data, error } = await bounded(
      Promise.resolve(
        isTopShot
          ? db
              .from("ts_listings")
              .select("price_usd, listed_at")
              .eq("flow_id", String(flowId))
              .order("price_usd", { ascending: true })
              .limit(5)
          : db
              .from("cached_listings_v2")
              .select("price_usd, listed_at")
              .eq("flow_id", flowId)
              .eq("collection_id", collectionId)
              .is("completed_at", null)
              .order("price_usd", { ascending: true })
              .limit(5),
      ),
      "active-listing-ask",
    )
    if (error) {
      console.warn(`[moment-page] active_listing: ${error.message}`)
      return { data: null, ok: false }
    }
    const open = Array.isArray(data) ? (data as Array<{ price_usd: unknown; listed_at: string | null }>) : []
    if (open.length === 0) return { data: null, ok: true }

    const { data: lastSale, error: saleErr } = await bounded(
      Promise.resolve(
        db
          .from("sales")
          .select("sold_at")
          .eq("collection_id", collectionId)
          .eq("nft_id", String(nftId))
          .order("sold_at", { ascending: false })
          .limit(1),
      ),
      "active-listing-last-sale",
    )
    if (saleErr) {
      console.warn(`[moment-page] active_listing last-sale check: ${saleErr.message}`)
      return { data: null, ok: false }
    }
    const soldAt = Array.isArray(lastSale) && lastSale[0]?.sold_at ? Date.parse(String(lastSale[0].sold_at)) : NaN
    for (const row of open) {
      const listedAt = row.listed_at ? Date.parse(row.listed_at) : NaN
      // A listing created before the latest sale belonged to a previous owner.
      if (Number.isFinite(soldAt) && (!Number.isFinite(listedAt) || listedAt < soldAt)) continue
      const p = Number(row.price_usd)
      if (Number.isFinite(p) && p > 0) return { data: p, ok: true }
    }
    return { data: null, ok: true }
  } catch (err) {
    console.warn(`[moment-page] active_listing threw: ${err instanceof Error ? err.message : String(err)}`)
    return { data: null, ok: false }
  }
}

export interface SerialSaleRow {
  price_usd: number | null
  sold_at: string | null
  buyer_address: string | null
  seller_address: string | null
}

export const SERIAL_SALES_LIMIT = 10

/**
 * The on-chain id of the serial a /moment page shows. A Moment sold to a wallet RPC does not track has NO holder
 * snapshot (serial_specific null, moment_id null), which is exactly the page a past owner opens; the id is then the one
 * in the URL. A moments-table uuid is not an on-chain id.
 */
export function serialNftId(snapshotNftId: string | null | undefined, routeId: string): string | null {
  if (snapshotNftId) return snapshotNftId
  return /^[0-9a-f]{8}-[0-9a-f]{4}-/i.test(routeId) || routeId.includes(":") ? null : routeId
}

/**
 * THIS serial's own recorded sales, newest first (2026-12-30: a collector opened the page of a Moment he had just sold
 * and asked where to see what he paid; the edition-wide table held the sale but not his 2024 purchase).
 * Scoped by collection: an nft_id is unique only inside one.
 */
export async function fetchSerialSales(
  nftId: string,
  collectionId: string | null,
  db: Db = supabaseAdmin,
): Promise<RowsResult<SerialSaleRow>> {
  if (!collectionId) return { rows: [], ok: true }
  try {
    const { data, error } = await bounded(
      Promise.resolve(
        db
          .from("sales")
          .select("price_usd, sold_at, buyer_address, seller_address")
          .eq("collection_id", collectionId)
          .eq("nft_id", String(nftId))
          .order("sold_at", { ascending: false })
          .limit(SERIAL_SALES_LIMIT),
      ),
      "serial-sales",
    )
    if (error) {
      console.warn(`[moment-page] serial_sales: ${error.message}`)
      return { rows: [], ok: false }
    }
    return { rows: Array.isArray(data) ? (data as SerialSaleRow[]) : [], ok: true }
  } catch (err) {
    console.warn(`[moment-page] serial_sales threw: ${err instanceof Error ? err.message : String(err)}`)
    return { rows: [], ok: false }
  }
}

/**
 * Candy MLB (Solana) asks — the edition's confirmed floor and THIS card's own
 * live listing, from Candy's native Magic Eden plane (2026-09-25).
 *
 * Without it every Candy moment page read "Floor ask —" and "Listed —": the
 * generic ask cell reads `get_edition_high_offer` / `top_shot_ask` /
 * `cross_market_ask` (all Flow sources, none carry Candy), and
 * `fetchActiveListingAsk` refuses a non-numeric id — correctly, a base58 mint is
 * not a Flow nft_id.
 *
 * Both reads keep the 12-hour CONFIRMATION the Sets and Packs tabs use: the
 * indexer (`35 *\/3 * * *`) never retires an ask on absence, so an ask not seen
 * in four sweeps is not quoted as live. `floorUsd` is
 * `candy_listing_floor.confirmed_floor_usd` (troll-capped, confirmed asks only);
 * `serialAskUsd` is this mint's cheapest active ask seen in the window. The mint
 * is matched VERBATIM (base58 is case-sensitive).
 */
export const CANDY_ASK_CONFIRMED_HOURS = 12

export interface CandyAsks {
  floorUsd: number | null
  serialAskUsd: number | null
  /** Where that ask is listed: 'magic_eden' | 'opensea' (2026-11-24 — OpenSea asks come from the chain since 11-23). */
  serialAskVenue: string | null
}

export async function fetchCandyAsks(
  editionId: string,
  tokenMint: string | null,
  db: Db = supabaseAdmin,
  now: number = Date.now(),
): Promise<RowResult<CandyAsks>> {
  const since = new Date(now - CANDY_ASK_CONFIRMED_HOURS * 3_600_000).toISOString()
  const num = (v: unknown): number | null => {
    const n = Number(v)
    return v != null && Number.isFinite(n) && n > 0 ? n : null
  }
  try {
    const [floorRes, serialRes] = await Promise.all([
      bounded(
        Promise.resolve(
          db.from("candy_listing_floor").select("confirmed_floor_usd").eq("edition_id", editionId).limit(1),
        ),
        "candy-floor",
      ),
      tokenMint
        ? bounded(
            Promise.resolve(
              db
                .from("candy_listings")
                .select("price_usd, venue")
                .eq("token_mint", tokenMint)
                .eq("is_active", true)
                .gt("last_seen_at", since)
                .order("price_usd", { ascending: true })
                .limit(1),
            ),
            "candy-serial-ask",
          )
        : Promise.resolve({ data: [], error: null }),
    ])
    if (floorRes.error || serialRes.error) {
      console.warn(`[moment-page] candy asks: ${(floorRes.error ?? serialRes.error)?.message}`)
      return { data: null, ok: false }
    }
    const floorRow = Array.isArray(floorRes.data) ? floorRes.data[0] : null
    const serialRow = Array.isArray(serialRes.data) ? serialRes.data[0] : null
    return {
      data: {
        floorUsd: num(floorRow?.confirmed_floor_usd),
        serialAskUsd: num(serialRow?.price_usd),
        serialAskVenue: typeof serialRow?.venue === "string" ? serialRow.venue : null,
      },
      ok: true,
    }
  } catch (err) {
    console.warn(`[moment-page] candy asks threw: ${err instanceof Error ? err.message : String(err)}`)
    return { data: null, ok: false }
  }
}
