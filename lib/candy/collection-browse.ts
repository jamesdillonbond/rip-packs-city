// lib/candy/collection-browse.ts
//
// Browsing Candy's ~390 collections (2026-12-24; Trevor: "a smooth UI for navigating all of the Candy
// collections"). Client-safe and pure: the parse of get_candy_collection_index(), the comic-run and
// year-over-year groupings read out of the collection NAMES, and search / filter / sort / neighbours.
// Read by /candy-mlb/browse, the league / brand pages and the previous / next bar on set pages.
//
// HONESTY: `ask` null = no confirmed ask (never $0); `unsold` = every card is still in Candy's own wallets per the
// census, never a guess from the calendar; a name the grouping cannot read stays on its own, never forced into a run.

import { ARWEAVE_TX_RE } from "@/lib/ipfs-media"

export interface CandyBrand {
  slug: string
  name: string
  heading: "leagues" | "entertainment"
}

export interface CandyCollectionItem {
  /** Unique: two brands can share a set slug ("2023 Tickets" is both MLB and NASCAR). */
  key: string
  name: string
  slug: string
  brand: string | null
  /** Display line inside a big brand ("ICONs", "Comics"); null for a brand shown as one list. */
  line: string | null
  /** The season at the front of the name, or the first year of a comic's run; null when the name has none. */
  year: number | null
  /**
   * Cards minted: the census count of cards, held by anyone. The chain's own collection size also counts sealed packs
   * (2026 Base Series: 27,876 tokens = 25,375 cards + 2,501 packs), so it stands in only before the first census walk.
   */
  cards: number
  /** Different cards RPC has catalogued. */
  editions: number
  /** Different cards with a confirmed ask. */
  listed: number
  /** Lowest confirmed ask, USD; null = none confirmed. */
  ask: number | null
  sales: number
  volume: number
  /** Not one card has left Candy's own wallets: minted, not sold yet. */
  unsold: boolean
  /** Found on chain in the last 30 days (the first catalogue load, 2026-11-08, is not "new"). */
  fresh: boolean
  art: string | null
}

export interface CandyCollectionIndex {
  computedAt: string | null
  /** Collections Candy created that hold no card RPC could catalogue; counted, never listed. */
  withoutCards: number
  brands: CandyBrand[]
  items: CandyCollectionItem[]
}

const FRESH_DAYS = 30
/** The day every existing collection was first loaded; a discovery on it says nothing about age. */
const FIRST_LOAD = Date.parse("2026-11-10T00:00:00Z")

const rec = (v: unknown): Record<string, unknown> | null => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null)
const str = (v: unknown): string | null => (typeof v === "string" && v ? v : null)
function num(v: unknown): number | null {
  if (v === null || v === undefined || v === "") return null
  const n = Number(v)
  return Number.isFinite(n) ? n : null
}

/** "2026 MLB Gold Series ICONs - Candy Digital" → without the publisher's own signature. */
export function cleanCollectionName(name: string): string {
  return name.replace(/\s*-\s*Candy Digital\s*$/i, "").trim()
}

/** Pure parse; null = not the expected shape (a failed read, never an empty catalogue). */
export function toCandyCollectionIndex(data: unknown, now: number = Date.now()): CandyCollectionIndex | null {
  const d = rec(data)
  if (!d || !Array.isArray(d.collections) || !Array.isArray(d.brands)) return null
  const brands: CandyBrand[] = []
  for (const raw of d.brands) {
    const b = rec(raw)
    const slug = str(b?.slug)
    const name = str(b?.name)
    const heading = b?.heading
    if (slug && name && (heading === "leagues" || heading === "entertainment")) brands.push({ slug, name, heading })
  }
  const known = new Set(brands.map((b) => b.slug))
  const items: CandyCollectionItem[] = []
  for (const raw of d.collections) {
    const r = rec(raw)
    const rawName = str(r?.name)
    const slug = str(r?.set_slug)
    if (!r || !rawName || !slug) continue
    const name = cleanCollectionName(rawName)
    const brand = str(r.brand)
    const collectorHeld = num(r.collector_held)
    const candyHeld = num(r.candy_held)
    const found = Date.parse(str(r.discovered_at) ?? "")
    const ask = num(r.lowest_ask_usd)
    items.push({
      key: `${brand ?? "-"}/${slug}`,
      name,
      slug,
      brand: brand && known.has(brand) ? brand : null,
      line: str(r.line),
      year: comicIssue(name)?.start ?? seasonOf(name) ?? comicYears(name),
      cards: (collectorHeld ?? 0) + (candyHeld ?? 0) || (num(r.cards) ?? 0),
      editions: num(r.editions) ?? 0,
      listed: num(r.listed) ?? 0,
      ask: ask !== null && ask > 0 ? ask : null,
      sales: num(r.sales_90d) ?? 0,
      volume: num(r.volume_90d_usd) ?? 0,
      // Both halves must be known: a set the census has not walked yet is not "unsold".
      unsold: collectorHeld === 0 && candyHeld !== null && candyHeld > 0,
      fresh: Number.isFinite(found) && found > FIRST_LOAD && now - found < FRESH_DAYS * 86_400_000,
      art: str(r.cover),
    })
  }
  if (items.length === 0) return null
  return { computedAt: str(d.computed_at), withoutCards: num(d.without_cards) ?? 0, brands, items }
}

