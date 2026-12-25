// lib/panini/crafting.ts — Panini's crafting events (2026-12-24): the runner's payload → rows, the stored read →
// types, and what one burned card is worth. Pure: no I/O, client-safe.
//
// The facts, read on Panini's site 12-24: burning one Common pays Block Points; at most half of each card's print run
// may be burned; the store sells some older packs for points only. Honesty rules:
//  - points per card is MEASURED between two reads (points paid / cards burned), never assumed; unknown = no value shown;
//  - a burned card is worth its share of the best points pack at that pack's LAST SALE, before any selling fee. It is a
//    pack to resell or open, not cash, and the page says so;
//  - a card is "worth burning" only against its own FMV; the lowest ask is what a buyer pays, not what a seller gets.

export interface PaniniCraftRow {
  cid: number
  craft_type: string
  name: string
  rarity: string
  lifetime_supply: number | null
  burn_count: number
  remaining: number
  burnable_total: number | null
  points_paid: number | null
  ends_at: string
}
const count = (v: unknown, max = 2_000_000_000): number | null => (typeof v === "number" && Number.isSafeInteger(v) && v >= 0 && v <= max ? v : null)

/** body.crafting → rows. A row that does not hold together is dropped and counted, never repaired. */
export function parseCraftingPayload(body: unknown): { rows: PaniniCraftRow[]; rejected: number } {
  const raw = body && typeof body === "object" && Array.isArray((body as { rows?: unknown }).rows) ? (body as { rows: unknown[] }).rows : []
  const rows: PaniniCraftRow[] = []
  let rejected = 0
  for (const x of raw.slice(0, 300)) {
    const r = (x ?? {}) as Record<string, unknown>
    const cid = count(r.cid), burned = count(r.burn_count), remaining = count(r.remaining)
    const text = (v: unknown, n: number) => (typeof v === "string" ? v.trim().slice(0, n) : "")
    const name = text(r.name, 200), rarity = text(r.rarity, 40), type = text(r.craft_type, 60)
    const ends = typeof r.ends_at === "string" ? Date.parse(r.ends_at) : NaN
    if (!cid || burned === null || remaining === null || !name || !rarity || !/^[a-z_]+$/.test(type) || !Number.isFinite(ends) || rows.some((y) => y.cid === cid && y.craft_type === type)) { rejected++; continue }
    rows.push({ cid, craft_type: type, name, rarity, lifetime_supply: count(r.lifetime_supply), burn_count: burned, remaining, burnable_total: count(r.burnable_total), points_paid: count(r.points_paid, Number.MAX_SAFE_INTEGER), ends_at: new Date(ends).toISOString() })
  }
  return { rows, rejected }
}

/**
 * Points paid per card burned between two reads of one event; null when nothing burned, a figure is missing, or the
 * counters went backwards. The two figures come from two queries a moment apart, so a small burst can miss the ratio:
 * only a whole, positive number is accepted.
 */
export function measuredPointsPerCard(prev: { burn_count: number; points_paid: number | null } | undefined, next: { burn_count: number; points_paid: number | null }): number | null {
  if (!prev || prev.points_paid === null || next.points_paid === null) return null
  const burned = next.burn_count - prev.burn_count, paid = next.points_paid - prev.points_paid
  if (burned <= 0 || paid <= 0) return null
  const rate = paid / burned
  return Number.isInteger(rate) && rate <= 100_000 ? rate : null
}

// ── The stored read ────────────────────────────────────────────────────────────────────────────────────

export interface PaniniCraftCard {
  external_id: string
  player_name: string | null
  set_name: string | null
  parallel: string | null
  mint_cap: number | null
  thumbnail_url: string | null
  product_name: string | null
  fmv_usd: number | null
  low_ask_usd: number | null
  /** Burns left before this card reaches Panini's half-the-print-run limit. */
  room: number | null
  owned: number | null
}
export interface PaniniCraftPack {
  pack_id: string
  name: string
  price_points: number
  remaining: number | null
  last_sale_usd: number | null
  low_ask_usd: number | null
}
export interface PaniniCraftEvent {
  cid: number
  name: string
  rarity: string
  remaining: number
  ends_at: string
  /** Cards RPC can still see room on. 0 = RPC has no card list for this product, not "none can burn". */
  cards_known: number
  low_ask_usd: number | null
  cards: PaniniCraftCard[]
}
export interface PaniniCraftingRead {
  /** When RPC last read Panini's crafting page; null = never. */
  read_at: string | null
  username: string | null
  source: "profile" | "seen" | null
  username_seen: boolean | null
  points_per_card: number | null
  packs: PaniniCraftPack[]
  events: PaniniCraftEvent[]
  mine: { copies: number; cards: PaniniCraftCard[] } | null
}

