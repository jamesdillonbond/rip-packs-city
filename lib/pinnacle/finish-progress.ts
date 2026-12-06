// lib/pinnacle/finish-progress.ts
//
// A Disney Pinnacle set's pins grouped by finish (2026-12-06). Shared by the set page's checklist
// (components/pinnacle/PinnacleCharacterChecklist.tsx, kind "set") and the concierge's set checklist,
// so the page and the concierge cannot disagree about a finish's cost.

/** The fields of a get_pinnacle_checklist pin this needs. */
export interface FinishProgressPin {
  variant: string | null
  cost_usd: number | null
  cost_source: "ask" | "fmv" | "ask_no_fmv" | null
  owned_count: number | null
}

/** One finish of a set: how many designs it has, how many the wallet holds, what the rest cost. */
export interface FinishProgress {
  variant: string
  designs: number
  /** null when no wallet is tracked. */
  owned: number | null
  /** Pins still to buy: the missing ones with a wallet, every one without. */
  needed: number
  /** Sum of `cost_usd` over the needed pins priced at a live ask or at FMV; null when none is priced. */
  cost_usd: number | null
  /** Needed pins with no price, or only an ask on a never-sold pin — not in `cost_usd`. */
  not_included: number
}

/**
 * A set's pins grouped by finish (2026-12-06). Disney Pinnacle rewards holding every design of a set
 * in ONE finish (Gingerbread Vol.1: lock all 15 designs in a finish by 1/5/2027), so the useful
 * question is per finish: how many designs do I hold, and what do the rest cost. Ordered by the
 * finish's own design count then cost, cheapest first, so the easiest finish to complete leads.
 */
export function finishProgress(pins: FinishProgressPin[], tracking: boolean): FinishProgress[] {
  const by = new Map<string, FinishProgressPin[]>()
  for (const p of pins) {
    const k = (p.variant ?? "").trim() || "Standard"
    const list = by.get(k)
    if (list) list.push(p)
    else by.set(k, [p])
  }
  const out: FinishProgress[] = []
  for (const [variant, list] of by) {
    const need = tracking ? list.filter((p) => (p.owned_count ?? 0) === 0) : list
    const priced = need.filter((p) => p.cost_usd != null && (p.cost_source === "ask" || p.cost_source === "fmv"))
    out.push({
      variant,
      designs: list.length,
      owned: tracking ? list.length - need.length : null,
      needed: need.length,
      cost_usd: priced.length > 0 ? Math.round(priced.reduce((s, p) => s + Number(p.cost_usd), 0) * 100) / 100 : null,
      not_included: need.length - priced.length,
    })
  }
  // A finish the wallet has completed leads; then the cheapest to finish; a finish with no priced pin last.
  const rank = (r: FinishProgress) => (tracking && r.needed === 0 ? -1 : r.cost_usd ?? Infinity)
  return out.sort((a, b) => rank(a) - rank(b) || a.variant.localeCompare(b.variant))
}