// ── What the names say ──────────────────────────────────────────────────────────────────────────────────

/** "2024 MLB All-Star ICONs" → 2024. */
export function seasonOf(name: string): number | null {
  const m = name.match(/^((?:19|20)\d{2})\b/)
  return m ? Number(m[1]) : null
}

function comicYears(name: string): number | null {
  const m = name.match(/\(((?:19|20)\d{2})(?:-(?:(?:19|20)\d{2})?)?\)/)
  return m ? Number(m[1]) : null
}

export interface ComicIssue {
  /** Same comic, same first year: "batman|2011". */
  run: string
  title: string
  start: number
  issue: number
  /** "Ashcan Special Edition", "Crafted Edition"; null for the plain issue. */
  variant: string | null
}

/**
 * "Batman (2011-2016) #3" → Batman, 2011, issue 3. The year range must be in the name: "Aquaman #59 (Multiverse
 * Edition)" says no run, so it stays on its own. "(2025)" and "(2025-)" are the same run (Candy uses both).
 */
export function comicIssue(name: string): ComicIssue | null {
  const m = name.match(/^(.+?)\s*\(((?:19|20)\d{2})(?:-(?:(?:19|20)\d{2})?)?\)\s*#(\d+)\s*(?::\s*(.+))?$/)
  if (!m) return null
  const title = m[1].trim()
  const start = Number(m[2])
  return { run: `${title.toLowerCase()}|${start}`, title, start, issue: Number(m[3]), variant: m[4]?.trim() || null }
}

/** The same product in another season: "2021 All-Star ICONs" and "2026 MLB All-Star Game ICONs" share a key. */
export function yearFamily(name: string): string | null {
  if (seasonOf(name) === null) return null
  const k = name
    .toLowerCase()
    .replace(/^(?:19|20)\d{2}\s+/, "")
    .replace(/\bmlb\b/g, " ")
    .replace(/\ball-star game\b/g, "all-star")
    .replace(/\s+/g, " ")
    .trim()
  return k || null
}

// ── Neighbours on a set page ────────────────────────────────────────────────────────────────────────────

const byNewest = (a: CandyCollectionItem, b: CandyCollectionItem) =>
  Number(b.fresh) - Number(a.fresh) || (b.year ?? 0) - (a.year ?? 0) || b.sales - a.sales || a.name.localeCompare(b.name, "en", { numeric: true })

export interface CandyNeighbours {
  item: CandyCollectionItem
  /** What the previous / next pair walks: the comic's run, else the brand's line, else the brand. */
  within: string
  position: number
  total: number
  prev: CandyCollectionItem | null
  next: CandyCollectionItem | null
  /** Issue hops ("#1" … "#12") or season hops ("2021" … "2026"); empty when there is only this one. */
  hops: { label: string; item: CandyCollectionItem; current: boolean }[]
  hopsLabel: "Issues" | "Other years" | null
  /** Up to `limit` others of the same line, most traded first, for the rail under the page. */
  more: CandyCollectionItem[]
}

/** Null when the slug is not in the index, or two brands share it (which one is on screen cannot be known). */
export function candyNeighbours(index: CandyCollectionIndex, slug: string, limit = 12): CandyNeighbours | null {
  const hit = index.items.filter((i) => i.slug === slug)
  if (hit.length !== 1) return null
  const item = hit[0]
  const brandName = index.brands.find((b) => b.slug === item.brand)?.name ?? null
  const issue = comicIssue(item.name)
  const run = issue
    ? index.items.filter((i) => i.brand === item.brand && comicIssue(i.name)?.run === issue.run).sort((a, b) => a.name.localeCompare(b.name, "en", { numeric: true }))
    : []
  run.sort((a, b) => (comicIssue(a.name)?.issue ?? 0) - (comicIssue(b.name)?.issue ?? 0) || a.name.length - b.name.length)
  const line = index.items.filter((i) => i.brand === item.brand && i.line === item.line).sort(byNewest)
  const list = run.length > 1 ? run : line
  const at = list.indexOf(item)

  let hops: CandyNeighbours["hops"] = []
  let hopsLabel: CandyNeighbours["hopsLabel"] = null
  if (run.length > 1) {
    hopsLabel = "Issues"
    hops = run.map((i) => {
      const c = comicIssue(i.name)
      return { label: `#${c?.issue}${c?.variant ? ` ${c.variant}` : ""}`, item: i, current: i === item }
    })
  } else {
    const fam = yearFamily(item.name)
    const years = fam ? line.filter((i) => yearFamily(i.name) === fam).sort((a, b) => (a.year ?? 0) - (b.year ?? 0)) : []
    if (years.length > 1) {
      hopsLabel = "Other years"
      hops = years.map((i) => ({ label: String(i.year), item: i, current: i === item }))
    }
  }
  const skip = new Set([item, ...hops.map((h) => h.item)])
  return {
    item,
    within: run.length > 1 && issue ? `${issue.title} (${issue.start})` : [brandName, item.line].filter(Boolean).join(" ") || "Candy",
    position: at + 1,
    total: list.length,
    prev: at > 0 ? list[at - 1] : null,
    next: at >= 0 && at < list.length - 1 ? list[at + 1] : null,
    hops,
    hopsLabel,
    more: line.filter((i) => !skip.has(i)).sort((a, b) => b.sales - a.sales || byNewest(a, b)).slice(0, limit),
  }
}

// ── Browse: filter, group, sort ─────────────────────────────────────────────────────────────────────────

export const CANDY_SORTS = [
  { key: "active", label: "Most traded" },
  { key: "new", label: "Newest" },
  { key: "cheap", label: "Lowest ask" },
  { key: "cards", label: "Most cards" },
  { key: "az", label: "A to Z" },
] as const
export type CandySort = (typeof CANDY_SORTS)[number]["key"]

export interface CandyBrowseState {
  brand: string
  line: string
  year: string
  q: string
  sort: CandySort
  /** Only collections with a confirmed ask. */
  sale: boolean
  /** Only collections the loaded wallet holds a card of. */
  mine: boolean
}
export const CANDY_BROWSE_DEFAULT: CandyBrowseState = { brand: "", line: "", year: "", q: "", sort: "active", sale: false, mine: false }

/** The address keeps the view, so Back and a shared link land on it. Unknown values fall back to the default. */
export function readBrowseParams(search: string, index: Pick<CandyCollectionIndex, "brands" | "items">, fixedBrand?: string): CandyBrowseState {
  const p = new URLSearchParams(search)
  const pick = (k: string) => (p.get(k) ?? "").trim()
  const brand = fixedBrand ?? (index.brands.some((b) => b.slug === pick("brand")) ? pick("brand") : "")
  const inBrand = brand ? index.items.filter((i) => i.brand === brand) : index.items
  const sort = CANDY_SORTS.find((s) => s.key === pick("sort"))?.key ?? CANDY_BROWSE_DEFAULT.sort
  return {
    brand,
    line: brand && inBrand.some((i) => i.line === pick("line")) ? pick("line") : "",
    year: inBrand.some((i) => String(seasonOf(i.name)) === pick("year")) ? pick("year") : "",
    q: pick("q").slice(0, 80),
    sort,
    sale: pick("sale") === "1",
    mine: pick("mine") === "1",
  }
}

export function writeBrowseParams(s: CandyBrowseState, fixedBrand?: string): string {
  const p = new URLSearchParams()
  if (s.brand && s.brand !== fixedBrand) p.set("brand", s.brand)
  if (s.line) p.set("line", s.line)
  if (s.year) p.set("year", s.year)
  if (s.q.trim()) p.set("q", s.q.trim())
  if (s.sort !== CANDY_BROWSE_DEFAULT.sort) p.set("sort", s.sort)
  if (s.sale) p.set("sale", "1")
  if (s.mine) p.set("mine", "1")
  const q = p.toString()
  return q ? `?${q}` : ""
}

const fold = (s: string) => s.toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f’']/g, "")

/** Every word typed must be in the name, brand or line; "#12" matches issue 12 and not 120. */
export function matchesQuery(item: CandyCollectionItem, brandName: string | null, q: string): boolean {
  const words = fold(q).split(/\s+/).filter(Boolean)
  if (words.length === 0) return true
  const hay = fold([item.name, brandName, item.line].filter(Boolean).join(" "))
  return words.every((w) => (/^#\d+$/.test(w) ? new RegExp(`${w}(?!\\d)`).test(hay) : hay.includes(w)))
}

export function filterCollections(
  index: Pick<CandyCollectionIndex, "brands" | "items">,
  s: CandyBrowseState,
  held: ReadonlySet<string> | null,
): CandyCollectionItem[] {
  const names = new Map(index.brands.map((b) => [b.slug, b.name]))
  return index.items.filter(
    (i) =>
      (!s.brand || i.brand === s.brand) &&
      (!s.line || i.line === s.line) &&
      (!s.year || String(seasonOf(i.name)) === s.year) &&
      (!s.sale || i.ask !== null) &&
      (!s.mine || (held?.has(i.key) ?? false)) &&
      matchesQuery(i, i.brand ? names.get(i.brand) ?? null : null, s.q),
  )
}

export interface CandyBrowseEntry {
  key: string
  title: string
  /** One collection, or a comic's issues in order. */
  items: CandyCollectionItem[]
  cover: CandyCollectionItem
  brand: string | null
  line: string | null
  year: number | null
  cards: number
  ask: number | null
  sales: number
  fresh: boolean
  unsold: boolean
}

/** Issues of one comic fold into one tile; everything else is its own. Sorted. */
export function browseEntries(items: readonly CandyCollectionItem[], sort: CandySort): CandyBrowseEntry[] {
  const groups = new Map<string, CandyCollectionItem[]>()
  for (const i of items) {
    const c = comicIssue(i.name)
    const k = c ? `run:${i.brand}|${c.run}` : i.key
    const g = groups.get(k)
    if (g) g.push(i)
    else groups.set(k, [i])
  }
  const entries: CandyBrowseEntry[] = []
  for (const [key, g] of groups) {
    g.sort((a, b) => (comicIssue(a.name)?.issue ?? 0) - (comicIssue(b.name)?.issue ?? 0) || a.name.length - b.name.length)
    const asks = g.map((i) => i.ask).filter((n): n is number => n !== null)
    const first = g[0]
    const issue = g.length > 1 ? comicIssue(first.name) : null
    entries.push({
      key,
      title: issue ? `${issue.title} (${issue.start})` : first.name,
      items: g,
      cover: first,
      brand: first.brand,
      line: first.line,
      year: first.year,
      cards: g.reduce((n, i) => n + i.cards, 0),
      ask: asks.length ? Math.min(...asks) : null,
      sales: g.reduce((n, i) => n + i.sales, 0),
      fresh: g.some((i) => i.fresh),
      unsold: g.every((i) => i.unsold),
    })
  }
  const az = (a: CandyBrowseEntry, b: CandyBrowseEntry) => a.title.localeCompare(b.title, "en", { numeric: true, sensitivity: "base" }) || a.key.localeCompare(b.key)
  const cmp: Record<CandySort, (a: CandyBrowseEntry, b: CandyBrowseEntry) => number> = {
    active: (a, b) => b.sales - a.sales || b.cards - a.cards || az(a, b),
    new: (a, b) => Number(b.fresh) - Number(a.fresh) || (b.year ?? 0) - (a.year ?? 0) || b.sales - a.sales || az(a, b),
    // No confirmed ask sorts last, never first as if it were free.
    cheap: (a, b) => (a.ask ?? Infinity) - (b.ask ?? Infinity) || az(a, b),
    cards: (a, b) => b.cards - a.cards || az(a, b),
    az,
  }
  // Infinity - Infinity is NaN; treat it as a tie.
  return entries.sort((a, b) => (Number.isNaN(cmp[sort](a, b)) ? az(a, b) : cmp[sort](a, b)))
}

/** Lines inside a brand and the seasons on offer, with counts, from the collections in view. */
export function lineOptions(items: readonly CandyCollectionItem[], brand: string): { line: string; n: number }[] {
  if (!brand) return []
  const by = new Map<string, number>()
  for (const i of items) if (i.brand === brand && i.line) by.set(i.line, (by.get(i.line) ?? 0) + 1)
  const out = [...by].map(([line, n]) => ({ line, n })).sort((a, b) => b.n - a.n || a.line.localeCompare(b.line))
  return out.length > 1 ? out : []
}

export function yearOptions(items: readonly CandyCollectionItem[], brand: string): string[] {
  const ys = new Set<string>()
  for (const i of items) {
    if (brand && i.brand !== brand) continue
    const y = seasonOf(i.name)
    if (y) ys.add(String(y))
  }
  return ys.size > 1 ? [...ys].sort().reverse() : []
}

export const candySetHref = (collection: string, slug: string) => `/${collection}/set/${encodeURIComponent(slug)}`
export function candyBrowseHref(collection: string, s: Partial<CandyBrowseState> = {}): string {
  return `/${collection}/browse${writeBrowseParams({ ...CANDY_BROWSE_DEFAULT, ...s })}`
}

/** True when the art can be served resized (a bare Arweave id); anything else is used as it is. */
export const isResizableArt = (url: string | null): boolean => !!url && ARWEAVE_TX_RE.test(url)
