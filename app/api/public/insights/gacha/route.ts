// app/api/public/insights/gacha/route.ts
//
// PUBLIC INSIGHTS — on-chain gacha returns, Courtyard first. Per Monday week and per price point: Cards pulled, USDC
// paid, share sold back within 7 days, USDC paid back, return %. Backed by v_insights_gacha_onchain_weekly
// (security_invoker, anon-granted; migration audit_20261214_gacha_onchain_cohorts), which aggregates PUBLIC Polygon
// records read through Dune (lib/dune/gacha-onchain-cohorts.ts).
//
// ⛔ No platform API data, card names or values, odds, wallet addresses or transaction hashes — in this response or
// anywhere on the board (docs/strategy/features/gacha-and-vaulted-cards.md). Totals only, never raw Dune rows.
//
// A failed read is boardUnavailable (503), never an empty board. Lives under /api/public/* so proxy.ts lets it through.
//
// Query params: platform=courtyard (default; the only platform — any other is refused, never substituted).
// CACHE: 1 h s-maxage (the writer runs once a day).

import { NextRequest, NextResponse } from "next/server"
import { supabaseAdmin as supabase } from "@/lib/supabase"
import { boundedRead } from "@/lib/api/bounded-read"
import { boardUnavailable } from "@/lib/insights/board-error"
import { buildGachaBoard, fetchGachaWeekly, GACHA_PLATFORM_LABEL } from "@/lib/insights/gacha-onchain-board"

const NOTE =
  "Public Polygon records, queried with Dune. Courtyard pack-contract pulls paid in USDC on-chain only; pulls with $0 USDC on-chain (mostly free promotional pulls) and the relayer path are counted as Cards but not in any return figure. return_pct = usdc_back_7d / usdc_paid. Selling back is optional and a kept card counts as $0 back, so return_pct understates what keepers hold. Past results, not odds, not a prediction, not financial or gambling advice."

export async function GET(req: NextRequest) {
  const startedAt = Date.now()
  const platform = (new URL(req.url).searchParams.get("platform") ?? "courtyard").trim().toLowerCase()
  if (!GACHA_PLATFORM_LABEL[platform]) {
    return NextResponse.json({ error: "platform must be one of: " + Object.keys(GACHA_PLATFORM_LABEL).join(", "), code: "bad_request" }, { status: 400 })
  }
  let result
  try {
    result = await boundedRead(fetchGachaWeekly(supabase, { platform }), "insights/gacha", 8000)
  } catch (e) {
    return boardUnavailable(e, "insights/gacha")
  }
  if (result.error || !result.data) return boardUnavailable(result.error, "insights/gacha")
  const board = buildGachaBoard(result.data)
  const elapsedMs = Date.now() - startedAt
  console.log(`[public/insights/gacha] weeks=${board.weeks.length} prices=${board.prices.length} elapsedMs=${elapsedMs}`)
  const res = NextResponse.json({
    meta: {
      fetched_at: new Date().toISOString(),
      computed_at: board.computedAt,
      source: "v_insights_gacha_onchain_weekly",
      platform,
      units: "Cards",
      note: NOTE,
      elapsed_ms: elapsedMs,
    },
    latest_complete_week: board.latestComplete,
    weeks: board.weeks,
    prices: { weeks: board.priceWeeks, rows: board.prices, other: board.priceOther },
  })
  res.headers.set("Cache-Control", "public, s-maxage=3600, stale-while-revalidate=600")
  return res
}
