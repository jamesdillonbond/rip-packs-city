// app/api/public/insights/gacha/route.ts
//
// PUBLIC INSIGHTS — vaulted-card gacha machines (Courtyard first). Per machine: price, the platform's STATED expected
// value and buyback ratio, the SELL-BACK RETURN (buyback ratio × stated EV ÷ price), the EV range its published odds
// bands allow, the chance a pull is worth the price, and pulls/spend. Backed by v_insights_gacha_machines
// (security_invoker = on, anon-granted; migration 20261214003645). Platform figures are labelled as the platform's;
// no RPC FMV and no confidence by design (lib/insights/gacha-board.ts).
//
// Lives under /api/public/* so proxy.ts lets it through with no auth.
//
// Query params:
//   category=<id>          exact platform category (pkmn, basketball, onepiece …)
//   limit=<1..500>         default 300
//   machine=<id>           INSTEAD of the board: one machine with its odds bands and showcase cards
//   platform=courtyard     default courtyard (the only platform today)
//
// CACHE: 10-minute s-maxage (the writer runs every 15 min).

import { NextRequest, NextResponse } from "next/server"
import { supabaseAdmin as supabase } from "@/lib/supabase"
import { boundedRead } from "@/lib/api/bounded-read"
import { boardUnavailable } from "@/lib/insights/board-error"
import { boardRowMeta } from "@/lib/insights/board-meta"
import { cleanGachaCategory, fetchGachaBoard, fetchGachaMachine, GACHA_PLATFORM_LABEL } from "@/lib/insights/gacha-board"

const NOTE =
  "Stated EV, buyback ratio, odds bands, pull counts and card values are the platform's own figures. sellback_return_pct = buyback_ratio × stated_ev_usd ÷ price_usd. ev_low/ev_high = the EV range the published odds bands allow. No RPC FMV."

export async function GET(req: NextRequest) {
  const startedAt = Date.now()
  const sp = new URL(req.url).searchParams
  const platformRaw = (sp.get("platform") ?? "courtyard").trim().toLowerCase()
  // a platform RPC does not track is refused, never answered with another platform's machines
  if (!GACHA_PLATFORM_LABEL[platformRaw]) {
    return NextResponse.json({ error: "platform must be one of: " + Object.keys(GACHA_PLATFORM_LABEL).join(", "), code: "bad_request" }, { status: 400 })
  }
  const platform = platformRaw

  const machine = sp.get("machine")
  if (machine != null) {
    const id = machine.trim().toLowerCase().replace(/[^a-z0-9_-]/g, "").slice(0, 80)
    if (!id) return NextResponse.json({ error: "machine must be a machine id", code: "bad_request" }, { status: 400 })
    let result
    try {
      result = await boundedRead(fetchGachaMachine(supabase as never, platform, id), "insights/gacha machine", 8000)
    } catch (e) {
      return boardUnavailable(e, "insights/gacha machine")
    }
    if (result.error) return boardUnavailable(result.error, "insights/gacha machine")
    // the fetcher answers { data: null, error: null } only when the machine does not exist
    if (!result.data) return NextResponse.json({ error: "no such machine", code: "not_found" }, { status: 404 })
    const res = NextResponse.json({
      meta: { fetched_at: new Date().toISOString(), source: "v_insights_gacha_machines", platform, note: NOTE, elapsed_ms: Date.now() - startedAt },
      machine: result.data,
    })
    res.headers.set("Cache-Control", "public, s-maxage=600, stale-while-revalidate=120")
    return res
  }

  const category = cleanGachaCategory(sp.get("category"))
  const limit = Math.max(1, Math.min(500, Number(sp.get("limit")) || 300))
  let result
  try {
    result = await boundedRead(fetchGachaBoard(supabase as never, { platform, category, limit }), "insights/gacha", 8000)
  } catch (e) {
    return boardUnavailable(e, "insights/gacha")
  }
  if (result.error || !result.data) return boardUnavailable(result.error, "insights/gacha")
  const rows = result.data
  const elapsedMs = Date.now() - startedAt
  console.log(`[public/insights/gacha] returned=${rows.length} platform=${platform} category=${category || "-"} elapsedMs=${elapsedMs}`)

  const res = NextResponse.json({
    meta: {
      fetched_at: new Date().toISOString(),
      source: "v_insights_gacha_machines",
      platform,
      note: NOTE,
      ...boardRowMeta(rows.length, limit),
      elapsed_ms: elapsedMs,
      filters: { platform, category: category || null, limit },
    },
    rows,
  })
  res.headers.set("Cache-Control", "public, s-maxage=600, stale-while-revalidate=120")
  return res
}
