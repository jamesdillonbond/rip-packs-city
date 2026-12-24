// app/api/public/profile/[username]/physical/route.ts
//
// GET /api/public/profile/<username>/physical — public, no auth (2026-12-24).
//
// The physical cards a collector chose to show on their profile. { shown: false } for everyone who has not turned it
// on, and for an unknown name: the answer never says which. No cert number, user id or claim id is ever in it
// (get_public_physical_cards does not return them). Held 60 seconds at the CDN and no longer, so switching it off
// takes effect within a minute. A failed read is a 5xx, never "shown: false".

import { NextResponse } from "next/server"
import { supabaseAdmin } from "@/lib/supabase"
import { apiErrorResponse } from "@/lib/api-error"
import { boundedRead } from "@/lib/api/bounded-read"
import { ilikeLiteral } from "@/lib/db/ilike-literal"
import { physicalScanAllowed, physicalScanEnabled } from "@/lib/physical/flags"
import { asPublicPhysicalCards } from "@/lib/physical/profile-section"

export const dynamic = "force-dynamic"
const CTX = "api/public/profile/physical"
const CACHE = { "Cache-Control": "public, max-age=0, s-maxage=60" }
const hidden = () => NextResponse.json({ shown: false }, { headers: CACHE })

export async function GET(_req: Request, { params }: { params: Promise<{ username: string }> }) {
  if (!physicalScanEnabled()) return hidden()
  const handle = ((await params).username ?? "").trim().toLowerCase()
  if (!handle || handle.length > 64) return hidden()
  const who = await boundedRead(supabaseAdmin.from("profile_bio").select("user_id").ilike("username", ilikeLiteral(handle)).limit(1), CTX)
  if (who.error) return apiErrorResponse(who.error, CTX)
  const owner = ((who.data ?? []) as Array<{ user_id?: unknown }>)[0]?.user_id
  // The owner has to be in the preview too, so a collector removed from it is no longer shown.
  if (typeof owner !== "string" || !physicalScanAllowed(owner)) return hidden()
  const { data, error } = await boundedRead(supabaseAdmin.rpc("get_public_physical_cards", { p_user_id: owner }), CTX)
  if (error) return apiErrorResponse(error, CTX)
  if (data == null) return hidden()
  const section = asPublicPhysicalCards(data)
  if (!section) return apiErrorResponse(new Error("get_public_physical_cards returned an unexpected shape"), CTX)
  return NextResponse.json({ shown: true, ...section }, { headers: CACHE })
}
