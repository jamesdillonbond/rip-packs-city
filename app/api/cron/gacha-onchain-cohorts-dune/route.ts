// app/api/cron/gacha-onchain-cohorts-dune/route.ts
//
// The Dune lane behind the public on-chain gacha returns board (/insights/gacha), Courtyard first. PUBLIC POLYGON DATA
// ONLY — no platform API (docs/strategy/features/gacha-and-vaulted-cards.md).
//
//   POST /api/cron/gacha-onchain-cohorts-dune              daily: the last DAILY_DAYS_BACK closed pull dates,
//                                                          or back to the newest stored one if that is further
//   POST /api/cron/gacha-onchain-cohorts-dune?days_back=60 one-time backfill (clamped to MAX_DAYS_BACK)
//   Auth: Bearer ${INGEST_SECRET_TOKEN} or ${CRON_SECRET}
//
//   1. dune-proxy POST /execute (query_parameters.days_back) + GET /status → the saved query
//      (GACHA_COHORTS_QUERY_ID; SQL in lib/dune/gacha-onchain-cohorts.ts)
//   2. dune-proxy GET /results (pages of 1,000) → normalizeCohortRow
//   3. upsert gacha_onchain_cohorts on (platform, path, pull_date, price_usd)
//
// ⚠ ok is DERIVED: the walk must receive every row the execution reports, every row must parse (an unparseable row
// fails the run — the query and the parser disagree), and rows_written is what the upsert RETURNED, never what was
// offered. A pull date is only ever closed (≥ 8 days old), so a re-run rewrites identical values.
// Saved query 9304703 (GACHA_COHORTS_QUERY_ID, production); it reproduced the 12-05 cohort (Dune 9297858) exactly on
// 2026-12-14. Also needs the id in dune-proxy's allowlist (workers/dune-proxy/index.ts) and the lane's
// dune_budget_allocation row enabled. Scheduled daily by .github/workflows/gacha-onchain-cohorts.yml.

import { bearerMatches } from "@/lib/auth/bearer-secret"
import { NextRequest, NextResponse, after } from "next/server"
import { supabaseAdmin } from "@/lib/supabase"
import { writeInvocationHeartbeat } from "@/lib/pipeline/heartbeat"
import { readDuneBudget, logDuneBudgetStop, recordDuneUsage } from "@/lib/dune/budget"
import { clampDaysBack, COHORT_FLOOR, daysBackToCloseGap, gachaCohortsQueryId, normalizeCohortRow, type GachaCohortRow } from "@/lib/dune/gacha-onchain-cohorts"

export const dynamic = "force-dynamic"
export const maxDuration = 800

const PIPELINE = "gacha-onchain-cohorts-dune"
const PAGE_LIMIT = 1000
const UPSERT_CHUNK = 500
const STATUS_POLL_MS = 10_000
const STATUS_BUDGET_MS = 600_000
const HARD_BUDGET_MS = 760_000
const REQ_TIMEOUT_MS = 60_000

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

function authed(req: NextRequest): boolean {
  return bearerMatches(req.headers.get("authorization"), "INGEST_SECRET_TOKEN", "CRON_SECRET")
}

export async function POST(req: NextRequest) {
  return run(req)
}
export async function GET(req: NextRequest) {
  return run(req)
}

async function logRun(startedAt: string, ok: boolean, found: number, written: number, error: string | null, extra: Record<string, unknown>) {
  const { error: logErr } = await supabaseAdmin.rpc("log_pipeline_run", {
    p_pipeline: PIPELINE,
    p_started_at: startedAt,
    p_rows_found: found,
    p_rows_written: written,
    p_rows_skipped: 0,
    p_ok: ok,
    p_error: error,
    p_collection_slug: null,
    p_cursor_before: null,
    p_cursor_after: null,
    p_extra: extra,
  })
  if (logErr) console.log(`[${PIPELINE}] log_pipeline_run failed: ${logErr.message}`)
}

