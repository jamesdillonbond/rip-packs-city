// app/api/topshot/challenges/route.ts
//
// Active Top Shot Set Challenge board — "which live challenges are worth completing right
// now?". Reads get_active_challenges, which computes cost PER SLOT (each Challenge Builder
// slot = lock one moment of a specific player in the set): the cheapest eligible moment per
// slot (badge_editions.low_ask floor + FMV), minus the wallet's wmc ownership, plus reward
// valuation (reward-pack gross_ev from pack_ev_latest, or reward-moment FMV) — so each
// challenge carries costToComplete, rewardValue, and netEv (airdrop-adjusted: reward × expected packs per completer − cost), the "should I do
// this?" signal nbatopshot.com's own challenge page and third-party trackers don't compute.
//
// Challenge definitions come from the searchChallenges ingest (cron ingest-topshot-challenges,
// slot model) or operator seeds (POST /api/admin/challenges/upsert). Ranked by netEv desc,
// then soonest deadline.
//
// GET /api/topshot/challenges[?wallet=0x…|username]   (wallet optional → progress/cost is
//                                             wallet-agnostic when omitted)

import { NextRequest, NextResponse } from "next/server"
import { supabaseAdmin } from "@/lib/supabase"
import { apiErrorResponse } from "@/lib/api-error"
import { boundedRead } from "@/lib/api/bounded-read"
import { resolveChallengeWallet, walletProblem } from "@/lib/challenges/challenge-wallet"

export const dynamic = "force-dynamic"

export async function GET(req: NextRequest) {
  const { searchParams } = new URL(req.url)
  // 2026-12-24: a Top Shot username works too (the page has one box for both).
  const asked = await resolveChallengeWallet(supabaseAdmin as any, searchParams.get("wallet"))
  const problem = walletProblem(asked)
  if (problem) return NextResponse.json({ error: problem.error, code: problem.code }, { status: problem.status })
  const wallet = asked.kind === "wallet" ? asked.wallet : ""

  try {
    const { data, error } = await boundedRead((supabaseAdmin as any).rpc("get_active_challenges", {
      p_wallet: wallet || null,
    }), "api/topshot/challenges/get_active_challenges")
    if (error) {
      return apiErrorResponse(error, "api/topshot/challenges")
    }
    // `readWallet`: the address a username resolved to, so the board can say when that wallet is only part-read.
    return NextResponse.json({ ...(data ?? { challenges: [], activeCount: 0 }), ...(wallet ? { readWallet: wallet } : {}) }, { status: 200 })
  } catch (e) {
    return apiErrorResponse(e, "topshot/challenges", "Challenges aren't available right now.")
  }
}
