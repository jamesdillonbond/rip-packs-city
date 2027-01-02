// app/api/public/insights/trade-in-or-sell/route.ts
//
// PUBLIC INSIGHTS — Trade In or Sell? For each NBA Top Shot edition a wallet holds: what Top Shot's two trade-in
// programs count one Moment at (Top Shot This: Top Shot's own average sale price; trade-in auctions: Top Shot's
// official bid value when the edition is eligible in an auction open now, else RPC's estimate) beside what
// selling it now keeps (lowest ask minus Top Shot's seller fee), and which is larger. Shared read and the full
// rationale: lib/insights/trade-in-or-sell.ts.
//
// Lives under /api/public/* so proxy.ts lets it through with no auth.
//
// Query params:
//   wallet=<0x… | Top Shot username>   required. A username is resolved through the layered cache-aware resolver
//                                      (lib/chains/flow/topshot-username-resolve.ts), the one wallet search uses.
//
// Answers:
//   400 bad_request         no wallet, or neither an address nor a username shape
//   404 username_not_found  Top Shot confirmed no such username (an answer about what was typed)
//   503                     any failed read (the resolver, the wallet read) — never an empty wallet
//   200 { meta, rows }      meta.moments = 0 means RPC has indexed no Top Shot Moments for the wallet (NOT
//                           "holds nothing"); the page then queues it for indexing.
//
// CACHE: no-store (it is one collector's own holdings).

import { NextRequest, NextResponse } from "next/server"
import { supabaseAdmin as supabase } from "@/lib/supabase"
import { boundedRead } from "@/lib/api/bounded-read"
import { boardUnavailable } from "@/lib/insights/board-error"
import { normalizeFlowAddress } from "@/lib/address"
import { readCollectionScanState } from "@/lib/insights/squeeze-check"
import { resolveTopShotUsernameCacheAware, type ResolveOutcome } from "@/lib/chains/flow/topshot-username-resolve"
import {
  fetchTradeInOrSell,
  scoreAndSort,
  TOPSHOT_SELLER_FEE_PCT,
  TRADE_IN_OR_SELL_LIMIT,
  type TradeInOrSell,
} from "@/lib/insights/trade-in-or-sell"

const TOPSHOT_ID = "95f28a17-224a-4025-96ad-adf8a4c63bfd"
const USERNAME = /^@?[A-Za-z0-9_.-]{2,40}$/

/** A failed username lookup in the shape lib/api-error.ts classifies as a retryable upstream outage (503). */
function lookupFailed(cause: unknown): Error {
  const detail = cause instanceof Error ? cause.message : String(cause)
  return new Error(`Top Shot username lookup failed with 503 (${detail})`)
}

export async function GET(req: NextRequest) {
  const startedAt = Date.now()
  const raw = (new URL(req.url).searchParams.get("wallet") ?? "").trim()
  if (!raw) return NextResponse.json({ error: "wallet is required (a Flow 0x address or a Top Shot username)", code: "bad_request" }, { status: 400 })

  let wallet = normalizeFlowAddress(raw)
  let username: string | null = null
  if (!wallet) {
    if (!USERNAME.test(raw)) {
      return NextResponse.json({ error: "wallet must be a Flow 0x address or a Top Shot username", code: "bad_request" }, { status: 400 })
    }
    let outcome: ResolveOutcome
    let timer: ReturnType<typeof setTimeout> | undefined
    try {
      // boundedRead's timeout answers a supabase-shaped { data, error }, which is not this resolver's shape: a
      // rejection here keeps a slow lookup a failed read, never a "not found".
      outcome = await Promise.race([
        resolveTopShotUsernameCacheAware(supabase, raw),
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => reject(new Error("Top Shot username lookup failed with 504 (no answer in 8000ms)")), 8000)
        }),
      ])
    } catch (e) {
      // Classified as an upstream outage (503, retryable): the lookup reads Top Shot, and failing it says nothing
      // about the username.
      return boardUnavailable(lookupFailed(e), "insights/trade-in-or-sell username")
    } finally {
      if (timer) clearTimeout(timer)
    }
    if (!outcome.found) {
      // Only Top Shot's own "no such user" is an answer about what was typed; every other miss is us failing to look.
      if (outcome.reason === "username_not_found_on_topshot") {
        return NextResponse.json({ error: "No Top Shot user has that username", code: "username_not_found" }, { status: 404 })
      }
      return boardUnavailable(lookupFailed(outcome.reason), "insights/trade-in-or-sell username")
    }
    wallet = normalizeFlowAddress(outcome.walletAddress)
    username = outcome.username
    if (!wallet) return boardUnavailable(new Error("resolver returned a non-Flow address"), "insights/trade-in-or-sell username")
  }

  let result
  try {
    result = await boundedRead(fetchTradeInOrSell(supabase as never, wallet), "insights/trade-in-or-sell", 9000)
  } catch (e) {
    return boardUnavailable(e, "insights/trade-in-or-sell")
  }
  if (result.error || !result.data) return boardUnavailable(result.error, "insights/trade-in-or-sell")
  const w = result.data as TradeInOrSell
  // Without Top Shot's fee on record there is no honest sale figure: fail the read rather than publish one.
  if (TOPSHOT_SELLER_FEE_PCT == null) return boardUnavailable(new Error("Top Shot seller fee not on record"), "insights/trade-in-or-sell")
  const rows = scoreAndSort(w.rows)
  // None stored: never read, or read and holding none? Only the first is worth starting a read for.
  const index_state = w.moments > 0 ? "indexed" : (await readCollectionScanState(supabase, w.wallet, TOPSHOT_ID, "insights/trade-in-or-sell")).index_state

  const elapsedMs = Date.now() - startedAt
  console.log(`[public/insights/trade-in-or-sell] editions=${w.editions} compared=${w.editions_compared} returned=${rows.length} elapsedMs=${elapsedMs}`)

  const res = NextResponse.json({
    meta: {
      fetched_at: new Date().toISOString(),
      source: "get_topshot_trade_in_or_sell",
      wallet: w.wallet,
      username,
      moments: w.moments,
      index_state,
      editions: w.editions,
      editions_compared: w.editions_compared,
      editions_no_ask: w.editions_no_ask,
      editions_no_value: w.editions_no_value,
      shown: rows.length,
      trade_in_wins: rows.filter((r) => r.verdict === "trade_in").length,
      seller_fee_pct: TOPSHOT_SELLER_FEE_PCT,
      oldest_bid_at: w.oldest_bid_at,
      limit: TRADE_IN_OR_SELL_LIMIT,
      elapsed_ms: elapsedMs,
    },
    rows,
  })
  res.headers.set("Cache-Control", "no-store")
  return res
}
