// lib/flow-items/mfl-browse.ts
//
// Browsing MFL's three collections (2026-12-24, Trevor: "a smooth UI for navigating all of the MFL
// collections"): every Club RPC has read, and MFL's Pack types. Players have their own catalog reader
// (readMflPlayerCatalog). Read-only over tables the MFL lanes already fill.
//
// Every read is one of three states, as in read.ts: ok:false (it failed), ok + empty, ok + rows. The Club
// list is paged; a page that fails fails the whole read, so a partial list can never pass for the full one.

import { unstable_cache } from "next/cache"
import { cspAllowsStoredHost } from "@/lib/media/stored-host-census"
import { supabaseAdmin } from "@/lib/supabase"
// Every bounded read in this file is the LOGGED one: these readers hand a failure back as
// `{ ok: false }` and their callers do not log it (lib/api/logged-bounded-read.ts).
import { loggedBoundedRead as boundedRead } from "@/lib/api/logged-bounded-read"
import { MFL_COLLECTION_ID, TRANSFER_MAX_USD } from "@/lib/flow-items/registry"
import type { Read } from "@/lib/flow-items/read"

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const db = supabaseAdmin as any

const PAGE = 1000
const MAX_CLUB_PAGES = 30
/** One instance keeps a complete read this long and shares one in-flight read (the ladder cache's rule: a failure is never kept). */
export const MFL_BROWSE_TTL_MS = 10 * 60_000

function cached<T>(load: () => Promise<Read<T>>) {
  let hit: { at: number; value: T } | null = null
  let inflight: Promise<Read<T>> | null = null
  return {
    async get(now: () => number = Date.now): Promise<Read<T>> {
      if (hit && now() - hit.at < MFL_BROWSE_TTL_MS) return { ok: true, value: hit.value }
      if (inflight) return inflight
      inflight = load()
        .then((r) => {
          if (r.ok) hit = { at: now(), value: r.value }
          return r
        })
        .finally(() => { inflight = null })
      return inflight
    },
    reset() { hit = null; inflight = null },
  }
}

const fail = (e: unknown): { ok: false; error: string } => ({ ok: false, error: e instanceof Error ? e.message : String(e) })

// ── Clubs ───────────────────────────────────────────────────────────────────────────────────

export interface MflClub {
  id: number
  name: string
  imageUrl: string | null
  division: number | null
  /** MFL's own code, e.g. SAUDI_ARABIA. */
  country: string | null
  city: string | null
  /** False = a licence nobody has founded a Club on yet (MFL's own licence art, no Club name). */
  founded: boolean
}

const SMALL = new Set(["AND", "OF", "THE"])
const COUNTRY_NAMES: Record<string, string> = { COTE_D_IVOIRE: "Côte d'Ivoire", KOREA_REPUBLIC: "South Korea", CHINA_PR: "China", REPUBLIC_OF_IRELAND: "Ireland" }

/** "SAUDI_ARABIA" → "Saudi Arabia". */
export function countryLabel(code: string): string {
  if (Object.prototype.hasOwnProperty.call(COUNTRY_NAMES, code)) return COUNTRY_NAMES[code]
  return code
    .split("_")
    .filter(Boolean)
    .map((w, i) => (i > 0 && SMALL.has(w) ? w.toLowerCase() : w.charAt(0) + w.slice(1).toLowerCase()))
    .join(" ")
}

function toClub(r: Record<string, unknown>): MflClub | null {
  const id = Number(r.nft_id)
  if (!Number.isSafeInteger(id) || id < 1) return null
  const image = typeof r.image_url === "string" && r.image_url ? r.image_url : null
  const text = (v: unknown) => (typeof v === "string" && v.trim() !== "" ? v.trim() : null)
  return {
    id,
    name: text(r.name) ?? `Club #${id}`,
    imageUrl: image,
    division: r.division === null || r.division === undefined ? null : Number(r.division),
    country: text(r.country),
    city: text(r.city),
    founded: !(image && image.includes("/licenses/")),
  }
}

