// app/api/ufc/bundles/route.ts
//
// GET → UFC Strike bundles for sale on Aptos, with what is inside each (2026-12-24).
// public.get_ufc_aptos_bundles() reads the change feed's tables; lib/ufc-aptos-bundles.ts holds the shape and the states.
//
//   200 { bundles: {...} }   including an empty list
//   5xx                      the read failed or came back malformed, never rendered as "no bundles"
//
// Anon-public (listed in proxy.ts's public reads). GET-only, no session, no seller address in the answer.

import { NextResponse } from "next/server"
import { supabaseAdmin } from "@/lib/supabase"
import { apiErrorResponse } from "@/lib/api-error"
import { boundedRead } from "@/lib/api/bounded-read"
import { parseUfcBundles } from "@/lib/ufc-aptos-bundles"

export const dynamic = "force-dynamic"
export const maxDuration = 30

const FAILED = "Couldn't load UFC Strike's bundles."

export async function GET() {
  try {
    const { data, error } = await boundedRead(supabaseAdmin.rpc("get_ufc_aptos_bundles"), "api/ufc/bundles/get_ufc_aptos_bundles")
    if (error) return apiErrorResponse(error, "api/ufc/bundles", FAILED)
    if (!parseUfcBundles(data).ok) return apiErrorResponse(new Error("malformed ufc bundles"), "api/ufc/bundles", FAILED)
    return NextResponse.json({ bundles: data }, { headers: { "Cache-Control": "public, s-maxage=120, stale-while-revalidate=120" } })
  } catch (err) {
    return apiErrorResponse(err, "api/ufc/bundles", FAILED)
  }
}
