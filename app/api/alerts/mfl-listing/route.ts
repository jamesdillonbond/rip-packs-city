// app/api/alerts/mfl-listing/route.ts
//
// Session-authed MFL price alerts (mfl_listing_alerts, 2026-12-24): "tell me when a Player like this is listed at
// this price or less". owner_key is ALWAYS the session user id, never a body field.
//
//   GET    -> { alerts: with how many listings match right now, channels: linked channels (null = not known) }
//   POST   -> { position?, min_overall?, max_overall?, max_age?, max_price } create one
//   PATCH  -> { id, active } pause / resume. Resuming starts from now.
//   DELETE -> ?id= (scoped to owner_key).
//
// Fired by the listing leg of /api/cron/alerts-dispatch (public.dispatch_mfl_listing_alerts).
// Not anon-public: proxy.ts gates /api/alerts/**.

export const maxDuration = 10
export const dynamic = "force-dynamic"

import { NextRequest, NextResponse } from "next/server"
import { apiErrorResponse } from "@/lib/api-error"
import { boundedRead } from "@/lib/api/bounded-read"
import { supabaseAdmin as supabase } from "@/lib/supabase"
import { requireUser } from "@/lib/auth/supabase-server"
import { getOwnerChannelTargets } from "@/lib/alerts"
import { parseListingCriteria, type MflListingCriteria } from "@/lib/alerts/mfl-listing"

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const sb: any = supabase
const SCOPE = "api/alerts/mfl-listing"
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const MAX_LISTING_ALERTS = 20

/**
 * The newest listing the reader can already see, and how many match. ⚠ Never now(): a read in progress writes
 * listings before the cache shows them, and an alert started at now() would never tell those.
 */
async function marker(owner: string, c: MflListingCriteria): Promise<{ through: string; open: number } | { error: unknown }> {
  const { data, error } = await boundedRead(
    sb.rpc("get_mfl_listing_matches", {
      p_owner: owner, p_position: c.position, p_min_overall: c.min_overall, p_max_overall: c.max_overall,
      p_max_age: c.max_age, p_max_price: c.max_price, p_since: null, p_limit: 1,
    }),
    `${SCOPE}/marker`,
  )
  const d = data as { seen_through?: unknown; count?: unknown } | null
  if (error || typeof d?.seen_through !== "string" || typeof d.count !== "number") return { error: error ?? new Error("listing marker: unexpected shape") }
  return { through: d.seen_through, open: d.count }
}

export async function GET() {
  let user
  try {
    user = await requireUser()
  } catch (res) {
    return res as Response
  }
  const [{ data, error }, channels] = await Promise.all([
    boundedRead(sb.rpc("get_mfl_listing_alerts", { p_owner: user.id }), `${SCOPE}/alerts`),
    getOwnerChannelTargets(user.id).then((t) => t.length, () => null),
  ])
  if (error || !Array.isArray(data)) return apiErrorResponse(error ?? new Error("alerts: no data"), SCOPE)
  return NextResponse.json({ alerts: data, channels })
}

export async function POST(req: NextRequest) {
  let user
  try {
    user = await requireUser()
  } catch (res) {
    return res as Response
  }
  const c = parseListingCriteria((await req.json().catch(() => null)) as Record<string, unknown> | null)
  if ("error" in c) return NextResponse.json({ error: c.error }, { status: 400 })

  const { data: existing, error: eErr } = await boundedRead(
    sb.from("mfl_listing_alerts").select("id, position, min_overall, max_overall, max_age, max_price").eq("owner_key", user.id),
    `${SCOPE}/existing`,
  )
  if (eErr || !Array.isArray(existing)) return apiErrorResponse(eErr ?? new Error("alerts: no data"), SCOPE)
  const same = (existing as Array<MflListingCriteria>).some(
    (a) => a.position === c.position && a.min_overall === c.min_overall && a.max_overall === c.max_overall && a.max_age === c.max_age && Number(a.max_price) === c.max_price,
  )
  if (same) return NextResponse.json({ error: "You already have this alert." }, { status: 409 })
  if (existing.length >= MAX_LISTING_ALERTS) return NextResponse.json({ error: `You can have up to ${MAX_LISTING_ALERTS} MFL price alerts.` }, { status: 409 })

  const m = await marker(user.id, c)
  if ("error" in m) return apiErrorResponse(m.error, SCOPE)
  const { data, error } = await sb.from("mfl_listing_alerts").insert({ owner_key: user.id, ...c, told_through: m.through }).select("id")
  if (error) return apiErrorResponse(error, SCOPE)
  if (!data || data.length === 0) return NextResponse.json({ error: "The price alert was not saved." }, { status: 500 })
  return NextResponse.json({ ok: true, id: data[0].id, open_now: m.open })
}

export async function PATCH(req: NextRequest) {
  let user
  try {
    user = await requireUser()
  } catch (res) {
    return res as Response
  }
  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null
  const id = String(body?.id ?? "")
  if (!UUID_RE.test(id)) return NextResponse.json({ error: "id is required" }, { status: 400 })
  if (typeof body?.active !== "boolean") return NextResponse.json({ error: "active must be true or false" }, { status: 400 })
  let through: { told_through: string } | null = null
  if (body.active) {
    const m = await marker(user.id, { position: null, min_overall: null, max_overall: null, max_age: null, max_price: 0.01 })
    if ("error" in m) return apiErrorResponse(m.error, SCOPE)
    through = { told_through: m.through }
  }
  const { data, error } = await sb
    .from("mfl_listing_alerts")
    .update({ active: body.active, updated_at: new Date().toISOString(), ...(through ?? {}) })
    .eq("id", id)
    .eq("owner_key", user.id)
    .select("id")
  if (error) return apiErrorResponse(error, SCOPE)
  if (!data || data.length === 0) return NextResponse.json({ error: "Price alert not found" }, { status: 404 })
  return NextResponse.json({ ok: true })
}

export async function DELETE(req: NextRequest) {
  let user
  try {
    user = await requireUser()
  } catch (res) {
    return res as Response
  }
  const id = req.nextUrl.searchParams.get("id") ?? ""
  if (!UUID_RE.test(id)) return NextResponse.json({ error: "id query param is required" }, { status: 400 })
  const { data, error } = await sb.from("mfl_listing_alerts").delete().eq("id", id).eq("owner_key", user.id).select("id")
  if (error) return apiErrorResponse(error, SCOPE)
  if (!data || data.length === 0) return NextResponse.json({ error: "Price alert not found" }, { status: 404 })
  return NextResponse.json({ ok: true, deleted: data.length })
}
