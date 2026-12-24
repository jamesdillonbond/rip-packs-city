// lib/sealed/set-singles.ts
//
// What is inside a set's packs, for /sealed/set/<id> (2026-12-24): the dearest single cards and, where a pull-rate study
// is on file, what a pack's hits average against the pack's own price. Three states: "none" (the catalogue has no single
// cards for the set — Magic, Japanese Pokémon), "failed" (the page says so; the sealed prices above it stand on their
// own), "ok".
//
// Read straight from the TCGCSV tables (no database function): a set is at most a few hundred cards. The arithmetic is
// the same as get_tcg_set_overview (/admin/tcg-sets); on Journey Together's 190 cards the two agreed to the cent on
// 2026-12-24 ($1.19 of hits a pack, $78.74 top card):
//   - a card's price is its main printing — Holofoil, then Normal, then the highest. A reverse holo price is used only
//     for a card that has no other price (280 of Ascended Heroes' 575 cards come only that way), and the page names the
//     printing. Such a card never enters the hit average, which the study measured without reverse holos;
//   - "(… Ball Pattern)" cards are their own rarity, because they come from their own pack slot;
//   - the hit value is unknown when any rated rarity has no priced card, never a smaller sum.
// A price more than 14 days older than the set's newest is dropped: the nightly refresh only writes what TCGplayer still
// prices, so a card it stopped pricing would otherwise keep its last price for ever.

import { unstable_cache } from "next/cache"
import { supabaseAdmin } from "@/lib/supabase"
import { withBoardBudget } from "@/lib/insights/board-page-fetch"
import { SEALED_CACHE_SECONDS } from "@/lib/sealed/public-board"

export type SetSingle = { single_id: string; name: string; card_number: string | null; rarity: string; image_url: string | null; tcgplayer_url: string | null; printing: string | null; market_usd: number }
export type SetRate = { rarity: string; per_pack: number; cards: number; priced: number; avg_usd: number | null }
export type SetSingles = {
  cards: number
  priced: number
  priced_on: string | null
  top: SetSingle[]
  rates: SetRate[]
  /** Sum of rate × average price over the rated hit rarities; null without a study or when one has no price. */
  hit_usd: number | null
  study: { source: string; sample_packs: number | null; kind: string } | null
  pack: { product_id: string; name: string; market_usd: number; priced_on: string } | null
}
export type SetSinglesRead = { state: "ok"; data: SetSingles } | { state: "none" } | { state: "failed" }

export type SingleRow = {
  id: string
  name: string
  card_number: string | null
  rarity: string | null
  image_url: string | null
  tcgplayer_url: string | null
  tcg_single_prices: { sub_type: string; market_usd: number | string | null; priced_on: string | null }[] | null
}
export type RateRow = { rarity: string; per_pack: number | string; source: string; sample_packs: number | null; source_kind: string }
export type PackRow = { product_id: string; name: string; market_usd: number; priced_on: string }

const TOP = 10
const STALE_DAYS = 14
const day = (s: string) => Date.parse(`${s.slice(0, 10)}T00:00:00Z`) / 86_400_000

/** "1 in 9 packs", or "1.3 per pack" for a rarity that shows up more often than not. */
export function oddsText(perPack: number): string {
  if (!(perPack > 0)) return "—"
  return perPack >= 1 ? `${perPack.toFixed(1)} per pack` : `1 in ${Math.round(1 / perPack).toLocaleString("en-US")} packs`
}

