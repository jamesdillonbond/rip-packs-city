import { describe, it, expect } from "vitest"
import { hasBaseSet, setProgress, type ChecklistCard } from "@/lib/physical/set-progress"

// 2026-12-24. Three meanings of "complete", kept apart; a missing card with no price is counted, never costed at $0.
const c = (id: string, base_no: number | null, printings: [string, number | null][], owned: [string | null, number][] = []): ChecklistCard => ({
  single_id: id, name: id, card_number: null, rarity: null, image_url: null, base_no,
  printings: printings.map(([printing, market_usd]) => ({ printing, market_usd, priced_on: null })),
  owned: owned.map(([printing, quantity], i) => ({ id: `${id}${i}`, printing, quantity })),
})
const cards = [
  c("caterpie", 1, [["Normal", 0.14], ["Reverse Holofoil", 0.24]], [["Reverse Holofoil", 1]]),
  c("metapod", 2, [["Normal", 0.21], ["Reverse Holofoil", null]]),
  c("metapod-ball", 2, [["Holofoil", 9]]),
  c("butterfree", 3, [["Normal", 1], ["Reverse Holofoil", 2]], [[null, 2]]),
  c("clefairy", null, [["Holofoil", 78.74]]),
  c("mystery", 4, []),
]

describe("setProgress", () => {
  it("numbered set: any version fills a number; the missing cost is the cheapest version, unpriced ones counted apart", () => {
    expect(setProgress(cards, "base")).toMatchObject({ total: 4, have: 2, missing: 2, missingCost: 0.21, missingUnpriced: 1 })
    expect(setProgress(cards, "base").slots.find((s) => s.key === "n2")?.card.single_id).toBe("metapod")
  })
  it("every card counts versions and secret rares", () => {
    const p = setProgress(cards, "cards")
    expect(p).toMatchObject({ total: 6, have: 2, missing: 4, missingUnpriced: 1 })
    expect(p.missingCost).toBeCloseTo(0.21 + 9 + 78.74)
  })
  it("every printing: a copy whose printing was not said fills no slot and is reported", () => {
    const p = setProgress(cards, "printings")
    expect(p).toMatchObject({ total: 9, have: 1, unsaid: 1 })
    expect(p.slots.find((s) => s.key === "caterpie|Reverse Holofoil")?.owned).toBe(1)
    expect(p.slots.find((s) => s.key === "caterpie|Normal")?.owned).toBe(0)
  })
  it("nothing missing costs 0; missing with no price at all is unknown, not 0", () => {
    expect(setProgress([cards[0]], "base").missingCost).toBe(0)
    expect(setProgress([cards[5]], "cards").missingCost).toBeNull()
  })
  it("a game that prints no set total has no numbered set", () => {
    expect(hasBaseSet([cards[4]])).toBe(false)
    expect(hasBaseSet(cards)).toBe(true)
  })
})
