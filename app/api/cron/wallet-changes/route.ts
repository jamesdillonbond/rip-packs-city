// app/api/cron/wallet-changes/route.ts
//
// NOT SCHEDULED YET: its database half is docs/pending-sql/20261229-wallet-changes-from-the-chain.sql.
// Vercel Cron, every minute. A saved or followed wallet's binder follows the chain: whatever entered or left
// it in the last minute sends that collection's walk. Logic, cost and contract: lib/chains/flow/wallet-change-watch.ts.
//
// `ok` is false when any read, queue write, dispatch or fill failed, each named in `extra.errors`. A quiet minute is a
// clean run with 0 events kept.

import { NextRequest, NextResponse } from "next/server"
import { supabaseAdmin } from "@/lib/supabase"
import { bearerMatches } from "@/lib/auth/bearer-secret"
import { writeInvocationHeartbeat } from "@/lib/pipeline/heartbeat"
import { CANONICAL_ORIGIN } from "@/lib/canonical-origin"
import { watchWalletChanges } from "@/lib/chains/flow/wallet-change-watch"

export const dynamic = "force-dynamic"
// Chain reads at most ~40 s when the node is slow, walks 50 s, writes. The next minute's run may overlap: the queue spaces
// the walks and both runs read the same cursor, so the worst case is one range read twice.
export const maxDuration = 120

const PIPELINE_NAME = "wallet-changes"

export async function GET(request: NextRequest) {
  const auth = request.headers.get("authorization") ?? ""
  if (!bearerMatches(auth, "CRON_SECRET") && !bearerMatches(auth, "INGEST_SECRET_TOKEN")) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  }
  const started = Date.now()
  await writeInvocationHeartbeat({ pipeline: PIPELINE_NAME, startedAtMs: started }, supabaseAdmin)
  let ok = false
  let extra: Record<string, unknown> = {}
  let error: string | null = null
  try {
    const { ok: clean, errors, ...counts } = await watchWalletChanges(supabaseAdmin, CANONICAL_ORIGIN)
    ok = clean
    error = errors[0] ?? null
    extra = { ...counts, ...(errors.length ? { errors: errors.slice(0, 5) } : {}) }
  } catch (e) {
    error = e instanceof Error ? e.message : String(e)
  }
  extra.elapsed_ms = Date.now() - started
  const { error: logErr } = await supabaseAdmin.rpc("log_pipeline_run", {
    p_pipeline: PIPELINE_NAME, p_started_at: new Date(started).toISOString(), p_rows_found: Number(extra.events) || 0,
    p_rows_written: Number(extra.walked) || 0, p_rows_skipped: 0, p_ok: ok, p_error: error, p_extra: extra,
  })
  if (logErr) console.warn(`[${PIPELINE_NAME}] run row not written: ${logErr.message}`)
  return NextResponse.json({ ok, ...extra }, { status: ok ? 200 : 500 })
}
