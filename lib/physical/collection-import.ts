/**
 * Bring a card collection in from another app's CSV (2026-12-24, Trevor: "continuing to build out features … related to
 * physical cards"). The file is read in the browser; only card identities and counts are sent.
 *
 * Formats, by their column names (order does not matter):
 *   TCGplayer app  Quantity,Name,Simple Name,Set,Card Number,Set Code,Printing,Condition,Language,Rarity,Product ID,SKU
 *                  — Product ID is TCGplayer's own id for the card, which our catalogue is keyed on, so it is exact.
 *   Collectr       Portfolio Name,Category,Set,Product Name,Card Number,Rarity,Variance,Grade,Card Condition,Average
 *                  Cost Paid,Quantity,Market Price (As of …),Price Override,Watchlist,Date Added,Notes
 *                  — no product id: matched on game + set + number + name.
 *   Anything else with a name, a number and a quantity column.
 * ⚠ TCGplayer's SELLER export has a "TCGplayer Id" column that is a SKU, not a product id. It is never read as one.
 *
 * Every line that is left out is counted with a reason. Nothing is dropped silently. Pure — no network.
 */

import type { ScanGame } from "@/lib/physical/card-scan"

export type ImportRow = { product_id: number | null; game: ScanGame | null; set: string; number: string; name: string; printing: string; quantity: number }
export type SkipReason = "graded" | "language" | "game" | "watchlist" | "no_quantity" | "not_enough"
export type ParsedImport =
  | { ok: true; source: "tcgplayer" | "collectr" | "other"; rows: ImportRow[]; skipped: Partial<Record<SkipReason, number>>; lines: number }
  | { ok: false; error: string }

/** Lines one file may carry; the profile itself holds up to 5,000 cards. */
export const MAX_IMPORT_LINES = 10_000

export const SKIP_COPY: Record<SkipReason, string> = {
  graded: "graded — add slabs by cert number instead",
  language: "not English — we match English cards only",
  game: "a game we don't cover yet",
  watchlist: "on a watchlist, not owned",
  no_quantity: "zero copies",
  not_enough: "no card number or product id to match on",
}

/** RFC-4180-style: quoted fields, doubled quotes, commas/semicolons/tabs, CRLF, a BOM. Blank lines are dropped. */
export function parseDelimited(text: string): string[][] {
  const src = text.replace(/^\uFEFF/, "")
  const firstLine = src.slice(0, src.search(/[\r\n]|$/))
  const count = (d: string) => firstLine.split(d).length
  const delim = [",", ";", "\t"].reduce((a, b) => (count(b) > count(a) ? b : a))
  const out: string[][] = []
  let row: string[] = []
  let cell = ""
  let quoted = false
  const endRow = () => {
    row.push(cell)
    cell = ""
    if (row.some((c) => c.trim() !== "")) out.push(row)
    row = []
  }
  for (let i = 0; i < src.length; i++) {
    const ch = src[i]
    if (quoted) {
      if (ch === '"' && src[i + 1] === '"') {
        cell += '"'
        i++
      } else if (ch === '"') quoted = false
      else cell += ch
    } else if (ch === '"' && cell.trim() === "") {
      cell = ""
      quoted = true
    } else if (ch === delim) {
      row.push(cell)
      cell = ""
    } else if (ch === "\n") endRow()
    else if (ch !== "\r") cell += ch
  }
  endRow()
  return out
}

const COLUMNS = {
  product_id: ["product id", "productid", "tcgplayer product id"],
  quantity: ["quantity", "qty", "count"],
  name: ["product name", "name", "card name", "simple name"],
  set: ["set", "set name", "edition"],
  number: ["card number", "number", "collector number"],
  printing: ["printing", "variance", "variant", "finish"],
  game: ["category", "game", "product line"],
  grade: ["grade"],
  language: ["language"],
  watchlist: ["watchlist"],
} as const
type Col = keyof typeof COLUMNS

const plain = (s: string) => s.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "")
const isPokemonJapan = (s: string) => /pokemon/.test(plain(s)) && /japan/.test(plain(s))

export function gameFromText(s: string): ScanGame | null {
  const t = plain(s)
  if (/pokemon/.test(t)) return /japan/.test(t) ? null : "pokemon"
  if (/one piece/.test(t)) return "one_piece"
  if (/lorcana/.test(t)) return "lorcana"
  if (/riftbound/.test(t)) return "riftbound"
  return null
}

