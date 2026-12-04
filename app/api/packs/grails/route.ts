// app/api/packs/grails/route.ts
//
// GET /api/packs/grails?collection=<slug>&sort=<key>&minGrails100=<n>
//                       &minMaxPull=<n>&limit=<n>&buyableOnly=true
//
// Returns grail-focused pack metrics joined to the listing-row metadata
// (title, image_url, primary_price, secondary_ask, pack_ev, value_ratio,
// total_sealed, depletion_pct, slots, primary_available, secondary_available).
// Backs the "Grails" view mode on the packs page.
//
// pack_grail_metrics_mv and pack_table_rows are both views, so PostgREST
// can't auto-embed them — we fetch the two sides and join client-side here.
//
// When `buyableOnly=true`, the pack_table_rows side is filtered to rows where
// primary_available or secondary_available is true, then grail rows whose
// dist_id doesn't survive that filter are dropped. The flag is sticky in the
// URL so the leaderboard is shareable in either state.

import { NextRequest, NextResponse } from "next/server"
import { apiErrorResponse } from "@/lib/api-error";
import { boundedRead } from "@/lib/api/bounded-read";
import { supabaseAdmin } from "@/lib/supabase"
import { COLLECTION_UUID_BY_SLUG, SLUG_TO_DB_SLUG } from "@/lib/collections"
import { EV_SNAPSHOT_MAX_AGE_HOURS } from "@/lib/pack-dist-verdict"
import { collectionHasDropPool } from "@/lib/packs/drop-pool"
import { ownLookup } from "@/lib/safe-lookup"

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const sb: any = supabaseAdmin

type SortKey = "maxPull" | "evPerSlot" | "weightedGrailValue"
const ALLOWED_SORTS = new Set<SortKey>(["maxPull", "evPerSlot", "weightedGrailValue"])

interface GrailMvRow {
  collection_id: string
  dist_id: string
  edition_count_pullable: number
  editions_with_fmv: number | null
  fmv_coverage_pct: number | null
  max_pull_fmv: number | null
  max_pull_player: string | null
  max_pull_set: string | null
  max_pull_tier: string | null
  max_pull_thumbnail: string | null
  grails_25: number
  grails_100: number
  grails_500: number
  grails_1000: number
  ultimate_count: number
  legendary_count: number
  rare_count: number
  weighting_method: string
  weighted_pool_value: number | null
  weighted_grail_value_100plus: number | null
  ev_per_slot: number | null
  prob_grail_25_per_slot: number | null
  prob_grail_100_per_slot: number | null
  prob_grail_500_per_slot: number | null
  prob_grail_1000_per_slot: number | null
  prob_ultimate_per_slot: number | null
  prob_legendary_per_slot: number | null
}

interface PackRowMeta {
  dist_id: string
  title: string | null
  image_url: string | null
  primary_price: number | null
  secondary_ask: number | null
  pack_ev: number | null
  value_ratio: number | null
  total_sealed: number | null
  depletion_pct: number | null
  slots: number | null
  primary_available: boolean | null
  secondary_available: boolean | null
}

