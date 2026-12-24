// app/api/physical/scan-match/route.ts
//
// Card scanner (2026-12-22): the identity line read off a card — by on-device OCR or typed — to catalogue cards.
//   GET ?q=<text>&game=<pokemon|one_piece|lorcana|riftbound> → { ok, parsed, cards } | 400 | 404 (feature off) | 429 | 5xx
//
// OFF (404) unless PHYSICAL_SCAN=1. Only the parsed text reaches the server: the photo stays on the phone. The text is
// parsed here (lib/physical/card-scan.ts) and up to three candidates are matched with match_tcg_card. Anonymous use is
// capped per IP and site-wide through the durable counter (fails closed). Prices are TCGplayer market prices for the
// card in general (via TCGCSV), never a value for the person's copy.
//
// Three states, never two: a failed read is an error status (apiErrorResponse), "no card-like text" is 400 with
// copy, and a clean read with no catalogue match is ok:true with an empty list and the parsed candidates echoed back,
// so the page can say what it read and that the catalogue has nothing for it.

import { NextRequest, NextResponse } from "next/server"
import { supabaseAdmin } from "@/lib/supabase"
import { apiErrorResponse } from "@/lib/api-error"
import { boundedRead } from "@/lib/api/bounded-read"
import { withBoardBudget } from "@/lib/insights/board-page-fetch"
import { anonIpKey, bumpAnonRates } from "@/lib/abuse/anon-rate"
import { physicalScanAllowed, physicalScanEnabled } from "@/lib/physical/flags"
import { getCurrentUser } from "@/lib/auth/supabase-server"
import { confusableNumbers, parseCardText, SCAN_GAMES, type ScanCandidate, type ScanGame } from "@/lib/physical/card-scan"

export const dynamic = "force-dynamic"
const NO_STORE = { "Cache-Control": "no-store" }

export type ScanCard = {
  single_id: string
  game: string
  set_name: string
  set_code: string | null
  released_on: string | null
  name: string
  card_number: string | null
  rarity: string | null
  image_url: string | null
  tcgplayer_url: string | null
  market_usd: number | null
  priced_on: string | null
  set_match: boolean
  matched: ScanCandidate
  /** True when the card was found only by varying the read's set total (OCR look-alikes); the page asks for a check. */
  fuzzy: boolean
  /** The printings TCGplayer lists for the card, so the page can ask which one it is. null = that read failed. */
  printings: string[] | null
}

const num = (v: unknown): number | null => {
  const n = typeof v === "number" ? v : typeof v === "string" ? Number(v) : NaN
  return Number.isFinite(n) ? n : null
}

/** Fills printings in place. The match stands without them, so a failed read leaves null and the page does not ask. */
async function addPrintings(cards: ScanCard[]): Promise<void> {
  if (cards.length === 0) return
  const { data, error } = await boundedRead(
    supabaseAdmin.from("tcg_single_prices").select("single_id, sub_type").in("single_id", cards.map((c) => c.single_id)).limit(500),
    "api/physical/scan-match/printings",
    4_000,
  )
  if (error || !Array.isArray(data)) {
    console.error("[physical] scan printings read", (error as { message?: string } | null)?.message ?? "no rows array")
    return
  }
  const by = new Map<string, string[]>()
  for (const r of data as { single_id: string; sub_type: string }[]) by.set(r.single_id, [...(by.get(r.single_id) ?? []), r.sub_type])
  for (const c of cards) c.printings = (by.get(c.single_id) ?? []).sort()
}

