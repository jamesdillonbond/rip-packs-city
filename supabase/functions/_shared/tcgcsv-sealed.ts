// _shared/tcgcsv-sealed.ts — pure logic for the ingest-tcgcsv-sealed edge function.
//
// TCGCSV (https://tcgcsv.com) republishes TCGplayer's catalogue and prices daily. The
// edge function IMPORTS this module (so vitest reaches the decisions that matter):
//   - isSealed        which TCGplayer products count as sealed product
//   - productType     the board's product bucket (first match wins)
//   - priceRow        one TCGCSV price → one sealed_price_snapshots row, or null when it
//                     carries no price at all (an unknown is NEVER written as 0)
//   - suggestCategoryNames  when a seeded category name matches nothing, which real
//                     TCGCSV names look like it — reported, never auto-applied
//   - pickTarget      which game the next tick works on
//
// Tests: __tests__/edge-tcgcsv-sealed.test.ts.

export type TcgProduct = {
  productId: number
  name: string
  cleanName?: string | null
  imageUrl?: string | null
  url?: string | null
  groupId: number
  extendedData?: { name: string; value: string }[] | null
}

export type TcgPrice = {
  productId: number
  subTypeName?: string | null
  marketPrice?: number | null
  lowPrice?: number | null
  midPrice?: number | null
  highPrice?: number | null
  directLowPrice?: number | null
}

/**
 * Not sealed product even with no Number/Rarity: code cards (a single-use digital code),
 * and the numbered inserts TCGplayer lists beside sealed product — puzzle inserts, lore
 * cards, case file cards, anything named "(n of m)".
 */
const NOT_SEALED_NAME = /code card|puzzle insert|lore card|case file card|\(\s*(?:version\s+)?\d+\s+of\s+\d+\s*\)/i

/**
 * Sealed = a TCGplayer product with NEITHER a card `Number` NOR a `Rarity` in extendedData,
 * and not a known insert (NOT_SEALED_NAME).
 *
 * ⚠ 2026-12-13, first live run: the handoff's rule was "no Number" alone. Older Magic sets
 * carry no collector number, so 7,221 of 8,095 Magic "sealed" rows were single cards ("Sea
 * Serpent", "Mana Vault" → vault_bundle), and Lorcana's puzzle inserts / lore cards /
 * "Case File Cards (1 of 18)" came through as sealed (the last as a booster_box_case).
 * Singles carry a Rarity on every TCGplayer game, so a Rarity alone disqualifies.
 */
export function isSealed(p: TcgProduct): boolean {
  const ext = p.extendedData ?? []
  const has = (field: string) => ext.some((e) => e?.name === field && String(e.value ?? "").trim() !== "")
  if (has("Number") || has("Rarity")) return false
  // A card's own attributes mark a single even when TCGplayer omits Number/Rarity.
  if (CARD_FIELDS.some(has)) return false
  if (NOT_SEALED_NAME.test(p.name)) return false
  return true
}

const CARD_FIELDS = ["HP", "Stage", "Card Type", "CardType", "Attack 1", "Weakness", "Power", "Toughness", "Cost"]

/**
 * Groups that hold the CONTENTS of a product, listed card by card with no Number or Rarity.
 * 2026-12-13: Pokémon JP "Quick Starter Gift Set (Green Deck)" / "(Red Deck)" put 50 single
 * cards ("Charmander", "Magneton", …) into the sealed catalogue. Every product in them was a
 * single, so the whole group is skipped.
 */
const NOT_SEALED_GROUP = /quick starter gift set/i
export function isSealedGroup(groupName: string): boolean {
  return !NOT_SEALED_GROUP.test(groupName)
}

export const PRODUCT_TYPES = [
  "booster_box", "booster_box_case", "etb", "booster_bundle", "collection", "tin", "blister",
  "build_battle", "booster_pack", "deck", "vault_bundle", "other",
] as const
export type ProductType = (typeof PRODUCT_TYPES)[number]

/** Bucket a product by name. Order matters: the first match wins. */
export function productType(name: string): ProductType {
  const n = name.toLowerCase()
  // "MasterCase" (24 Collector displays, TMNT 2026-12-21) has no word boundary before "case".
  if (/\bcase\b(?!\s*file)|mastercase/.test(n)) return "booster_box_case"
  if (/elite trainer box/.test(n)) return "etb"
  // "Extra Booster: East Blue Box", "Premium Foil Booster Pack Box": a box of boosters named without "Booster Box" (2026-12-13).
  if (/booster (box|display)|display box|booster\b.*\bbox\s*$/.test(n)) return "booster_box"
  if (/booster bundle/.test(n)) return "booster_bundle"
  if (/vault/.test(n)) return "vault_bundle"
  if (/build (&|and) battle/.test(n)) return "build_battle"
  if (/\btin\b/.test(n)) return "tin"
  if (/blister/.test(n)) return "blister"
  if (/collection|premium|box set|gift set/.test(n)) return "collection"
  if (/\bdeck\b|intro pack|planeswalker deck/.test(n)) return "deck" // a Magic Intro Pack is a 60-card deck + 2 boosters
  if (/booster pack|sleeved booster|\bpack\b/.test(n)) return "booster_pack"
  return "other"
}

