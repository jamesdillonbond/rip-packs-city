// app/api/ufc/activity/route.ts
//
// GET → UFC Strike on Aptos: latest sales, bundles and live listings, with 30-day sales and 7-day migration
// (2026-12-24). public.get_ufc_aptos_activity() reads the change feed's tables; lib/ufc-aptos-activity.ts holds
// the shape and the states.
//
//   200 { activity: {...}, served_at }   including an empty event list
//   5xx                                  the read failed or came back malformed, never rendered as "nothing sold"
//
// Anon-public (listed in proxy.ts's public reads). GET-only, no session, no wallet address in the answer.

import { NextResponse } from "next/server"
import { supabaseAdmin } from "@/lib/supabase"
import { apiErrorResponse } from "@/lib/api-error"
import { boundedRead } from "@/lib/api/bounded-read"
import { parseUfcAptosActivity } from "@/lib/ufc-aptos-activity"

export const dynamic = "force-dynamic"
export const maxDuration = 30

const FAILED = "Couldn't load UFC Strike's Aptos activity."

export async function GET() {
  try {
    const { data, error } = await boundedRead(supabaseAdmin.rpc("get_ufc_aptos_activity", { p_limit: 20 }), "api/ufc/activity/get_ufc_aptos_activity")
    if (error) return apiErrorResponse(error, "api/ufc/activity", FAILED)
    if (!parseUfcAptosActivity(data).ok) return apiErrorResponse(new Error("malformed ufc activity"), "api/ufc/activity", FAILED)
    return NextResponse.json({ activity: data, served_at: new Date().toISOString() }, { headers: { "Cache-Control": "public, s-maxage=120, stale-while-revalidate=120" } })
  } catch (err) {
    return apiErrorResponse(err, "api/ufc/activity", FAILED)
  }
}
