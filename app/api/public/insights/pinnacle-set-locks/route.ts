// app/api/public/insights/pinnacle-set-locks/route.ts
//
// PUBLIC INSIGHTS — Disney Pinnacle Set Locks (2026-12-24): the sets a collector can lock now, what each lock earns,
// and the cost at live listings. JSON twin of /insights/pinnacle-set-locks; the read lives in lib/pinnacle/set-locks.ts.
//
//   ?wallet=0x… (optional) adds, per set, the designs held and what the rest cost. wallet_indexed:false means RPC has
//   no Pinnacle holdings for that wallet — unknown, never "holds none".
// A failed read is boardUnavailable, never an empty board. CACHE: 5 min without a wallet; never shared with one.

import { NextRequest, NextResponse } from "next/server"
import { supabaseAdmin as supabase } from "@/lib/supabase"
import { boardUnavailable } from "@/lib/insights/board-error"
import { withBoardBudget } from "@/lib/insights/board-page-fetch"
import { parseChecklistWallet } from "@/lib/entity/checklist-wallet"
import { fetchSetLocks } from "@/lib/pinnacle/set-locks"

export async function GET(req: NextRequest) {
  const startedAt = Date.now()
  const raw = new URL(req.url).searchParams.get("wallet")
  const parsed = parseChecklistWallet(raw, "flow")
  if (!parsed.ok || (raw && raw.trim() && parsed.wallet === null)) {
    return NextResponse.json({ error: "Enter a Dapper wallet address (0x followed by 16 characters)." }, { status: 400 })
  }
  let payload
  try {
    payload = await withBoardBudget(fetchSetLocks(supabase, { wallet: parsed.wallet }), "pinnacle-set-locks")
  } catch (e) {
    return boardUnavailable(e, "insights/pinnacle-set-locks")
  }
  const res = NextResponse.json({
    meta: {
      fetched_at: new Date().toISOString(),
      source: "Disney Pinnacle official rules (sets, rewards, windows) + pinnacle_catalog floor asks",
      elapsed_ms: Date.now() - startedAt,
      listings_seen_at: payload.listings_seen_at,
      wallet_indexed: payload.wallet_indexed,
    },
    ...payload,
  })
  res.headers.set("Cache-Control", parsed.wallet ? "private, no-store" : "public, s-maxage=300, stale-while-revalidate=300")
  return res
}
