// app/api/cron/backfill-pack-pull-source-rip-id/route.ts
//
// Drains the 6925-row gap (2026-05-17) of moment_acquisitions rows where
// acquisition_method='pack_pull' AND source_pack_rip_id IS NULL by joining
// (wallet=opener_address, acquired_date BETWEEN sealed_at - 5min AND
// sealed_at + 30min) to pack_rips. Schedule cron-job.org at :11 and :41
// (every 30min). Cap=1000/run via backfill_pack_pull_source_rip_id
// (server-side RPC). Drains ~3.5h at 1000/run.
//
// Auth: Bearer INGEST_SECRET_TOKEN (?token= retired). GET/POST.

import { NextRequest, NextResponse, after } from "next/server"
import { supabaseAdmin } from "@/lib/supabase"
import { bearerMatches } from "@/lib/auth/bearer-secret"
import { writeInvocationHeartbeat } from "@/lib/pipeline/heartbeat"

export const dynamic = "force-dynamic"
export const maxDuration = 300

const PIPELINE_NAME = "pack-pull-source-rip-id-backfill"

function authorized(req: NextRequest): boolean {
  // constant-time compares via the shared helpers (CISO 2026-11-04); same accepted secrets as before
  if (!process.env.INGEST_SECRET_TOKEN) return false
  return bearerMatches(req.headers.get("authorization"), "INGEST_SECRET_TOKEN", "CRON_SECRET")
}

export async function POST(req: NextRequest) {
  if (!authorized(req)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  }
  const startedAtIso = new Date().toISOString()
  const limit = Math.max(1, Math.min(5000, Number(req.nextUrl.searchParams.get("limit") ?? 1000)))

  // 202 + after(): a cap=1000 backfill can exceed cron-job.org's 30s client
  // cap under DB saturation; auth + param parse stay sync, the work + log
  // move into after(), and we return immediately so the entry can never be
  // auto-disabled on a timeout. pipeline_runs is the real success signal.
  after(async () => {
    const startedMs = Date.now()
    // INVOCATION MARKER FIRST (deep-audit E5, 2026-11-28): a maxDuration kill runs no terminal
    // log. Max 35,518 ms of a 300,000 ms wall over 72 h (12 %), all on this after() path; caller
    // is cron-job.org every 30 min, so a killed tick and a missed tick read identically without it.
    await writeInvocationHeartbeat({ pipeline: PIPELINE_NAME, startedAtMs: startedMs, collectionSlug: "nba_top_shot", extra: { limit } }, supabaseAdmin)
    let ok = true
    let errMsg: string | null = null
    let result: any = null

    try {
      const { data, error } = await (supabaseAdmin as any).rpc(
        "backfill_pack_pull_source_rip_id",
        { p_limit: limit }
      )
      if (error) {
        ok = false
        errMsg = error.message
      } else {
        result = data
      }
    } catch (e) {
      ok = false
      errMsg = e instanceof Error ? e.message : String(e)
    }

    // ⚠ A FAILED call measured nothing: its counts are NULL, never 0 (2026-11-28). The old
    // `result?.examined ?? 0` logged a failed run as "examined 0, wrote 0" — a measurement —
    // which the zero-yield arm reads exactly like an exhausted backlog.
    const count = (v: unknown): number | null => {
      const n = Number(v)
      return v != null && Number.isFinite(n) ? n : null
    }
    const examined = ok ? count(result?.examined) : null
    const exact = ok ? count(result?.exact_match) : null
    const inferred = ok ? count(result?.inferred) : null
    const noMatch = ok ? count(result?.no_match) : null
    const rowsWritten = exact != null && inferred != null ? exact + inferred : null

    try {
      // R123: READ the error the terminal write returns — an un-destructured await cannot see it.
      const { error: logErr } = await (supabaseAdmin as any).rpc("log_pipeline_run", {
        p_pipeline: PIPELINE_NAME,
        p_started_at: startedAtIso,
        p_rows_found: examined,
        p_rows_written: rowsWritten,
        p_rows_skipped: noMatch,
        p_ok: ok,
        p_error: errMsg,
        p_collection_slug: "nba_top_shot",
        p_cursor_before: null,
        p_cursor_after: null,
        p_extra: {
          limit,
          examined,
          exact_match: exact,
          inferred,
          no_match: noMatch,
          duration_ms: Date.now() - startedMs,
        },
      })
      if (logErr) console.log(`[${PIPELINE_NAME}] log_pipeline_run err: ${logErr.message}`)
    } catch (e) {
      console.log(
        `[${PIPELINE_NAME}] log_pipeline_run err: ${e instanceof Error ? e.message : String(e)}`
      )
    }
  })

  return NextResponse.json(
    { ok: true, accepted: true, pipeline: PIPELINE_NAME, limit },
    { status: 202 }
  )
}

export async function GET(req: NextRequest) {
  return POST(req)
}
