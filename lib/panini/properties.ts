// lib/panini/properties.ts
//
// Panini PROPERTIES (2026-11-26): the league, tournament or IP a Panini product is made under — the level
// between the publisher and a product (public.publisher_properties, panini_products.property_slug, migration
// 20261126185023). ⛔ Collectors never see the word "property": on screen they sit under two headings,
// "Leagues" and "Entertainment" (Trevor 11-26). "property" is for URLs, code and docs.
//
// One read — get_panini_property_board() — serves the overview grid, the grouped products index and the
// product page's breadcrumb. HONESTY: `{ ok:false }` = the read failed (callers fall back to what they showed
// before, never an empty grid stated as fact). Counts are editions RPC has SEEN; sales are those ON RECORD.

import { cache } from "react"
import { supabaseAdmin } from "@/lib/supabase"
import { apiReadTimeoutMs } from "@/lib/api/bounded-read"
import { withQueryDeadline } from "@/lib/analytics/rpc-with-retry"
import { keptReader } from "@/lib/analytics/kept-read"

export type PaniniPropertyHeading = "leagues" | "entertainment"

export const PANINI_PROPERTY_HEADINGS: { key: PaniniPropertyHeading; label: string }[] = [
  { key: "leagues", label: "Leagues" },
  { key: "entertainment", label: "Entertainment" },
]

export interface PaniniProperty {
  slug: string
  name: string
  heading: PaniniPropertyHeading
  category: string
  /** /teams/<league> key when RPC has team hubs for it; null otherwise. */
  team_league: string | null
  /** player / driver / character / artist — who is on the cards (subjectPlural()). */
  subject_word: string
  sort_order: number
  products: number
  editions: number
  /** Sum of the products' FMV totals; null when none is priced (never $0). */
  fmv_total_usd: number | null
  listed_editions: number
  sales_30d: number
  sales_30d_volume_usd: number | null
  /** Season label of the oldest / newest product ("2021", "2024-25"); null when no product name carries one. */
  first_season: string | null
  last_season: string | null
}

export interface PaniniPropertyBoard {
  properties: PaniniProperty[]
  /** product page slug → property slug. */
  productProperty: Record<string, string>
  /** Product pages no rule places (shown under "Other", never guessed). */
  unplacedProducts: number
}

export type PaniniPropertyBoardRead = { ok: true; board: PaniniPropertyBoard } | { ok: false; board: null }

function num(v: unknown): number | null {
  if (v === null || v === undefined || v === "") return null
  const n = Number(v)
  return Number.isFinite(n) ? n : null
}
const str = (v: unknown): string | null => (typeof v === "string" && v ? v : null)

