// app/api/entity/pinnacle-character-checklist/route.ts
//
// Disney Pinnacle CHARACTER checklist (2026-11-23, Pinnacle roadmap pass): every pin of one character,
// owned vs missing for a Flow wallet, and the cost to complete split by price source. Backs
// components/pinnacle/PinnacleCharacterChecklist.tsx on /disney-pinnacle/character/<slug>.
//
//   GET /api/entity/pinnacle-character-checklist?character=<name>&wallet=<0x… optional>
//   …&kind=franchise → the same checklist for a FRANCHISE (franchises trait, ™ stripped; 20261123214500).
//   …&kind=set → every pin of one SET, by its full name "<Studio> • <Set>" (20261206195957): the set
//   page's checklist and its per-finish "one of every design" tracker.
//   An unknown kind is a 400, never the character checklist under another subject.
//
// Why not /api/entity/team-checklist?entity=player: get_player_checklist reads the shared `editions`
// table and returns [] for Pinnacle by design — a pin is a pinnacle_catalog row (render_id), and a
// character is the `characters` trait (CLAUDE.md "Disney Pinnacle grain").
//
// Anon-visible GET (proxy.ts opens GET /api/entity/*); the RPC itself is service-role only.
// Three states: 404 = no pins for that character · 400 = bad input · error = apiErrorResponse,
// never an empty checklist.

import { NextResponse } from "next/server"
import { supabaseAdmin } from "@/lib/supabase"
import { apiErrorResponse } from "@/lib/api-error"
import { boundedRead } from "@/lib/api/bounded-read"
import { readCollectionScanState } from "@/lib/insights/squeeze-check"
import { parseChecklistWallet } from "@/lib/entity/checklist-wallet"

const PINNACLE_ID = "7dd9dd11-e8b6-45c4-ac99-71331f959714"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

export async function GET(req: Request) {
  const url = new URL(req.url)
  const character = (url.searchParams.get("character") ?? "").trim()
  const kindParam = url.searchParams.get("kind")
  const kind = kindParam == null || kindParam === "" ? "character" : kindParam
  if (kind !== "character" && kind !== "franchise" && kind !== "set") {
    return NextResponse.json({ error: "unknown kind" }, { status: 400 })
  }
  if (!character || character.length > 160) {
    return NextResponse.json({ error: "missing or invalid character" }, { status: 400 })
  }
  // Disney Pinnacle is a Flow collection: a 0x Dapper address, lowercased (lib/entity/checklist-wallet.ts).
  const rawWallet = url.searchParams.get("wallet")
  const parsed = parseChecklistWallet(rawWallet, "flow")
  if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400 })
  if (rawWallet && rawWallet.trim() && parsed.wallet === null) {
    return NextResponse.json({ error: "Enter a Dapper wallet address (0x followed by 16 characters)." }, { status: 400 })
  }

  const supa = supabaseAdmin as unknown as {
    rpc: (fn: string, args: Record<string, unknown>) => Promise<{ data: unknown; error: { message: string } | null }>
  }
  const { data, error } = await boundedRead(
    supa.rpc("get_pinnacle_checklist", { p_kind: kind, p_name: character, p_wallet: parsed.wallet }),
    "api/entity/pinnacle-character-checklist",
  )
  if (error) return apiErrorResponse(error, "api/entity/pinnacle-character-checklist")
  if (data == null) return NextResponse.json({ error: `no pins for this ${kind}` }, { status: 404 })
  // None stored: never read, or read and holding none? Only the first is worth starting a read for.
  const unread = parsed.wallet !== null && (data as { wallet_cached?: unknown }).wallet_cached === false
  const index_state = unread ? (await readCollectionScanState(supabaseAdmin, parsed.wallet as string, PINNACLE_ID, "api/entity/pinnacle-character-checklist")).index_state : undefined
  return NextResponse.json(unread ? { ...(data as object), index_state } : data, {
    headers: { "Cache-Control": parsed.wallet ? "private, no-store" : "public, s-maxage=300, stale-while-revalidate=600" },
  })
}
