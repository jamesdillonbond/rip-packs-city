// app/api/ingest/candy-collections-market/route.ts
//
// Rotating MARKET lane for every catalogued Candy collection outside the five registry sets
// (lib/candy/collections-market.ts): each collection's Magic Eden symbol, a daily /stats
// snapshot, and its new sales offered to the sales indexer's drain. Vercel cron (GET,
// CRON_SECRET) or an operator (INGEST_SECRET_TOKEN). ~4 minutes per run, oldest-checked first.
//
// A heartbeat row is written BEFORE the work, so a run killed at the wall reads as
// "reached, did not finish" rather than as an absence.

import { NextRequest, NextResponse } from "next/server"
import { supabaseAdmin } from "@/lib/supabase"
import { bearerMatches } from "@/lib/auth/bearer-secret"
import { writeInvocationHeartbeat } from "@/lib/pipeline/heartbeat"
import { runCollectionsMarket } from "@/lib/candy/collections-market"
import { candyDiscoveryReady, CANDY_MLB_SLUG } from "@/lib/chains/solana/normalize"

export const dynamic = "force-dynamic"
export const maxDuration = 300

const PIPELINE_NAME = "candy-collections-market"
const BUDGET_MS = 240_000

function authed(req: NextRequest): boolean {
  const header = req.headers.get("authorization") ?? ""
  if (process.env.INGEST_SECRET_TOKEN && bearerMatches(header, "INGEST_SECRET_TOKEN")) return true
  if (process.env.CRON_SECRET && bearerMatches(header, "CRON_SECRET")) return true
  return false
}

export async function GET(req: NextRequest) {
  return handle(req)
}
export async function POST(req: NextRequest) {
  return handle(req)
}

async function handle(req: NextRequest) {
  if (!authed(req)) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  if (!candyDiscoveryReady()) return NextResponse.json({ skipped: "discovery_pending" }, { status: 202 })

  const startedAt = new Date().toISOString()
  const t0 = Date.now()
  await writeInvocationHeartbeat({ pipeline: PIPELINE_NAME, startedAtMs: t0, collectionSlug: CANDY_MLB_SLUG })

  let result
  try {
    result = await runCollectionsMarket(supabaseAdmin, { budgetMs: BUDGET_MS })
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e)
    await log(startedAt, 0, 0, false, msg.slice(0, 500), { duration_ms: Date.now() - t0 })
    return NextResponse.json({ ok: false, error: msg }, { status: 500 })
  }
  const extra = {
    duration_ms: Date.now() - t0,
    checked: result.checked,
    symbols_found: result.symbols_found,
    without_symbol: result.without_symbol,
    stats_written: result.stats_written,
    sales_offered: result.sales_offered,
    listings_written: result.listings_written,
    listings_retired: result.listings_retired,
    pack_asks_live: result.pack_asks_live,
    // Dead Magic Eden card asks retired on a chain read (lib/candy/magic-eden-card-ask-chain.ts), and how
    // many collections' chain read failed (their asks were then written as before the rule).
    card_asks_chain_retired: result.card_asks_chain_retired,
    card_asks_chain_errors: result.card_asks_chain_errors,
    collections: result.collections.filter((c) => c.sales_seen > 0 || c.error || c.symbol_found_now || c.listings_unresolved > 0 || c.card_asks_chain_error || (c.card_asks_chain_dead ?? 0) > 0).slice(0, 40),
  }
  await log(startedAt, result.checked, result.stats_written + result.sales_offered + result.listings_written, result.ok, result.error, extra)
  return NextResponse.json({ ok: result.ok, ...extra, error: result.error }, { status: result.ok ? 200 : 207 })
}

async function log(startedAt: string, found: number, written: number, ok: boolean, error: string | null, extra: Record<string, unknown>) {
  try {
    const { error: logErr } = await (supabaseAdmin as any).rpc("log_pipeline_run", {
      p_pipeline: PIPELINE_NAME,
      p_started_at: startedAt,
      p_rows_found: found,
      p_rows_written: written,
      p_rows_skipped: 0,
      p_ok: ok,
      p_error: error,
      p_collection_slug: CANDY_MLB_SLUG,
      p_cursor_before: null,
      p_cursor_after: null,
      p_extra: extra,
    })
    if (logErr) console.log(`[${PIPELINE_NAME}] log_pipeline_run err: ${logErr.message}`)
  } catch (e) {
    console.log(`[${PIPELINE_NAME}] log_pipeline_run threw: ${e instanceof Error ? e.message : String(e)}`)
  }
}
