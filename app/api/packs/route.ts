import { NextRequest, NextResponse } from "next/server"
import { withoutTicketRetail } from "@/lib/packs/ticket-price"
import { PACK_LISTING_COLLECTIONS } from "@/lib/packs/pack-listing-collections"
import { createClient } from "@supabase/supabase-js"
import { derivePackAvailability, packEvBasis } from "@/lib/pack-availability"
import { isWithheldEv } from "@/lib/packs/withheld-ev"
import { readOldSaleHeavy } from "@/lib/packs/old-sale-share"
import { apiErrorResponse } from "@/lib/api-error"
import { accentInsensitiveRegex } from "@/lib/search/accent-regex"
import { boundedRead } from "@/lib/api/bounded-read"
import { isPageBeyondTheEnd } from "@/lib/api/page-beyond-the-end"
import { POOL_SKEW_COLUMNS, askHeavyPct, poolMixMeasuredFlat, type PoolSkewRow } from "@/lib/packs/pool-skew"

// GET /api/packs?collection=<slug>&sort=<key>&tier=<tier>&search=<q>&limit=<n>&offset=<n>&count=0
//
// Reads from the `pack_table_rows` view — the unified pack catalog shared by
// Top Shot, All Day, and Golazos. Returns PackTable-ready rows.

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const supabase: any = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!,
)

// Which collections this route serves, and why: lib/packs/pack-listing-collections.ts
// (shared with the site-wide warm-up so the two cannot drift).
const ALLOWED_COLLECTIONS = PACK_LISTING_COLLECTIONS

type SortKey = "value_ratio_desc" | "ev_margin_pct_desc" | "retail_price_asc" | "title_asc"
const ALLOWED_SORTS = new Set<SortKey>([
  "value_ratio_desc",
  "ev_margin_pct_desc",
  "retail_price_asc",
  "title_asc",
])

function sortToColumn(sort: SortKey): { column: string; ascending: boolean; nullsFirst: boolean } {
  switch (sort) {
    case "value_ratio_desc":
      return { column: "value_ratio", ascending: false, nullsFirst: false }
    case "ev_margin_pct_desc":
      return { column: "ev_margin_pct", ascending: false, nullsFirst: false }
    case "retail_price_asc":
      return { column: "retail_price_usd", ascending: true, nullsFirst: false }
    case "title_asc":
      return { column: "title", ascending: true, nullsFirst: false }
  }
}

