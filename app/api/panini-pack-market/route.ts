// app/api/panini-pack-market/route.ts
//
// Panini Packs tab backend (2026-09-27). Panini sells two sealed WC Prizm pack
// products (Hobby, 4 cards; FOTL, 5 cards incl. one FOTL-exclusive parallel) on
// its own platform. None of it lives in `pack_distributions`, so the shared Flow
// pack board (/api/packs → pack_table_rows) has nothing to read; this route
// reads Panini's native pack plane instead: `panini_pack_ev_board` (Panini's own
// market stats per product + the pack-EV model), `panini_pack_state.raw` (the
// product's published name + guaranteed contents + odds), and
// `panini_pack_state_history` (the price trail the runner records per walk).
//
// ── HONESTY ────────────────────────────────────────────────────────────────
//   · The EV board is the page's primary read: if it fails the route answers 503
//     through `apiErrorResponse`, never a zeroed board.
//   · Every SECONDARY panel (product details, price history, coverage) carries its
//     own `*_error` flag, so "no history" and "the history read failed" are
//     different payloads (three states: failed · empty · rows).
//   · THE PRICE IS PANINI'S OWN MARKET STAT, stamped by the residential runner.
//     It is not re-read per request, so each product carries its `updatedAt` and a
//     `stale` flag once it is older than a full pass of the runner's page list plus
//     two missed runs (paniniPackStaleAfterHours, sent as `stale_after_hours`). A
//     price the runner should have re-read by now must not read as "the price".
//   · A DARK RUNNER is a second, separate signal: `refresh_behind` is true when the
//     NEWEST stamp on the whole board is older than three pack runs. One pack waiting
//     its turn and the runner not running are different facts (2026-12-04).
//   · `pack_cost_usd` in the view is COALESCE(floor, average sale). When the floor
//     is missing the tile says the cost is an AVERAGE SALE (`costBasis`), not a
//     floor someone could buy at.
//   · The EV legs are priced off FMV on a LISTING-GATED index (Panini publishes no
//     checklist), so the tab carries the coverage disclosure — the client renders
//     it unconditionally and adds figures only when `coverage` read ok.
//   · "Typical pull" leads; the chase-inclusive mean is secondary (house rule for
//     every pack-EV surface).
//   · No per-user panel: Panini owners are platform usernames with no public
//     holdings read, so there is no "your sealed packs" to show.
//   · MULTI-PRODUCT (2026-09-28): the board now carries every Panini pack the
//     runner captures (WNBA, NBA, NFL… as they are discovered), but the pack-EV
//     model prices ONLY 2026 WC Prizm. `ev_modeled=false` packs arrive with NULL
//     EV and are sent as `evModeled:false` — the client says "not modeled", never
//     "$0" and never WC's figures. WC packs sort first; history rows carry the
//     pack id so two products' FOTL packs cannot merge in the trail.

import { NextResponse } from "next/server"
import { supabaseAdmin } from "@/lib/supabase"
import { apiErrorResponse } from "@/lib/api-error"
import { boundedRead } from "@/lib/api/bounded-read"
import { readPaniniCoverage } from "@/lib/panini/coverage"
import {
  packLabel,
  parsePackDetails,
  paniniPackStaleAfterHours,
  PANINI_PACK_REFRESH_BEHIND_HOURS,
} from "@/lib/panini/pack-market"

export const dynamic = "force-dynamic"
export const maxDuration = 30

/** How far back the price trail reaches. */
export const PANINI_PACK_HISTORY_DAYS = 30
const MAX_HISTORY_ROWS = 500

const EV_COLS =
  "id,pack_type,pack_cost_usd,floor_usd,avg_sale_usd,recent_sale_usd,cards_per_pack,packs_total,packs_remaining," +
  "packs_ripped_pct,actual_ev_usd,typical_ev_usd,silver_ev,base_parallel_ev,insert_ev,fotl_exclusive_ev," +
  "net_rip_edge_usd,model_note,updated_at,product_name,sport,product_set_id,ev_modeled,ev_is_floor," +
  "sim_median_pull_usd,sim_p_beat_cost,sim_cost_usd,sim_computed_at"

function num(v: unknown): number | null {
  if (v === null || v === undefined || v === "") return null
  const n = Number(v)
  return Number.isFinite(n) ? n : null
}

function str(v: unknown): string | null {
  return typeof v === "string" && v.trim() ? v.trim() : null
}

