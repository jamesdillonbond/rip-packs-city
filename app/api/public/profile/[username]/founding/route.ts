// app/api/public/profile/[username]/founding/route.ts
//
// PUBLIC — is this RPC profile a PROVEN NFL All Day Founding Collector (held a Moment on 2026-05-13, the day issuance
// ended)? Reads allday_founding_collectors (migration 20261224163556): proven from a verified arrival before that day of a
// Moment the wallet still holds, never inferred. `proven: false` means RPC has no proof — it says nothing about the
// collector, and the profile then shows nothing.
//
// ⛔ Only wallets the profile OWNS count (publicProfileOwnedAddresses, the rule its Portfolio FMV uses): a stranger's saved
// address must never earn someone the badge. No wallet address is returned.
//
// Lives under /api/public/* so proxy.ts lets it through with no auth. Fetched by the client after mount, not during SSR.

import { NextRequest, NextResponse } from "next/server"
import { supabaseAdmin as supabase } from "@/lib/supabase"
import { isCadenceAddress } from "@/lib/address"
import { boundedRead } from "@/lib/api/bounded-read"
import { boardUnavailable } from "@/lib/insights/board-error"
import { foundingFromRows } from "@/lib/allday/founding-collector"
import { getPublicProfile, publicProfileOwnedAddresses } from "@/lib/profile/public-profile"

const LABEL = "public/profile/founding"

export async function GET(_req: NextRequest, { params }: { params: Promise<{ username: string }> }) {
  const { username } = await params
  const result = await getPublicProfile(username, "founding")
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status })
  const wallets = publicProfileOwnedAddresses(result.data).filter(isCadenceAddress).map((w) => w.toLowerCase())

  let founding = foundingFromRows([])
  if (wallets.length > 0) {
    const { data, error } = await boundedRead(
      supabase.from("allday_founding_collectors").select("first_arrival_at").in("wallet", wallets),
      LABEL,
      5000,
    )
    if (error || !Array.isArray(data)) return boardUnavailable(error ?? new Error("founding answered no rows array"), LABEL)
    founding = foundingFromRows(data as Array<{ first_arrival_at?: unknown }>)
  }
  const res = NextResponse.json({ founding })
  res.headers.set("Cache-Control", "public, s-maxage=3600, stale-while-revalidate=600")
  return res
}
