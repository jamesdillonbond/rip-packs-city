// app/api/cron/topshot-container-recipe-seed/route.ts
//
// Drop-day recipes for new Top Shot boxes and cases, from Dapper's own description — the step
// docs/runbooks/topshot-box-case-drop-day.md had to be run by hand (2026-12-07, Trevor: "Do it all",
// after the Origins Box 8967 / Case 8968 sat with no recipe and so no EV).
//
// Every hour at :20 (vercel.json), so a seeded container is priced by refresh_container_pack_ev at
// :28 the same hour. For each Top Shot box or case first seen in the last CONTAINER_DAYS with NO
// recipe row at all, lib/packs/container-recipe-seed.ts parses the description and seeds a
// 'description' recipe ONLY when every pack resolves to exactly one pack of the same drop and the
// pack and Moment totals reconcile. Anything else is skipped with its reason (in `extra.skipped`)
// and the trust arm topshot_container_missing_recipe_count keeps alarming, as before.
//
// Never touches a container that already has any recipe (observed or seeded). An observed recipe
// from the first opened container replaces a seeded one (step 1 of the writer).
//
// Honesty: a failed READ or WRITE fails the run; a skip does not (it is a decision, logged with its
// reason). rows_written counts recipe rows the insert RETURNED, never rows offered.
import { NextRequest, NextResponse, after } from "next/server"
import { supabaseAdmin } from "@/lib/supabase"
import { bearerMatches } from "@/lib/auth/bearer-secret"
import { writeInvocationHeartbeat } from "@/lib/pipeline/heartbeat"
import { logTerminalRun } from "@/lib/pipeline/terminal-run"
import { runContainerRecipeSeed, type SeedRunResult } from "@/lib/packs/container-recipe-seed"

export const dynamic = "force-dynamic"
export const maxDuration = 60

const PIPELINE_NAME = "topshot-container-recipe-seed"

function authorized(request: NextRequest): boolean {
  const auth = request.headers.get("authorization") ?? ""
  return (!!process.env.CRON_SECRET && bearerMatches(auth, "CRON_SECRET")) || (!!process.env.INGEST_SECRET_TOKEN && bearerMatches(auth, "INGEST_SECRET_TOKEN"))
}

async function run(request: NextRequest) {
  if (!authorized(request)) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  const startedMs = Date.now()
  after(async () => {
    await writeInvocationHeartbeat({ pipeline: PIPELINE_NAME, startedAtMs: startedMs })
    let r: SeedRunResult
    try {
      r = await runContainerRecipeSeed(supabaseAdmin)
    } catch (e) {
      r = { ok: false, error: e instanceof Error ? e.message : String(e), containers: 0, pending: 0, seeded: [], rowsWritten: 0, skipped: [] }
    }
    await logTerminalRun({
      pipeline: PIPELINE_NAME,
      startedAt: startedMs,
      ok: r.ok,
      error: r.error,
      rowsFound: r.pending,
      rowsWritten: r.rowsWritten,
      rowsSkipped: r.skipped.length,
      collectionSlug: "nba-top-shot",
      extra: {
        containers: r.containers,
        pending: r.pending,
        seeded: r.seeded,
        skipped: r.skipped,
        duration_ms: Date.now() - startedMs,
      },
    })
  })
  return NextResponse.json({ ok: true, accepted: true, pipeline: PIPELINE_NAME }, { status: 202 })
}

export async function GET(request: NextRequest) {
  return run(request)
}

export async function POST(request: NextRequest) {
  return run(request)
}
