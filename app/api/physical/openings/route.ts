// app/api/physical/openings/route.ts
//
// Packs the signed-in collector opened (2026-12-24). Same preview switch as the scanner.
//   GET                — { openings, complete }: their newest openings
//   GET ?groupId=      — { pack }: the set's booster pack price, or null when TCGplayer has no recent one
//   POST { id, groupId, packs, pulls: [{ single_id, printing, quantity }], addToCollection } — save one. The id is the
//                        caller's own, and the same id again returns the saved opening and adds nothing twice.
//   DELETE { id }      — remove one of their own. Cards it added to the collection stay there.

import { NextRequest, NextResponse } from "next/server"
import { supabaseAdmin } from "@/lib/supabase"
import { apiErrorResponse } from "@/lib/api-error"
import { boundedRead } from "@/lib/api/bounded-read"
import { NO_STORE, physicalBad, physicalGate, UUID_RE } from "@/lib/physical/api-gate"
import { asOpening, MAX_PACKS } from "@/lib/physical/openings"

export const dynamic = "force-dynamic"
const CTX = "api/physical/openings"
export const OPENINGS_PAGE = 200
export const MAX_PULLS = 400

export async function GET(req: NextRequest) {
  const g = await physicalGate()
  if (g instanceof Response) return g
  const group = req.nextUrl.searchParams.get("groupId")
  if (group != null) {
    if (!/^[1-9][0-9]{0,8}$/.test(group)) return physicalBad("That isn't a set number.")
    const { data, error } = await boundedRead(supabaseAdmin.rpc("get_set_pack_price", { p_group_id: Number(group) }), CTX)
    if (error) return apiErrorResponse(error, CTX, "Couldn't load the pack price.")
    const p = data as { name?: unknown; market_usd?: unknown; priced_on?: unknown } | null
    const usd = p == null ? null : Number(p.market_usd)
    if (p != null && !(typeof usd === "number" && usd > 0)) return apiErrorResponse(new Error("get_set_pack_price returned no price"), CTX, "Couldn't load the pack price.")
    return NextResponse.json({ pack: p == null ? null : { name: String(p.name ?? ""), market_usd: usd, priced_on: String(p.priced_on ?? "") } }, { headers: NO_STORE })
  }
  const { data, error } = await boundedRead(
    supabaseAdmin
      .from("physical_openings")
      .select("id, group_id, set_name, packs, pack_usd, pulls, pulls_usd, pulls_count, pulls_unpriced, added_to_collection, opened_at")
      .eq("user_id", g.id)
      .order("opened_at", { ascending: false })
      .order("id", { ascending: true })
      .limit(OPENINGS_PAGE + 1),
    CTX,
  )
  if (error) return apiErrorResponse(error, CTX, "Couldn't load your packs. Try again.")
  const rows = Array.isArray(data) ? data.map(asOpening) : null
  if (!rows || rows.some((r) => r == null)) return apiErrorResponse(new Error("physical_openings returned an unexpected shape"), CTX, "Couldn't load your packs. Try again.")
  return NextResponse.json({ openings: rows.slice(0, OPENINGS_PAGE), complete: rows.length <= OPENINGS_PAGE }, { headers: NO_STORE })
}

export async function POST(req: NextRequest) {
  const g = await physicalGate()
  if (g instanceof Response) return g
  let b: Record<string, unknown>
  try {
    b = ((await req.json()) ?? {}) as Record<string, unknown>
  } catch {
    return physicalBad("Couldn't read that request.")
  }
  const { id, groupId, packs, pulls } = b
  if (typeof id !== "string" || !UUID_RE.test(id) || !Number.isInteger(groupId) || (groupId as number) < 1) return physicalBad("Couldn't read that request.")
  if (!Number.isInteger(packs) || (packs as number) < 1 || (packs as number) > MAX_PACKS) return physicalBad(`Packs must be between 1 and ${MAX_PACKS}.`)
  if (!Array.isArray(pulls) || pulls.length > MAX_PULLS) return physicalBad("Too many different cards for one save.")
  const clean: Array<{ single_id: string; printing: string | null; quantity: number }> = []
  for (const x of pulls as Array<Record<string, unknown> | null>) {
    const printing = x?.printing ?? null
    if (typeof x?.single_id !== "string" || !UUID_RE.test(x.single_id) || !Number.isInteger(x.quantity) || (x.quantity as number) < 1 || (x.quantity as number) > 999 || (printing !== null && (typeof printing !== "string" || printing.length > 40)))
      return physicalBad("One of those cards couldn't be read, so nothing was saved.")
    clean.push({ single_id: x.single_id, printing: printing as string | null, quantity: x.quantity as number })
  }
  const { data, error } = await supabaseAdmin.rpc("log_physical_opening", {
    p_id: id, p_user_id: g.id, p_group_id: groupId as number, p_packs: packs as number, p_pulls: clean, p_add: b.addToCollection === true,
  })
  if (error) {
    // Both raise before anything is kept, so "nothing was saved" is true for them and only for them.
    if (error.code === "22023") return physicalBad("One of those cards isn't in this set, so nothing was saved. Reload the page and try again.")
    if (error.code === "P0001") return physicalBad("Your collection is full, so nothing was saved.", 409)
    return apiErrorResponse(error, CTX, "Couldn't confirm that save. Try again; it won't be counted twice.")
  }
  const saved = asOpening(data)
  if (!saved || saved.id !== id) return apiErrorResponse(new Error("log_physical_opening returned no opening"), CTX, "Couldn't confirm that save. Try again; it won't be counted twice.")
  return NextResponse.json({ opening: saved }, { headers: NO_STORE })
}

export async function DELETE(req: NextRequest) {
  const g = await physicalGate()
  if (g instanceof Response) return g
  let id: unknown
  try {
    id = ((await req.json()) as { id?: unknown } | null)?.id
  } catch {
    return physicalBad("Couldn't read that request.")
  }
  if (typeof id !== "string" || !UUID_RE.test(id)) return physicalBad("Couldn't read that request.")
  const { data, error } = await supabaseAdmin.from("physical_openings").delete().eq("id", id).eq("user_id", g.id).select("id")
  if (error) return apiErrorResponse(error, CTX, "Couldn't remove that. Try again.")
  if (!Array.isArray(data) || data.length === 0) return physicalBad("That opening is already gone.", 404)
  return NextResponse.json({ removed: id }, { headers: NO_STORE })
}
