import { NextRequest, NextResponse } from "next/server"
import { supabaseAdmin } from "@/lib/supabase"
import {
  getCollectionUuid,
  toDbSlug,
} from "@/lib/collections"

// Per-collection overview stats for the overview page KPI cards.
// Returns: totalEditions, highConfCount (HIGH-confidence FMV coverage),
// volume24h, and up to 5 FMV movers. All queries are filtered by the
// resolved collection UUID. Disney Pinnacle is routed to its dedicated
// tables (pinnacle_editions, pinnacle_fmv_snapshots, pinnacle_sales);
// all other collections hit the shared editions / fmv_snapshots / sales
// tables via collection_id.

export const maxDuration = 20

type MarketPulseRow = {
  slug: string
  sales_24h: number | null
  volume_24h: number | null
}

/**
 * 24 h volume for one collection, or `null` when we could not read it.
 *
 * 🚨 EVERY RETURN HERE USED TO BE `0`, and this file's own `countOrNull` states
 * the rule it was breaking: "A count we could not read is `null`, never `0`."
 * Four distinct non-answers were all publishing a measured-looking $0 —
 * no slug, a failed RPC, a thrown fetch, and (the one that surfaced this)
 * **a collection simply ABSENT from the pulse payload**.
 *
 * ⚠ THE ABSENT-ROW CASE IS THE INTERESTING ONE because it is not an outage.
 * `get_market_pulse_all` carried a hardcoded slug list that omitted Candy MLB
 * until 2026-09-20 (migration `20260920175000`), so `rows.find(...)` returned
 * undefined and `?? 0` turned "this collection is not in the list" into
 * "this collection traded $0 in 24 hours" — about a collection that traded 129
 * times that day. The list is fixed; this makes the SHAPE safe for the next
 * collection added, which is the half that outlives the data fix.
 *
 * ⛔ HONEST FRAMING, because this route documents its own status below:
 * `/api/overview-stats` HAS NO CALLER and logged zero production requests in
 * 72 h. **This is landmine removal, not a measured user-facing win** — do not
 * quote it as one. It is fixed rather than left because the next person to wire
 * an overview panel would otherwise inherit a `?? 0` that is already written and
 * looks reviewed, which is exactly the reasoning recorded for the
 * `edition_fmv_current` swap in `standardStats` below.
 */
async function getVolume24hFromPulse(dbSlug: string | null): Promise<number | null> {
  if (!dbSlug) return null
  try {
    const { data, error } = await (supabaseAdmin as any).rpc(
      "get_market_pulse_all"
    )
    if (error) return null
    const rows = (data ?? []) as MarketPulseRow[]
    const hit = rows.find((r) => r.slug === dbSlug)
    // Absent row and null value are both "not measured", never zero.
    if (!hit || hit.volume_24h == null) return null
    const n = Number(hit.volume_24h)
    return Number.isFinite(n) ? n : null
  } catch {
    return null
  }
}

async function pinnacleStats() {
  // PIN-FMV-REKEY Wave 3: per-render counts from pinnacle_catalog (one row per
  // render_id) instead of set-level pinnacle_editions + the retiring blend.
  const [editionsRes, highConfRes] = await Promise.all([
    (supabaseAdmin as any)
      .from("pinnacle_catalog")
      .select("render_id", { count: "exact", head: true }),
    (supabaseAdmin as any)
      .from("pinnacle_catalog")
      .select("render_id", { count: "exact", head: true })
      .eq("fmv_confidence", "HIGH"),
  ])
  return {
    totalEditions: countOrNull(editionsRes),
    highConfCount: countOrNull(highConfRes),
  }
}