export async function GET() {
  const now = Date.now()
  try {
    const db = supabaseAdmin as any
    const [evRes, stateRes, histRes, coverage, pagesRes] = await Promise.all([
      boundedRead(db.from("panini_pack_ev_board").select(EV_COLS).order("pack_type", { ascending: true }), "panini-pack-market/ev"),
      boundedRead(db.from("panini_pack_state").select("id,pack_type,raw,price_usd,page_url"), "panini-pack-market/state"),
      boundedRead(
        db
          .from("panini_pack_state_history")
          .select("id,pack_type,observed_at,floor_usd,recent_sale_usd,avg_sale_usd,packs_remaining")
          .gte("observed_at", new Date(now - PANINI_PACK_HISTORY_DAYS * 86_400_000).toISOString())
          .order("observed_at", { ascending: false })
          .order("pack_type", { ascending: true })
          .limit(MAX_HISTORY_ROWS),
        "panini-pack-market/history",
      ),
      readPaniniCoverage(db, "api/panini-pack-market"),
      // The runner's page list: its length sets how long one full pass takes, and so how old a
      // pack may be before it is overdue. A count only.
      boundedRead(db.from("panini_pack_pages").select("url", { count: "exact", head: true }).eq("enabled", true), "panini-pack-market/pages"),
    ])

    // The primary read: a failure is a 503, never an empty board.
    if (evRes.error) return apiErrorResponse(evRes.error, "api/panini-pack-market", "Pack market is unavailable right now.")

    const details = new Map<string, ReturnType<typeof parsePackDetails>>()
    // Panini's PRIMARY (drop) price per pack id — set only for packs captured from a drop page
    // (packDetails.subpack_price). Used as the cost ONLY when the pack has no secondary floor or
    // average sale yet, and labelled as such (costBasis "primary"), never presented as a floor.
    const primaryPrice = new Map<string, number>()
    // The pack's page on Panini's own marketplace (2026-10-19): the outbound link
    // Top Shot / All Day pack rows already carry. Only Panini's own host is passed
    // through, so a malformed scrape can never become a link to somewhere else.
    const marketUrl = new Map<string, string>()
    if (stateRes.error) {
      console.error("[panini-pack-market] product details read failed:", stateRes.error)
    } else {
      for (const r of (stateRes.data ?? []) as { id: string; raw: unknown; price_usd?: unknown; page_url?: unknown }[]) {
        details.set(String(r.id), parsePackDetails(r.raw))
        const u = str(r.page_url)
        if (u && u.startsWith("https://nft.paniniamerica.net/")) marketUrl.set(String(r.id), u)
        const pp = num(r.price_usd)
        if (pp !== null && pp > 0) primaryPrice.set(String(r.id), pp)
      }
    }

    // The page list can be longer than the board (a page that has never captured has no board
    // row), so the list's own count is the right input. If that read failed, the board's row
    // count stands in: it can only be SMALLER, which makes the threshold shorter and flags more
    // packs, never fewer.
    const boardRows = ((evRes.data ?? []) as unknown[]).length
    const pageCount = !pagesRes.error && typeof pagesRes.count === "number" && pagesRes.count > 0 ? pagesRes.count : null
    if (pagesRes.error) console.error("[panini-pack-market] page count read failed:", pagesRes.error)
    const staleAfterHours = paniniPackStaleAfterHours(Math.max(pageCount ?? 0, boardRows))
    let newestMs: number | null = null

    const products = ((evRes.data ?? []) as Record<string, unknown>[]).map((p) => {
      const updatedAt = str(p.updated_at)
      const t = updatedAt ? Date.parse(updatedAt) : NaN
      const ageHours = Number.isNaN(t) ? null : Math.max(0, (now - t) / 3_600_000)
      if (!Number.isNaN(t) && (newestMs === null || t > newestMs)) newestMs = t
      const floor = num(p.floor_usd)
      const d = details.get(String(p.id)) ?? null
      const packType = String(p.pack_type ?? "")
      // Strict: only an explicit true is "modeled". A row from before the column existed, or a
      // null, is not — withholding EV is the safe failure, publishing another product's is not.
      const evModeled = p.ev_modeled === true
      return {
        id: String(p.id),
        packType,
        label: packLabel(packType),
        name: d?.name ?? null,
        productName: str(p.product_name),
        // 2026-11-26: the Panini set id, so the tab's league / brand scope can place the pack.
        productSetId: Number.isSafeInteger(Number(p.product_set_id)) && p.product_set_id != null ? Number(p.product_set_id) : null,
        sport: str(p.sport),
        evModeled,
        // 2026-11-22 (P0.2): the EV is a LOWER BOUND — a rarity tier that carries real value is under
        // half catalogued, so its uncatalogued cards are missing from the pool. Rendered "at least $X";
        // strict true only, and only on a modeled pack.
        evFloor: evModeled && p.ev_is_floor === true,
        imageUrl: d?.imageUrl ?? null,
        marketUrl: marketUrl.get(String(p.id)) ?? null,
        labels: d?.labels ?? [],
        cardsPerPack: num(p.cards_per_pack),
        costUsd: num(p.pack_cost_usd) ?? primaryPrice.get(String(p.id)) ?? null,
        // COALESCE(floor, avg_sale) in the view — say which one it is. A drop pack with no
        // secondary market yet falls back to Panini's own primary price, labelled "primary".
        costBasis: floor !== null ? ("floor" as const) : num(p.avg_sale_usd) !== null ? ("avg_sale" as const) : primaryPrice.has(String(p.id)) ? ("primary" as const) : null,
        floorUsd: floor,
        avgSaleUsd: num(p.avg_sale_usd),
        recentSaleUsd: num(p.recent_sale_usd),
        topSaleUsd: d?.topSaleUsd ?? null,
        listedCount: d?.listedCount ?? null,
        packsTotal: num(p.packs_total),
        packsRemaining: num(p.packs_remaining),
        rippedPct: num(p.packs_ripped_pct),
        typicalEvUsd: evModeled ? num(p.typical_ev_usd) : null,
        actualEvUsd: evModeled ? num(p.actual_ev_usd) : null,
        netRipEdgeUsd: evModeled ? num(p.net_rip_edge_usd) : null,
        // Simulated pack outcome (panini_pack_ev_sim, hourly; 20261018162610): the median pack and the
        // share of packs whose pull is worth at least the cost it was judged against. The view already
        // NULLs it when the run failed, is > 3 h old, or the pack's EV is withheld.
        sim: evModeled && num(p.sim_median_pull_usd) !== null && num(p.sim_p_beat_cost) !== null
          ? { medianPullUsd: num(p.sim_median_pull_usd)!, pBeatCost: num(p.sim_p_beat_cost)!,
              costUsd: num(p.sim_cost_usd), computedAt: str(p.sim_computed_at) }
          : null,
        legs: {
          silver: evModeled ? num(p.silver_ev) : null,
          baseParallel: evModeled ? num(p.base_parallel_ev) : null,
          insert: evModeled ? num(p.insert_ev) : null,
          fotlExclusive: evModeled && packType === "fotl" ? num(p.fotl_exclusive_ev) : null,
        },
        modelNote: str(p.model_note),
        updatedAt,
        stale: ageHours === null || ageHours > staleAfterHours,
      }
    })
    // Modeled (WC) first, then by product and pack type — a stable order as products arrive.
    products.sort((a, b) =>
      Number(b.evModeled) - Number(a.evModeled) ||
      (a.productName ?? a.name ?? "").localeCompare(b.productName ?? b.name ?? "") ||
      a.packType.localeCompare(b.packType) ||
      a.id.localeCompare(b.id))

    const history = histRes.error
      ? null
      : ((histRes.data ?? []) as Record<string, unknown>[]).map((h) => ({
          packId: String(h.id ?? ""),
          packType: String(h.pack_type ?? ""),
          observedAt: str(h.observed_at),
          floorUsd: num(h.floor_usd),
          recentSaleUsd: num(h.recent_sale_usd),
          avgSaleUsd: num(h.avg_sale_usd),
          packsRemaining: num(h.packs_remaining),
        }))
    if (histRes.error) console.error("[panini-pack-market] history read failed:", histRes.error)

    return NextResponse.json(
      {
        products,
        details_error: stateRes.error ? true : false,
        history,
        history_error: histRes.error ? true : false,
        history_days: PANINI_PACK_HISTORY_DAYS,
        stale_after_hours: staleAfterHours,
        // The runner itself is behind: nothing on the board has been re-read in three pack runs.
        // False for an empty board (there is nothing to be behind on). A board whose packs carry
        // no stamp at all is behind: no read can be shown to have happened.
        refresh_behind: products.length > 0 && (newestMs === null || (now - newestMs) / 3_600_000 > PANINI_PACK_REFRESH_BEHIND_HOURS),
        refresh_behind_after_hours: PANINI_PACK_REFRESH_BEHIND_HOURS,
        newest_updated_at: newestMs === null ? null : new Date(newestMs).toISOString(),
        coverage: coverage.ok ? coverage.coverage : null,
        coverage_error: !coverage.ok,
        generatedAt: new Date(now).toISOString(),
      },
      { headers: { "Cache-Control": "public, s-maxage=300, stale-while-revalidate=600" } },
    )
  } catch (err) {
    return apiErrorResponse(err, "api/panini-pack-market", "Pack market is unavailable right now.")
  }
}
