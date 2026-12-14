// app/api/cron/sealed-release-alert/route.ts
//
// Release-week alert for physical SEALED product (Trevor's sealed buying; internal only).
// 2026-12-13 (Trevor: "Keep going and do it all"), the alert named in the sealed-product
// handoff's "what comes next" (docs/physical/README.md "Sealed product (TCGCSV)").
//
// Reads public.get_sealed_release_alert_candidates(min_net, 7, 14): products with an MSRP
// whose net per unit (TCGplayer market × 0.8675 − $0.40 − shipping − MSRP) is at least
// SEALED_ALERT_MIN_NET_USD (default $10), priced in the last 2 days, from a set published
// between 7 days ago and 14 days ahead. Sends ONE ops alert (lib/ops-alert.ts: Telegram + email
// to Trevor) per distinct candidate set per PT day. No candidates → nothing sent, ok=true.
//
// Schedule: vercel.json `13 2 * * *` (6:13 PM PST), after the TCGCSV ingest window closes at
// 5:57 PM PST. Auth: Bearer CRON_SECRET (Vercel cron) or INGEST_SECRET_TOKEN.
//
// Honesty: a failed read is ok=false and a 500 — never "no candidates". `ok` on a send is
// true only if at least one channel accepted it (or the set was already sent today).

import { NextRequest, NextResponse } from "next/server"
import { bearerMatches } from "@/lib/auth/bearer-secret"
import { supabaseAdmin } from "@/lib/supabase"
import { sendOpsAlert } from "@/lib/ops-alert"
import { logTerminalRun } from "@/lib/pipeline/terminal-run"
import { apiErrorResponse } from "@/lib/api-error"
import { withBoardBudget } from "@/lib/insights/board-page-fetch"
import {
  alertKey,
  formatAlert,
  minNetFromEnv,
  ptDay,
  type SealedAlertCandidate,
} from "@/lib/sealed/release-alert"

export const dynamic = "force-dynamic"
export const maxDuration = 30

const PIPELINE = "sealed-release-alert"

export async function GET(req: NextRequest) {
  const auth = req.headers.get("authorization")
  if (!bearerMatches(auth, "CRON_SECRET", "INGEST_SECRET_TOKEN")) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 })
  }

  const startedAt = Date.now()
  const minNet = minNetFromEnv(process.env.SEALED_ALERT_MIN_NET_USD)

  // Bounded (20 s of the 30 s maxDuration) so a stalled read still reaches the honest
  // ok=false log + 500 below instead of a platform kill. withBoardBudget REJECTS on overrun.
  let data: unknown = null
  let error: { message: string } | null = null
  try {
    const res = await withBoardBudget<{ data: unknown; error: { message: string } | null }>(
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      (supabaseAdmin as any).rpc("get_sealed_release_alert_candidates", {
        p_min_net: minNet,
        p_days_before: 7,
        p_days_after: 14,
      }),
      "release-alert-candidates",
      20_000,
      "sealed/",
    )
    data = res.data
    error = res.error
  } catch (e) {
    error = e instanceof Error ? e : { message: String(e) }
  }
  if (error) {
    await logTerminalRun({ pipeline: PIPELINE, startedAt, ok: false, error: `read: ${error.message}`.slice(0, 500), extra: { min_net: minNet } })
    return apiErrorResponse(error, "sealed-release-alert")
  }

  const rows = (Array.isArray(data) ? data : []) as SealedAlertCandidate[]
  if (rows.length === 0) {
    await logTerminalRun({ pipeline: PIPELINE, startedAt, ok: true, rowsFound: 0, rowsWritten: 0, extra: { min_net: minNet, sent: false } })
    return NextResponse.json({ ok: true, candidates: 0, sent: false, min_net: minNet })
  }

  const { subject, text } = formatAlert(rows, minNet)
  const key = alertKey(rows.map((r) => r.product_id), ptDay(new Date()))
  const res = await sendOpsAlert({ key, subject, text, cooldownMinutes: 24 * 60 })
  const delivered = res.suppressed || res.telegram || res.email
  const err = delivered ? null : `not delivered (telegram: ${res.telegramReason ?? "?"}; email: ${res.emailReason ?? "?"})`

  await logTerminalRun({
    pipeline: PIPELINE,
    startedAt,
    ok: delivered,
    error: err,
    rowsFound: rows.length,
    rowsWritten: res.suppressed ? 0 : (res.telegram ? 1 : 0) + (res.email ? 1 : 0),
    extra: { min_net: minNet, key, suppressed: res.suppressed, telegram: res.telegram, email: res.email },
  })
  return NextResponse.json(
    { ok: delivered, candidates: rows.length, suppressed: res.suppressed, telegram: res.telegram, email: res.email, min_net: minNet },
    { status: delivered ? 200 : 502 },
  )
}

export async function POST(req: NextRequest) {
  return GET(req)
}
