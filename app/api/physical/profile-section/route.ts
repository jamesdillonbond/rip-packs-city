// app/api/physical/profile-section/route.ts
//
// Whether the signed-in collector shows physical cards on their public profile (2026-12-24). Same preview switch as
// the scanner.
//   GET                  — { visibility: "off" | "cards" | "value", username }
//   PUT { visibility }   — save it. No row means "off", so a collector who never answered shows nothing.

import { NextRequest, NextResponse } from "next/server"
import { supabaseAdmin } from "@/lib/supabase"
import { apiErrorResponse } from "@/lib/api-error"
import { boundedRead } from "@/lib/api/bounded-read"
import { NO_STORE, physicalBad, physicalGate } from "@/lib/physical/api-gate"
import { isVisibility } from "@/lib/physical/profile-section"

export const dynamic = "force-dynamic"
const CTX = "api/physical/profile-section"

export async function GET() {
  const g = await physicalGate()
  if (g instanceof Response) return g
  const [setting, bio] = await Promise.all([
    boundedRead(supabaseAdmin.from("physical_profile_settings").select("visibility").eq("user_id", g.id).limit(1), CTX),
    boundedRead(supabaseAdmin.from("profile_bio").select("username").eq("user_id", g.id).limit(1), CTX),
  ])
  const err = setting.error ?? bio.error
  if (err) return apiErrorResponse(err, CTX, "Couldn't load this setting. Try again.")
  const row = ((setting.data ?? []) as Array<{ visibility?: unknown }>)[0]
  const username = ((bio.data ?? []) as Array<{ username?: unknown }>)[0]?.username
  return NextResponse.json(
    { visibility: isVisibility(row?.visibility) ? row.visibility : "off", username: typeof username === "string" && username ? username : null },
    { headers: NO_STORE },
  )
}

export async function PUT(req: NextRequest) {
  const g = await physicalGate()
  if (g instanceof Response) return g
  let visibility: unknown
  try {
    visibility = ((await req.json()) as { visibility?: unknown } | null)?.visibility
  } catch {
    return physicalBad("Couldn't read that request.")
  }
  if (!isVisibility(visibility)) return physicalBad("Pick one of the three choices.")
  const { data, error } = await supabaseAdmin
    .from("physical_profile_settings")
    .upsert({ user_id: g.id, visibility, updated_at: new Date().toISOString() }, { onConflict: "user_id" })
    .select("visibility")
  if (error) return apiErrorResponse(error, CTX, "Couldn't save that. Try again.")
  // The row that came back is the proof it was saved.
  const saved = ((data ?? []) as Array<{ visibility?: unknown }>)[0]?.visibility
  if (saved !== visibility) return apiErrorResponse(new Error("visibility upsert returned no matching row"), CTX, "Couldn't save that. Try again.")
  return NextResponse.json({ visibility }, { headers: NO_STORE })
}
