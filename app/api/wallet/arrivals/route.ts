// app/api/wallet/arrivals/route.ts
//
// GET /api/wallet/arrivals?wallet=0x…&collection=nba-top-shot
//
// What is new in this binder in the last 24 hours, and what it is worth. Asks the chain first (lib/wallet/arrivals.ts has
// the why and the cost), so a pack opened a minute ago is in the answer.
//
// Signed-in only, any wallet: the holdings are public chain data, the bound is on work. A check is spent once per wallet
// and collection per 20 s and 120 an hour per account; past either, `checked` is "skipped" and the stored answer is still
// returned. `checked` never reads as "nothing new" when the check did not happen.

import { NextRequest, NextResponse } from "next/server"
import { apiErrorResponse } from "@/lib/api-error"
import { requireUser } from "@/lib/auth/supabase-server"
import { bumpAnonRates } from "@/lib/abuse/anon-rate"
import { CANONICAL_ORIGIN } from "@/lib/canonical-origin"
import { ownLookup } from "@/lib/safe-lookup"
import { supabaseAdmin } from "@/lib/supabase"
import { ARRIVALS_COLLECTIONS, checkBinder, proveArrivals, readArrivals, type CheckResult } from "@/lib/wallet/arrivals"

export const dynamic = "force-dynamic"
export const maxDuration = 60

const FLOW_ADDRESS = /^0x[0-9a-f]{16}$/
const NO_STORE = { headers: { "Cache-Control": "no-store" } }

export async function GET(req: NextRequest) {
  let user
  try {
    user = await requireUser()
  } catch (res) {
    return res as Response
  }
  const wallet = (req.nextUrl.searchParams.get("wallet") ?? "").trim().toLowerCase()
  const slug = (req.nextUrl.searchParams.get("collection") ?? "").trim()
  const c = ownLookup(ARRIVALS_COLLECTIONS, slug)
  if (!c) return NextResponse.json({ error: "unsupported collection", supported: Object.keys(ARRIVALS_COLLECTIONS) }, { status: 400 })
  if (!FLOW_ADDRESS.test(wallet)) return NextResponse.json({ error: "wallet must be a Flow address" }, { status: 400 })

  try {
    let check: CheckResult = { checked: "skipped", newCount: null }
    const verdict = await bumpAnonRates([
      { bucket: "arrivals:user", key: user.id, limit: 120, windowSecs: 3600 },
      { bucket: "arrivals:wallet", key: `${slug}:${wallet}`, limit: 1, windowSecs: 20 },
    ])
    if (verdict.allowed) check = await checkBinder(supabaseAdmin, CANONICAL_ORIGIN, wallet, c, {
      allowWalk: async () => (await bumpAnonRates([
        { bucket: "arrivals:walk", key: `${slug}:${wallet}`, limit: 1, windowSecs: 45 },
        { bucket: "arrivals:walk_hour", key: `${slug}:${wallet}`, limit: 20, windowSecs: 3600 },
      ])).allowed,
      unread: async () => ((await readArrivals(supabaseAdmin, wallet, c.uuid))?.settling ?? 0) > 0,
    })

    let arrivals = await readArrivals(supabaseAdmin, wallet, c.uuid)
    if (arrivals && check.checked === "updated" && (await proveArrivals(supabaseAdmin, wallet, c.uuid, arrivals))) {
      arrivals = (await readArrivals(supabaseAdmin, wallet, c.uuid)) ?? arrivals
    }
    if (!arrivals) return apiErrorResponse(new Error("arrivals read failed"), "api/wallet/arrivals", "Couldn't read what is new in this binder.")
    return NextResponse.json({ ok: true, checked: check.checked, new_count: check.newCount, ...arrivals }, NO_STORE)
  } catch (e) {
    return apiErrorResponse(e, "api/wallet/arrivals", "Couldn't read what is new in this binder.")
  }
}
