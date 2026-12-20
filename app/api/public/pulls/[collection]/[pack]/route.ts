// app/api/public/pulls/[collection]/[pack]/route.ts
//
// PUBLIC — one opened pack and every pull in it, ranked against every other opened pack of its
// drop. Backs the share card /api/og/pulls/<collection>/<pack>. Opened packs only: a sealed pack
// has no row in the opens tables, so this answers 404 for it and never reveals its contents.
// A failed read is a 503, never a 404 — "this pack was never opened" would be a false claim.

import { NextRequest, NextResponse } from "next/server"
import { supabaseAdmin as supabase } from "@/lib/supabase"
import { toDbSlug } from "@/lib/collections"
import { boardUnavailable } from "@/lib/insights/board-error"
import { fetchPackRip } from "@/lib/insights/pulls-board"

export async function GET(_req: NextRequest, ctx: { params: Promise<{ collection: string; pack: string }> }) {
  const { collection, pack } = await ctx.params
  const dbSlug = toDbSlug(collection)
  if (!dbSlug) return NextResponse.json({ error: "unknown collection" }, { status: 404 })
  try {
    const { rip } = await fetchPackRip(supabase, dbSlug, pack)
    if (!rip) return NextResponse.json({ error: "no opened pack with that id" }, { status: 404 })
    const res = NextResponse.json({ rip })
    res.headers.set("Cache-Control", "public, s-maxage=600, stale-while-revalidate=3600")
    return res
  } catch (e) {
    return boardUnavailable(e, "pulls/rip")
  }
}