export async function GET(req: NextRequest) {
  const url = new URL(req.url)
  const collection = url.searchParams.get("collection") ?? ""
  const sortParam = (url.searchParams.get("sort") ?? "value_ratio_desc") as SortKey
  const tier = url.searchParams.get("tier")?.trim() || null
  const search = url.searchParams.get("search")?.trim() || null
  const limitRaw = parseInt(url.searchParams.get("limit") ?? "100", 10)
  const limit = Number.isFinite(limitRaw) ? Math.min(Math.max(limitRaw, 1), 1000) : 100
  // 2026-11-14 (packs review): pages. The board fetched ONE page of 500 and sorted / filtered it in
  // the browser as if it were the whole board — 3,202 Top Shot and 3,228 All Day packs today, so
  // ~2,700 were never seen. The client now walks pages up to `total`.
  const offsetRaw = parseInt(url.searchParams.get("offset") ?? "0", 10)
  const offset = Number.isFinite(offsetRaw) ? Math.min(Math.max(offsetRaw, 0), 100_000) : 0

  // 2026-12-29: `count=0` skips the exact total. Counting costs ~19k blocks on top of the page's ~30k, and the
  // board only reads the FIRST page's total, so it asks for pages 2+ without one.
  const wantCount = url.searchParams.get("count") !== "0"

  if (!ALLOWED_COLLECTIONS.has(collection)) {
    return NextResponse.json(
      { error: "collection must be one of: " + Array.from(ALLOWED_COLLECTIONS).join(", ") },
      { status: 400 },
    )
  }
  const sort: SortKey = ALLOWED_SORTS.has(sortParam) ? sortParam : "value_ratio_desc"
  const { column, ascending, nullsFirst } = sortToColumn(sort)

  // The board's scope, shared by the ordinary read and its accent-blind retry.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const scoped = (q: any) => {
    q = q.eq("collection_slug", collection)
    if (tier) q = q.eq("tier", tier)
    // Golazos: hide the Dapper internal test/split dists ("Jornadas 1-9 (Stress
    // test)", any "(Split)") — they're not real consumer packs and the stress-test
    // dist headlines the board with an inflated 5.9x ratio. Mirrors the Pinnacle
    // "[OLD]" filtering. Scoped to Golazos so other collections are untouched.
    // Stress-test dists are Dapper-internal QA in every collection (e.g. TS
    // "2026 Stress Test Pack 5") — hide them from the board universally.
    q = q.not("title", "ilike", "%Stress test%")
    if (collection === "laliga-golazos") q = q.not("title", "ilike", "%(Split)%")
    return q
  }
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const readPage = (titleFilter: (q: any) => any) =>
    titleFilter(scoped(supabase.from("pack_table_rows").select("*", wantCount ? { count: "exact" } : undefined)))
      .order(column, { ascending, nullsFirst })
      // A UNIQUE tiebreak: the sort column has ties (most All Day rows have no value_ratio), and
      // paging over ties without one repeats and skips rows across pages.
      .order("dist_id", { ascending: true })
      .range(offset, offset + limit - 1)

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let { data, count, error } = await readPage((q: any) => (search ? q.ilike("title", "%" + search + "%") : q))
  // #207: "clasico" found none of Golazos' 23 "ElClásico" packs. An EMPTY search
  // is re-run once with the exact accent-blind regex (lib/search/accent-regex), so
  // count, sort and paging stay exact. A search that matched is never re-run.
  // 2026-12-25: a page asked past the end of the plain search is "no rows" for this purpose too (PostgREST
  // answers a counted range past the end with 416, not an empty page), so it gets the same accent-blind
  // re-run a first page does.
  const plainFoundNothing = isPageBeyondTheEnd(error, offset) || (!error && (data ?? []).length === 0)
  const titleRx = search && plainFoundNothing ? accentInsensitiveRegex(search) : null
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  if (titleRx) ({ data, count, error } = await readPage((q: any) => q.filter("title", "imatch", titleRx)))

  // Asked past the end: an EMPTY page, not a failure. The board walks one more page whenever its last
  // page came back full (lib/packs/fetch-all-pack-rows.ts), so a board holding an exact multiple of the
  // page size asked for `offset = total`, got the 416 as a 5xx, and failed whole. The total is unknown
  // on this answer (the count rides the success path only), and it is not cached.
  if (isPageBeyondTheEnd(error, offset)) {
    return NextResponse.json(
      { rows: [], total: null, collection_slug: collection, past_the_end: true },
      { headers: { "Cache-Control": "no-store" } },
    )
  }

  if (error) {
    return apiErrorResponse(error, "api/packs")
  }

  // A Trade Ticket pack's retail is a ticket count, never dollars (lib/packs/ticket-price.ts).
  let rows = (data ?? []).map(withoutTicketRetail)

  // dist_ids for the packs actually on this page. The EV-merge views below are
  // fetched scoped to these ids (`.in("dist_id", distIds)`) rather than whole:
  // v_allday_pack_info alone holds ~3,000 rows, so a whole-view `.limit(4000)`
  // was silently clamped to PostgREST's 1,000-row cap (and unordered), leaving
  // ~2,000 AllDay packs without their corrected EV — they fell back to the
  // over-stated modeled EV the correction exists to fix. Scoping to the page's
  // dist_ids (<= limit, max 1,000) is both correct and lighter.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const distIds = Array.from(new Set((rows as any[]).map((r) => r.dist_id).filter((x) => x != null)))

  // Reality-adjusted EV (Top Shot only): the calibrated EV from the MV-backed
  // v_topshot_pack_realized_ev, merged by dist_id onto the page's rows.
  //
  // 2026-10-19: this read v_topshot_pack_ev_calibrated, which rebuilds
  // pack_ev_latest — a DISTINCT ON over all ~666k pack_ev_history rows that the
  // Top Shot filter cannot push below — on every call (mean 3.3 s, ~106k buffers,
  // two 8 s timeouts in 48 h; pack-ev.md). Its calibrated_ev is the MV's own
  // column (gross identical on all 213 overlapping dists, measured 10-19), so the
  // MV is read directly and the view's two other choices are made HERE:
  //   - Calibration applies only where the board row carries a modeled EV
  //     (gross_ev not null). The view also calibrated 5 dists whose EV the board's
  //     own guard withholds (pack_table_rows' "EV > 3× live ask" / sentinel
  //     rules), and 90 more have a realized calibration but no board EV at all:
  //     none of them is given an EV here that the board withheld.
  //   - Net and margin are against the row's live secondary ask only — the board's
  //     verdict anchor (PackPageClient: primary/retail is never the anchor). The
  //     view used its own stale price (dist 1202: $2 retail vs the $4 live ask).
  // Non-fatal: on error the page shows pure modeled EV.
  // 2026-11-14 (packs review): …but that DEGRADED answer must not be shared at the CDN for minutes
  // (All Day / Pinnacle already no-store theirs): flagged, and served no-store below.
  let calibrationUnavailable = false
  if (collection === "nba-top-shot" && rows.length) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const evIds = (rows as any[]).filter((r) => r.gross_ev != null).map((r) => r.dist_id)
    const { data: calData, error: calError } = evIds.length
      ? await boundedRead(supabase
          .from("v_topshot_pack_realized_ev")
          .select("dist_id, calibrated_ev")
          .not("calibrated_ev", "is", null)
          .in("dist_id", evIds), "api/packs/v_topshot_pack_realized_ev")
      : { data: [], error: null }
    if (calError) {
      console.error("[api/packs] calibrated merge", calError.message)
      calibrationUnavailable = true
    } else if (calData?.length) {
      const calMap = new Map<string, number>(
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        (calData as any[]).map((c) => [String(c.dist_id), Number(c.calibrated_ev)]),
      )
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      rows = (rows as any[]).map((r) => {
        const cal = r.gross_ev != null ? calMap.get(String(r.dist_id)) : undefined
        if (cal === undefined || !Number.isFinite(cal)) return r
        const ask = r.secondary_available === true && Number(r.secondary_ask) > 0 ? Number(r.secondary_ask) : null
        return {
          ...r,
          calibrated_gross_ev: cal,
          calibrated_net_ev: ask === null ? null : Math.round((cal - ask) * 100) / 100,
          calibrated_margin_pct: ask === null ? null : Math.round(((cal - ask) / ask) * 1000) / 10,
          calibration_applied: true,
        }
      })
    }
  }

  // Top Shot: is what is left in each pool measurably the launch mix? (2026-11-27, lib/packs/pool-skew.ts)
  // Where it is, the board drops its depletion-based survivor-bias styling. Non-fatal and one-way: a
  // failed read attaches nothing, so every row keeps today's warning.
  if (collection === "nba-top-shot" && distIds.length) {
    const { data: skewData, error: skewError } = await boundedRead(supabase
      .from("topshot_pool_skew")
      .select(POOL_SKEW_COLUMNS)
      .in("dist_id", distIds), "api/packs/topshot_pool_skew")
    if (skewError) {
      console.error("[api/packs] pool skew merge", skewError.message)
    } else if (skewData?.length) {
      const nowMs = Date.now()
      const byDist = new Map((skewData as PoolSkewRow[]).map((s) => [String(s.dist_id), s]))
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      rows = (rows as any[]).map((r) => {
        const s = byDist.get(String(r.dist_id))
        if (!s) return r
        let out = poolMixMeasuredFlat(s, nowMs) ? { ...r, pool_mix_flat: true } : r
        // A POSITIVE verdict resting mostly on never-sold asks carries the existing "from asks" basis
        // marker (same one Pinnacle uses). Not shown on −EV rows: it would not change the decision.
        const margin = Number(r.calibrated_margin_pct ?? r.ev_margin_pct)
        const askPct = Number.isFinite(margin) && margin > 0 ? askHeavyPct(s, nowMs) : null
        if (askPct != null) out = { ...out, low_confidence_ev: true, ask_value_share_pct: askPct, ask_value_unit: "Moments that have never sold" }
        return out
      })
    }
  }

  // Corrected EV (NFL All Day only): the canonical AllDay EV is a flat
  // top-10%-trimmed avg(fmv) × slots that ignores pull odds — it over-states
  // rare-heavy packs (a $4 pack modeled at $430). v_allday_pack_info exposes an
  // odds/median-robust corrected EV; overwrite the canonical display columns
  // with it (mirrors the TS calibrated headline) so the list and the dist page
  // agree, and attach low_confidence_ev/ev_method for the caveat chip. Non-fatal.
  if (collection === "nfl-all-day" && rows.length) {
    // v_allday_pack_detail_ev, NOT v_allday_pack_info: same columns/values (verified
    // 0-row EXCEPT diff over all 3,052 AllDay dists) minus that view's pack_ev_latest
    // join, whose predicate cannot push below its DISTINCT ON. Per dist this is an
    // index scan (cost 7.54) instead of a 119,591-row scan shared across the page.
    // See migration 20260809170000_audit_20260809_allday_pack_detail_ev_lean_view.
    const { data: corr, error: corrError } = await boundedRead(supabase
      .from("v_allday_pack_detail_ev")
      .select("dist_id, corrected_gross_ev, corrected_net_ev, corrected_value_ratio, ev_method, low_confidence_ev")
      .in("dist_id", distIds), "api/packs/v_allday_pack_detail_ev")
    if (corrError) {
      console.error("[api/packs] allday corrected merge", corrError.message)
      // ⚠ 2026-11-14: a FAILED read withholds the EV, as the Pinnacle branch below
      // does. It used to keep the canonical flat-mean EV — the inflated number this
      // merge exists to replace — on every All Day row.
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      rows = (rows as any[]).map((r) => ({
        ...r,
        gross_ev: null,
        pack_ev: null,
        value_ratio: null,
        ev_margin_pct: null,
        is_positive_ev: null,
        ev_unavailable: true,
      }))
    } else if (corr?.length) {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const corrMap = new Map<string, any>(
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        (corr as any[]).map((c) => [String(c.dist_id), c]),
      )
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      rows = (rows as any[]).map((r) => {
        const c = corrMap.get(String(r.dist_id))
        // Withheld: opened packs contradict the estimate, so the raw figure must not come back in its place.
        if (isWithheldEv(c)) {
          return { ...r, gross_ev: null, pack_ev: null, value_ratio: null, ev_margin_pct: null, is_positive_ev: null, typical_ev: null, ev_method: c.ev_method }
        }
        if (!c || c.corrected_gross_ev == null) return r
        const ratio = c.corrected_value_ratio == null ? null : Number(c.corrected_value_ratio)
        return {
          ...r,
          gross_ev: c.corrected_gross_ev,
          pack_ev: c.corrected_net_ev,
          value_ratio: c.corrected_value_ratio,
          // Same scale the view stores: (net/price)*100 = (value_ratio-1)*100.
          ev_margin_pct: ratio === null ? r.ev_margin_pct : (ratio - 1) * 100,
          low_confidence_ev: c.low_confidence_ev,
          ev_method: c.ev_method,
        }
      })
    }
  }

  // An EV above the ask that rests mostly on old sales is marked, so it is not read as a buy (2026-12-30).
  if ((collection === "nba-top-shot" || collection === "nfl-all-day") && rows.length) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const above = (rows as any[]).filter((r) => {
      const margin = Number(r.calibrated_margin_pct ?? r.ev_margin_pct)
      return Number.isFinite(margin) && margin > 0
    })
    const heavy = await readOldSaleHeavy(supabase, collection, above.map((r) => r.dist_id))
    if (heavy.size) {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      rows = (rows as any[]).map((r) => {
        const pct = heavy.get(String(r.dist_id))
        return pct == null ? r : { ...r, old_sale_share_pct: pct }
      })
    }
  }

  // Disney Pinnacle: EV at DROP grain (v_pinnacle_pack_drop_ev, #157). A
  // Pinnacle "Standard" pack is one product whose supply Studio splits into
  // sub-distributions ("Summer Splash - Standard - LE Standard / Quinova / …");
  // a buyer cannot choose a pool, so a pool's own EV (the 5-pack Quinova pool
  // read 811x) is not a pack's EV. Every member row carries the DROP's EV,
  // weighted by each pool's pack count, plus the pool's own EV and its share.
  // "+EV" = the sales-backed part of the EV (value not resting on asking
  // prices) beats the price. ⚠ A FAILED read withholds the EV — the fallback
  // used to be the raw per-pool model, the exact inflated number this replaces.
  if (collection === "disney-pinnacle" && rows.length) {
    const { data: corr, error: corrError } = await boundedRead(supabase
      .from("v_pinnacle_pack_drop_ev")
      .select("dist_id, drop_title, pool_name, drop_pools, pool_share_pct, pool_gross_ev, gross_ev, net_ev, value_ratio, sales_backed_ev, ask_value_share_pct, is_positive_ev, low_confidence_ev, ev_method")
      .in("dist_id", distIds), "api/packs/v_pinnacle_pack_drop_ev")
    if (corrError) {
      console.error("[api/packs] pinnacle drop EV read", corrError.message)
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      rows = (rows as any[]).map((r) => ({
        ...r,
        gross_ev: null,
        pack_ev: null,
        value_ratio: null,
        ev_margin_pct: null,
        is_positive_ev: null,
        ev_unavailable: true,
      }))
    } else {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const corrMap = new Map<string, any>(
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        ((corr ?? []) as any[]).map((c) => [String(c.dist_id), c]),
      )
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      rows = (rows as any[]).map((r) => {
        const c = corrMap.get(String(r.dist_id))
        if (!c || c.gross_ev == null) return r
        const ratio = c.value_ratio == null ? null : Number(c.value_ratio)
        return {
          ...r,
          gross_ev: c.gross_ev,
          pack_ev: c.net_ev,
          value_ratio: c.value_ratio,
          // Same scale the AllDay block uses: (net/price)*100 = (value_ratio-1)*100.
          ev_margin_pct: ratio === null ? r.ev_margin_pct : (ratio - 1) * 100,
          is_positive_ev: c.is_positive_ev,
          low_confidence_ev: c.low_confidence_ev,
          ev_method: c.ev_method,
          sales_backed_ev: c.sales_backed_ev,
          ask_value_share_pct: c.ask_value_share_pct,
          drop_title: c.drop_title,
          drop_pools: c.drop_pools,
          pool_name: c.pool_name,
          pool_share_pct: c.pool_share_pct,
          pool_gross_ev: c.pool_gross_ev,
        }
      })
    }
  }

  // Actionability + EV basis. Both are DISCLOSURE, not filtering: the rows are
  // unchanged and the default view still returns every pack, because a retired
  // pack's EV is legitimate history. What changes is that each row now SAYS
  // whether anyone can act on it, so a green ratio on an unbuyable pack cannot be
  // mistaken for a buy signal. Measured 2026-08-02: every All Day (3,111),
  // Golazos (202) and Pinnacle (81) pack EV on the site describes a pack that is
  // neither on sale nor listed. See lib/pack-availability.ts.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  rows = (rows as any[]).map((r) => {
    const avail = derivePackAvailability(r)
    return {
      ...r,
      pack_availability: avail.status,
      pack_availability_label: avail.label,
      pack_availability_note: avail.note,
      ev_is_historical: avail.historical,
    }
  })

  const basis = packEvBasis(collection)

  return NextResponse.json(
    {
      rows,
      // Not counted is null (unknown), never this page's row count.
      total: wantCount ? (count ?? (rows.length ?? 0)) : null,
      collection_slug: collection,
      // 2026-11-14: true when Top Shot's calibration read failed — the EV shown is the MODELED one.
      calibration_unavailable: calibrationUnavailable,
      // Which pool the EV above was weighted by. Null for collections we do not
      // model a drop pool for (Pinnacle), where neither label would be true.
      ev_basis: basis
        ? { basis: basis.basis, label: basis.label, note: basis.note }
        : null,
      availability_counts: {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        primary: (rows as any[]).filter((r) => r.pack_availability === "primary").length,
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        secondary: (rows as any[]).filter((r) => r.pack_availability === "secondary").length,
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        retired: (rows as any[]).filter((r) => r.pack_availability === "retired").length,
      },
    },
    {
      // Global pack catalog (pack_table_rows by collection_slug) — not
      // user-specific, safe to share at the edge. Warms cold pack-page loads.
      // ...except when the Pinnacle EV read failed this request: rows carrying
      // ev_unavailable must not be served from the CDN for ~6 minutes (2026-10-09).
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      headers: { "Cache-Control": calibrationUnavailable || (rows as any[]).some((r) => r?.ev_unavailable === true)
        ? "no-store"
        : "public, s-maxage=120, stale-while-revalidate=240" },
    },
  )
}