async function run(req: NextRequest) {
  if (!authed(req)) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  const url = new URL(req.url)
  const requestedDaysBack = clampDaysBack(url.searchParams.get("days_back"))
  let daysBack = requestedDaysBack
  const startedAt = new Date().toISOString()
  await writeInvocationHeartbeat({ pipeline: PIPELINE, startedAtMs: Date.parse(startedAt) })

  const proxyUrl = process.env.DUNE_PROXY_URL
  const proxySecret = process.env.DUNE_PROXY_SECRET
  const queryId = gachaCohortsQueryId()
  if (!proxyUrl || !proxySecret || !queryId) {
    await logRun(startedAt, false, 0, 0, "dune not configured", { skipped: "dune_not_configured", days_back: daysBack })
    return NextResponse.json({ ok: false, error: "dune_not_configured" }, { status: 503 })
  }

  // Shared spend gate: unreadable budget (fails closed), paused, lane disabled, or credit meter spent.
  const budget = await readDuneBudget(PIPELINE)
  const raw = (budget.raw ?? {}) as Record<string, unknown>
  const stopReason =
    budget.read !== "ok" ? (budget.reason ?? "budget unreadable")
    : budget.paused ? "dune_budget_state.paused"
    : raw.pipeline_enabled === false ? "lane disabled in dune_budget_allocation"
    : Number(raw.credits_est_left) === 0 ? "credit meter spent (est)"
    : null
  if (stopReason) {
    await logDuneBudgetStop({ pipeline: PIPELINE, startedAt, budget: { ...budget, reason: stopReason }, extra: { days_back: daysBack } })
    return NextResponse.json({ ok: budget.read === "ok", skipped: "budget", reason: stopReason }, { status: 202 })
  }

  // An unreadable newest date stops the run: asking for 3 days across a gap is how the gap becomes permanent.
  const { data: newestRows, error: newestErr } = await supabaseAdmin
    .from("gacha_onchain_cohorts")
    .select("pull_date")
    .order("pull_date", { ascending: false })
    .limit(1)
  if (newestErr) {
    await logRun(startedAt, false, 0, 0, `newest stored pull date: ${newestErr.message}`, { days_back: daysBack })
    return NextResponse.json({ ok: false, error: "newest_pull_date_unreadable" }, { status: 503 })
  }
  daysBack = daysBackToCloseGap(requestedDaysBack, (newestRows?.[0]?.pull_date as string | undefined) ?? null, new Date())

  const proxy = (path: string, init?: RequestInit) =>
    fetch(`${proxyUrl.replace(/\/+$/, "")}${path}`, {
      ...init,
      headers: { Authorization: `Bearer ${proxySecret}`, "Content-Type": "application/json", ...(init?.headers ?? {}) },
      signal: AbortSignal.timeout(REQ_TIMEOUT_MS),
      cache: "no-store",
    })

  after(async () => {
    const t0 = Date.now()
    const extra: Record<string, unknown> = { query_id: queryId, days_back: daysBack, days_back_requested: requestedDaysBack }
    let found = 0
    let written = 0
    let unparsed = 0
    let beforeFloor = 0
    let err: string | null = null
    try {
      const ex = await proxy(`/execute?query_id=${queryId}`, {
        method: "POST",
        body: JSON.stringify({ query_parameters: { days_back: daysBack } }),
      })
      await recordDuneUsage({ pipeline: PIPELINE, endpoint: "execute", queryId, httpStatus: ex.status })
      const exBody = (await ex.json().catch(() => ({}))) as { execution_id?: string; error?: string }
      if (!ex.ok || !exBody.execution_id) throw new Error(`execute HTTP ${ex.status}: ${exBody.error ?? "no execution_id"}`)
      const executionId = exBody.execution_id
      extra.execution_id = executionId
      const pollStart = Date.now()
      for (;;) {
        await sleep(STATUS_POLL_MS)
        const st = await proxy(`/status?execution_id=${encodeURIComponent(executionId)}`)
        const stBody = (await st.json().catch(() => ({}))) as { state?: string; error?: unknown }
        if (stBody.state === "QUERY_STATE_COMPLETED") break
        if (stBody.state && /FAILED|CANCELLED|EXPIRED/.test(stBody.state)) {
          throw new Error(`execution ${stBody.state}: ${JSON.stringify(stBody.error ?? null).slice(0, 300)}`)
        }
        if (Date.now() - pollStart > STATUS_BUDGET_MS) throw new Error(`execution still ${stBody.state ?? "unknown"} after ${Math.round(STATUS_BUDGET_MS / 1000)} s (${executionId})`)
      }
      extra.execution_seconds = Math.round((Date.now() - pollStart) / 1000)

      const rows: GachaCohortRow[] = []
      let offset = 0
      let total: number | null = null
      for (;;) {
        if (Date.now() - t0 > HARD_BUDGET_MS) throw new Error(`budget: walk stopped at offset ${offset} of ${total ?? "?"}`)
        const res = await proxy(`/results?query_id=${queryId}&limit=${PAGE_LIMIT}&offset=${offset}`)
        const body = (await res.json().catch(() => ({}))) as {
          execution_id?: string
          result?: { rows?: Array<Record<string, unknown>>; metadata?: { total_row_count?: number; column_names?: string[] } }
          next_offset?: number
          error?: string
        }
        if (!res.ok) throw new Error(`results HTTP ${res.status}: ${body.error ?? ""}`.slice(0, 300))
        // The cached result must be OUR execution, never an older one paged as if it were current.
        if (body.execution_id && body.execution_id !== executionId) throw new Error(`results belong to execution ${body.execution_id}, not ${executionId}`)
        const page = body.result?.rows ?? []
        total = body.result?.metadata?.total_row_count ?? total
        await recordDuneUsage({ pipeline: PIPELINE, endpoint: "results", queryId, rows: page.length, columns: body.result?.metadata?.column_names?.length ?? 7, httpStatus: res.status })
        found += page.length
        for (const r of page) {
          const parsed = normalizeCohortRow(r)
          if (!parsed) unparsed++
          // before the buyback router came on: a 0 % sold back there is not a fact (COHORT_FLOOR)
          else if (parsed.pull_date < COHORT_FLOOR) beforeFloor++
          else rows.push(parsed)
        }
        if (page.length < PAGE_LIMIT || body.next_offset == null) break
        offset = body.next_offset
      }
      extra.total_row_count = total
      extra.rows_unparsed = unparsed
      extra.rows_before_floor = beforeFloor
      if (total != null && found !== total) throw new Error(`walk received ${found} of ${total} rows`)
      if (unparsed > 0) throw new Error(`${unparsed} result rows failed to parse — query and parser disagree`)

      const computedAt = new Date().toISOString()
      for (let i = 0; i < rows.length; i += UPSERT_CHUNK) {
        const chunk = rows.slice(i, i + UPSERT_CHUNK).map((r) => ({ ...r, dune_query_id: queryId, dune_execution_id: executionId, computed_at: computedAt }))
        const { data, error: upErr } = await supabaseAdmin
          .from("gacha_onchain_cohorts")
          .upsert(chunk, { onConflict: "platform,path,pull_date,price_usd" })
          .select("pull_date")
        if (upErr) throw new Error(`upsert: ${upErr.message}`)
        written += Array.isArray(data) ? data.length : 0
      }
      if (written !== rows.length) throw new Error(`upsert returned ${written} of ${rows.length} rows`)
      extra.pull_dates = [...new Set(rows.map((r) => r.pull_date))].sort()
    } catch (e) {
      err = e instanceof Error ? e.message : String(e)
    }
    extra.duration_ms = Date.now() - t0
    await logRun(startedAt, err == null, found, written, err, extra)
  })

  return NextResponse.json({ ok: true, accepted: true, pipeline: PIPELINE, days_back: daysBack }, { status: 202 })
}
