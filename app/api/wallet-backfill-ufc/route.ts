// app/api/wallet-backfill-ufc/route.ts
//
// UFC Strike wallet enricher. ID-only via NonFungibleToken
// CollectionPublic at /public/UFC_NFTCollection. UFC migrated to Aptos
// per the April 2026 session note in CLAUDE.md, so the on-chain Flow
// data is essentially frozen — this enricher captures whatever Flow-side
// holdings exist for invitees who collected UFC pre-migration.

import { NextRequest, NextResponse, after } from "next/server"
import { supabaseAdmin } from "@/lib/supabase"
import {
  runIdOnlyBackfill,
  resolveWalletInput,
  triggerUfcEnrichmentChain,
  CADENCE_UFC,
  UFC_COLLECTION_UUID,
} from "@/lib/chains/flow/wallet-backfill-helpers"
import { bearerMatches } from "@/lib/auth/bearer-secret"
import { fireUfcEnrichmentDrain } from "@/lib/chains/flow/ufc-drain-handoff"
import { writeInvocationHeartbeat } from "@/lib/pipeline/heartbeat"

export const dynamic = "force-dynamic"
// maxDuration must cover the WHOLE after() chain: runIdOnlyBackfill (the
// UFC Cadence ID-walk measures 83-93s in production) FOLLOWED BY
// triggerUfcEnrichmentChain (per-moment edition_key/serial/tier/set). At
// the old 60s cap the lambda was reclaimed mid/after the ID-walk, so
// enrichment never got CPU — leaving ~75% of UFC wallet_moments_cache rows
// with NULL edition_key (the seed-refresh path only; user-viewed wallets
// enriched synchronously via ufc-wallet-scan, hence the fully-null vs
// fully-enriched per-wallet split). UFC has no DB nft->edition mapping, so
// this on-chain enricher is the ONLY edition_key source. 300s covers the
// ~90s walk + the (single-page, since UFC wallets are tiny) enrichment with
// headroom; null wallets self-heal on their next 6h seed-refresh.
export const maxDuration = 300

const CONFIG = {
  slug: "ufc_strike",
  collectionUuid: UFC_COLLECTION_UUID,
  cadenceScript: CADENCE_UFC,
  pipelineName: "wallet-backfill-ufc",
} as const

export async function POST(req: NextRequest) {
  const authHeader = req.headers.get("authorization")
  const expectedToken = process.env.INGEST_SECRET_TOKEN
  if (!expectedToken || !bearerMatches(authHeader, "INGEST_SECRET_TOKEN")) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  }

  let body: { wallet?: string; skip_cached?: boolean; force?: boolean }
  try {
    body = await req.json()
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 })
  }

  const rawInput = body.wallet?.trim()
  if (!rawInput) {
    return NextResponse.json({ error: "wallet field required" }, { status: 400 })
  }
  const resolved = await resolveWalletInput(rawInput)
  if (!resolved.ok) {
    return NextResponse.json(
      { error: resolved.error, input: resolved.input, reason: resolved.reason },
      { status: 400 }
    )
  }
  const wallet = resolved.wallet
  // force=true (?force=true OR {force: true}) translates to skip_cached=false
  // so the ID-only upsert refreshes every wallet_moments_cache row. The
  // separate enrich-ufc-wallet edge function still drives per-moment
  // metadata (edition_key/player/set/tier) via triggerUfcEnrichmentChain
  // — it always runs, with or without force, and is the actual chain
  // enrichment for UFC.
  const forceParam = req.nextUrl.searchParams.get("force")
  const force = body.force === true || forceParam === "true" || forceParam === "1"
  const skipCached = force ? false : body.skip_cached !== false

  const startedMs = Date.now()
  let origin = "https://www.rippackscity.com"
  try {
    origin = new URL(req.url).origin
  } catch {
    /* keep the production host */
  }
  const startedAtIso = new Date(startedMs).toISOString()

  after(async () => {
    await writeInvocationHeartbeat({
      pipeline: CONFIG.pipelineName,
      startedAtMs: startedMs,
      collectionSlug: CONFIG.slug,
      extra: { wallet, skip_cached: skipCached },
    })
    const { rowsFound, scanned } = await runIdOnlyBackfill({
      config: CONFIG,
      startedAtIso,
      startedMs,
      wallet,
      skipCached,
      force,
    })
    // A failed walk must not record a scan: it would stamp the wallet freshly verified with 0 found
    // (BackfillRunResult.scanned, 2026-10-27).
    if (scanned) {
      try {
        await (supabaseAdmin as any).rpc("record_wallet_backfill_scan", {
          p_wallet: wallet,
          p_collection_slug: CONFIG.slug,
          p_found_count: rowsFound,
        })
      } catch (err) {
        console.warn(
          `[${CONFIG.pipelineName}] record_wallet_backfill_scan failed wallet=${wallet}: ${err instanceof Error ? err.message : String(err)}`
        )
      }
    }
    // Chain into the UFC chain-metadata enricher so wmc rows land with
    // edition_key / player_name / set_name / tier populated rather than
    // sitting NULL. enrich-ufc-wallet is paginated (100 NFTs per page)
    // so we drive it sequentially until done.
    let chainDone = false
    try {
      // Deadline inside maxDuration (300 s) with ~15 s for the log line and
      // teardown: the chain will not START a page it cannot finish.
      const result = await triggerUfcEnrichmentChain(wallet, { deadlineMs: startedMs + 285_000 })
      console.log(
        `[wallet-backfill-ufc] enrich chain wallet=${wallet} pages=${result.pagesFired} enriched=${result.totalEnriched} done=${result.done}`,
      )
      chainDone = result.done
    } catch (err) {
      console.warn(
        `[wallet-backfill-ufc] enrich chain failed wallet=${wallet}: ${err instanceof Error ? err.message : String(err)}`,
      )
    }
    // 2026-11-25: rows the chain did not reach used to wait for a "next run" that has had no
    // caller since 10-18. Hand them to the NULL-key drain now (lib/chains/flow/ufc-drain-handoff.ts).
    if (!chainDone) {
      const h = await fireUfcEnrichmentDrain(origin, process.env.INGEST_SECRET_TOKEN)
      const line = `[wallet-backfill-ufc] drain hand-off wallet=${wallet} fired=${h.fired} status=${h.status ?? "none"}${h.error ? ` error=${h.error}` : ""}`
      if (h.fired) console.log(line)
      else console.warn(line)
    }
  })

  return NextResponse.json(
    {
      accepted: true,
      collection: CONFIG.slug,
      wallet_address: wallet,
      input: rawInput,
      skip_cached: skipCached,
      force,
      started_at: startedAtIso,
    },
    { status: 202 }
  )
}