export async function GET(req: NextRequest) {
  const url = new URL(req.url)
  const collectionRaw = (url.searchParams.get("collection") ?? "").trim()
  const sortRaw = (url.searchParams.get("sort") ?? "weightedGrailValue") as SortKey
  const minGrails100 = parseInt(url.searchParams.get("minGrails100") ?? "1", 10)
  const minMaxPull = parseFloat(url.searchParams.get("minMaxPull") ?? "0")
  const limitRaw = parseInt(url.searchParams.get("limit") ?? "25", 10)
  const buyableOnly = (url.searchParams.get("buyableOnly") ?? "").toLowerCase() === "true"

  if (!collectionRaw) {
    return NextResponse.json({ error: "collection required" }, { status: 400 })
  }

  // Accept both hyphen-form (nba-top-shot) and DB underscore form (nba_top_shot).
  let collectionUuid: string | null = null
  let collectionSlug: string | null = null
  if (ownLookup(COLLECTION_UUID_BY_SLUG, collectionRaw)) {
    collectionUuid = ownLookup(COLLECTION_UUID_BY_SLUG, collectionRaw) ?? null
    collectionSlug = collectionRaw
  } else {
    const hyphen = Object.entries(SLUG_TO_DB_SLUG).find(([, db]) => db === collectionRaw)?.[0]
    if (hyphen) {
      collectionUuid = ownLookup(COLLECTION_UUID_BY_SLUG, hyphen) ?? null
      collectionSlug = hyphen
    }
  }
  if (!collectionUuid || !collectionSlug) {
    return NextResponse.json({ error: "unknown collection: " + collectionRaw }, { status: 400 })
  }

  // 2026-12-04: grail metrics are built from the per-distribution drop pool, and only three
  // collections have one (lib/packs/drop-pool.ts). For any other collection the view holds no
  // rows, so this route answered `rows: []`: "no grail-bearing packs" about a market nothing had
  // measured. The pack page already hides the Grails view for those collections; the route now
  // refuses too, before any read, so a direct caller gets the reason and not an empty list.
  if (!collectionHasDropPool(collectionSlug)) {
    return NextResponse.json(
      { error: "Grail metrics are not computed for this collection", reason: "no_drop_pool" },
      { status: 400 },
    )
  }

  const sort: SortKey = ALLOWED_SORTS.has(sortRaw) ? sortRaw : "weightedGrailValue"
  const limit = Number.isFinite(limitRaw) ? Math.min(Math.max(limitRaw, 1), 100) : 25
  const minG100 = Number.isFinite(minGrails100) && minGrails100 >= 0 ? minGrails100 : 1
  const minMP = Number.isFinite(minMaxPull) && minMaxPull >= 0 ? minMaxPull : 0

  const sortColumn =
    sort === "maxPull" ? "max_pull_fmv"
    : sort === "evPerSlot" ? "ev_per_slot"
    : "weighted_grail_value_100plus"

  try {
    // ⚠ 2026-11-14: with buyableOnly the top-`limit` grail rows used to be read
    // FIRST and filtered to buyable dists AFTER, so when the highest-value grail
    // dists were retired the answer held a handful of rows or none — and the view
    // said "No buyable packs match these grail filters" while buyable grail packs
    // sat at rank 51+. The buyable path now walks the view in ordered pages (a
    // UNIQUE dist_id tiebreak, so pages cannot overlap or skip) until `limit`
    // buyable rows are found or the view is exhausted. A pre-filter by buyable id
    // is not an option: Top Shot alone has ~1,000 buyable dists, PostgREST's clamp.
    const PAGE = 200
    // 2026-11-14 (packs review): "4,000 rows > the largest collection's 3,148" went stale — All Day
    // reached 3,226 board rows. 40 pages = 8,000; and a walk that stops AT the ceiling without
    // filling the page says so (`complete: false`) instead of reading as the whole answer.
    const MAX_PAGES = buyableOnly ? 40 : 1
    const rows: Array<GrailMvRow & { meta: PackRowMeta | null }> = []
    let scanned = 0
    let exhausted = false
    for (let page = 0; page < MAX_PAGES && rows.length < limit; page++) {
      const size = buyableOnly ? PAGE : limit
      const { data: grails, error: gErr } = await boundedRead(sb
        .from("pack_grail_metrics_mv")
        .select("*")
        .eq("collection_id", collectionUuid)
        .gte("grails_100", minG100)
        .gte("max_pull_fmv", minMP)
        .order(sortColumn, { ascending: false, nullsFirst: false })
        .order("dist_id", { ascending: true })
        .range(page * size, page * size + size - 1), "api/packs/grails/pack_grail_metrics_mv")

      if (gErr) {
        console.error("[packs/grails] mv read", gErr.message)
        return apiErrorResponse(gErr, "api/packs/grails");
      }
      const grailRows = (grails ?? []) as GrailMvRow[]
      scanned += grailRows.length
      if (grailRows.length === 0) { exhausted = true; break }

      const distIds = grailRows.map((g) => g.dist_id)
      let metaQuery = sb
        .from("pack_table_rows")
        .select("dist_id, title, image_url, primary_price, secondary_ask, pack_ev, value_ratio, total_sealed, depletion_pct, slots, primary_available, secondary_available")
        .eq("collection_id", collectionUuid)
        .in("dist_id", distIds)

      if (buyableOnly) {
        // `primary_available` / `secondary_available` are columns on the pack_ev_latest
        // snapshot, so they are exactly as fresh as `ev_snapshotted_at`. Without this
        // bound, "buyable" included rows whose availability was last observed months
        // ago (measured 2026-09-03: 654 of 1,210 Top Shot rows over three days old still
        // said secondary_available, the oldest 135 days). Same 72 h bar as the pack
        // page and the deals surface (EV_SNAPSHOT_MAX_AGE_HOURS); a null stamp is
        // excluded here on purpose — "buyable" is an affirmative claim, and an
        // undatable availability cannot back one.
        const freshCutoff = new Date(Date.now() - EV_SNAPSHOT_MAX_AGE_HOURS * 3600 * 1000).toISOString()
        metaQuery = metaQuery
          .or("primary_available.eq.true,secondary_available.eq.true")
          .gte("ev_snapshotted_at", freshCutoff)
      }

      const { data: meta, error: mErr } = await boundedRead(metaQuery, "api/packs/grails/pack_table_rows")

      if (mErr) {
        console.error("[packs/grails] meta read", mErr.message)
        return apiErrorResponse(mErr, "api/packs/grails");
      }
      const metaMap = new Map<string, PackRowMeta>()
      for (const m of (meta ?? []) as PackRowMeta[]) metaMap.set(m.dist_id, m)

      for (const g of grailRows) {
        const m = metaMap.get(g.dist_id) ?? null
        // When buyableOnly is on, drop grail rows whose dist didn't survive the
        // pack_table_rows availability filter.
        if (buyableOnly && m === null) continue
        rows.push({ ...g, meta: m })
      }
      if (grailRows.length < size) { exhausted = true; break }
    }
    const complete = !buyableOnly || exhausted || rows.length >= limit
    rows.splice(limit)
    if (scanned === 0) {
      return NextResponse.json({ rows: [], collection_id: collectionUuid }, {
        headers: { "Cache-Control": "s-maxage=60, stale-while-revalidate=300" },
      })
    }

    return NextResponse.json({ rows, collection_id: collectionUuid, sort, limit, buyableOnly, complete }, {
      headers: { "Cache-Control": "s-maxage=60, stale-while-revalidate=300" },
    })
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    console.error("[packs/grails] unexpected", msg)
    return apiErrorResponse(err, "api/packs/grails");
  }
}
