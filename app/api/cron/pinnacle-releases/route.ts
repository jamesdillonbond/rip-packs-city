import { NextRequest, NextResponse, after } from "next/server"
import { supabaseAdmin } from "@/lib/supabase"
import { bearerMatches } from "@/lib/auth/bearer-secret"
import { writeInvocationHeartbeat } from "@/lib/pipeline/heartbeat"
import { logTerminalRun } from "@/lib/pipeline/terminal-run"
import { parsePinnacleReleases, PINNACLE_RELEASES_URL, type PinnacleRelease } from "@/lib/pinnacle/releases-page"
import { errorKeepingCode } from "@/lib/error-keeping-code"

// Disney Pinnacle's official release book → pinnacle_releases / pinnacle_release_capsule_odds /
// pinnacle_release_purchase_counts (2026-12-06, migration 20261206182532).
//
// WHY. disneypinnacle.com/releases embeds every recent release as data: price, purchase window, units
// sold, the PackNFT distributions it sells and — for a mystery-capsule release — the issuer's odds for
// every pin a capsule can reveal. That is the only source of Pinnacle odds there is, and the only
// machine-readable source of a capsule sale's price and close (lib/pinnacle/releases-page.ts).
//
// HOW. One page read, parsed, handed whole to ingest_pinnacle_releases(jsonb), which writes it in one
// transaction (odds written first; a release's delisted odds rows removed only when the read carried
// that release's odds). The page lists the last ~20 releases; older ones stay in the table.
//
// HONESTY. A failed fetch, a page without the release book, or a release whose odds could not all be
// read fails the run and writes NOTHING (the parser throws) — the tables keep the last good read, and
// pinnacle_releases.last_seen_at shows how old that is. `ok` is derived from the write having landed;
// rows_written is what the function reports it wrote.
//
// Auth: `Bearer $CRON_SECRET` (Vercel cron) or `Bearer $INGEST_SECRET_TOKEN`.
// 202 + after(): heartbeat FIRST, terminal row LAST.

export const dynamic = "force-dynamic"
export const maxDuration = 60

const PIPELINE_NAME = "pinnacle-releases"
const FETCH_TIMEOUT_MS = 20_000

function authorized(request: NextRequest): boolean {
  // Constant-time, fail-closed on an unset secret.
  return bearerMatches(request.headers.get("authorization"), "CRON_SECRET", "INGEST_SECRET_TOKEN")
}

async function readReleases(): Promise<PinnacleRelease[]> {
  const res = await fetch(PINNACLE_RELEASES_URL, {
    headers: { "User-Agent": "Mozilla/5.0 (compatible; rip-packs-city/pinnacle-releases)" },
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    cache: "no-store",
  })
  if (!res.ok) throw new Error(`releases page HTTP ${res.status}`)
  return parsePinnacleReleases(await res.text())
}

async function run(request: NextRequest) {
  if (!authorized(request)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  }

  const startedMs = Date.now()

  after(async () => {
    await writeInvocationHeartbeat({ pipeline: PIPELINE_NAME, startedAtMs: startedMs })

    let ok = false
    let errMsg: string | null = null
    let releases: PinnacleRelease[] | null = null
    let written: { releases: number; odds_rows: number; odds_removed: number; purchase_counts: number } | null = null

    try {
      releases = await readReleases()
    } catch (e) {
      errMsg = `read: ${e instanceof Error ? e.message : String(e)}`
    }

    if (releases) {
      try {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const { data, error } = await (supabaseAdmin as any).rpc("ingest_pinnacle_releases", { p_releases: releases })
        if (error) throw errorKeepingCode(error)
        const n = (k: string) => Number((data as Record<string, unknown> | null)?.[k])
        if (!data || !Number.isFinite(n("releases")) || !Number.isFinite(n("odds_rows"))) {
          throw new Error(`unexpected result ${JSON.stringify(data)}`)
        }
        written = { releases: n("releases"), odds_rows: n("odds_rows"), odds_removed: n("odds_removed"), purchase_counts: n("purchase_counts") }
        // The write landed only if every release offered was written.
        ok = written.releases === releases.length
        if (!ok) errMsg = `wrote ${written.releases} of ${releases.length} releases`
      } catch (e) {
        errMsg = `write: ${e instanceof Error ? e.message : String(e)}`
      }
    }

    await logTerminalRun({
      pipeline: PIPELINE_NAME,
      startedAt: startedMs,
      ok,
      error: errMsg,
      rowsFound: releases ? releases.length : null,
      rowsWritten: written ? written.releases : null,
      rowsSkipped: null,
      collectionSlug: "disney-pinnacle",
      extra: {
        releases_read: releases ? releases.length : null,
        capsule_releases: releases ? releases.filter((r) => r.capsuleEditions.length > 0).length : null,
        odds_read: releases ? releases.reduce((s, r) => s + r.capsuleEditions.length, 0) : null,
        on_sale: releases ? releases.filter((r) => r.isPurchasable === true).map((r) => r.title) : null,
        written,
        duration_ms: Date.now() - startedMs,
      },
    })
  })

  return NextResponse.json({ ok: true, accepted: true, pipeline: PIPELINE_NAME }, { status: 202 })
}

export async function POST(request: NextRequest) {
  return run(request)
}

export async function GET(request: NextRequest) {
  return run(request)
}
