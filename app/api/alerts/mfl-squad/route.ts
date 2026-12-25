// app/api/alerts/mfl-squad/route.ts
//
// Session-authed MFL squad alerts (mfl_squad_alerts, 2026-12-24): "tell me when a Player's rating or a Club's
// division changes". owner_key is ALWAYS the session user id, never a body field (the /api/alerts/wallet rule).
//
//   GET    -> { wallets: the caller's saved Flow wallets with the squad RPC last found in each,
//               alerts: their squad alerts, channels: how many linked channels can receive one (null = not known) }
//   POST   -> { wallet_addr, cadence } turn on / change how often. The wallet must be one the CALLER saved.
//   PATCH  -> { id, active } pause / resume. Resuming starts from now: what changed while paused is not sent.
//   DELETE -> ?id= (scoped to owner_key).
//
// Fired by the squad leg of /api/cron/alerts-dispatch (public.dispatch_mfl_squad_alerts).
// Not anon-public: proxy.ts gates /api/alerts/**.

export const maxDuration = 10
export const dynamic = "force-dynamic"

import { NextRequest, NextResponse } from "next/server"
import { apiErrorResponse } from "@/lib/api-error"
import { boundedRead } from "@/lib/api/bounded-read"
import { normalizeFlowAddress } from "@/lib/address"
import { supabaseAdmin as supabase } from "@/lib/supabase"
import { requireUser } from "@/lib/auth/supabase-server"
import { getOwnerChannelTargets } from "@/lib/alerts"
import { dedupeWallets, type SavedWalletRow } from "@/lib/alerts/wallet-alerts"
import { SQUAD_CADENCES, type SquadCadence } from "@/lib/alerts/mfl-squad-cadence"

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const sb: any = supabase
const SCOPE = "api/alerts/mfl-squad"
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const MAX_SQUAD_ALERTS = 25
const ALERT_COLS = "id, wallet_addr, label, cadence, active, last_checked_at, last_fired_at, last_fired_count, created_at"

/** The caller's saved Flow wallets, one row per address in its stored (lower-case) form. */
async function savedFlowWallets(userId: string): Promise<{ wallets: Array<{ wallet_addr: string; label: string | null }>; error: unknown }> {
  const { data, error } = (await boundedRead(
    sb.from("saved_wallets").select("wallet_addr, username, display_name, nickname, cached_moment_count").eq("user_id", userId),
    `${SCOPE}/saved`,
  )) as { data: SavedWalletRow[] | null; error: unknown }
  if (error || !Array.isArray(data)) return { wallets: [], error: error ?? new Error("saved wallets: no data") }
  const flow = data.flatMap((r) => {
    const a = normalizeFlowAddress(r.wallet_addr)
    return a ? [{ ...r, wallet_addr: a }] : []
  })
  return { wallets: dedupeWallets(flow).map(({ wallet_addr, label }) => ({ wallet_addr, label })), error: null }
}

export async function GET() {
  let user
  try {
    user = await requireUser()
  } catch (res) {
    return res as Response
  }
  const [saved, { data: alerts, error: aErr }, channels] = await Promise.all([
    savedFlowWallets(user.id),
    boundedRead(sb.from("mfl_squad_alerts").select(ALERT_COLS).eq("owner_key", user.id).order("created_at", { ascending: true }), `${SCOPE}/alerts`),
    // null = could not tell; the page then says nothing about channels rather than "none linked".
    getOwnerChannelTargets(user.id).then((t) => t.length, () => null),
  ])
  if (saved.error) return apiErrorResponse(saved.error, SCOPE)
  if (aErr || !Array.isArray(alerts)) return apiErrorResponse(aErr ?? new Error("alerts: no data"), SCOPE)

  const squads = new Map<string, { players: number; clubs: number }>()
  if (saved.wallets.length > 0) {
    const { data, error } = await boundedRead(
      sb.from("mfl_wallet_holdings").select("address, players, clubs").in("address", saved.wallets.map((w) => w.wallet_addr)),
      `${SCOPE}/squads`,
    )
    if (error || !Array.isArray(data)) return apiErrorResponse(error ?? new Error("squads: no data"), SCOPE)
    for (const r of data as Array<{ address: string; players: number; clubs: number }>) squads.set(r.address, { players: r.players, clubs: r.clubs })
  }
  return NextResponse.json({
    // null = RPC has not found MFL in that wallet, which is not "holds none".
    wallets: saved.wallets.map((w) => ({ ...w, players: squads.get(w.wallet_addr)?.players ?? null, clubs: squads.get(w.wallet_addr)?.clubs ?? null })),
    alerts,
    channels,
  })
}

