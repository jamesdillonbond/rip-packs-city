// app/api/public/insights/pinnacle-spares/route.ts
//
// PUBLIC INSIGHTS — a wallet's spare Disney Pinnacle pins (2026-12-24): the "Your spares" section of
// /insights/pinnacle-burns. The read lives in lib/pinnacle/spares.ts.
//
//   ?wallet=0x… (required). wallet_indexed:false means RPC has no Pinnacle holdings for that wallet — unknown, never
//   "no spares". A failed read is boardUnavailable. CACHE: never shared, every answer is one wallet's.

import { NextRequest, NextResponse } from "next/server"
import { supabaseAdmin as supabase } from "@/lib/supabase"
import { boardUnavailable } from "@/lib/insights/board-error"
import { withBoardBudget } from "@/lib/insights/board-page-fetch"
import { parseChecklistWallet } from "@/lib/entity/checklist-wallet"
import { fetchPinnacleSpares } from "@/lib/pinnacle/spares"

export async function GET(req: NextRequest) {
  const startedAt = Date.now()
  const parsed = parseChecklistWallet(new URL(req.url).searchParams.get("wallet"), "flow")
  if (!parsed.ok || !parsed.wallet) {
    return NextResponse.json({ error: "Enter a Dapper wallet address (0x followed by 16 characters)." }, { status: 400 })
  }
  let data
  try {
    data = await withBoardBudget(fetchPinnacleSpares(supabase, parsed.wallet), "pinnacle-spares")
  } catch (e) {
    return boardUnavailable(e, "insights/pinnacle-spares")
  }
  const res = NextResponse.json({
    meta: {
      fetched_at: new Date().toISOString(),
      source: "Pins RPC has indexed for this wallet, less burned pins; pinnacle_catalog FMV and lowest asks",
      elapsed_ms: Date.now() - startedAt,
    },
    ...data,
  })
  res.headers.set("Cache-Control", "private, no-store")
  return res
}
