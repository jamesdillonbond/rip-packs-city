// app/api/physical/search/route.ts
//
// GET ?q=<words>&game=<one of SCAN_GAMES> → { ok, cards } — name search over the TCGCSV card
// catalogue (2026-12-24). Every word must appear in the card's name, set, number or set code. Same preview switch as the
// scanner. A failed read is an error status; an empty list means a clean read with no match.

import { NextRequest, NextResponse } from "next/server"
import { supabaseAdmin } from "@/lib/supabase"
import { apiErrorResponse } from "@/lib/api-error"
import { boundedRead } from "@/lib/api/bounded-read"
import { bumpAnonRates } from "@/lib/abuse/anon-rate"
import { NO_STORE, physicalBad, physicalGate } from "@/lib/physical/api-gate"
import { SCAN_GAMES } from "@/lib/physical/card-scan"
import { rankCards, SEARCH_POOL, SEARCH_SHOWN, searchWords, wordFilter } from "@/lib/physical/card-search"

export const dynamic = "force-dynamic"

export async function GET(req: NextRequest) {
  const g = await physicalGate()
  if (g instanceof Response) return g
  const q = (req.nextUrl.searchParams.get("q") ?? "").slice(0, 80).trim()
  const words = searchWords(q)
  if (words.join("").length < 2) return physicalBad("Type at least two letters of the card's name.")
  const gameRaw = req.nextUrl.searchParams.get("game")
  const game = gameRaw && (SCAN_GAMES as readonly string[]).includes(gameRaw) ? gameRaw : null

  const verdict = await bumpAnonRates([{ bucket: "physical_search_user", key: g.id, limit: 600, windowSecs: 3600 }])
  if (!verdict.allowed) return physicalBad(verdict.failed ? "Card search is unavailable right now." : "Too many searches. Try again in a little while.", verdict.failed ? 503 : 429)

  let read = supabaseAdmin
    .from("tcg_singles")
    .select("id, game, group_name, set_code, name, card_number, rarity, image_url, tcgplayer_url, tcg_single_prices(sub_type, market_usd, priced_on)")
  // No game picked = every game but Japanese Pokémon, whose cards carry the same English names (2026-12-26).
  read = game ? read.eq("game", game) : read.neq("game", "pokemon_jp")
  for (const w of words) read = read.or(wordFilter(w))
  const { data, error } = await boundedRead(read.order("id", { ascending: true }).limit(SEARCH_POOL), "api/physical/search")
  if (error) return apiErrorResponse(error, "api/physical/search", "Card search failed. Try again.")
  if (!Array.isArray(data)) return apiErrorResponse(new Error("card search returned no rows array"), "api/physical/search", "Card search failed. Try again.")
  // A pool that came back full was cut before ranking, so its best card may be missing: ask for another word.
  const cut = data.length >= SEARCH_POOL
  const cards = rankCards(data, words.join(" "))
  return NextResponse.json({ ok: true, cards: cards.slice(0, SEARCH_SHOWN), more: cut || cards.length > SEARCH_SHOWN, too_many: cut }, { headers: NO_STORE })
}