/** Pure parse of the RPC's jsonb; null = not the expected shape (a failed read, not an empty board). */
export function toPropertyBoard(data: unknown): PaniniPropertyBoard | null {
  if (!data || typeof data !== "object" || Array.isArray(data)) return null
  const d = data as Record<string, unknown>
  if (!Array.isArray(d.properties)) return null
  const properties: PaniniProperty[] = []
  for (const raw of d.properties as Record<string, unknown>[]) {
    const slug = str(raw?.slug)
    const name = str(raw?.name)
    const heading = raw?.heading === "leagues" || raw?.heading === "entertainment" ? raw.heading : null
    if (!slug || !name || !heading) continue
    properties.push({
      slug,
      name,
      heading,
      category: str(raw.category) ?? "",
      team_league: str(raw.team_league),
      subject_word: str(raw.subject_word) ?? "player",
      sort_order: num(raw.sort_order) ?? 1000,
      products: num(raw.products) ?? 0,
      editions: num(raw.editions) ?? 0,
      fmv_total_usd: num(raw.fmv_total_usd),
      listed_editions: num(raw.listed_editions) ?? 0,
      sales_30d: num(raw.sales_30d) ?? 0,
      sales_30d_volume_usd: num(raw.sales_30d_volume_usd),
      first_season: str(raw.first_season),
      last_season: str(raw.last_season),
    })
  }
  const productProperty: Record<string, string> = {}
  if (d.product_property && typeof d.product_property === "object" && !Array.isArray(d.product_property)) {
    for (const [k, v] of Object.entries(d.product_property as Record<string, unknown>)) {
      if (typeof v === "string" && v) productProperty[k] = v
    }
  }
  return { properties, productProperty, unplacedProducts: num(d.unplaced_products) ?? 0 }
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function readPaniniPropertyBoard(db: any = supabaseAdmin): Promise<PaniniPropertyBoardRead> {
  try {
    const { data, error } = await withQueryDeadline<unknown>(
      db.rpc("get_panini_property_board"),
      "panini/property-board",
      apiReadTimeoutMs(),
    )
    if (error) return { ok: false, board: null }
    const board = toPropertyBoard(data)
    return board ? { ok: true, board } : { ok: false, board: null }
  } catch {
    return { ok: false, board: null }
  }
}

/** One read per request, shared by the overview grid, the products index and a product page. */
export const fetchPaniniPropertyBoard = cache(() => readPaniniPropertyBoard())

/** A league / brand's own page (2026-11-26, migration 20261126193845). */
export function paniniPropertyHref(collection: string, slug: string): string {
  return `/${collection}/property/${encodeURIComponent(slug)}`
}

/** Its section of the products index. */
export function paniniPropertyIndexHref(collection: string, slug: string): string {
  return `/${collection}/product#${slug}`
}

// "Players" / "Characters" / "Artists" … lives in lib/property-words.ts (client-safe, shared with Candy).
export { subjectPlural } from "@/lib/property-words"

/** "2021 to 2024-25", or the single season; null when no product name carries one. */
export function seasonSpan(p: Pick<PaniniProperty, "first_season" | "last_season">): string | null {
  if (!p.first_season && !p.last_season) return null
  if (!p.first_season || !p.last_season || p.first_season === p.last_season) return p.last_season ?? p.first_season
  return `${p.first_season} to ${p.last_season}`
}

// ── The page per league / brand ─────────────────────────────────────────────────────────────────────────

export interface PaniniPropertyProduct {
  slug: string
  name: string
  season: string | null
  editions: number
  sets: number
  fmv_total_usd: number | null
  listed_editions: number
  sales_30d: number
  sales_30d_volume_usd: number | null
}

export interface PaniniPropertySubject {
  player_name: string
  editions: number
  priced_editions: number
  fmv_total_usd: number | null
}

export interface PaniniPropertyEdition {
  external_id: string
  player_name: string | null
  parallel: string | null
  set_name: string | null
  mint_cap: number | null
  thumbnail_url: string | null
  fmv_usd: number | null
  low_ask_usd: number | null
}

export interface PaniniPropertySale {
  external_id: string
  player_name: string | null
  parallel: string | null
  sku: string
  amount_usd: number
  sold_at: string
}

export interface PaniniPropertyPage {
  slug: string
  name: string
  heading: PaniniPropertyHeading
  category: string
  subject_word: string
  group_word: string | null
  team_league: string | null
  computed_at: string | null
  products: PaniniPropertyProduct[]
  editions: number
  priced_editions: number
  fmv_total_usd: number | null
  listed_editions: number
  cheapest_ask_usd: number | null
  sales_30d: number
  sales_30d_volume_usd: number | null
  newest_sale_at: string | null
  first_season: string | null
  last_season: string | null
  top_editions: PaniniPropertyEdition[]
  top_sales_90d: PaniniPropertySale[]
  top_subjects: PaniniPropertySubject[]
}

/** ok:false = the read failed; ok:true + null = no such league / brand, or one with no product page yet (404). */
export type PaniniPropertyPageRead = { ok: true; page: PaniniPropertyPage | null } | { ok: false; page: null }

const rec = (v: unknown): Record<string, unknown> | null => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null)
const list = (v: unknown): Record<string, unknown>[] => (Array.isArray(v) ? (v.filter((x) => rec(x)) as Record<string, unknown>[]) : [])