async function loadClubs(): Promise<Read<MflClub[]>> {
  try {
    const page = (n: number, withCount: boolean) =>
      boundedRead(
        db
          .from("flow_items")
          .select("nft_id,name,image_url,division,country:traits->>country,city:traits->>city", withCount ? { count: "exact" } : undefined)
          .eq("collection_id", MFL_COLLECTION_ID)
          .eq("kind", "club")
          .order("nft_id", { ascending: true })
          .range(n * PAGE, n * PAGE + PAGE - 1),
        "flow-items/mfl-clubs",
      )
    const first = await page(0, true)
    if (first.error || !Array.isArray(first.data)) return fail(first.error?.message ?? "no data")
    if (typeof first.count !== "number") return fail("clubs: no count")
    const pages = Math.ceil(first.count / PAGE)
    if (pages > MAX_CLUB_PAGES) return fail(`clubs: ${first.count} rows is past the ${MAX_CLUB_PAGES}-page limit`)
    const rest = await Promise.all(Array.from({ length: Math.max(0, pages - 1) }, (_, i) => page(i + 1, false)))
    const rows = [...first.data]
    for (const r of rest) {
      if (r.error || !Array.isArray(r.data)) return fail(r.error?.message ?? "no data")
      rows.push(...r.data)
    }
    // A page that came back short is a partial list, not a smaller league.
    if (rows.length < first.count) return fail(`clubs: read ${rows.length} of ${first.count}`)
    const out: MflClub[] = []
    for (const r of rows as Array<Record<string, unknown>>) {
      const c = toClub(r)
      if (!c) return fail("clubs: unreadable row")
      out.push(c)
    }
    return { ok: true, value: out }
  } catch (e) {
    return fail(e)
  }
}

// The list is one row per Club, ~3,500 of them scattered over the table, so the first read after a quiet spell
// fetches them from disk and can pass the 8 s bound: on 2026-12-24 the first live visit to the Clubs page said it
// could not load. So one good list is shared by every server instance: past ten minutes a visitor still gets it at
// once while a new one is read behind them, and a refresh that fails leaves it in place. A failure is never
// stored (it throws). Rows are kept as tuples, without the art host's name: Next refuses an entry over 2 MB, and MFL has
// 11,537 Clubs.
const ART_HOST = "https://d13e14gtps4iwl.cloudfront.net/"
type ClubRow = [number, string, string | null, number | null, string | null, string | null, 0 | 1]
class ClubsReadError extends Error {}

/** Two tries: a read cut off at the bound has already pulled most of its rows into memory for the second. */
async function loadClubsTwice(): Promise<Read<MflClub[]>> {
  const first = await loadClubs()
  return first.ok ? first : loadClubs()
}

const sharedClubs = unstable_cache(
  async (): Promise<ClubRow[]> => {
    const r = await loadClubsTwice()
    if (!r.ok) throw new ClubsReadError(r.error)
    return r.value.map((c) => [c.id, c.name, c.imageUrl?.startsWith(ART_HOST) ? `~${c.imageUrl.slice(ART_HOST.length)}` : c.imageUrl, c.division, c.country, c.city, c.founded ? 1 : 0])
  },
  ["mfl-clubs-v1"],
  { revalidate: MFL_BROWSE_TTL_MS / 1000, tags: ["mfl-clubs"] },
)

async function loadSharedClubs(): Promise<Read<MflClub[]>> {
  try {
    const rows = await sharedClubs()
    return { ok: true, value: rows.map(([id, name, image, division, country, city, founded]) => ({ id, name, imageUrl: image?.startsWith("~") ? ART_HOST + image.slice(1) : image, division, country, city, founded: founded === 1 })) }
  } catch (e) {
    if (e instanceof ClubsReadError) return fail(e)
    // The cache itself is unavailable (no Next request scope, store down): that is not a failed read.
    return loadClubsTwice()
  }
}

const clubCache = cached(loadSharedClubs)
export const readMflClubs = (now?: () => number) => clubCache.get(now)

export const CLUB_SORTS = ["division", "name"] as const
export type ClubSort = (typeof CLUB_SORTS)[number]
export const CLUBS_PER_PAGE = 48

export interface ClubQuery {
  q?: string | null
  division?: number | null
  country?: string | null
  sort?: ClubSort
  page?: number
}

/** A Clubs-section address with these filters. */
export function clubsHref(p: Partial<Record<"q" | "division" | "country" | "sort" | "page", string | number | null>>): string {
  const u = new URLSearchParams({ view: "clubs" })
  for (const [k, v] of Object.entries(p)) if (v !== null && v !== undefined && v !== "") u.set(k, String(v))
  return `/mfl/market?${u.toString()}`
}

