// app/api/physical/sets/[groupId]/route.ts
//
// GET → { set } — one set's cards with what the signed-in collector holds of each (2026-12-24,
// get_physical_set_checklist). 404 when the catalogue has no such set; a failed read is an error status.

import { NextResponse } from "next/server"
import { supabaseAdmin } from "@/lib/supabase"
import { apiErrorResponse } from "@/lib/api-error"
import { boundedRead } from "@/lib/api/bounded-read"
import { NO_STORE, physicalBad, physicalGate } from "@/lib/physical/api-gate"

export const dynamic = "force-dynamic"

export async function GET(_req: Request, props: { params: Promise<{ groupId: string }> }) {
  const g = await physicalGate()
  if (g instanceof Response) return g
  const { groupId } = await props.params
  if (!/^[0-9]{1,9}$/.test(groupId)) return physicalBad("No such set.", 404)
  const { data, error } = await boundedRead(supabaseAdmin.rpc("get_physical_set_checklist", { p_user_id: g.id, p_group_id: Number(groupId) }), "api/physical/sets/checklist")
  if (error) return apiErrorResponse(error, "api/physical/sets/checklist", "Couldn't load that set. Try again.")
  if (data == null) return physicalBad("No such set.", 404)
  if (typeof data !== "object" || !Array.isArray((data as { cards?: unknown }).cards)) return apiErrorResponse(new Error("get_physical_set_checklist returned no cards"), "api/physical/sets/checklist", "Couldn't load that set. Try again.")
  return NextResponse.json({ set: data }, { headers: NO_STORE })
}