/** Pure parse; `undefined` = not the expected shape (a failed read). */
export function toPropertyPage(data: unknown): PaniniPropertyPage | null | undefined {
  if (data === null || data === undefined) return null
  const d = rec(data)
  const prop = rec(d?.property)
  const totals = rec(d?.totals)
  if (!d || !prop || !totals || !Array.isArray(d.products)) return undefined
  const slug = str(prop.slug)
  const name = str(prop.name)
  const heading = prop.heading === "leagues" || prop.heading === "entertainment" ? prop.heading : null
  if (!slug || !name || !heading) return undefined
  const products: PaniniPropertyProduct[] = []
  for (const r of list(d.products)) {
    const ps = str(r.slug)
    const pn = str(r.name)
    if (!ps || !pn) continue
    products.push({
      slug: ps,
      name: pn,
      season: str(r.season),
      editions: num(r.editions) ?? 0,
      sets: num(r.sets) ?? 0,
      fmv_total_usd: num(r.fmv_total_usd),
      listed_editions: num(r.listed_editions) ?? 0,
      sales_30d: num(r.sales_30d) ?? 0,
      sales_30d_volume_usd: num(r.sales_30d_volume_usd),
    })
  }
  if (products.length === 0) return null
  const top_editions: PaniniPropertyEdition[] = []
  for (const r of list(d.top_editions)) {
    const id = str(r.external_id)
    if (!id) continue
    top_editions.push({
      external_id: id,
      player_name: str(r.player_name),
      parallel: str(r.parallel),
      set_name: str(r.set_name),
      mint_cap: num(r.mint_cap),
      thumbnail_url: str(r.thumbnail_url),
      fmv_usd: num(r.fmv_usd),
      low_ask_usd: num(r.low_ask_usd),
    })
  }
  const top_sales_90d: PaniniPropertySale[] = []
  for (const r of list(d.top_sales_90d)) {
    const id = str(r.external_id)
    const sku = str(r.sku)
    const amount = num(r.amount_usd)
    const at = str(r.sold_at)
    if (!id || !sku || amount === null || !at) continue
    top_sales_90d.push({ external_id: id, player_name: str(r.player_name), parallel: str(r.parallel), sku, amount_usd: amount, sold_at: at })
  }
  const top_subjects: PaniniPropertySubject[] = []
  for (const r of list(d.top_subjects)) {
    const pn = str(r.player_name)
    if (!pn) continue
    top_subjects.push({ player_name: pn, editions: num(r.editions) ?? 0, priced_editions: num(r.priced_editions) ?? 0, fmv_total_usd: num(r.fmv_total_usd) })
  }
  return {
    slug,
    name,
    heading,
    category: str(prop.category) ?? "",
    subject_word: str(prop.subject_word) ?? "player",
    group_word: str(prop.group_word),
    team_league: str(prop.team_league),
    computed_at: str(d.computed_at),
    products,
    editions: num(totals.editions) ?? 0,
    priced_editions: num(totals.priced_editions) ?? 0,
    fmv_total_usd: num(totals.fmv_total_usd),
    listed_editions: num(totals.listed_editions) ?? 0,
    cheapest_ask_usd: num(totals.cheapest_ask_usd),
    sales_30d: num(totals.sales_30d) ?? 0,
    sales_30d_volume_usd: num(totals.sales_30d_volume_usd),
    newest_sale_at: str(totals.newest_sale_at),
    first_season: str(totals.first_season),
    last_season: str(totals.last_season),
    top_editions,
    top_sales_90d,
    top_subjects,
  }
}

