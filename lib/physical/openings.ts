// Packs a collector opened (2026-12-24). Pure helpers shared by /cards and /cards/open/<set>.
// Both prices are the ones saved on the day. No pack price, or no priced pull, means no comparison: never "you lost it all".

export const MAX_PACKS = 360
export type Pull = { single_id: string; name: string; card_number: string | null; printing: string | null; quantity: number; market_usd: number | null }
export type Opening = {
  id: string
  group_id: number
  set_name: string
  packs: number
  pack_usd: number | null
  pulls: Pull[]
  pulls_usd: number | null
  pulls_count: number
  pulls_unpriced: number
  added_to_collection: boolean
  opened_at: string
}

export const money = (n: number) => `${n < 0 ? "-" : ""}$${Math.abs(n).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`

/** The database's row as this app reads it, or null when it is not one. */
export function asOpening(v: unknown): Opening | null {
  const o = v as Record<string, unknown> | null
  if (!o || typeof o.id !== "string" || typeof o.set_name !== "string" || !Array.isArray(o.pulls)) return null
  const packs = Number(o.packs), count = Number(o.pulls_count), group = Number(o.group_id)
  if (!Number.isInteger(packs) || packs < 1 || !Number.isInteger(count) || !Number.isInteger(group)) return null
  const n = (x: unknown) => (x == null || !Number.isFinite(Number(x)) ? null : Number(x))
  return {
    id: o.id, group_id: group, set_name: o.set_name, packs, pack_usd: n(o.pack_usd), pulls: o.pulls as Pull[], pulls_usd: n(o.pulls_usd), pulls_count: count,
    pulls_unpriced: n(o.pulls_unpriced) ?? 0, added_to_collection: o.added_to_collection === true, opened_at: String(o.opened_at ?? ""),
  }
}

/**
 * What the packs cost and what the pulls sell for. diff is null unless BOTH are known. An opening with no pull tapped
 * has pulls_usd null and pulls_count 0: that is a real zero of tapped cards, so it compares as $0.
 */
export function openingResult(o: Pick<Opening, "packs" | "pack_usd" | "pulls_usd" | "pulls_count">): { cost: number | null; pulled: number | null; diff: number | null } {
  const cost = o.pack_usd != null ? o.packs * o.pack_usd : null
  const pulled = o.pulls_usd ?? (o.pulls_count === 0 ? 0 : null)
  return { cost, pulled, diff: cost != null && pulled != null ? pulled - cost : null }
}

export function resultText(o: Pick<Opening, "packs" | "pack_usd" | "pulls_usd" | "pulls_count">): string {
  const { cost, pulled, diff } = openingResult(o)
  const p = pulled != null ? `${money(pulled)} pulled` : "No market price for these pulls"
  if (cost == null) return `${p} · no recent price for this pack`
  if (diff == null) return `${p} · ${money(cost)} of packs`
  const d = Math.abs(diff) < 0.005 ? "even" : `${money(Math.abs(diff))} ${diff > 0 ? "ahead" : "behind"}`
  return `${p} · ${money(cost)} of packs · ${d}`
}

/** Totals over the openings that can be compared; the rest are counted, so no total silently covers less than it says. */
export function openingTotals(list: Opening[]): { packs: number; compared: number; cost: number; pulled: number; left_out: number } {
  const t = { packs: 0, compared: 0, cost: 0, pulled: 0, left_out: 0 }
  for (const o of list) {
    t.packs += o.packs
    const r = openingResult(o)
    if (r.cost == null || r.pulled == null) t.left_out += o.packs
    else { t.compared += o.packs; t.cost += r.cost; t.pulled += r.pulled }
  }
  return t
}