export function parseCollectionCsv(text: string, gameHint: ScanGame | null = null): ParsedImport {
  const table = parseDelimited(text)
  if (table.length === 0) return { ok: false, error: "That file is empty." }
  const head = table[0].map((h) => h.trim().toLowerCase())
  const at = {} as Record<Col, number>
  for (const k of Object.keys(COLUMNS) as Col[]) at[k] = COLUMNS[k].map((n) => head.indexOf(n)).find((i) => i >= 0) ?? -1
  if (at.quantity < 0 || (at.product_id < 0 && (at.name < 0 || at.number < 0))) {
    return { ok: false, error: "Couldn't find the columns. The first line should name them: a quantity, and either a Product ID or a card name with a card number." }
  }
  const lines = table.length - 1
  if (lines === 0) return { ok: false, error: "That file has column names but no cards." }
  if (lines > MAX_IMPORT_LINES) return { ok: false, error: `That file has ${lines.toLocaleString("en-US")} lines. Split it into files of ${MAX_IMPORT_LINES.toLocaleString("en-US")} or fewer.` }

  const source = at.product_id >= 0 && head.includes("sku") ? "tcgplayer" : head.includes("portfolio name") ? "collectr" : "other"
  const rows: ImportRow[] = []
  const skipped: Partial<Record<SkipReason, number>> = {}
  const skip = (r: SkipReason) => {
    skipped[r] = (skipped[r] ?? 0) + 1
  }
  for (const line of table.slice(1)) {
    const get = (k: Col) => (at[k] >= 0 ? (line[at[k]] ?? "").trim() : "")
    if (/^(true|yes|1)$/i.test(get("watchlist"))) { skip("watchlist"); continue }
    const grade = get("grade")
    if (grade && !/^(ungraded|raw|none|n\/a|0)$/i.test(grade)) { skip("graded"); continue }
    const pidText = get("product_id")
    const product_id = /^[0-9]{1,12}$/.test(pidText) && Number(pidText) > 0 ? Number(pidText) : null
    const gameText = get("game")
    // Our own export's Japanese Pokémon line (2026-12-26): the catalogue holds a few Japanese sets, found by product id only.
    // "Japanese" alone is not enough: TCGplayer can list a Japanese copy under the English card's product id.
    const japanById = product_id != null && isPokemonJapan(gameText)
    const lang = get("language")
    if (lang && !japanById && !/^(en|eng|english)$/i.test(lang)) { skip("language"); continue }
    const q = Number(get("quantity").replace(/,/g, ""))
    if (!Number.isInteger(q) || q < 1) { skip("no_quantity"); continue }
    const game = gameText ? gameFromText(gameText) : gameHint
    // A named game we do not carry is out even with a product id; an unnamed one is fine when the id says which card.
    if (gameText && !game && !japanById) { skip("game"); continue }
    const name = get("name")
    const number = get("number")
    if (product_id == null && (!name || !number || !game)) { skip("not_enough"); continue }
    rows.push({ product_id, game, set: get("set"), number, name, printing: get("printing"), quantity: Math.min(q, 999) })
  }
  return { ok: true, source, rows, skipped, lines }
}

/** One line of match_tcg_import's answer. */
export type ImportMatch = {
  i: number
  candidates: number
  how: "product_id" | "text" | null
  set_match: boolean
  single_id: string | null
  game: string | null
  name: string | null
  set_name: string | null
  card_number: string | null
  image_url: string | null
  printing: string | null
  printing_known: boolean
}
export type PlannedCard = { key: string; single_id: string; printing: string | null; quantity: number; name: string; set_name: string; card_number: string | null; image_url: string | null; wrote: string }
export type ImportPlan = {
  /** Exact: TCGplayer's id, or game + set + number + name. */
  ready: PlannedCard[]
  /** Number and name agree but the file's set name is not ours: the person decides. */
  check: PlannedCard[]
  /** No match, or more than one card fits. Never guessed. */
  unmatched: { name: string; set: string; number: string; quantity: number; candidates: number }[]
  /** Matched lines whose printing we do not list for that card; saved without a printing. */
  printingUnknown: number
}

/** Rows (in file order) + their matches → what to save. The same card on two lines is one entry with both counts. */
export function planImport(rows: ImportRow[], matches: Map<number, ImportMatch>): ImportPlan {
  const ready = new Map<string, PlannedCard>()
  const check = new Map<string, PlannedCard>()
  const unmatched: ImportPlan["unmatched"] = []
  let printingUnknown = 0
  rows.forEach((r, i) => {
    const m = matches.get(i)
    if (!m || !m.single_id) {
      unmatched.push({ name: r.name || (r.product_id != null ? `Product ${r.product_id}` : "Card"), set: r.set, number: r.number, quantity: r.quantity, candidates: m?.candidates ?? 0 })
      return
    }
    if (!m.printing_known) printingUnknown++
    const into = m.how === "product_id" || m.set_match ? ready : check
    const key = `${m.single_id}|${m.printing ?? ""}`
    const have = into.get(key)
    if (have) have.quantity = Math.min(999, have.quantity + r.quantity)
    else into.set(key, { key, single_id: m.single_id, printing: m.printing, quantity: r.quantity, name: m.name ?? r.name, set_name: m.set_name ?? r.set, card_number: m.card_number, image_url: m.image_url, wrote: [r.name, r.set, r.number].filter(Boolean).join(" · ") })
  })
  // The save SETS a count, so one card and printing must never be sent twice: mergeChosen adds a ticked line to the
  // exact one for the same card.
  return { ready: [...ready.values()], check: [...check.values()], unmatched, printingUnknown }
}

/** What to send: every exact card plus the ticked ones, one entry per card and printing. */
export function mergeChosen(plan: ImportPlan, ticked: Set<string>): { single_id: string; printing: string | null; quantity: number }[] {
  const out = new Map<string, { single_id: string; printing: string | null; quantity: number }>()
  for (const c of [...plan.ready, ...plan.check.filter((x) => ticked.has(x.key))]) {
    const have = out.get(c.key)
    if (have) have.quantity = Math.min(999, have.quantity + c.quantity)
    else out.set(c.key, { single_id: c.single_id, printing: c.printing, quantity: c.quantity })
  }
  return [...out.values()]
}
