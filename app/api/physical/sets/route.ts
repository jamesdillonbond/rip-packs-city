// app/api/physical/sets/route.ts
//
// GET → { sets } — every set the signed-in collector holds a raw card from, with progress and TCGplayer market value
// (2026-12-24, get_physical_collection_sets). Same preview switch as the scanner. Values are the card in general, never
// the copy, and never part of RPC FMV.

import { NextResponse } from "next/server"
import { supabaseAdmin } from "@/lib/supabase"
import { apiErrorResponse } from "@/lib/api-error"
import { boundedRead } from "@/lib/api/bounded-read"
import { NO_STORE, physicalGate } from "@/lib/physical/api-gate"

export const dynamic = "force-dynamic"

export async function GET() {
  const g = await physicalGate()
  if (g instanceof Response) return g
  const { data, error } = await boundedRead(supabaseAdmin.rpc("get_physical_collection_sets", { p_user_id: g.id }), "api/physical/sets")
  if (error) return apiErrorResponse(error, "api/physical/sets", "Couldn't load your sets. Try again.")
  if (!Array.isArray(data)) return apiErrorResponse(new Error("get_physical_collection_sets returned no list"), "api/physical/sets", "Couldn't load your sets. Try again.")
  return NextResponse.json({ sets: data }, { headers: NO_STORE })
}
