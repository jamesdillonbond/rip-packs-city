// Two Ballerz head to head (2026-12-24, components/item-collection/BallerzVersus.tsx).
import { beforeEach, describe, expect, it, vi } from "vitest"
import { renderToStaticMarkup } from "react-dom/server"

const m = vi.hoisted(() => ({ byNumber: vi.fn(), byTemplate: vi.fn() }))
vi.mock("next/cache", () => ({ unstable_cache: (fn: unknown) => fn }))
vi.mock("@/lib/supabase", () => ({ supabaseAdmin: {} }))
vi.mock("@/lib/flow-items/read", async (o) => ({ ...(await o<typeof import("@/lib/flow-items/read")>()), readBallerz: (q: unknown) => m.byNumber(q), readBallerzByTemplate: (ids: number[]) => m.byTemplate(ids) }))
import { BallerzVersus, CompareWith } from "@/components/item-collection/BallerzVersus"

const row = (template_id: number, over = {}) => ({ template_id, set_id: 2, baller_number: 422, title: null, team: "Helena Pronghorns", role: "Player", body: "Human V", hair: "Afro", jersey: "Away", accessories: "None", jersey_number: "57", shooting: 92, playmaking: 67, defense: 76, dunks: 89, overall: 81, image_url: null, rarity_score: 1, rarity_rank: 6616, ...over })
const A = row(518), B = row(614, { baller_number: 518, team: "Portland Bats", shooting: 98, playmaking: 86, defense: 98, dunks: 94, overall: 94, rarity_rank: 629, body: "Zombie" })
const show = async (a?: string, b?: string) => renderToStaticMarkup(await BallerzVersus({ searchParams: { kind: "versus", a, b } }))

beforeEach(() => {
  m.byTemplate.mockImplementation(async ([id]: number[]) => ({ ok: true, value: new Map([A, B].filter((x) => x.template_id === id).map((x) => [id, x])) }))
  m.byNumber.mockImplementation(async ({ number }: { number: number }) => { const rows = [A, B].filter((x) => x.baller_number === number); return { ok: true, value: { rows, total: rows.length } } })
})

describe("BallerzVersus", () => {
  it("puts two Ballerz side by side, marks the better side, and gives the odds without a price", async () => {
    const out = await show("t518", "518")
    expect(out).toContain('data-ballerz-versus="518-614"')
    expect(out).toContain("Baller #518 wins")
    expect(out).toMatch(/data-better="true">94\.0 ✓/)
    // Rarity rank 1 is the rarest, so the LOWER rank is the better one.
    expect(out).toMatch(/data-better="true">#629 ✓/)
    expect(out).not.toMatch(/data-better="true">#6,616/)
    expect(out).toContain("Hair (same)")
    expect(out).not.toMatch(/\$\d/)
  })
  it("a shared number opens the main-set Baller and links the others", async () => {
    m.byNumber.mockResolvedValue({ ok: true, value: { rows: [row(68, { set_id: 1, team: "Oregon Wagons" }), A], total: 2 } })
    const out = await show("422", "t614")
    expect(out).toContain('data-ballerz-versus="518-614"')
    expect(out).toContain("belongs to more than one Baller")
    expect(out).toContain("a=t68&amp;b=t614")
  })
  it("a failed read, an unknown number and a word each say what they are, and no odds are shown", async () => {
    m.byNumber.mockResolvedValue({ ok: false, error: "x" })
    const failed = await show("422", "t614")
    expect(failed).toContain('data-state="read-failed"')
    expect(failed).not.toContain("No minted Baller")
    m.byNumber.mockResolvedValue({ ok: true, value: { rows: [], total: 0 } })
    expect(await show("999999", "t614")).toContain("No minted Baller has the number 999999")
    expect(await show("bats", "t614")).toContain('data-state="bad-number"')
    for (const out of [failed, await show("t518", "t518"), await show()]) expect(out).not.toContain("If they played")
    expect(await show("t518", "t518")).toContain("the same Baller twice")
  })
  it("two Ballerz with one number are told apart by team", async () => {
    m.byTemplate.mockImplementation(async ([id]: number[]) => ({ ok: true, value: new Map([[id, id === 518 ? A : row(68, { team: "Oregon Wagons" })]]) }))
    const out = await show("t518", "t68")
    expect(out).toContain("Baller #422 (Helena Pronghorns)")
    expect(out).toContain("Baller #422 (Oregon Wagons)")
  })
  it("the form on a Baller's page carries that Baller as side A", () => {
    expect(renderToStaticMarkup(<CompareWith templateId={518} />)).toContain('name="a" value="t518"')
  })
})