/**
 * A count we could not read is `null`, never `0`.
 *
 * ⚠ THE TRAP THIS EXISTS FOR: a supabase count query that FAILS still
 * *resolves* — supabase-js returns `{ count: null, error }` rather than
 * throwing — so a `status === "fulfilled"` check is satisfied and `count ?? 0`
 * publishes a hard zero. Isolating the legs with `allSettled` (which this route
 * did, for good reason, after one rejection zeroed the whole KPI strip) bounds
 * the blast radius of a failure; it does not stop the failing leg itself
 * asserting "there are none".
 *
 * ⚠ LATENT, NOT LIVE, and worth saying so: no in-repo consumer renders these
 * fields today. Fixed because this is a documented endpoint whose field names
 * promise a measurement — the same reason `meta.total_rows` was fixed on the
 * insights routes — not because a surface was observed lying.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function countOrNull(res: any): number | null {
  if (res?.error) return null
  return res?.count ?? null
}

/**
 * The `allSettled` sibling. ⚠ Kept SEPARATE rather than making `countOrNull`
 * accept both shapes: the two callers really do hold different things — a raw
 * `{ count, error }` from `Promise.all` and a `PromiseSettledResult` wrapping
 * one — and a helper that sniffs for `.status` would silently return null for a
 * raw result that legitimately carried a `status` field of its own.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function settledCountOrNull(settled: PromiseSettledResult<any>): number | null {
  if (settled.status !== "fulfilled") return null
  return countOrNull(settled.value)
}

async function standardStats(collectionId: string) {
  // Each count is caught independently so a slow/failed FMV-HIGH count over a
  // huge collection's fmv_snapshots never zeroes the edition count too.
  const [editionsRes, highConfRes] = await Promise.allSettled([
    (supabaseAdmin as any)
      .from("editions")
      .select("id", { count: "exact", head: true })
      .eq("collection_id", collectionId),
    // Count DISTINCT editions currently at HIGH confidence, not raw snapshot rows.
    // fmv_snapshots keeps daily history (many rows per edition), so counting it
    // returned ~14x the true number — more "high-confidence editions" than total
    // editions.
    //
    // 🚨 READS `edition_fmv_current` (a real table, refreshed hourly), NOT the
    // `fmv_current` VIEW. The view is DISTINCT ON (edition_id), so a qual on
    // `collection_id` — any column but the key — cannot push down: Postgres
    // materialises the WHOLE view first. Measured 2026-09-02, this exact count:
    //
    //     fmv_current ......... 1,331,923 buffers   14,085 ms
    //     edition_fmv_current .       909 buffers       39 ms
    //
    // 1,465x. It carries collection_id precisely so collection-scoped reads have
    // somewhere to go. ⚠ The trade is hourly staleness: the two counts differed
    // by 4 of 2,177 for Top Shot at the time of measurement, which an overview
    // headline can absorb and a per-edition price could not.
    //
    // ⚠ AND THIS ROUTE HAS NO CALLER. Nothing in app/, lib/ or components/
    // fetches it, and production logged ZERO requests to /api/overview-stats in
    // 72h (the five collection /overview PAGES logged 5,824). So this is landmine
    // removal, not a measured production win — do not quote the 14 s as time
    // anyone waited. It is fixed rather than deleted because the next person to
    // wire an overview panel would otherwise inherit the worst fmv_current shape
    // in the repo, already written and looking reviewed.
    (supabaseAdmin as any)
      .from("edition_fmv_current")
      .select("edition_id", { count: "exact", head: true })
      .eq("collection_id", collectionId)
      .eq("confidence", "HIGH"),
  ])
  return {
    totalEditions: settledCountOrNull(editionsRes),
    highConfCount: settledCountOrNull(highConfRes),
  }
}

export async function GET(req: NextRequest) {
  try {
    const slug = req.nextUrl.searchParams.get("collection")?.trim() || "nba-top-shot"
    const collectionId = getCollectionUuid(slug)
    const dbSlug = toDbSlug(slug)

    // ⛔ 2026-11-02: an unknown collection was answered 200 with 0 editions / $0 volume — a measured
    // empty for a subject that does not exist. Refuse it: no numbers, no subject. (An ABSENT param defaults.)
    if (!collectionId) {
      return NextResponse.json({ error: "unknown_collection" }, { status: 404 })
    }

    const isPinnacle = slug === "disney-pinnacle"

    // Resilient fan-out: each stat is independent, so a slow/failed 24h market
    // pulse or FMV-movers query can NEVER zero the edition + confidence counts.
    // Previously a single rejection in Promise.all sent the whole overview to
    // 0/0/$0 — which is exactly how the biggest collection (Top Shot) landed on
    // an all-zero KPI strip while smaller collections rendered fine.
    const [statsSettled, volumeSettled, moversSettled] = await Promise.allSettled([
      isPinnacle ? pinnacleStats() : standardStats(collectionId),
      getVolume24hFromPulse(dbSlug),
      // get_fmv_movers accepts p_collection_id but currently only walks
      // fmv_snapshots, so it naturally returns [] for Pinnacle — fine.
      (supabaseAdmin as any).rpc("get_fmv_movers", {
        lookback_interval: "24 hours",
        min_fmv: 1,
        limit_count: 5,
        p_collection_id: collectionId,
      }),
    ])

    // 2026-11-02: a rejected stats leg is unknown, not 0 (api-count-reads-are-null-not-zero).
    const stats: { totalEditions: number | null; highConfCount: number | null } =
      statsSettled.status === "fulfilled" ? statsSettled.value : { totalEditions: null, highConfCount: null }
    // ⚠ A REJECTED read is not a zero either — it is the same non-answer as the
    // four inside getVolume24hFromPulse, and it must not become $0 here.
    const volume24h = volumeSettled.status === "fulfilled" ? volumeSettled.value : null
    // A fulfilled promise can still carry a PostgREST error: that is "unknown", not "no movers".
    const movers =
      moversSettled.status === "fulfilled" && !moversSettled.value?.error ? (moversSettled.value.data ?? []) : null

    return NextResponse.json(
      {
        totalEditions: stats.totalEditions,
        highConfCount: stats.highConfCount,
        volume24h,
        movers,
      },
      {
        headers: {
          "Cache-Control": "public, s-maxage=300, stale-while-revalidate=600",
        },
      }
    )
  } catch (err) {
    console.error("[overview-stats] error:", err)
    return NextResponse.json(
      { totalEditions: 0, highConfCount: 0, volume24h: 0, movers: [] },
      { status: 500 }
    )
  }
}
