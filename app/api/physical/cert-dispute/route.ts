// app/api/physical/cert-dispute/route.ts
//
// POST { certNumber } → { code }: "This is my slab" (2026-12-24). Only for a cert that is on another collector's profile
// right now. Asking again while a request is open returns the same code. Same preview switch as the scanner. The answer
// never says whose profile it is on.

import { NextRequest, NextResponse } from "next/server"
import { supabaseAdmin } from "@/lib/supabase"
import { apiErrorResponse } from "@/lib/api-error"
import { boundedRead } from "@/lib/api/bounded-read"
import { bumpAnonRates } from "@/lib/abuse/anon-rate"
import { NO_STORE, physicalBad, physicalGate } from "@/lib/physical/api-gate"
import { normalizeCertNumber } from "@/lib/physical/psa"
import { CERT_DISPUTE_CATEGORY, disputeRow, disputeSession, newDisputeCode, OPEN_STATUSES, readDispute } from "@/lib/physical/cert-dispute"

export const dynamic = "force-dynamic"
const CTX = "api/physical/cert-dispute"
const FAILED = "Couldn't send that just now. Try again."

export async function POST(req: NextRequest) {
  const g = await physicalGate()
  if (g instanceof Response) return g
  let raw: unknown
  try {
    raw = ((await req.json()) as { certNumber?: unknown } | null)?.certNumber
  } catch {
    return physicalBad("Couldn't read that request.")
  }
  const cert = normalizeCertNumber(raw)
  if (!cert) return physicalBad("Enter the cert number from the slab's label (6 to 12 digits).")

  const claim = await boundedRead(
    supabaseAdmin.from("physical_card_claims").select("user_id").eq("kind", "graded").eq("grader", "psa").eq("cert_number", cert).limit(1),
    CTX,
  )
  if (claim.error) return apiErrorResponse(claim.error, CTX, FAILED)
  const holder = ((claim.data ?? []) as Array<{ user_id?: unknown }>)[0]?.user_id
  if (typeof holder !== "string") return physicalBad("That slab isn't on anyone's profile now, so you can add it.", 404)
  if (holder === g.id) return physicalBad("That slab is already in your profile.", 409)

  const open = await boundedRead(
    supabaseAdmin
      .from("support_conversations")
      .select("id, owner_key, feedback_details, created_at")
      .eq("session_id", disputeSession(cert, g.id))
      .eq("category", CERT_DISPUTE_CATEGORY)
      .in("feedback_status", [...OPEN_STATUSES])
      .order("id", { ascending: true })
      .limit(1),
    CTX,
  )
  if (open.error) return apiErrorResponse(open.error, CTX, FAILED)
  const already = readDispute(((open.data ?? []) as Array<Record<string, unknown>>)[0])
  if (already) return NextResponse.json({ code: already.code }, { headers: NO_STORE })

  const verdict = await bumpAnonRates([{ bucket: "physical_cert_dispute", key: g.id, limit: 5, windowSecs: 86_400 }])
  if (!verdict.allowed) return physicalBad(verdict.failed ? FAILED : "That's a lot of requests today. Try again tomorrow.", verdict.failed ? 503 : 429)

  const { data, error } = await supabaseAdmin.from("support_conversations").insert(disputeRow(g.id, cert, newDisputeCode())).select("id, owner_key, feedback_details, created_at")
  if (error) return apiErrorResponse(error, CTX, FAILED)
  const saved = readDispute(((data ?? []) as Array<Record<string, unknown>>)[0])
  if (!saved) return apiErrorResponse(new Error("dispute insert returned no readable row"), CTX, FAILED)
  return NextResponse.json({ code: saved.code }, { status: 201, headers: NO_STORE })
}
