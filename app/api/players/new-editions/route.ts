// app/api/players/new-editions/route.ts
//
// GET /api/players/new-editions — NBA Top Shot editions added in the last 30 days of the players
// the signed-in member follows (2026-12-27). Backs FollowedNewEditions on /my-teams and /dashboard.
// Auth: Supabase session; the follows read are the caller's own (user id from the session).

import { NextResponse } from "next/server"
import { apiErrorResponse } from "@/lib/api-error"
import { boundedRead } from "@/lib/api/bounded-read"
import { supabaseAdmin } from "@/lib/supabase"
import { requireUser } from "@/lib/auth/supabase-server"
import { NEW_EDITION_DAYS, parseNewEditions } from "@/lib/fan-teams/new-editions"

export const dynamic = "force-dynamic"

const LABEL = "api/players/new-editions"

export async function GET() {
  let user
  try {
    user = await requireUser()
  } catch (res) {
    return res as Response
  }
  try {
    const { data, error } = await boundedRead(
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      (supabaseAdmin as any).rpc("get_followed_new_editions", { p_user_id: user.id, p_days: NEW_EDITION_DAYS }),
      `${LABEL}/get_followed_new_editions`,
    )
    if (error) return apiErrorResponse(error, LABEL)
    const players = parseNewEditions(data)
    if (!players) return apiErrorResponse(new Error("get_followed_new_editions answered an unexpected shape"), LABEL)
    return NextResponse.json({ players }, { headers: { "Cache-Control": "private, no-store" } })
  } catch (err) {
    return apiErrorResponse(err, LABEL)
  }
}