/** The study's name without the article id kept in our record. */
export function studyName(source: string): string {
  return source.replace(/\s*\(.*$/, "").trim()
}

const rarityOf = (r: SingleRow) => `${r.rarity ?? "Unknown"}${/\(([a-z ]+ )?ball pattern\)/i.test(r.name) ? " (Ball pattern)" : ""}`

/** The set's own booster pack: not sleeved, a blister, a bundle or a Fun Pack. */
export function isPlainBoosterPack(name: string): boolean {
  return /booster pack$/i.test(name) && !/sleeved|blister|bundle|fun pack/i.test(name)
}

export function buildSetSingles(rows: SingleRow[], rates: RateRow[], pack: PackRow | null): SetSingles {
  const prices = rows.flatMap((r) => (r.tcg_single_prices ?? []).filter((p) => Number(p.market_usd) > 0 && p.priced_on))
  const newest = prices.reduce<string | null>((a, p) => (a == null || (p.priced_on as string) > a ? (p.priced_on as string) : a), null)
  const reverse = (t: string) => /^reverse/i.test(t)
  const rank = (t: string) => (t === "Holofoil" ? 2 : t === "Normal" ? 1 : reverse(t) ? -1 : 0)
  const cards = rows.map((r) => {
    const best = (r.tcg_single_prices ?? [])
      .filter((p) => Number(p.market_usd) > 0 && p.priced_on && newest && day(p.priced_on) >= day(newest) - STALE_DAYS)
      .sort((a, b) => rank(b.sub_type) - rank(a.sub_type) || Number(b.market_usd) - Number(a.market_usd))[0]
    return { row: r, rarity: rarityOf(r), usd: best ? Number(best.market_usd) : null, printing: best?.sub_type ?? null }
  })
  const priced = cards.filter((c): c is typeof c & { usd: number } => c.usd != null)
  const rated: (SetRate & { avg: number | null })[] = rates
    .map((r) => {
      const of = cards.filter((c) => c.rarity === r.rarity && !(c.printing && reverse(c.printing)))
      const vals = of.map((c) => c.usd).filter((x): x is number => x != null)
      const avg = vals.length > 0 ? vals.reduce((a, b) => a + b, 0) / vals.length : null
      return { rarity: r.rarity, per_pack: Number(r.per_pack), cards: of.length, priced: vals.length, avg_usd: avg == null ? null : Math.round(avg * 100) / 100, avg }
    })
    .sort((a, b) => b.per_pack - a.per_pack || a.rarity.localeCompare(b.rarity))
  const known = rated.length > 0 && rated.every((r) => r.avg != null)
  return {
    cards: rows.length,
    priced: priced.length,
    priced_on: newest,
    top: [...priced].sort((a, b) => b.usd - a.usd || a.row.id.localeCompare(b.row.id)).slice(0, TOP).map((c) => ({
      single_id: c.row.id, name: c.row.name, card_number: c.row.card_number, rarity: c.rarity, image_url: c.row.image_url, tcgplayer_url: c.row.tcgplayer_url, printing: c.printing, market_usd: c.usd,
    })),
    rates: rated.map(({ avg: _avg, ...r }) => r),
    hit_usd: known ? Math.round(rated.reduce((n, r) => n + r.per_pack * (r.avg as number), 0) * 100) / 100 : null,
    study: rates[0] ? { source: rates[0].source, sample_packs: rates[0].sample_packs, kind: rates[0].source_kind } : null,
    pack,
  }
}

type Res = { data: unknown; error: { message: string } | null }
const PAGE = 1000
const MAX_PAGES = 5

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function readAll(groupId: number, db: any): Promise<SetSinglesRead> {
  const rows: SingleRow[] = []
  for (let p = 0; ; p++) {
    // A set too big to finish is a failed read, never a partial list shown as the whole set.
    if (p >= MAX_PAGES) throw new Error(`set ${groupId} has more than ${PAGE * MAX_PAGES} cards`)
    const r = (await db
      .from("tcg_singles")
      .select("id, name, card_number, rarity, image_url, tcgplayer_url, tcg_single_prices(sub_type, market_usd, priced_on)")
      .eq("group_id", groupId)
      .order("id", { ascending: true })
      .range(p * PAGE, p * PAGE + PAGE - 1)) as Res
    if (r.error) throw new Error(`singles: ${r.error.message}`)
    if (!Array.isArray(r.data)) throw new Error("singles: no rows array")
    rows.push(...(r.data as SingleRow[]))
    if (r.data.length < PAGE) break
  }
  if (rows.length === 0) return { state: "none" }

  const rates = (await db.from("tcg_set_pull_rates").select("rarity, per_pack, source, sample_packs, source_kind").eq("group_id", groupId).limit(100)) as Res
  if (rates.error || !Array.isArray(rates.data)) throw new Error(`rates: ${rates.error?.message ?? "no rows array"}`)

  let pack: PackRow | null = null
  if (rates.data.length > 0) {
    const packs = (await db.from("sealed_products").select("id, name").eq("group_id", groupId).eq("product_type", "booster_pack").limit(100)) as Res
    if (packs.error || !Array.isArray(packs.data)) throw new Error(`packs: ${packs.error?.message ?? "no rows array"}`)
    const plain = (packs.data as { id: string; name: string }[]).filter((x) => isPlainBoosterPack(x.name))
    for (const x of plain) {
      const since = new Date(Date.now() - STALE_DAYS * 86_400_000).toISOString().slice(0, 10)
      const s = (await db.from("sealed_price_snapshots").select("market_usd, snapshot_date").eq("product_id", x.id).gte("snapshot_date", since).gt("market_usd", 0).order("snapshot_date", { ascending: false }).limit(1)) as Res
      if (s.error || !Array.isArray(s.data)) throw new Error(`pack price: ${s.error?.message ?? "no rows array"}`)
      const row = (s.data as { market_usd: number | string; snapshot_date: string }[])[0]
      if (row && (!pack || Number(row.market_usd) < pack.market_usd)) pack = { product_id: x.id, name: x.name, market_usd: Number(row.market_usd), priced_on: row.snapshot_date }
    }
  }
  const data = buildSetSingles(rows, rates.data as RateRow[], pack)
  return data.top.length === 0 ? { state: "none" } : { state: "ok", data }
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function fetchSetSingles(groupId: number, db: any = supabaseAdmin): Promise<SetSinglesRead> {
  try {
    return await withBoardBudget(readAll(groupId, db), "sealed_set_singles", 8_000, "sealed/")
  } catch (e) {
    console.error("[sealed] set singles", e instanceof Error ? e.message : e)
    return { state: "failed" }
  }
}

class SinglesReadFailed extends Error {}
const cached = unstable_cache(
  async (groupId: number) => {
    const r = await fetchSetSingles(groupId)
    if (r.state === "failed") throw new SinglesReadFailed("set singles")
    return r
  },
  ["sealed-set-singles-v2"],
  { revalidate: SEALED_CACHE_SECONDS, tags: ["sealed-board"] },
)

/** Cached like the board; a failed read throws inside, so it is never cached. */
export async function fetchSetSinglesCached(groupId: number): Promise<SetSinglesRead> {
  try {
    return await cached(groupId)
  } catch (e) {
    if (!(e instanceof SinglesReadFailed)) console.error("[sealed] cached set singles", e instanceof Error ? e.message : e)
    return { state: "failed" }
  }
}