/** Pokémon Center exclusives (name match; a heuristic, not a catalogue fact). */
export function isStoreExclusive(name: string): boolean {
  return /pok[eé]mon center/i.test(name)
}

/** A finite number, or null. Never coerces a missing / non-numeric value to 0. */
export function num(v: unknown): number | null {
  return typeof v === "number" && Number.isFinite(v) ? v : null
}

/** Days since an ISO date; +Infinity when absent or unparseable (treated as "old"). */
export function daysSince(iso: string | null | undefined, nowMs: number): number {
  if (!iso) return Number.POSITIVE_INFINITY
  const t = Date.parse(iso)
  return Number.isFinite(t) ? (nowMs - t) / 86_400_000 : Number.POSITIVE_INFINITY
}

/**
 * The group's RELEASE date, or null when it carries none. TCGCSV stamps a group that has no date
 * of its own with the current date — on 2026-12-13 POP Series 1 (2004), Secret Lair Drop Series and
 * Pokémon's "Miscellaneous Cards & Products" all read 2026-12-13. A real set's group is created
 * weeks ahead with its FUTURE date, so "published today (UTC)" is not information. Storing it
 * would put every product in those groups inside the release-week alert window every day.
 * (Recency for walking still uses the raw value: a catch-all group is walked daily, which is right.)
 *
 * ⚠ 2026-12-20: the stamp is the date of TCGCSV's SNAPSHOT, not of our run. A run after midnight
 * UTC (5–6 PM PT, or any manual run in the evening PT) compared the stamp with the NEW UTC day and
 * stored it as a release date — 689 Pokémon catch-all products read "released 2026-12-20". Both
 * days are dropped now: the snapshot's date and the run's.
 */
export function groupReleaseDate(publishedOn: string | null | undefined, snapshotDate: string, nowMs: number): string | null {
  if (!publishedOn) return null
  const t = Date.parse(publishedOn)
  if (!Number.isFinite(t)) return null
  const day = new Date(t).toISOString().slice(0, 10)
  return day === snapshotDate || day === new Date(nowMs).toISOString().slice(0, 10) ? null : day
}

/**
 * Whether a group's SINGLES are kept: it must carry a real release date (groupReleaseDate) within
 * the last `days` days. A catch-all group stamped with the snapshot date is never "recent" here
 * (on 2026-12-20 the raw stamp let 14 POP-series / promo groups from 2004–2009 in).
 */
export function singlesGroupEligible(publishedOn: string | null | undefined, snapshotDate: string, nowMs: number, days: number): boolean {
  const rel = groupReleaseDate(publishedOn, snapshotDate, nowMs)
  return rel != null && daysSince(rel, nowMs) <= days
}

/**
 * Whether a group's singles are written on THIS walk (2026-12-22, card scanner): a recent group (singlesGroupEligible)
 * every night; an older group with a real release date on Sundays only, so the scanner's catalogue covers every era at
 * a weekly price without writing tens of thousands of old cards every night. Undated catch-all groups stay out.
 */
export function singlesToday(publishedOn: string | null | undefined, snapshotDate: string, nowMs: number, days: number, isSunday: boolean): boolean {
  if (singlesGroupEligible(publishedOn, snapshotDate, nowMs, days)) return true
  return isSunday && groupReleaseDate(publishedOn, snapshotDate, nowMs) != null
}

export type SnapshotRow = {
  product_id: string
  snapshot_date: string
  sub_type: string
  market_usd: number | null
  low_usd: number | null
  mid_usd: number | null
  high_usd: number | null
  direct_low_usd: number | null
  source: "tcgcsv_daily" | "tcgcsv_archive"
}

/**
 * One TCGCSV price → one snapshot row, or null when the product is not in `idBySource`
 * or the price row carries no market / low / mid price (no row = unknown; never a 0).
 */
export function priceRow(
  pr: TcgPrice,
  idBySource: Map<number, string>,
  snapshotDate: string,
  source: SnapshotRow["source"],
): SnapshotRow | null {
  const id = idBySource.get(Number(pr.productId))
  if (!id) return null
  const row: SnapshotRow = {
    product_id: id,
    snapshot_date: snapshotDate,
    sub_type: (pr.subTypeName ?? "").trim() || "Normal",
    market_usd: num(pr.marketPrice),
    low_usd: num(pr.lowPrice),
    mid_usd: num(pr.midPrice),
    high_usd: num(pr.highPrice),
    direct_low_usd: num(pr.directLowPrice),
    source,
  }
  if (row.market_usd == null && row.low_usd == null && row.mid_usd == null) return null
  return row
}