/** A Club's country as text, or null. */
export const cleanClubCountry = (code: string | null): string | null => (code ? countryLabel(code) : null)

const fold = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase()

export interface ClubBrowse {
  rows: MflClub[]
  /** Clubs matching the filters. */
  matched: number
  /** Founded Clubs RPC has read, before any filter. */
  founded: number
  page: number
  hasMore: boolean
  divisions: Array<{ division: number; clubs: number }>
  countries: Array<{ code: string; label: string; clubs: number }>
}

/** Pure: one page of founded Clubs. Division counts ignore the division filter, so every chip stays reachable. */
export function browseClubs(all: MflClub[], q: ClubQuery): ClubBrowse {
  const founded = all.filter((c) => c.founded)
  const needle = q.q ? fold(q.q) : null
  const byName = needle ? founded.filter((c) => fold(c.name).includes(needle) || (c.city !== null && fold(c.city).includes(needle))) : founded
  const inCountry = q.country ? byName.filter((c) => c.country === q.country) : byName
  const divisions = new Map<number, number>()
  for (const c of inCountry) if (c.division !== null) divisions.set(c.division, (divisions.get(c.division) ?? 0) + 1)
  const countries = new Map<string, number>()
  for (const c of founded) if (c.country) countries.set(c.country, (countries.get(c.country) ?? 0) + 1)
  const hit = q.division != null ? inCountry.filter((c) => c.division === q.division) : inCountry
  const name = (a: MflClub, b: MflClub) => a.name.localeCompare(b.name, "en", { sensitivity: "base" }) || a.id - b.id
  const sorted = [...hit].sort(q.sort === "name" ? name : (a, b) => (a.division ?? 99) - (b.division ?? 99) || name(a, b))
  const pages = Math.max(1, Math.ceil(sorted.length / CLUBS_PER_PAGE))
  const page = Math.min(Math.max(1, q.page ?? 1), pages)
  return {
    rows: sorted.slice((page - 1) * CLUBS_PER_PAGE, page * CLUBS_PER_PAGE),
    matched: sorted.length,
    founded: founded.length,
    page,
    hasMore: page < pages,
    divisions: [...divisions.entries()].map(([division, clubs]) => ({ division, clubs })).sort((a, b) => a.division - b.division),
    countries: [...countries.entries()].map(([code, clubs]) => ({ code, label: countryLabel(code), clubs })).sort((a, b) => a.label.localeCompare(b.label, "en")),
  }
}

/** The latest real sale (≥ $1, not a wallet-to-wallet move) of each of these Clubs. A Club absent from the map has none on record. */
export async function readLastClubSales(ids: number[]): Promise<Read<Map<number, { priceUsd: number; soldAt: string }>>> {
  if (ids.length === 0) return { ok: true, value: new Map() }
  try {
    const { data, error } = await boundedRead(
      db.from("flow_item_sales").select("nft_id,price_usd,sold_at").eq("collection_id", MFL_COLLECTION_ID).eq("kind", "club").eq("is_primary", false).gte("price_usd", 1).in("nft_id", ids)
        .order("sold_at", { ascending: false }).order("id", { ascending: false }).limit(PAGE),
      "flow-items/mfl-club-last-sales",
    )
    if (error || !Array.isArray(data)) return fail(error?.message ?? "no data")
    const out = new Map<number, { priceUsd: number; soldAt: string }>()
    for (const r of data as Array<{ nft_id: number | string; price_usd: number | string; sold_at: string }>) {
      const id = Number(r.nft_id)
      if (!out.has(id)) out.set(id, { priceUsd: Number(r.price_usd), soldAt: r.sold_at })
    }
    // Newest first and capped: at the cap an older Club's last sale could be cut off, so its absence proves nothing.
    if (data.length >= PAGE) return fail("club sales: more rows than one read returns")
    return { ok: true, value: out }
  } catch (e) {
    return fail(e)
  }
}

// ── Pack types ──────────────────────────────────────────────────────────────────────────────

export interface PackSlot {
  /** What the slot gives: COMMON / LIMITED / UNCOMMON / RARE / LEGENDARY / CLUB … */
  type: string
  count: number
  /** MFL's own chances by rarity, percent, highest first; zero chances left out. */
  chances: Array<{ rarity: string; pct: number }>
}