const num = (v: unknown): number | null => { if (v === null || v === undefined || v === "") return null; const n = Number(v); return Number.isFinite(n) ? n : null }
const str = (v: unknown): string | null => (typeof v === "string" && v ? v : null)
type Obj = Record<string, unknown>
const toCard = (c: Obj): PaniniCraftCard => ({
  external_id: String(c.external_id), player_name: str(c.player_name), set_name: str(c.set_name), parallel: str(c.parallel),
  mint_cap: num(c.mint_cap), thumbnail_url: str(c.thumbnail_url), product_name: str(c.product_name),
  fmv_usd: num(c.fmv_usd), low_ask_usd: num(c.low_ask_usd), room: num(c.room), owned: num(c.owned),
})

/** The RPC's answer → the read; null when it is not one (a failed read, never "no events"). */
export function toCraftingRead(json: unknown): PaniniCraftingRead | null {
  const j = json as Obj | null
  if (!j || typeof j !== "object" || !Array.isArray(j.events) || !Array.isArray(j.packs)) return null
  const events: PaniniCraftEvent[] = []
  for (const x of j.events as Obj[]) {
    const cid = num(x?.cid), name = str(x?.name), rarity = str(x?.rarity), ends = str(x?.ends_at), remaining = num(x?.remaining)
    if (!cid || !name || !rarity || !ends || remaining === null || !Array.isArray(x.cards)) return null
    events.push({ cid, name, rarity, ends_at: ends, remaining, cards_known: num(x.cards_known) ?? 0, low_ask_usd: num(x.low_ask_usd), cards: (x.cards as Obj[]).map(toCard) })
  }
  const packs: PaniniCraftPack[] = []
  for (const x of j.packs as Obj[]) {
    const points = num(x?.price_points), name = str(x?.name)
    if (!points || !name) return null
    packs.push({ pack_id: String(x.pack_id), name, price_points: points, remaining: num(x.remaining), last_sale_usd: num(x.last_sale_usd), low_ask_usd: num(x.low_ask_usd) })
  }
  const mine = j.mine as Obj | null
  return {
    read_at: str(j.read_at), username: str(j.username),
    source: j.source === "profile" || j.source === "seen" ? j.source : null,
    username_seen: typeof j.username_seen === "boolean" ? j.username_seen : null,
    points_per_card: num(j.points_per_card), packs, events,
    mine: mine && Array.isArray(mine.cards) ? { copies: num(mine.copies) ?? 0, cards: (mine.cards as Obj[]).map(toCard) } : null,
  }
}

export interface BurnValue {
  pointsPerCard: number
  /** The pack that returns the most per point at its last sale. */
  pack: PaniniCraftPack
  cardsPerPack: number
  /** What one burned card returns, in dollars of that pack's last sale. */
  perCard: number
}
/** null = not known (no measured rate, or no points pack on sale with a sale behind it). */
export function burnValue(r: Pick<PaniniCraftingRead, "points_per_card" | "packs">): BurnValue | null {
  const rate = r.points_per_card
  if (!rate || rate <= 0) return null
  let best: BurnValue | null = null
  for (const p of r.packs) {
    if (!p.last_sale_usd || p.last_sale_usd <= 0 || p.remaining === 0) continue
    const perCard = (p.last_sale_usd * rate) / p.price_points
    if (!best || perCard > best.perCard) best = { pointsPerCard: rate, pack: p, cardsPerPack: Math.ceil(p.price_points / rate), perCard }
  }
  return best
}

/** Burning returns more than the card's FMV. An unpriced card is neither. */
export const burnBeatsSelling = (c: PaniniCraftCard, v: BurnValue | null): boolean => !!v && c.fmv_usd !== null && c.fmv_usd > 0 && c.fmv_usd < v.perCard