// ⚠ 2026-11-27: this read cost ~1M buffers / 3-6 s for EVERY league until migration 20261127155238 (a SQL
// array helper inlined into a scan filter and re-ran per row), so the page passed its deadline and showed
// "Couldn't load this page". If this page degrades again, EXPLAIN (ANALYZE, BUFFERS) get_panini_property_page
// first; e2e/smoke.spec.ts asserts the heading.
//
// 2026-12-26: KEPT. Measured that night: the NBA read touched 149,656 blocks and took 13.4 s with about
// 1,500 of them off disk, against the 8 s limit below. The page is rendered on every request (the build
// lists /[collection]/property/[slug] as dynamic, so its `revalidate` keeps nothing), which made every
// visit run that read, and a visit that lost the race showed "Couldn't load this page" with no log line
// (the post-deploy smoke test did, once, five minutes after a deploy). The cost is the per-player totals
// (`per` in the function: every card of the league joined to its price); making that cheap is a database
// change and is not made here.
//
// What the keep does (lib/analytics/kept-read.ts holds the mechanism and its limits):
//   - an answer read in the last PROPERTY_KEEP_SECONDS is served with no database read;
//   - an older one is still served, up to PROPERTY_MAX_AGE_MS, while one refresh runs behind the request.
//     The rollup the page is built from is recomputed hourly, and the page prints "updated N ago" from the
//     answer's own `computed_at`, so a kept answer says how old its figures are;
//   - past that the request waits for a fresh read. If THAT read fails, an answer read no longer ago than
//     PROPERTY_LAST_ANSWER_MS is shown in its place, still with its own "updated N ago". Older than that,
//     or nothing kept: the page says it couldn't load, as before.
// What it does NOT do:
//   - the first visit to a league that has had no successful read for PROPERTY_LAST_ANSWER_MS still waits
//     on the full read and can still lose to the limit. Only a visit writes the kept copy;
//   - the refresh behind a request runs under the same limit as a visitor's read, and with fewer reads the
//     database is less likely to have the league's rows to hand. If refreshes keep failing, visits past
//     PROPERTY_MAX_AGE_MS wait out the limit and then get the last answer;
//   - a league that stops existing is still shown from its kept copy for up to PROPERTY_MAX_AGE_MS. Past
//     that the fresh read says "no such league" and that IS the answer (`isAnswer` below): a 404, with
//     no last answer in its place.
//
// ONLY A LEAGUE THAT EXISTS IS KEPT. The slug comes from the URL, so "no such league" (the function's
// NULL) is thrown as NoSuchProperty and never kept: an invented slug costs one read, as it did before,
// and leaves nothing behind. There are 17 leagues and brands (12-26).
export const PROPERTY_KEEP_SECONDS = 1800
export const PROPERTY_MAX_AGE_MS = 2 * 60 * 60_000
export const PROPERTY_LAST_ANSWER_MS = 24 * 60 * 60_000

class NoSuchProperty extends Error {}

const readAtOf = (v: { readAt?: unknown } | null | undefined): number | null =>
  v && typeof v.readAt === "number" && Number.isFinite(v.readAt) ? v.readAt : null

/** For a log line: the slug is the visitor's text. */
const quoted = (slug: string) => JSON.stringify(String(slug).slice(0, 60))