export interface MflPackType {
  /** The lowest template id of the type: its page address. */
  id: number
  /** Every template with the same name and slots (MFL re-releases a type under a new id). */
  templateIds: number[]
  name: string
  tier: string | null
  imageUrl: string | null
  openable: boolean
  slots: PackSlot[]
  /** Packs of this type minted, all releases, when RPC last read MFL's catalog. */
  minted: number
  readAt: string | null
}

/** Pure: `mfl_pack_templates.slots` → slots, or [] when the type has none (a bundle, a pass). */
export function parseSlots(v: unknown): PackSlot[] {
  if (!Array.isArray(v)) return []
  const out: PackSlot[] = []
  for (const s of v as Array<Record<string, unknown>>) {
    const count = Number(s?.count)
    if (typeof s?.type !== "string" || !Number.isInteger(count) || count < 1) continue
    const chances = Object.entries((s.chances ?? {}) as Record<string, unknown>)
      .map(([rarity, pct]) => ({ rarity, pct: Number(pct) }))
      .filter((c) => Number.isFinite(c.pct) && c.pct > 0)
      .sort((a, b) => b.pct - a.pct)
    out.push({ type: s.type, count, chances })
  }
  return out
}

/** Pure: a slots value as text that does not depend on key order (two re-releases must compare equal). */
function slotsKey(v: unknown): string {
  const norm = (x: unknown): unknown =>
    Array.isArray(x) ? x.map(norm) : x && typeof x === "object" ? Object.fromEntries(Object.entries(x as Record<string, unknown>).sort(([a], [b]) => a.localeCompare(b)).map(([k, y]) => [k, norm(y)])) : x
  return JSON.stringify(norm(v ?? []))
}

/** Pure: Pack art a page may load. Two of MFL's test templates sit on a host outside the page's image policy, which would draw a broken picture; those show no art. */
export function showableArt(url: unknown): url is string {
  if (typeof url !== "string" || !URL.canParse(url)) return false
  return cspAllowsStoredHost("image", new URL(url).host)
}

/** Pure: MFL's templates → Pack types. MFL's own test templates and types never minted are not products. */
export function packTypesFrom(rows: Array<Record<string, unknown>>): MflPackType[] {
  const groups = new Map<string, Array<Record<string, unknown>>>()
  for (const r of rows) {
    const key = `${String(r.name)}|${slotsKey(r.slots)}`
    groups.set(key, [...(groups.get(key) ?? []), r])
  }
  const out: MflPackType[] = []
  for (const g of groups.values()) {
    const sorted = [...g].sort((a, b) => Number(a.id) - Number(b.id))
    const newest = sorted[sorted.length - 1]
    const name = String(newest.name ?? "").trim()
    const minted = sorted.reduce((a, r) => a + (Number(r.current_supply) || 0), 0)
    if (!name || /testing/i.test(name) || minted <= 0) continue
    out.push({
      id: Number(sorted[0].id),
      templateIds: sorted.map((r) => Number(r.id)),
      name,
      tier: typeof newest.type === "string" ? newest.type : null,
      imageUrl: ([...sorted].reverse().find((r) => showableArt(r.image_url))?.image_url as string | undefined) ?? null,
      openable: sorted.some((r) => r.is_openable === true),
      slots: parseSlots(newest.slots),
      minted,
      readAt: typeof newest.read_at === "string" ? newest.read_at : null,
    })
  }
  return out.sort((a, b) => a.id - b.id)
}

async function loadPackTypes(): Promise<Read<MflPackType[]>> {
  try {
    const { data, error } = await boundedRead(
      db.from("mfl_pack_templates").select("id,name,type,image_url,is_openable,slots,current_supply,read_at").order("id", { ascending: true }).limit(PAGE),
      "flow-items/mfl-pack-types",
    )
    if (error || !Array.isArray(data)) return fail(error?.message ?? "no data")
    return { ok: true, value: packTypesFrom(data as Array<Record<string, unknown>>) }
  } catch (e) {
    return fail(e)
  }
}

const packTypeCache = cached(loadPackTypes)
export const readMflPackTypes = (now?: () => number) => packTypeCache.get(now)

/** A Pack type's page. */
export const packTypeHref = (id: number): string => `/mfl/item/pack-type/${id}`

