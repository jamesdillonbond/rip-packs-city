// app/api/panini-challenges/route.ts
//
// Panini's live challenges, optionally against one Panini username (?username=) — the Challenges page's username check
// (2026-12-24). GET-only, no session, public marketplace data. A malformed username is a 400 for the username; a failed
// read is a 5xx through apiErrorResponse, never an empty list.

import { NextRequest, NextResponse } from "next/server"
import { apiErrorResponse } from "@/lib/api-error"
import { fetchPaniniChallenges } from "@/lib/panini/challenges-read"
import { normalizePaniniUsername } from "@/lib/profile/collector-identities"

export const dynamic = "force-dynamic"

const FAIL = "Panini challenges are unavailable right now."
const TAG = "api/panini-challenges"

export async function GET(req: NextRequest) {
  const raw = (req.nextUrl.searchParams.get("username") ?? "").trim()
  const username = raw ? normalizePaniniUsername(raw) : null
  if (raw && !username) {
    return NextResponse.json({ error: "That doesn't look like a Panini username (2–16 letters, numbers, . _ -).", code: "bad_request", retryable: false }, { status: 400 })
  }
  try {
    const read = await fetchPaniniChallenges(username)
    if (!read) return apiErrorResponse(new Error("challenges read failed"), TAG, FAIL)
    return NextResponse.json(read, { headers: { "Cache-Control": username ? "private, max-age=60" : "public, s-maxage=300, stale-while-revalidate=600" } })
  } catch (e) {
    return apiErrorResponse(e, TAG, FAIL)
  }
}
