// app/api/alerts/wallet/route.ts
//
// Session-authed whole-wallet alerts (wallet_move_alerts, 2026-12-20, Trevor:
// "Alerts on a whole wallet"). owner_key is ALWAYS the session user id — never a
// body field (same invariant as /api/alerts and /api/alerts/pack-chase).
//
//   GET    -> { wallets: the caller's saved wallets, alerts: their wallet alerts }
//   POST   -> { wallet_addr, move_pct } turn on / update one (upsert on owner+wallet).
//             The wallet must be one of the CALLER'S saved wallets.
//   PATCH  -> { id, active } pause / resume.
//   DELETE -> ?id= (scoped to owner_key). Its baselines go with it (ON DELETE CASCADE).
//
// Fired by the wallet leg of /api/cron/alerts-dispatch (public.dispatch_wallet_move_alerts):
// at most once a day per wallet, when anything held moved by move_pct or more since
// the reader was last told about it. Not anon-public: proxy.ts gates /api/alerts/**.

export const maxDuration = 10
export const dynamic = "force-dynamic"

import { NextRequest, NextResponse } from "next/server"
import { apiErrorResponse } from "@/lib/api-error"
import { boundedRead } from "@/lib/api/bounded-read"
import { supabaseAdmin as supabase } from "@/lib/supabase"
import { requireUser } from "@/lib/auth/supabase-server"
import { WALLET_MOVE_STEPS, savedWalletLabel } from "@/lib/alerts/wallet-alerts"

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const sb: any = supabase
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const MAX_WALLET_ALERTS = 25
const ALERT_COLS = "id, wallet_addr, label, move_pct, min_usd, active, baseline_at, last_checked_at, last_fired_at, last_fired_count, created_at"

interface SavedWalletRow {
  wallet_addr: string
  username: string | null
  display_name: string | null
  nickname: string | null
  cached_moment_count: number | null
}

async function savedWallets(userId: string) {
  return boundedRead(
    sb.from("saved_wallets")
      .select("wallet_addr, username, display_name, nickname, cached_moment_count")
      .eq("user_id", userId),
    "api/alerts/wallet/saved",
  ) as Promise<{ data: SavedWalletRow[] | null; error: unknown }>
}

// One row per address (a wallet can be saved once per collection). The reader's own
// nickname beats a username, which beats a display name, whichever row carries it.
function labelRank(w: SavedWalletRow): number {
  if ((w.nickname ?? "").trim()) return 0
  if ((w.username ?? "").trim()) return 1
  if ((w.display_name ?? "").trim()) return 2
  return 3
}
function dedupeWallets(rows: SavedWalletRow[]) {
  const byAddr = new Map<string, { wallet_addr: string; label: string | null; moments: number | null; rank: number }>()
  for (const r of rows) {
    if (!r.wallet_addr) continue
    const cur = byAddr.get(r.wallet_addr)
    const rank = labelRank(r)
    const moments = typeof r.cached_moment_count === "number" ? r.cached_moment_count : null
    if (!cur) {
      byAddr.set(r.wallet_addr, { wallet_addr: r.wallet_addr, label: savedWalletLabel(r), moments, rank })
      continue
    }
    if (rank < cur.rank) { cur.label = savedWalletLabel(r); cur.rank = rank }
    if (moments !== null && (cur.moments === null || moments > cur.moments)) cur.moments = moments
  }
  return [...byAddr.values()].map(({ rank: _rank, ...w }) => w)
}

export async function GET() {
  let user
  try {
    user = await requireUser()
  } catch (res) {
    return res as Response
  }
  const [{ data: saved, error: sErr }, { data: alerts, error: aErr }] = await Promise.all([
    savedWallets(user.id),
    boundedRead(
      sb.from("wallet_move_alerts").select(ALERT_COLS).eq("owner_key", user.id).order("created_at", { ascending: true }),
      "api/alerts/wallet/alerts",
    ),
  ])
  if (sErr) return apiErrorResponse(sErr, "api/alerts/wallet")
  if (aErr) return apiErrorResponse(aErr, "api/alerts/wallet")
  return NextResponse.json({ wallets: dedupeWallets(saved ?? []), alerts: alerts ?? [] })
}

export async function POST(req: NextRequest) {
  let user
  try {
    user = await requireUser()
  } catch (res) {
    return res as Response
  }
  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null
  const wallet = String(body?.wallet_addr ?? "").trim()
  const pct = Number(body?.move_pct ?? 20)
  if (!wallet) return NextResponse.json({ error: "wallet_addr is required" }, { status: 400 })
  if (!(WALLET_MOVE_STEPS as readonly number[]).includes(pct)) {
    return NextResponse.json({ error: `move_pct must be one of ${WALLET_MOVE_STEPS.join(", ")}` }, { status: 400 })
  }

  // The wallet must be one the caller saved — never any address the body names.
  const { data: saved, error: sErr } = await savedWallets(user.id)
  if (sErr) return apiErrorResponse(sErr, "api/alerts/wallet")
  const mine = dedupeWallets(saved ?? []).find((w) => w.wallet_addr === wallet)
  if (!mine) return NextResponse.json({ error: "Save this wallet first, then turn on its alert." }, { status: 404 })

  const { data: existing, error: eErr } = await boundedRead(
    sb.from("wallet_move_alerts").select("id, wallet_addr").eq("owner_key", user.id),
    "api/alerts/wallet/existing",
  )
  if (eErr) return apiErrorResponse(eErr, "api/alerts/wallet")
  const list = Array.isArray(existing) ? (existing as Array<{ wallet_addr: string }>) : null
  if (!list) return NextResponse.json({ error: "Couldn't check your wallet alerts; try again." }, { status: 503 })
  if (list.length >= MAX_WALLET_ALERTS && !list.some((a) => a.wallet_addr === wallet)) {
    return NextResponse.json({ error: `You can have up to ${MAX_WALLET_ALERTS} wallet alerts.` }, { status: 409 })
  }

  const { data, error } = await sb
    .from("wallet_move_alerts")
    .upsert(
      {
        owner_key: user.id, // session-resolved, never from the body
        wallet_addr: wallet,
        label: mine.label,
        move_pct: pct,
        active: true,
        updated_at: new Date().toISOString(),
      },
      { onConflict: "owner_key,wallet_addr" },
    )
    .select(ALERT_COLS)
  if (error) return apiErrorResponse(error, "api/alerts/wallet")
  if (!data || data.length === 0) return NextResponse.json({ error: "The wallet alert was not saved." }, { status: 500 })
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
  const { data, error } = await sb
    .from("wallet_move_alerts")
    .update({ active: body.active, updated_at: new Date().toISOString() })
    .eq("id", id)
    .eq("owner_key", user.id)
    .select(ALERT_COLS)
  if (error) return apiErrorResponse(error, "api/alerts/wallet")
  if (!data || data.length === 0) return NextResponse.json({ error: "Wallet alert not found" }, { status: 404 })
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
  const { data, error } = await sb.from("wallet_move_alerts").delete().eq("id", id).eq("owner_key", user.id).select("id")
  if (error) return apiErrorResponse(error, "api/alerts/wallet")
  if (!data || data.length === 0) return NextResponse.json({ error: "Wallet alert not found" }, { status: 404 })
  return NextResponse.json({ ok: true, deleted: data.length })
}
