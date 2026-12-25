import { describe, expect, it } from "vitest"
import { renderToStaticMarkup } from "react-dom/server"
import { BestSneakerz } from "@/components/item-collection/BestSneakerz"
import type { GearGroup } from "@/lib/flow-items/sneakerz-best"

// The Sneakerz that would add most to one Baller, on its page (2026-12-24).
const b = { template_id: 518, set_id: 2, baller_number: 422, title: null, team: "Team Flow (M)", role: "Player", body: "Human V", hair: "Afro", jersey: "Away", accessories: "None", jersey_number: "57", shooting: 80, playmaking: 80, defense: 80, dunks: 98, overall: 84.5, image_url: null, rarity_score: 1, rarity_rank: 1 }
const g = (id: number, over: Partial<GearGroup>): GearGroup => ({ rarity: "Common", enhancement: "None", team: null, jump: 60, dripfactor: 0, n: 1, ids: [id], numbers: [id], ...over })
const show = (groups: GearGroup[], over = {}) => renderToStaticMarkup(<BestSneakerz b={{ ...b, ...over }} gear={{ ok: true, value: { total: 20735, groups } }} />)
const ICONIC = [1, 2, 3].map((i) => g(i, { rarity: "Iconic", dripfactor: 4 }))
const FLOW = g(9, { rarity: "Rare", team: "Team Flow" })

describe("BestSneakerz", () => {
  it("lists the best of all, then the best in the team's colors, with no price", () => {
    const out = show([...ICONIC, FLOW])
    expect(out).toContain("Of all 20,735 Sneakerz")
    expect(out).toContain('data-best-sneakerz="5"')
    expect(out).toContain('data-team-sneakerz="1"')
    expect(out).toContain("In Team Flow colors")
    expect(out).toContain('href="/ballerz/market?kind=versus&amp;a=t518&amp;sa=t1"')
    expect(out).toContain("kind=sneaker&amp;team=Team+Flow")
    expect(out).not.toMatch(/\$\d/)
  })
  it("says when part of a boost is wasted past 99", () => {
    expect(show([g(4, { jump: 99, enhancement: "Bullseye" })])).toContain("+4 skill points, from Dunks +3 · Shooting +3 (a skill stops at 99)")
  })
  it("a team with no Sneakerz in its colors gets no empty link", () => {
    const out = show(ICONIC)
    expect(out).not.toContain("colors")
  })
  it("a failed read shows no section, never that no Sneaker helps", () => {
    expect(renderToStaticMarkup(<BestSneakerz b={b} gear={{ ok: false, error: "x" }} />)).toBe("")
  })
})