export async function POST(req: NextRequest) {
  let user
  try {
    user = await requireUser()
  } catch (res) {
    return res as Response
  }
  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null
  const wallet = normalizeFlowAddress(typeof body?.wallet_addr === "string" ? body.wallet_addr : null)
  const cadence = String(body?.cadence ?? "daily") as SquadCadence
  if (!wallet) return NextResponse.json({ error: "wallet_addr must be a Flow address" }, { status: 400 })
  if (!SQUAD_CADENCES.includes(cadence)) return NextResponse.json({ error: `cadence must be one of ${SQUAD_CADENCES.join(", ")}` }, { status: 400 })

  const saved = await savedFlowWallets(user.id)
  if (saved.error) return apiErrorResponse(saved.error, SCOPE)
  const mine = saved.wallets.find((w) => w.wallet_addr === wallet)
  if (!mine) return NextResponse.json({ error: "Save this wallet first, then turn on its alert." }, { status: 404 })

  const { data: existing, error: eErr } = await boundedRead(sb.from("mfl_squad_alerts").select("id, wallet_addr, active").eq("owner_key", user.id), `${SCOPE}/existing`)
  if (eErr || !Array.isArray(existing)) return apiErrorResponse(eErr ?? new Error("alerts: no data"), SCOPE)
  const cur = (existing as Array<{ wallet_addr: string; active: boolean }>).find((a) => a.wallet_addr === wallet)
  if (!cur && existing.length >= MAX_SQUAD_ALERTS) return NextResponse.json({ error: `You can have up to ${MAX_SQUAD_ALERTS} squad alerts.` }, { status: 409 })

  const now = new Date().toISOString()
  const { data, error } = await sb
    .from("mfl_squad_alerts")
    .upsert(
      {
        owner_key: user.id, // session-resolved, never from the body
        wallet_addr: wallet,
        label: mine.label,
        cadence,
        active: true,
        updated_at: now,
        // Changing how often keeps the marker, so nothing already waiting is lost; turning on starts from now.
        ...(cur?.active ? {} : { told_through: now }),
      },
      { onConflict: "owner_key,wallet_addr" },
    )
    .select(ALERT_COLS)
  if (error) return apiErrorResponse(error, SCOPE)
  if (!data || data.length === 0) return NextResponse.json({ error: "The squad alert was not saved." }, { status: 500 })
  return NextResponse.json({ ok: true, alert: data[0] })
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
  const now = new Date().toISOString()
  const { data, error } = await sb
    .from("mfl_squad_alerts")
    .update({ active: body.active, updated_at: now, ...(body.active ? { told_through: now } : {}) })
    .eq("id", id)
    .eq("owner_key", user.id)
    .select(ALERT_COLS)
  if (error) return apiErrorResponse(error, SCOPE)
  if (!data || data.length === 0) return NextResponse.json({ error: "Squad alert not found" }, { status: 404 })
  return NextResponse.json({ ok: true, alert: data[0] })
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
  const { data, error } = await sb.from("mfl_squad_alerts").delete().eq("id", id).eq("owner_key", user.id).select("id")
  if (error) return apiErrorResponse(error, SCOPE)
  if (!data || data.length === 0) return NextResponse.json({ error: "Squad alert not found" }, { status: 404 })
  return NextResponse.json({ ok: true, deleted: data.length })
}