export async function GET(req: NextRequest) {
  if (!physicalScanEnabled()) return NextResponse.json({ error: "Not found" }, { status: 404, headers: NO_STORE })
  // Same 404 as "off" for an account the switch does not cover (PHYSICAL_SCAN=users).
  const user = await getCurrentUser()
  if (!physicalScanAllowed(user?.id)) return NextResponse.json({ error: "Not found" }, { status: 404, headers: NO_STORE })

  const q = (req.nextUrl.searchParams.get("q") ?? "").slice(0, 300)
  const gameRaw = req.nextUrl.searchParams.get("game")
  const game = gameRaw && (SCAN_GAMES as readonly string[]).includes(gameRaw) ? (gameRaw as ScanGame) : null
  const parsed = parseCardText(q, game)
  if (parsed.length === 0) {
    return NextResponse.json(
      { error: "Couldn't find a card number in that. Try the line at the bottom of the card, like \"SSP EN 122/191\" or \"OP01-002\"." },
      { status: 400, headers: NO_STORE },
    )
  }

  const ip = anonIpKey(req.headers)
  const verdict = await bumpAnonRates([
    ...(ip ? [{ bucket: "physical_scan_ip", key: ip, limit: 120, windowSecs: 3600 }] : []),
    { bucket: "physical_scan_global", key: "*", limit: 5000, windowSecs: 3600 },
  ])
  if (!verdict.allowed) {
    return NextResponse.json(
      { error: verdict.failed ? "Card lookup is unavailable right now." : "Too many lookups. Try again in a little while." },
      { status: verdict.failed ? 503 : 429, headers: NO_STORE },
    )
  }

  const cards: ScanCard[] = []
  const seen = new Set<string>()
  for (const c of parsed.slice(0, 3)) {
    let res: { data: unknown; error: unknown }
    try {
      // Bounded: a slow match read answers as a failure inside 8 s instead of holding the request.
      res = await withBoardBudget(
        Promise.resolve(supabaseAdmin.rpc("match_tcg_card", { p_game: c.game, p_set_code: c.setCode, p_number: c.number, p_limit: 12 })) as Promise<{ data: unknown; error: unknown }>,
        "physical_scan_match",
        8_000,
        "physical/",
      )
    } catch (e) {
      return apiErrorResponse(e, "api/physical/scan-match", "Card lookup failed. Try again.")
    }
    const { data, error } = res
    if (error) return apiErrorResponse(error, "api/physical/scan-match", "Card lookup failed. Try again.")
    for (const r of (Array.isArray(data) ? data : []) as Record<string, unknown>[]) {
      const id = String(r.single_id ?? "")
      if (!id || seen.has(id)) continue
      seen.add(id)
      cards.push({
        single_id: id,
        game: String(r.game ?? ""),
        set_name: String(r.set_name ?? ""),
        set_code: typeof r.set_code === "string" ? r.set_code : null,
        released_on: typeof r.released_on === "string" ? r.released_on.slice(0, 10) : null,
        name: String(r.name ?? ""),
        card_number: typeof r.card_number === "string" ? r.card_number : null,
        rarity: typeof r.rarity === "string" ? r.rarity : null,
        image_url: typeof r.image_url === "string" ? r.image_url : null,
        tcgplayer_url: typeof r.tcgplayer_url === "string" ? r.tcgplayer_url : null,
        market_usd: num(r.market_usd),
        priced_on: typeof r.priced_on === "string" ? r.priced_on.slice(0, 10) : null,
        set_match: r.set_match === true,
        matched: c,
        fuzzy: false,
        printings: null,
      })
    }
    // A set-code hit is the card; stop before number-only candidates bury it under other sets.
    if (cards.some((x) => x.set_match)) break
  }

  // Second try: nothing matched the read exactly, so vary the set total (see confusableNumbers) for the first
  // card-number candidate. Results are flagged fuzzy so the page says what it read and asks for a picture check.
  const base = parsed.find((c) => /^\d{1,3}\/\d{2,3}$/.test(c.number))
  if (cards.length === 0 && base) {
    const variants = confusableNumbers(base.number)
    if (variants.length > 0) {
      let res: { data: unknown; error: unknown }
      try {
        res = await withBoardBudget(
          Promise.resolve(supabaseAdmin.rpc("match_tcg_card_any", { p_game: base.game, p_numbers: variants, p_limit: 12 })) as Promise<{ data: unknown; error: unknown }>,
          "physical_scan_match_any",
          8_000,
          "physical/",
        )
      } catch (e) {
        return apiErrorResponse(e, "api/physical/scan-match", "Card lookup failed. Try again.")
      }
      if (res.error) return apiErrorResponse(res.error, "api/physical/scan-match", "Card lookup failed. Try again.")
      for (const r of (Array.isArray(res.data) ? res.data : []) as Record<string, unknown>[]) {
        const id = String(r.single_id ?? "")
        if (!id || seen.has(id)) continue
        seen.add(id)
        cards.push({
          single_id: id,
          game: String(r.game ?? ""),
          set_name: String(r.set_name ?? ""),
          set_code: typeof r.set_code === "string" ? r.set_code : null,
          released_on: typeof r.released_on === "string" ? r.released_on.slice(0, 10) : null,
          name: String(r.name ?? ""),
          card_number: typeof r.card_number === "string" ? r.card_number : null,
          rarity: typeof r.rarity === "string" ? r.rarity : null,
          image_url: typeof r.image_url === "string" ? r.image_url : null,
          tcgplayer_url: typeof r.tcgplayer_url === "string" ? r.tcgplayer_url : null,
          market_usd: num(r.market_usd),
          priced_on: typeof r.priced_on === "string" ? r.priced_on.slice(0, 10) : null,
          set_match: false,
          matched: base,
          fuzzy: true,
          printings: null,
        })
      }
    }
  }
  const shown = cards.slice(0, 24)
  await addPrintings(shown)
  return NextResponse.json({ ok: true, parsed, cards: shown }, { headers: NO_STORE })
}
