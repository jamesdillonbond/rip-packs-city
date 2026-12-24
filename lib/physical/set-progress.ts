/**
 * Set progress for physical cards (2026-12-24). Three honest meanings of "complete", because the trackers collectors use
 * blur them ("differentiate between a complete set and a master set" — an App Store review of the largest one):
 *   base      the numbered set: every number 1..N printed as "N/159"; any version of a number fills it
 *   cards     every card TCGplayer lists for the set, secret rares and pattern versions included
 *   printings every printing of every card (the master set: Normal + Reverse Holofoil + …)
 * The cost of what is missing uses TCGplayer's MARKET price (recent sales), the cheapest version that fills the slot. A
 * slot with no price is counted, never costed at $0. Pure — no network.
 */

export type ChecklistCard = {
  single_id: string
  name: string
  card_number: string | null
  rarity: string | null
  image_url: string | null
  base_no: number | null
  printings: { printing: string; market_usd: number | null; priced_on: string | null }[]
  owned: { id: string; printing: string | null; quantity: number }[]
}
export type SetScope = "base" | "cards" | "printings"
export type Slot = {
  key: string
  /** The card to show (the owned one if any, else the cheapest version). */
  card: ChecklistCard
  /** The printing to add from this row; null when the card has several and this scope does not choose one. */
  printing: string | null
  owned: number
  price: number | null
}
export type SetProgress = { scope: SetScope; slots: Slot[]; total: number; have: number; missing: number; missingCost: number | null; missingUnpriced: number; unsaid: number }

const copies = (c: ChecklistCard) => c.owned.reduce((n, o) => n + o.quantity, 0)
export function cheapest(c: ChecklistCard): number | null {
  const v = c.printings.map((p) => p.market_usd).filter((x): x is number => typeof x === "number" && x > 0)
  return v.length ? Math.min(...v) : null
}
const onlyPrinting = (c: ChecklistCard) => (c.printings.length === 1 ? c.printings[0].printing : null)

export function hasBaseSet(cards: ChecklistCard[]): boolean {
  return cards.some((c) => c.base_no != null)
}

export function setProgress(cards: ChecklistCard[], scope: SetScope): SetProgress {
  let slots: Slot[] = []
  if (scope === "base") {
    const byNo = new Map<number, ChecklistCard[]>()
    for (const c of cards) if (c.base_no != null) byNo.set(c.base_no, [...(byNo.get(c.base_no) ?? []), c])
    slots = [...byNo.entries()].sort((a, b) => a[0] - b[0]).map(([no, cs]) => {
      const owned = cs.reduce((n, c) => n + copies(c), 0)
      const byPrice = [...cs].sort((a, b) => (cheapest(a) ?? Infinity) - (cheapest(b) ?? Infinity))
      const card = cs.find((c) => copies(c) > 0) ?? byPrice[0]
      return { key: `n${no}`, card, printing: onlyPrinting(card), owned, price: cheapest(byPrice[0]) }
    })
  } else if (scope === "cards") {
    slots = cards.map((c) => ({ key: c.single_id, card: c, printing: onlyPrinting(c), owned: copies(c), price: cheapest(c) }))
  } else {
    slots = cards.flatMap((c): Slot[] =>
      c.printings.length === 0
        ? [{ key: c.single_id, card: c, printing: null, owned: copies(c), price: null }]
        : c.printings.map((p) => ({
            key: `${c.single_id}|${p.printing}`,
            card: c,
            printing: p.printing,
            // A copy whose printing was never said fills no slot unless the card only comes one way.
            owned: c.owned.filter((o) => o.printing === p.printing || (o.printing == null && c.printings.length === 1)).reduce((n, o) => n + o.quantity, 0),
            price: typeof p.market_usd === "number" && p.market_usd > 0 ? p.market_usd : null,
          })),
    )
  }
  const missing = slots.filter((s) => s.owned === 0)
  const priced = missing.filter((s) => s.price != null)
  return {
    scope,
    slots,
    total: slots.length,
    have: slots.length - missing.length,
    missing: missing.length,
    missingCost: missing.length === 0 ? 0 : priced.length === 0 ? null : priced.reduce((n, s) => n + (s.price as number), 0),
    missingUnpriced: missing.length - priced.length,
    unsaid: cards.filter((c) => c.printings.length > 1 && c.owned.some((o) => o.printing == null)).length,
  }
}