/**
 * Real TCGCSV category names that look like a seeded name which matched nothing — names
 * sharing a word of 4+ letters with it, best first: ranked by how many seeded letters they
 * share (so "Riftbound" outranks a name that only shares "card"), ties in TCGCSV order.
 * For the error message only: the seed is corrected by a human, never by this function.
 * (2026-12-13: the first live run listed five names sharing only "card"/"game" for
 * Riftbound because it took the FIRST five matches, not the best.)
 */
export function suggestCategoryNames(seeded: string, available: string[], limit = 5): string[] {
  const words = [...new Set(seeded.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length >= 4))]
  if (words.length === 0) return []
  return available
    .map((n, i) => {
      const l = n.toLowerCase()
      const score = words.filter((w) => l.includes(w)).reduce((a, w) => a + w.length, 0)
      return { n, i, score }
    })
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score || a.i - b.i)
    .slice(0, limit)
    .map((x) => x.n)
}

export type IngestState = { game: string; snapshot_date: string | null; status: string }

/**
 * The game the next tick works on: the first enabled, resolved game not yet `done` for
 * `snapshotDate`, in seed order — except that a game whose last tick ERRORED goes after
 * every game that did not, so one persistently failing group cannot starve the others.
 * Null = everything is done for this snapshot (the tick is a no-op).
 */
export function pickTarget<C extends { game: string; category_id: number | null }>(
  enabled: C[],
  states: Map<string, IngestState>,
  snapshotDate: string,
): C | null {
  const pending = enabled.filter((c) => {
    if (c.category_id == null) return false
    const s = states.get(c.game)
    return !s || s.snapshot_date !== snapshotDate || s.status !== "done"
  })
  const isErrored = (c: C) => {
    const s = states.get(c.game)
    return !!s && s.snapshot_date === snapshotDate && s.status === "error"
  }
  return pending.find((c) => !isErrored(c)) ?? pending[0] ?? null
}

// ── Singles (2026-12-20) ───────────────────────────────────────────────────────────────────
// The ingest also keeps the SINGLES of SINGLES_GAMES for recent groups (tcg_singles +
// tcg_single_prices, migration audit_20261220_tcg_singles_and_set_pack_ev). Internal only.

/**
 * Games whose singles are kept. Pokémon EN first; widened 2026-12-22 to One Piece, Lorcana and Riftbound for the card
 * scanner (each prints a set code + number the scan can match). Magic is held back deliberately: several times the
 * volume of the others combined. Japanese Pokémon since 2026-12-26 (Trevor: "Keep going and do it all"): its numbers
 * overlap the English ones, so the card lookups leave it out unless it is asked for (match_tcg_card, match_tcg_card_any).
 */
export const SINGLES_GAMES: readonly string[] = ["pokemon", "pokemon_jp", "one_piece", "lorcana", "riftbound"]

export type SingleFields = { card_number: string | null; rarity: string | null }

/**
 * A single card = a product with a Rarity or a card Number in extendedData (the opposite of
 * isSealed's first test), minus code cards and inserts. Returns its number and rarity, or null.
 */
export function singleFields(p: TcgProduct): SingleFields | null {
  const ext = p.extendedData ?? []
  const val = (field: string) => {
    const e = ext.find((x) => x?.name === field)
    const v = e ? String(e.value ?? "").trim() : ""
    return v || null
  }
  const rarity = val("Rarity")
  const card_number = val("Number")
  if (!rarity && !card_number) return null
  if (NOT_SEALED_NAME.test(p.name)) return null
  return { card_number, rarity }
}

export type SinglePriceRow = {
  single_id: string
  sub_type: string
  market_usd: number | null
  low_usd: number | null
  mid_usd: number | null
  high_usd: number | null
  direct_low_usd: number | null
  priced_on: string
}

/** One TCGCSV price → the LATEST price row of a kept single, or null (unknown stays unknown, never 0). */
export function singlePriceRow(pr: TcgPrice, idBySource: Map<number, string>, pricedOn: string): SinglePriceRow | null {
  const id = idBySource.get(Number(pr.productId))
  if (!id) return null
  const row: SinglePriceRow = {
    single_id: id,
    sub_type: (pr.subTypeName ?? "").trim() || "Normal",
    market_usd: num(pr.marketPrice),
    low_usd: num(pr.lowPrice),
    mid_usd: num(pr.midPrice),
    high_usd: num(pr.highPrice),
    direct_low_usd: num(pr.directLowPrice),
    priced_on: pricedOn,
  }
  if (row.market_usd == null && row.low_usd == null && row.mid_usd == null) return null
  return row
}

/**
 * Whether a group is walked on this snapshot (2026-12-21). Recent groups every night; an older group every night too
 * when it holds a sealed product RPC already tracks — before, older groups were walked on Sundays only, so every
 * product from a set over two years old had one price read a week and its "7d" move was weekly by construction.
 * Sunday still walks every group, which is how a newly listed product in an old set is found.
 */
export function walkGroupToday(recent: boolean, isSunday: boolean, tracked: boolean): boolean {
  return recent || isSunday || tracked
}

