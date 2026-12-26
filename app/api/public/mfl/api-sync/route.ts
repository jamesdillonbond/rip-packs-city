// /api/public/mfl/api-sync — where the MFL API reader delivers what it read (2026-12-06).
//
// The reader (lib/flow-items/mfl-api-reader.ts) runs in Trevor's Chrome on app.playmfl.com, the
// only place MFL's API answers, and POSTs here cross-origin. So this route sits under
// /api/public (no session cookie crosses origins) and is gated by a single-run TOKEN instead:
// minted by public.mfl_api_sync_begin() (service role only, 30 minutes, stored as a sha256),
// checked by public.mfl_api_sync_ingest() on every write. No token, a finished run or an expired
// one -> 401 and nothing is written.
//
//   GET  ?reader=1                   the reader's source text (public: it holds no secret)
//   POST {token, action:"targets"}   Player ids whose age RPC wants read next
//   POST {token, action:"ingest", players?, listings?, finish?, listings_complete?, note?}
//
// The body is sent as text/plain so the browser makes no CORS preflight; it is JSON all the same.
// CORS answers app.playmfl.com only.

import { NextRequest, NextResponse } from "next/server"
import { supabaseAdmin } from "@/lib/supabase"
import { boundedRead } from "@/lib/api/bounded-read"
// The run-row read files "run row unreadable" when it fails, without the cause (lib/api/logged-bounded-read.ts).
import { loggedBoundedRead } from "@/lib/api/logged-bounded-read"
import { MFL_API_READER_SOURCE, MFL_APP_ORIGIN } from "@/lib/flow-items/mfl-api-reader"

export const dynamic = "force-dynamic"
export const maxDuration = 60

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const db = supabaseAdmin as any

const PIPELINE = "mfl-api-sync"
const MAX_BODY_CHARS = 1_500_000
const MAX_ROWS = 2_000
const TARGETS_PER_RUN = 500

const CORS: Record<string, string> = {
  "Access-Control-Allow-Origin": MFL_APP_ORIGIN,
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "content-type",
  Vary: "Origin",
  "Cache-Control": "no-store",
}

function json(body: Record<string, unknown>, status = 200) {
  return NextResponse.json(body, { status, headers: CORS })
}

export function OPTIONS() {
  return new NextResponse(null, { status: 204, headers: CORS })
}

export function GET(req: NextRequest) {
  if (req.nextUrl.searchParams.get("reader") !== "1") return json({ ok: false, error: "not_found" }, 404)
  return new NextResponse(MFL_API_READER_SOURCE, { status: 200, headers: { ...CORS, "Content-Type": "text/plain; charset=utf-8" } })
}

const TOKEN_ERRORS = new Set(["unknown_token", "run_finished", "token_expired"])

export async function POST(req: NextRequest) {
  const startedAt = new Date().toISOString()
  let body: Record<string, unknown>
  try {
    const text = await req.text()
    if (text.length > MAX_BODY_CHARS) return json({ ok: false, error: "too_large" }, 413)
    const parsed: unknown = JSON.parse(text)
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return json({ ok: false, error: "bad_body" }, 400)
    body = parsed as Record<string, unknown>
  } catch {
    return json({ ok: false, error: "bad_body" }, 400)
  }
  const token = typeof body.token === "string" && /^[0-9a-f]{64}$/.test(body.token) ? body.token : null
  if (!token) return json({ ok: false, error: "unknown_token" }, 401)
  const players = Array.isArray(body.players) ? body.players : []
  const listings = Array.isArray(body.listings) ? body.listings : []
  if (players.length > MAX_ROWS || listings.length > MAX_ROWS) return json({ ok: false, error: "too_many_rows" }, 413)

  const action = body.action
  if (action !== "targets" && action !== "ingest") return json({ ok: false, error: "bad_action" }, 400)

  // "targets" checks the token with an EMPTY ingest (writes nothing) before answering.
  const finish = action === "ingest" && body.finish === true
  const payload = action === "targets"
    ? {}
    : { players, listings, finish, listings_complete: body.listings_complete === true, note: typeof body.note === "string" ? body.note.slice(0, 300) : "" }
  const { data, error } = await boundedRead(db.rpc("mfl_api_sync_ingest", { p_token: token, p_payload: payload }), "mfl-api-sync/ingest", 30_000)
  if (error || !data || typeof data !== "object") {
    console.log(`[${PIPELINE}] ingest failed:`, error?.message ?? "no data")
    return json({ ok: false, error: "write_failed" }, 503)
  }
  const res = data as { ok?: boolean; error?: string; listings?: number; players?: number }
  if (res.ok !== true) {
    return json({ ok: false, error: res.error ?? "refused" }, TOKEN_ERRORS.has(String(res.error)) ? 401 : 400)
  }

  if (action === "targets") {
    const t = await boundedRead(db.rpc("mfl_api_sync_targets", { p_limit: TARGETS_PER_RUN }), "mfl-api-sync/targets", 20_000)
    if (t.error || !Array.isArray(t.data)) return json({ ok: false, error: "targets_unavailable" }, 503)
    const ids = (t.data as unknown[]).map((r) => Number(typeof r === "object" && r !== null ? Object.values(r)[0] : r)).filter((n) => Number.isSafeInteger(n) && n > 0)
    return json({ ok: true, targets: ids })
  }

  if (finish) {
    // One pipeline_runs row per reader run, from what the run row SAYS landed (not this call's counts).
    const run = await loggedBoundedRead(
      db.from("mfl_api_sync_runs").select("listings_complete,listings_seen,players_seen,note,started_at").not("finished_at", "is", null).order("finished_at", { ascending: false }).limit(1).maybeSingle(),
      "mfl-api-sync/run",
    )
    const r = (run.data ?? null) as { listings_complete: boolean; listings_seen: number; players_seen: number; note: string | null; started_at: string } | null
    try {
      await db.rpc("log_pipeline_run", {
        p_pipeline: PIPELINE,
        p_started_at: r?.started_at ?? startedAt,
        p_rows_found: r ? r.listings_seen + r.players_seen : null,
        p_rows_written: r ? r.listings_seen + r.players_seen : null,
        p_rows_skipped: 0,
        // ok = the listings census completed. A run that read ages but stopped the walk early is not ok.
        p_ok: r ? r.listings_complete : false,
        p_error: r ? (r.listings_complete ? null : `listings walk incomplete: ${r.note ?? "no note"}`.slice(0, 300)) : "run row unreadable",
        p_collection_slug: "mfl",
        p_cursor_before: null,
        p_cursor_after: null,
        p_extra: r ? { listings_seen: r.listings_seen, players_seen: r.players_seen, listings_complete: r.listings_complete, note: r.note } : {},
      })
    } catch (e) {
      console.log(`[${PIPELINE}] log_pipeline_run err:`, e instanceof Error ? e.message : String(e))
    }
  }
  return json({ ok: true, listings: res.listings ?? 0, players: res.players ?? 0 })
}
