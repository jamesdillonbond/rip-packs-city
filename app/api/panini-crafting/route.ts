// app/api/panini-crafting/route.ts
//
// Panini's crafting events, optionally against one Panini username (?username=): the Crafting half of the Challenges
// page (2026-12-24). GET-only, no session, public marketplace data. Same contract as /api/panini-challenges: a
// malformed username is a 400, a failed read is a 5xx through apiErrorResponse, never an empty list.

import { NextRequest, NextResponse } from "next/server"
import { apiErrorResponse } from "@/lib/api-error"
import { fetchPaniniCrafting } from "@/lib/panini/crafting-read"
import { normalizePaniniUsername } from "@/lib/profile/collector-identities"

export const dynamic = "force-dynamic"

const FAIL = "Panini crafting is unavailable right now."
const TAG = "api/panini-crafting"

export async function GET(req: NextRequest) {
  const raw = (req.nextUrl.searchParams.get("username") ?? "").trim()
  const username = raw ? normalizePaniniUsername(raw) : null
  if (raw && !username) {
    return NextResponse.json({ error: "That doesn't look like a Panini username (2–16 letters, numbers, . _ -).", code: "bad_request", retryable: false }, { status: 400 })
  }
  try {
    const read = await fetchPaniniCrafting(username)
    if (!read) return apiErrorResponse(new Error("crafting read failed"), TAG, FAIL)
    return NextResponse.json(read, { headers: { "Cache-Control": username ? "private, max-age=60" : "public, s-maxage=300, stale-while-revalidate=600" } })
  } catch (e) {
    return apiErrorResponse(e, TAG, FAIL)
  }
}
