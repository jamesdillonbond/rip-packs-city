// lib/physical/card-search.ts
//
// Find a catalogue card by name (2026-12-24): "charizard ex 151", "nami sp". Every word must appear in the card's name,
// its set, its number or its set code. Read through PostgREST (no database function); words are reduced to letters,
// digits, apostrophes and hyphens before they go into the filter, so a comma, bracket or % in the box is never syntax.

export type SearchCard = {
  single_id: string
  game: string
  set_name: string
  set_code: string | null
  name: string
  card_number: string | null
  rarity: string | null
  image_url: string | null
  tcgplayer_url: string | null
  market_usd: number | null
  priced_on: string | null
  /** The printings TCGplayer lists, so the page can ask which one it is. */
  printings: string[]
}
type Row = {
  id: string
  game: string
  group_name: string
  set_code: string | null
  name: string
  card_number: string | null
  rarity: string | null
  image_url: string | null
  tcgplayer_url: string | null
  tcg_single_prices: { sub_type: string; market_usd: number | string | null; priced_on: string | null }[] | null
}

/** Matches read before ranking. More than this and the answer asks for another word. */
export const SEARCH_POOL = 400
export const SEARCH_SHOWN = 24

export function searchWords(q: string): string[] {
  return q
    .normalize("NFC")
    .replace(/[^\p{L}\p{N}'\-/ ]/gu, " ")
    .split(/\s+/)
    .map((w) => w.replace(/^['\-/]+|['\-/]+$/g, ""))
    .filter((w) => w.length > 0)
    .slice(0, 6)
}

/** One PostgREST or() filter per word; the filters are ANDed. Values are quoted, and searchWords leaves no quote. */
export function wordFilter(word: string): string {
  return ["name", "group_name", "card_number", "set_code"].map((c) => `${c}.ilike."%${word}%"`).join(",")
}

/** The scanner's price rule: Holofoil, then Normal, then the highest. */
function price(rows: Row["tcg_single_prices"]): { usd: number; on: string | null } | null {
  const rank = (t: string) => (t === "Holofoil" ? 2 : t === "Normal" ? 1 : 0)
  const p = (rows ?? []).filter((x) => Number(x.market_usd) > 0).sort((a, b) => rank(b.sub_type) - rank(a.sub_type) || Number(b.market_usd) - Number(a.market_usd))[0]
  return p ? { usd: Number(p.market_usd), on: p.priced_on } : null
}

/** Names that start with what was typed first, then the dearer card, then newest-catalogued id for a stable order. */
export function rankCards(rows: Row[], q: string): SearchCard[] {
  const whole = q.trim().toLowerCase()
  return rows
    .map((r) => {
      const p = price(r.tcg_single_prices)
      return { single_id: r.id, game: r.game, set_name: r.group_name, set_code: r.set_code, name: r.name, card_number: r.card_number, rarity: r.rarity, image_url: r.image_url, tcgplayer_url: r.tcgplayer_url, market_usd: p?.usd ?? null, priced_on: p?.on ?? null, printings: (r.tcg_single_prices ?? []).map((x) => x.sub_type).sort() }
    })
    .sort((a, b) => Number(b.name.toLowerCase().startsWith(whole)) - Number(a.name.toLowerCase().startsWith(whole)) || (b.market_usd ?? -1) - (a.market_usd ?? -1) || a.single_id.localeCompare(b.single_id))
}
