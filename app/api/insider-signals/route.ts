// app/api/insider-signals/route.ts
//
// Returns non-expired topshot_insider_alerts. Two modes:
//   • GET ?collection=<id or DB slug>&limit=N — collection-scoped via SECDEF
//     get_insider_signals_top_n RPC. Used by /[collection]/overview's
//     InsiderSignalsPanel. 400 for a collection no detector reads.
//   • GET (no params) — legacy ungated read of the alert pool for the
//     dashboard surface (components/InsiderSignals.tsx). Limited to 50,
//     order: severity DESC, generated_at DESC, expires_at gate.
//
// Auth: the COLLECTION-SCOPED mode is public (it backs the anon-reachable
// /[collection]/overview InsiderSignalsPanel — collection-level market
// intelligence via the SECDEF RPC, no user data; proxy.ts allow-lists the GET).
// The legacy no-param pool read stays session-gated.

import { NextRequest, NextResponse } from "next/server"
import { supabaseAdmin } from "@/lib/supabase"
import { getCurrentUser } from "@/lib/auth/supabase-server"
import { apiErrorResponse } from "@/lib/api-error"
import { boundedRead } from "@/lib/api/bounded-read"
import { oneRowPerSweep } from "@/lib/insider/one-row-per-sweep"
import { INSIDER_DETECTOR_DB_SLUGS, insiderDetectorDbSlug } from "@/lib/insider/detector-collections"

export const dynamic = "force-dynamic"

// The RPC's own ceiling. The whole pool is read, because a repeat of a sweep is dropped after the read: asking for
// `limit` rows would leave the panel short whenever some of them are the same burst.
const POOL = 50

export async function GET(req: NextRequest) {
  const url = new URL(req.url)
  const collection = url.searchParams.get("collection")
  const limitRaw = parseInt(url.searchParams.get("limit") ?? "8", 10)
  const limit = Math.max(1, Math.min(Number.isFinite(limitRaw) ? limitRaw : 8, 50))

  if (collection) {
    // Public, collection-scoped market intelligence — no session required.
    // Only the collections the detectors READ can be answered (lib/insider/detector-collections.ts).
    // Before 2026-12-04 any string — "candy-mlb", a made-up slug — was passed to the RPC and came
    // back `{ ok: true, alerts: [] }`: "no signals" about a market no detector had looked at.
    // Refused without naming the subject, so the body cannot be read as an answer about it.
    const dbSlug = insiderDetectorDbSlug(collection)
    if (!dbSlug) {
      return NextResponse.json(
        {
          error: "unsupported_collection",
          message: "Insider signals are not computed for this collection.",
          supported: INSIDER_DETECTOR_DB_SLUGS,
        },
        { status: 400 },
      )
    }
    const { data, error } = await boundedRead((supabaseAdmin as any).rpc(
      "get_insider_signals_top_n",
      { p_collection_slug: dbSlug, p_limit: POOL }
    ), "api/insider-signals/get_insider_signals_top_n")
    if (error) {
      return apiErrorResponse(error, "api/insider-signals")
    }
    return NextResponse.json({ ok: true, alerts: oneRowPerSweep((data ?? []) as any[]).slice(0, limit), collection: dbSlug })
  }

  // Legacy no-param pool read — preserved for components/InsiderSignals.tsx
  // callers; stays session-gated (not anon-reachable surface).
  const user = await getCurrentUser()
  if (!user) {
    return NextResponse.json({ error: "Authentication required" }, { status: 401 })
  }
  const nowIso = new Date().toISOString()
  const { data, error } = await boundedRead((supabaseAdmin as any)
    .from("topshot_insider_alerts")
    .select("id, alert_type, title, summary, evidence_jsonb, severity, generated_at, expires_at")
    .or(`expires_at.is.null,expires_at.gt.${nowIso}`)
    .order("severity", { ascending: false })
    .order("generated_at", { ascending: false })
    .limit(50), "api/insider-signals/topshot_insider_alerts")

  if (error) {
    return apiErrorResponse(error, "api/insider-signals")
  }

  return NextResponse.json({ ok: true, alerts: oneRowPerSweep((data ?? []) as any[]) })
}
