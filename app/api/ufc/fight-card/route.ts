// app/api/ufc/fight-card/route.ts
//
// GET → the UFC Strike fight card (2026-12-11): the next UFC card, or one that started in the last 30 hours,
// with every fighter's UFC Strike Moment count and cheapest live Aptos ask. lib/ufc-fight-card.ts holds the
// shape and the three states; public.get_ufc_fight_card() (migration 20261212003000) does the join.
//
//   200 { card: {...} }   a card
//   200 { card: null }    ESPN lists no card in the window (a quiet week, not an error)
//   5xx                   the read failed or came back malformed — never rendered as "no fights"
//
// Anon-public (listed in proxy.ts's public reads): /ufc/overview is anon-public. GET-only, no session, no
// wallet or owner data — public fight data, catalogue counts and public listing prices.

import { NextResponse } from "next/server"
import { supabaseAdmin } from "@/lib/supabase"
import { apiErrorResponse } from "@/lib/api-error"
import { boundedRead } from "@/lib/api/bounded-read"
import { parseUfcFightCard } from "@/lib/ufc-fight-card"

export const dynamic = "force-dynamic"
export const maxDuration = 30

export async function GET() {
  try {
    const { data, error } = await boundedRead(supabaseAdmin.rpc("get_ufc_fight_card"), "api/ufc/fight-card/get_ufc_fight_card")
    if (error) return apiErrorResponse(error, "api/ufc/fight-card", "Couldn't load this week's UFC card.")
    const parsed = parseUfcFightCard(data)
    if (!parsed.ok) return apiErrorResponse(new Error("malformed fight card"), "api/ufc/fight-card", "Couldn't load this week's UFC card.")
    // The wire format is the RPC's own (snake_case) shape, validated here and parsed again by the panel with
    // the same parseUfcFightCard: one parser, so the two ends cannot disagree about the shape.
    // served_at: the clock the panel measures "read Nh ago" against (a CDN-cached copy carries its own time).
    return NextResponse.json({ card: parsed.card ? data : null, served_at: new Date().toISOString() }, { headers: { "Cache-Control": "public, s-maxage=600, stale-while-revalidate=300" } })
  } catch (err) {
    return apiErrorResponse(err, "api/ufc/fight-card", "Couldn't load this week's UFC card.")
  }
}
