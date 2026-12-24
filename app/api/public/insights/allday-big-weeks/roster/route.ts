// app/api/public/insights/allday-big-weeks/roster/route.ts
//
// PUBLIC INSIGHTS — "Your players" on NFL All Day Big Weeks: which NFL players a wallet holds All Day Moments of, keyed by
// ESPN id, so the board can mark and filter the week's lines. Backed by get_allday_wallet_nfl_roster (service role only).
//
// Query params:
//   wallet=<0x… | Dapper username>   required. A username goes through the layered cache-aware resolver
//                                    (lib/chains/flow/topshot-username-resolve.ts), the one wallet search uses: a Dapper
//                                    account has one username and one wallet across Top Shot and All Day.
//
// Answers:
//   400 bad_request         no wallet, or neither an address nor a username shape
//   404 username_not_found  the lookup confirmed no such username (an answer about what was typed)
//   503                     any failed read (the lookup, the wallet read) — never an empty roster
//   200 { roster, index_state }  index_state: "indexed" | "empty" | "not_indexed" | "unknown" — so a wallet RPC has never
//                           scanned is never told it holds nothing
//
// CACHE: no-store (it is one collector's own holdings).

import { NextRequest, NextResponse } from "next/server"
import { supabaseAdmin as supabase } from "@/lib/supabase"
import { boundedRead } from "@/lib/api/bounded-read"
import { boardUnavailable } from "@/lib/insights/board-error"
import { normalizeFlowAddress } from "@/lib/address"
import { resolveTopShotUsernameCacheAware, type ResolveOutcome } from "@/lib/chains/flow/topshot-username-resolve"
import { readCollectionScanState } from "@/lib/insights/squeeze-check"
import { parseWeekRoster } from "@/lib/insights/nfl-weeks-board"

// A 60,000-Moment wallet read cold took 13 s and the slowest first read 19 s (12-24); most answer in well under one. The
// limit holds the username lookup (8 s) and the roster read (25 s) together.
export const maxDuration = 45

const USERNAME = /^@?[A-Za-z0-9_.-]{2,40}$/
const LABEL = "insights/allday-big-weeks/roster"
const ALLDAY_ID = "dee28451-5d62-409e-a1ad-a83f763ac070"

/** A failed username lookup in the shape lib/api-error.ts classifies as a retryable upstream outage (503). */
function lookupFailed(cause: unknown): Error {
  const detail = cause instanceof Error ? cause.message : String(cause)
  return new Error(`Username lookup failed with 503 (${detail})`)
}

export async function GET(req: NextRequest) {
  const raw = (new URL(req.url).searchParams.get("wallet") ?? "").trim()
  if (!raw) return NextResponse.json({ error: "wallet is required (a Flow 0x address or a Dapper username)", code: "bad_request" }, { status: 400 })

  let wallet = normalizeFlowAddress(raw)
  let username: string | null = null
  if (!wallet) {
    if (!USERNAME.test(raw)) {
      return NextResponse.json({ error: "wallet must be a Flow 0x address or a Dapper username", code: "bad_request" }, { status: 400 })
    }
    let outcome: ResolveOutcome
    let timer: ReturnType<typeof setTimeout> | undefined
    try {
      outcome = await Promise.race([
        resolveTopShotUsernameCacheAware(supabase, raw),
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => reject(new Error("no answer in 8000ms")), 8000)
        }),
      ])
    } catch (e) {
      return boardUnavailable(lookupFailed(e), `${LABEL} username`)
    } finally {
      if (timer) clearTimeout(timer)
    }
    if (!outcome.found) {
      // Only a confirmed "no such user" is an answer about what was typed; every other miss is us failing to look.
      if (outcome.reason === "username_not_found_on_topshot") {
        return NextResponse.json({ error: "No Dapper user has that username", code: "username_not_found" }, { status: 404 })
      }
      return boardUnavailable(lookupFailed(outcome.reason), `${LABEL} username`)
    }
    wallet = normalizeFlowAddress(outcome.walletAddress)
    username = outcome.username
    if (!wallet) return boardUnavailable(new Error("resolver returned a non-Flow address"), `${LABEL} username`)
  }

  const { data, error } = await boundedRead(supabase.rpc("get_allday_wallet_nfl_roster", { p_wallet: wallet }), LABEL, 25000)
  if (error) return boardUnavailable(error, LABEL)
  const roster = parseWeekRoster(data)
  if (!roster) return boardUnavailable(new Error("roster answered in an unknown shape"), LABEL)
  const scan = roster.moments > 0 ? { index_state: "indexed" as const, last_scanned_at: null } : await readCollectionScanState(supabase, wallet, ALLDAY_ID, LABEL)

  const res = NextResponse.json({ meta: { fetched_at: new Date().toISOString(), username }, index_state: scan.index_state, last_scanned_at: scan.last_scanned_at, roster })
  res.headers.set("Cache-Control", "no-store")
  return res
}