/** Pure: the type a template id belongs to (any release), or null. */
export function packTypeOf(types: MflPackType[], templateId: number | null | undefined): MflPackType | null {
  if (templateId === null || templateId === undefined) return null
  return types.find((t) => t.templateIds.includes(templateId)) ?? null
}

/** The type of one Pack, from its mint record. ok + null = RPC never saw it minted (or its template is not a product). */
export async function readMflPackTypeForPack(packId: number): Promise<Read<MflPackType | null>> {
  try {
    const [mint, types] = await Promise.all([
      boundedRead(db.from("mfl_pack_mints").select("template_id").eq("pack_id", packId).maybeSingle(), "flow-items/mfl-pack-mint"),
      readMflPackTypes(),
    ])
    if (mint.error) return fail(mint.error.message ?? "read failed")
    if (!types.ok) return types
    const tpl = (mint.data as { template_id?: number | string } | null)?.template_id
    return { ok: true, value: packTypeOf(types.value, tpl === undefined ? null : Number(tpl)) }
  } catch (e) {
    return fail(e)
  }
}

export interface PackTypeSale {
  nftId: number
  templateId: number | null
  priceUsd: number
  soldAt: string
  isPrimary: boolean
  venue: string
  tx: string
}

/** The Pack sales a type page looks through: the newest this many, any type. */
export const PACK_SALES_WINDOW = 1000
const MINT_CHUNK = 250

async function loadRecentPackSales(): Promise<Read<PackTypeSale[]>> {
  try {
    const { data, error } = await boundedRead(
      db.from("flow_item_sales").select("nft_id,price_usd,sold_at,is_primary,venue,transaction_hash").eq("collection_id", MFL_COLLECTION_ID).eq("kind", "pack").gt("price_usd", TRANSFER_MAX_USD)
        .order("sold_at", { ascending: false }).order("id", { ascending: false }).limit(PACK_SALES_WINDOW),
      "flow-items/mfl-pack-sales",
    )
    if (error || !Array.isArray(data)) return fail(error?.message ?? "no data")
    const rows = data as Array<{ nft_id: number | string; price_usd: number | string; sold_at: string; is_primary: boolean | null; venue: string | null; transaction_hash: string }>
    const ids = [...new Set(rows.map((r) => Number(r.nft_id)))]
    const chunks: number[][] = []
    for (let i = 0; i < ids.length; i += MINT_CHUNK) chunks.push(ids.slice(i, i + MINT_CHUNK))
    const mints = await Promise.all(chunks.map((c) => boundedRead(db.from("mfl_pack_mints").select("pack_id,template_id").in("pack_id", c), "flow-items/mfl-pack-sale-mints")))
    const tpl = new Map<number, number>()
    for (const m of mints) {
      if (m.error || !Array.isArray(m.data)) return fail(m.error?.message ?? "no data")
      for (const r of m.data as Array<{ pack_id: number | string; template_id: number | string }>) tpl.set(Number(r.pack_id), Number(r.template_id))
    }
    return {
      ok: true,
      value: rows.map((r) => ({
        nftId: Number(r.nft_id),
        templateId: tpl.get(Number(r.nft_id)) ?? null,
        priceUsd: Number(r.price_usd),
        soldAt: r.sold_at,
        isPrimary: r.is_primary === true,
        venue: r.venue ?? "",
        tx: r.transaction_hash,
      })),
    }
  } catch (e) {
    return fail(e)
  }
}

const packSalesCache = cached(loadRecentPackSales)
export const readRecentPackSales = (now?: () => number) => packSalesCache.get(now)

// ── Promotions and relegations ──────────────────────────────────────────────────────────────

/** A Club found in another division than at its last read: it moved between `oldReadAt` and `seenAt`. Division 1 is the top. */
export interface ClubMove { from: number; to: number; oldReadAt: string | null; seenAt: string }
export interface DivisionMoves { promoted: number; relegated: number; rows: Array<ClubMove & { id: number; name: string }> }

const toMove = (r: Record<string, unknown>): ClubMove | null => {
  const [from, to] = [Number(r.old_division), Number(r.new_division)]
  if (!Number.isInteger(from) || !Number.isInteger(to) || from === to || typeof r.seen_at !== "string") return null
  return { from, to, oldReadAt: typeof r.old_read_at === "string" ? r.old_read_at : null, seenAt: r.seen_at }
}

