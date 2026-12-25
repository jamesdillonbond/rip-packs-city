/**
 * A collector's physical card list as the /cards page works with it (2026-12-24): what a line costs, and finding, sorting
 * and narrowing hundreds of lines without asking the server again. Pure, so the rules are tested without a page.
 */

export type PriceRow = { single_id: string; sub_type: string | null; market_usd: number | null; priced_on: string | null }

export type Claim = {
  id: string
  kind: "raw" | "graded"
  quantity: number
  /** Which printing this copy is; null = not said. printings = what TCGplayer lists for the card, with each one's price. */
  printing?: string | null
  printings?: string[]
  prices?: { printing: string | null; usd: number }[]
  added_via: string
  created_at: string
  card: { game: string; name: string; set_name: string; card_number: string | null; rarity: string | null; image_url: string | null; tcgplayer_url: string | null } | null
  slab: { grader: string | null; cert_number: string | null; grade: string | null; verified: boolean; subject: string | null; year: string | null; set_name: string | null; card_number: string | null } | null
  market_usd: number | null
  priced_on: string | null
}

/**
 * A claim's price: its own printing's, or — when the collector has not said which printing it is — the LOWEST of the
 * card's printings, so an unanswered question never raises a total (same rule as get_physical_collection_sets). A
 * printing with no market price is unpriced; another printing's price is never borrowed.
 */
export function pickPrice(rows: PriceRow[], printing: string | null = null): { market_usd: number; priced_on: string | null } | null {
  const priced = rows.filter((r) => typeof r.market_usd === "number" && (printing == null || r.sub_type === printing))
  if (priced.length === 0) return null
  priced.sort((a, b) => (a.market_usd as number) - (b.market_usd as number))
  return { market_usd: priced[0].market_usd as number, priced_on: priced[0].priced_on }
}

/** The same line once its printing is said: that printing's price, or none. */
export function withPrinting(c: Claim, printing: string): Claim {
  const own = (c.prices ?? []).find((p) => p.printing === printing)
  return { ...c, printing, market_usd: own ? own.usd : null }
}

export const SORTS = [
  ["newest", "Newest first"],
  ["high", "Price, high to low"],
  ["low", "Price, low to high"],
  ["name", "Name"],
  ["set", "Set and number"],
] as const
export type Sort = (typeof SORTS)[number][0]
/** extras = lines with more than one copy; unsaid = the card comes several ways and the collector has not said which. */
export type Only = "all" | "extras" | "unsaid"
export type View = { q: string; sort: Sort; game: string; only: Only }
export const EVERYTHING: View = { q: "", sort: "newest", game: "", only: "all" }

export const isExtra = (c: Claim) => c.kind === "raw" && c.quantity > 1
export const isUnsaid = (c: Claim) => c.kind === "raw" && c.printing == null && (c.printings?.length ?? 0) > 1

const fold = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase()
const words = (c: Claim) =>
  fold([c.card?.name, c.card?.set_name, c.card?.card_number, c.card?.rarity, c.printing, c.slab?.subject, c.slab?.year, c.slab?.set_name, c.slab?.card_number, c.slab?.cert_number, c.slab?.grade].filter(Boolean).join(" "))
const byText = (a: string | null | undefined, b: string | null | undefined) => (a ?? "").localeCompare(b ?? "", "en", { numeric: true, sensitivity: "base" })
const name = (c: Claim) => c.card?.name ?? c.slab?.subject
const set = (c: Claim) => c.card?.set_name ?? c.slab?.set_name
const num = (c: Claim) => c.card?.card_number ?? c.slab?.card_number

/** The lines a view asks for. Every typed word must be somewhere on the line. An unpriced line sorts last both ways. */
export function viewOf(claims: Claim[], v: View): Claim[] {
  const asked = fold(v.q).split(/\s+/).filter(Boolean)
  const out = claims.filter((c) => {
    if (v.game && c.card?.game !== v.game) return false
    if (v.only === "extras" && !isExtra(c)) return false
    if (v.only === "unsaid" && !isUnsaid(c)) return false
    if (asked.length === 0) return true
    const on = words(c)
    return asked.every((w) => on.includes(w))
  })
  if (v.sort === "newest") return out // the order the server sent
  const price = (dir: 1 | -1) => (a: Claim, b: Claim) => (a.market_usd == null ? (b.market_usd == null ? 0 : 1) : b.market_usd == null ? -1 : dir * (a.market_usd - b.market_usd))
  const order: Record<Exclude<Sort, "newest">, (a: Claim, b: Claim) => number> = {
    high: price(-1),
    low: price(1),
    name: (a, b) => byText(name(a), name(b)) || byText(set(a), set(b)) || byText(num(a), num(b)),
    set: (a, b) => byText(set(a), set(b)) || byText(num(a), num(b)),
  }
  return [...out].sort(order[v.sort])
}

/** Extra copies as plain text, one of each kept: what a collector offers in a trade. */
export function extrasText(claims: Claim[]): string {
  const lines = claims.filter((c) => isExtra(c) && c.card).map((c) => `${c.quantity - 1}x ${[c.card!.name, c.card!.card_number, c.card!.set_name, c.printing ? `(${c.printing})` : null].filter(Boolean).join(" ")}`)
  return ["My extras", ...lines].join("\n")
}

/** Add a page to what is already here. A line already listed keeps what this page did to it (a new count, a printing). */
export function merge(have: Claim[], page: Claim[]): Claim[] {
  const ids = new Set(have.map((c) => c.id))
  return [...have, ...page.filter((c) => !ids.has(c.id))]
}
