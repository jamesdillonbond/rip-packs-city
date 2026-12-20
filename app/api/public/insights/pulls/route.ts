// app/api/public/insights/pulls/route.ts
//
// PUBLIC INSIGHTS — Pulls. The last 7 days of opened packs on Top Shot, All Day, Pinnacle and
// Golazos: the latest standout rips, the biggest, and the best-ranked of the last 24 hours, each
// scored against every other opened pack of its drop. Backs /insights/pulls. Under /api/public/*
// so proxy.ts lets anon through.
//
// Reads ONE precomputed row (public.public_pulls_board, rewritten every 20 min by pg_cron
// rpc-public-pulls-board) through the service role, via lib/insights/pulls-fetch.ts — the same
// fetcher the server page uses. A failed read or a missing snapshot is a 503 (boardUnavailable),
// never an empty board: "nobody pulled anything" is a market claim.

import { NextRequest, NextResponse } from "next/server"
import { supabaseAdmin as supabase } from "@/lib/supabase"
import { boardUnavailable } from "@/lib/insights/board-error"
import { fetchPullsBoard } from "@/lib/insights/pulls-fetch"

export async function GET(_req: NextRequest) {
  const startedAt = Date.now()
  try {
    const board = await fetchPullsBoard(supabase)
    const res = NextResponse.json({
      meta: {
        fetched_at: new Date().toISOString(),
        computed_at: board.computed_at,
        source: "public_pulls_board",
        elapsed_ms: Date.now() - startedAt,
      },
      ...board,
    })
    res.headers.set("Cache-Control", "public, s-maxage=300, stale-while-revalidate=900")
    return res
  } catch (e) {
    return boardUnavailable(e, "insights/pulls")
  }
}