export const MOVES_DAYS = 45

/** Every Club RPC saw change division in the last MOVES_DAYS (get_mfl_division_moves), top divisions first. */
export async function readDivisionMoves(limit = 60): Promise<Read<DivisionMoves>> {
  try {
    const { data, error } = await boundedRead(db.rpc("get_mfl_division_moves", { p_days: MOVES_DAYS, p_limit: limit }), "flow-items/mfl-division-moves")
    const d = (data ?? null) as Record<string, unknown> | null
    if (error || !d || !Array.isArray(d.rows) || !Number.isInteger(Number(d.promoted)) || !Number.isInteger(Number(d.relegated))) return fail(error?.message ?? "division moves: unexpected shape")
    const rows: DivisionMoves["rows"] = []
    for (const r of d.rows as Array<Record<string, unknown>>) {
      const m = toMove(r)
      const id = Number(r.club_id)
      if (m && Number.isSafeInteger(id)) rows.push({ ...m, id, name: typeof r.name === "string" && r.name ? r.name : `Club #${id}` })
    }
    return { ok: true, value: { promoted: Number(d.promoted), relegated: Number(d.relegated), rows } }
  } catch (e) {
    return fail(e)
  }
}

/** One Club's latest move, or null when RPC has seen none (which is not "it never moved"). */
export async function readClubMove(clubId: number): Promise<Read<ClubMove | null>> {
  try {
    const { data, error } = await boundedRead(
      db.from("mfl_club_division_changes").select("old_division,new_division,old_read_at,seen_at").eq("club_id", clubId).order("seen_at", { ascending: false }).limit(1),
      "flow-items/mfl-club-move",
    )
    if (error || !Array.isArray(data)) return fail(error?.message ?? "no data")
    return { ok: true, value: data.length ? toMove(data[0] as Record<string, unknown>) : null }
  } catch (e) {
    return fail(e)
  }
}

// ── What a Pack type pulled ─────────────────────────────────────────────────────────────────

export interface PackTypePulls {
  /** Openings of this type in the last 90 days, and by how many collectors. */
  opened: number
  openers: number
  /** Players from openings RPC could match to their delivery, with a rating read. */
  rated: number
  /** Rating group (its lowest rating; 0 = under 55) → Players, highest group first. */
  bands: Array<{ from: number; players: number }>
  best: Array<{ id: number; name: string | null; overall: number; positions: string[]; deliveredAt: string | null }>
  computedAt: string
}

/** What came out of one Pack type's openings (mfl_pack_type_stats, rebuilt daily). ok + null = not computed for this type yet. */
export async function readPackTypePulls(id: number): Promise<Read<PackTypePulls | null>> {
  try {
    const { data, error } = await boundedRead(
      db.from("mfl_pack_type_stats").select("opened_90d,openers_90d,pulled_rated_90d,ratings,best,computed_at").eq("id", id).maybeSingle(),
      "flow-items/mfl-pack-pulls",
    )
    if (error) return fail(error.message ?? "read failed")
    if (!data) return { ok: true, value: null }
    const d = data as Record<string, unknown>
    if (!Array.isArray(d.ratings) || !Array.isArray(d.best) || typeof d.computed_at !== "string") return fail("pack pulls: unexpected shape")
    return {
      ok: true,
      value: {
        opened: Number(d.opened_90d),
        openers: Number(d.openers_90d),
        rated: Number(d.pulled_rated_90d),
        bands: (d.ratings as Array<Record<string, unknown>>).map((b) => ({ from: Number(b.band), players: Number(b.players) })).sort((a, b) => b.from - a.from),
        best: (d.best as Array<Record<string, unknown>>).map((b) => ({
          id: Number(b.nft_id), name: typeof b.name === "string" && b.name ? b.name : null, overall: Number(b.overall),
          positions: Array.isArray(b.positions) ? (b.positions as string[]) : [], deliveredAt: typeof b.delivered_at === "string" ? b.delivered_at : null,
        })),
        computedAt: d.computed_at,
      },
    }
  } catch (e) {
    return fail(e)
  }
}

/** Tests only: forget every cached list. */
export function __resetMflBrowseCaches(): void {
  clubCache.reset()
  packTypeCache.reset()
  packSalesCache.reset()
}
