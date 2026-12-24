// app/api/admin/cert-disputes/route.ts
//
// Trevor-only (RPC_ADMIN_TOKEN). Slabs a collector says are theirs (2026-12-24, lib/physical/cert-dispute.ts).
//   GET                                   — { disputes }: every open request with both sides
//   POST { id, action: "move", holder_id } — put the slab on the profile of the collector who asked, if holder_id still has it
//   POST { id, action: "leave" }           — close the request, change nothing
// The site emails nobody: the page opens a draft in the admin's own mail app.

import { NextRequest, NextResponse } from "next/server"
import { supabaseAdmin } from "@/lib/supabase"
import { verifyAdminRequest, adminUnauthorizedResponse } from "@/lib/admin-auth"
import { apiErrorResponse } from "@/lib/api-error"
import { boundedRead } from "@/lib/api/bounded-read"
import { CERT_DISPUTE_CATEGORY, OPEN_STATUSES, readDispute, type DisputeRequest } from "@/lib/physical/cert-dispute"

export const dynamic = "force-dynamic"
const CTX = "api/admin/cert-disputes"
const LIMIT = 100
const NO_STORE = { "Cache-Control": "no-store" }

export type DisputePerson = { id: string; username: string | null; email: string | null; email_error: boolean }
export type AdminDispute = DisputeRequest & {
  slab: { subject: string | null; year: string | null; set_name: string | null; grade: string | null; added_at: string } | null
  claimant: DisputePerson
  /** null = the slab is on nobody's profile now. */
  holder: DisputePerson | null
}

async function person(id: string, names: Map<string, string>): Promise<DisputePerson> {
  try {
    const { data, error } = await supabaseAdmin.auth.admin.getUserById(id)
    return { id, username: names.get(id) ?? null, email: error ? null : (data?.user?.email ?? null), email_error: !!error }
  } catch {
    return { id, username: names.get(id) ?? null, email: null, email_error: true }
  }
}

export async function GET(req: NextRequest) {
  if (!verifyAdminRequest(req)) return adminUnauthorizedResponse()
  const open = await boundedRead(
    supabaseAdmin
      .from("support_conversations")
      .select("id, owner_key, feedback_details, created_at")
      .eq("category", CERT_DISPUTE_CATEGORY)
      .in("feedback_status", [...OPEN_STATUSES])
      .order("id", { ascending: true })
      .limit(LIMIT),
    CTX,
  )
  if (open.error) return apiErrorResponse(open.error, CTX)
  const rows = (open.data ?? []) as Array<Record<string, unknown>>
  const asks = rows.map(readDispute).filter((x): x is DisputeRequest => x != null)
  if (asks.length === 0) return NextResponse.json({ disputes: [], unreadable: rows.length }, { headers: NO_STORE })

  const claims = await boundedRead(
    supabaseAdmin
      .from("physical_card_claims")
      .select("user_id, cert_number, grade, verified_subject, verified_year, verified_set, created_at")
      .eq("kind", "graded")
      .eq("grader", "psa")
      .in("cert_number", [...new Set(asks.map((a) => a.cert))])
      .limit(LIMIT),
    CTX,
  )
  if (claims.error) return apiErrorResponse(claims.error, CTX)
  type Claim = { user_id: string; cert_number: string; grade: string | null; verified_subject: string | null; verified_year: string | null; verified_set: string | null; created_at: string }
  const byCert = new Map(((claims.data ?? []) as Claim[]).map((c) => [c.cert_number, c]))
  const ids = [...new Set([...asks.map((a) => a.claimant_id), ...[...byCert.values()].map((c) => c.user_id)])]
  const bios = await boundedRead(supabaseAdmin.from("profile_bio").select("user_id, username").in("user_id", ids).limit(LIMIT * 2), CTX)
  if (bios.error) return apiErrorResponse(bios.error, CTX)
  const names = new Map(((bios.data ?? []) as Array<{ user_id: string; username: string | null }>).filter((b) => b.username).map((b) => [b.user_id, b.username as string]))
  const people = new Map((await Promise.all(ids.map((id) => person(id, names)))).map((p) => [p.id, p]))

  const disputes: AdminDispute[] = asks.map((a) => {
    const c = byCert.get(a.cert)
    return {
      ...a,
      slab: c ? { subject: c.verified_subject, year: c.verified_year, set_name: c.verified_set, grade: c.grade, added_at: c.created_at } : null,
      claimant: people.get(a.claimant_id)!,
      holder: c ? people.get(c.user_id)! : null,
    }
  })
  return NextResponse.json({ disputes, unreadable: rows.length - asks.length }, { headers: NO_STORE })
}

export async function POST(req: NextRequest) {
  if (!verifyAdminRequest(req)) return adminUnauthorizedResponse()
  let b: { id?: unknown; action?: unknown; holder_id?: unknown }
  try {
    b = ((await req.json()) ?? {}) as typeof b
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 })
  }
  if (!Number.isInteger(b.id) || (b.action !== "move" && b.action !== "leave") || (b.action === "move" && typeof b.holder_id !== "string"))
    return NextResponse.json({ error: "id, action (move | leave) and, to move, holder_id are required" }, { status: 400 })

  const found = await boundedRead(
    supabaseAdmin.from("support_conversations").select("id, owner_key, feedback_details, created_at").eq("id", b.id as number).eq("category", CERT_DISPUTE_CATEGORY).in("feedback_status", [...OPEN_STATUSES]).limit(1),
    CTX,
  )
  if (found.error) return apiErrorResponse(found.error, CTX)
  const ask = readDispute(((found.data ?? []) as Array<Record<string, unknown>>)[0])
  if (!ask) return NextResponse.json({ error: "That request is already settled, or can't be read. Refresh." }, { status: 404 })

  if (b.action === "move") {
    // Only from the holder the admin was looking at: if the slab changed hands since, nothing moves.
    const moved = await supabaseAdmin
      .from("physical_card_claims")
      .update({ user_id: ask.claimant_id, updated_at: new Date().toISOString() })
      .eq("kind", "graded")
      .eq("grader", "psa")
      .eq("cert_number", ask.cert)
      .eq("user_id", b.holder_id as string)
      .select("id")
    if (moved.error) return apiErrorResponse(moved.error, CTX)
    if (!Array.isArray(moved.data) || moved.data.length !== 1) return NextResponse.json({ error: "That slab isn't on that profile any more, so nothing moved. Refresh." }, { status: 409 })
  }

  const closed = await supabaseAdmin
    .from("support_conversations")
    .update({ feedback_status: b.action === "move" ? "shipped" : "wontfix", admin_note: b.action === "move" ? `Slab moved from ${b.holder_id} to ${ask.claimant_id}` : "Left where it was" })
    .eq("id", ask.id)
    .select("id")
  const ok = !closed.error && Array.isArray(closed.data) && closed.data.length === 1
  if (!ok) console.error(`[${CTX}] request ${ask.id} not closed`, closed.error?.message ?? "no row")
  if (!ok && b.action === "leave") return apiErrorResponse(closed.error ?? new Error("close returned no row"), CTX)
  // A slab that moved but whose request stayed open says both, so nobody moves it back thinking it failed.
  return NextResponse.json({ moved: b.action === "move", closed: ok }, { headers: NO_STORE })
}