interface KeptPropertyPage {
  page: PaniniPropertyPage
  readAt: number
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function readPropertyPageOrThrow(slug: string, db: any): Promise<KeptPropertyPage> {
  const { data, error } = await withQueryDeadline<unknown>(
    db.rpc("get_panini_property_page", { p_slug: slug, p_limit: 12 }),
    "panini/property-page",
    apiReadTimeoutMs(),
  )
  if (error) throw new Error(`get_panini_property_page failed (${error.code ?? "no code"}): ${error.message}`)
  const page = toPropertyPage(data)
  if (page === undefined) throw new Error("the answer is not a property page")
  if (page === null) throw new NoSuchProperty(slug)
  // Checked HERE, before anything is kept: an answer for another league must not be kept under this one.
  if (page.slug !== slug) throw new Error("the answer is another league's page")
  return { page, readAt: Date.now() }
}

const keptPropertyPage = keptReader<KeptPropertyPage>({
  // Bump when PaniniPropertyPage's shape changes: nothing else retires a kept copy.
  cacheKey: "panini-property-page-v1",
  label: "panini/property-page",
  keepSeconds: PROPERTY_KEEP_SECONDS,
  maxAgeMs: PROPERTY_MAX_AGE_MS,
  lastAnswerMs: PROPERTY_LAST_ANSWER_MS,
  isAnswer: (e) => e instanceof NoSuchProperty,
  read: (slug) => readPropertyPageOrThrow(slug, supabaseAdmin),
  readAtMs: readAtOf,
})

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function readPaniniPropertyPage(slug: string, db?: any): Promise<PaniniPropertyPageRead> {
  try {
    const kept = db === undefined ? await keptPropertyPage(slug) : await readPropertyPageOrThrow(slug, db)
    // A kept copy is JSON that came back from a store: check it again before calling it a page.
    if (!kept || !rec(kept.page) || kept.page.slug !== slug || !Array.isArray(kept.page.products) || kept.page.products.length === 0) {
      throw new Error("the kept answer is not this league's page")
    }
    return { ok: true, page: kept.page }
  } catch (e) {
    if (e instanceof NoSuchProperty) return { ok: true, page: null }
    // The cause was dropped here until 12-26: the page said it couldn't load and nothing was logged.
    console.error(`[panini/property-page] read failed for ${quoted(slug)}: ${e instanceof Error ? e.message : String(e)}`)
    return { ok: false, page: null }
  }
}

/** Shared by the segment layout, generateMetadata and the page: one read per request. */
export const fetchPaniniPropertyPage = cache((slug: string) => readPaniniPropertyPage(slug))

// ── Teams / nations / clubs / clans of a league or brand (2026-11-26, migration 20261126214413) ─────────

export interface PaniniPropertyGroup {
  name: string
  editions: number
  priced_editions: number
  fmv_total_usd: number | null
}

export interface PaniniPropertyGroups {
  group_word: string | null
  /** Cards of the league RPC has seen, and how many of them name a group — the section's honest denominator. */
  editions_total: number
  editions_named: number
  groups_total: number
  groups: PaniniPropertyGroup[]
}

/** Pure parse; null = unknown league OR not the expected shape — either way the section is left out. */
export function toPropertyGroups(data: unknown): PaniniPropertyGroups | null {
  const d = rec(data)
  if (!d || !Array.isArray(d.groups)) return null
  const groups: PaniniPropertyGroup[] = []
  for (const r of list(d.groups)) {
    const name = str(r.name)
    if (!name) continue
    groups.push({ name, editions: num(r.editions) ?? 0, priced_editions: num(r.priced_editions) ?? 0, fmv_total_usd: num(r.fmv_total_usd) })
  }
  return { group_word: str(d.group_word), editions_total: num(d.editions_total) ?? 0, editions_named: num(d.editions_named) ?? 0, groups_total: num(d.groups_total) ?? groups.length, groups }
}

// 2026-12-26: kept (80,023 blocks a call on average, slowest 14.6 s), on the page's terms with ONE
// difference: NO `lastAnswerMs`. The section prints no time of its own (the page's "updated N ago" comes
// from the page read, a separate kept copy), so an answer from this morning shown under "updated 10
// minutes ago" would look current. Past PROPERTY_MAX_AGE_MS a failed fresh read leaves the section out.
// A failed read used to take the section off the page and say nothing anywhere: it is logged now.
// NULL from the function means no such league and is never kept, for the reason given above. An answer
// of the wrong shape is a failed read, and is logged as one.
interface KeptPropertyGroups {
  groups: PaniniPropertyGroups
  readAt: number
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function readPropertyGroupsOrThrow(slug: string, db: any): Promise<KeptPropertyGroups> {
  const { data, error } = await withQueryDeadline<unknown>(
    db.rpc("get_panini_property_groups", { p_slug: slug, p_limit: 12 }),
    "panini/property-groups",
    apiReadTimeoutMs(),
  )
  if (error) throw new Error(`get_panini_property_groups failed (${error.code ?? "no code"}): ${error.message}`)
  if (data === null || data === undefined) throw new NoSuchProperty(slug)
  const groups = toPropertyGroups(data)
  if (groups === null) throw new Error("the answer is not a list of groups")
  return { groups, readAt: Date.now() }
}

const keptPropertyGroups = keptReader<KeptPropertyGroups>({
  // Bump when PaniniPropertyGroups' shape changes: nothing else retires a kept copy.
  cacheKey: "panini-property-groups-v1",
  label: "panini/property-groups",
  keepSeconds: PROPERTY_KEEP_SECONDS,
  maxAgeMs: PROPERTY_MAX_AGE_MS,
  read: (slug) => readPropertyGroupsOrThrow(slug, supabaseAdmin),
  readAtMs: readAtOf,
})

/** An optional section: a failed read is null and the page renders without it (it states no absence). */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function readPaniniPropertyGroups(slug: string, db?: any): Promise<PaniniPropertyGroups | null> {
  try {
    const kept = db === undefined ? await keptPropertyGroups(slug) : await readPropertyGroupsOrThrow(slug, db)
    if (!kept || !rec(kept.groups) || !Array.isArray(kept.groups.groups)) throw new Error("the kept answer is not a list of groups")
    return kept.groups
  } catch (e) {
    if (!(e instanceof NoSuchProperty)) {
      console.error(`[panini/property-groups] read failed for ${quoted(slug)}: ${e instanceof Error ? e.message : String(e)}`)
    }
    return null
  }
}

export const fetchPaniniPropertyGroups = cache((slug: string) => readPaniniPropertyGroups(slug))
