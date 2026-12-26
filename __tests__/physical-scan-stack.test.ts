import { NextRequest } from "next/server"
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { addToStack, answerAll, certain, leftToSave, look, NOTHING_SEEN, printingsToAsk, readStack, sameCard, toAsk, type StackCard } from "@/lib/physical/scan-stack"
import { EXPORT_COLUMNS, missingList, physicalCsv, type ExportRow } from "@/lib/physical/collection-export"
import { parseCollectionCsv, parseDelimited } from "@/lib/physical/collection-import"

// 2026-12-24: scanning a pile. One card held still is one card; a card that needs a choice is never chosen for the
// collector; a list taken out goes back in as the same cards; a file missing cards is an error, not a shorter file.

const run = (lines: string[]) => {
  let s = NOTHING_SEEN
  return lines.map((l) => { const r = look(s, l); s = r.sight; return r.found }).filter(Boolean)
}
describe("look: when a new card is in front of the camera", () => {
  it("counts a card after two reads that agree, and once however long it is held", () => {
    expect(run(["SSP EN 122/191"])).toEqual([])
    expect(run(Array(20).fill("SSP EN 122/191"))).toEqual(["SSP EN 122/191"])
  })
  it("the same card read with and without its set is one card, and the fuller read is kept", () => {
    expect(run(["122/191", "SSP EN 122/191", "122/191", "SSP EN 122/191"])).toEqual(["SSP EN 122/191"])
    expect(run(["SSP EN 122/191", "122/191"])).toEqual(["SSP EN 122/191"])
  })
  it("swapping straight to another card works, and one slipped read between them is not a card", () => {
    expect(run(["OP01-002", "OP01-002", "OP01-082", "OP05-059", "OP05-059"])).toEqual(["OP01-002", "OP05-059"])
  })
  it("a second copy counts once the first has left the picture; a single missed read is not leaving", () => {
    expect(run(["OP01-002", "OP01-002", "", "OP01-002", "OP01-002"])).toEqual(["OP01-002"])
    expect(run(["OP01-002", "OP01-002", "", "", "OP01-002", "OP01-002"])).toEqual(["OP01-002", "OP01-002"])
  })
  it("the same number from two sets is two cards", () => {
    expect(sameCard("SSP EN 122/191", "PRE EN 122/191")).toBe(false)
    expect(run(["SSP EN 122/191", "SSP EN 122/191", "PRE EN 122/191", "PRE EN 122/191"])).toHaveLength(2)
  })
})

const card = (id: string, o: Partial<StackCard> = {}): StackCard => ({ single_id: id, game: "pokemon", name: `Card ${id}`, set_name: "Set", card_number: "1/2", image_url: null, market_usd: 1, set_match: false, ...o })
describe("the stack", () => {
  it("is certain only of one exact match, or the one from the named set", () => {
    expect(certain([card("a")])).toBe("a")
    expect(certain([card("a", { set_match: true }), card("b")])).toBe("a")
    expect(certain([card("a", { set_match: true }), card("b", { set_match: true })])).toBeNull()
    expect(certain([card("a"), card("b")])).toBeNull()
    expect(certain([card("a", { fuzzy: true })])).toBeNull()
    expect(certain([])).toBeNull()
  })
  it("another copy of a sure card raises its count and moves it up; an unsure one is its own line", () => {
    let s = addToStack([], "1", [card("a")], "k1")
    s = addToStack(s, "2", [card("x"), card("y")], "k2")
    s = addToStack(s, "1", [card("a")], "k3")
    s = addToStack(s, "2", [card("x"), card("y")], "k4")
    expect(s.map((i) => [i.key, i.picked, i.quantity])).toEqual([["k4", null, 1], ["k1", "a", 2], ["k2", null, 1]])
    expect(toAsk(s)).toBe(2)
    expect(s.map(leftToSave)).toEqual([0, 2, 0])
  })
  it("a card with one printing still counts up; one the collector said is a reverse holo stays its own line", () => {
    const one = [card("a", { printings: ["Holofoil"] })], two = [card("b", { printings: ["Normal", "Reverse Holofoil"] })]
    expect(addToStack(addToStack([], "1", one, "k"), "1", one, "k2").map((i) => i.quantity)).toEqual([2])
    const said = [{ ...addToStack([], "1", two, "k")[0], printing: "Reverse Holofoil" }]
    expect(addToStack(said, "1", two, "k2").map((i) => i.printing)).toEqual([null, "Reverse Holofoil"])
  })
  it("the only printing is filled in; several are left unsaid", () => {
    expect(addToStack([], "1", [card("a", { printings: ["Holofoil"] })], "k")[0].printing).toBe("Holofoil")
    expect(addToStack([], "1", [card("a", { printings: ["Normal", "Reverse Holofoil"] })], "k")[0].printing).toBeNull()
  })
  it("each copy of a card that comes several ways is asked about on its own; an answer, or not sure, ends the question", () => {
    const two = [card("b", { printings: ["Normal", "Reverse Holofoil"] })]
    const s = addToStack(addToStack([], "1", two, "k"), "1", two, "k2")
    expect(s.map((i) => i.quantity)).toEqual([1, 1])
    expect(s.map((i) => printingsToAsk(i).length)).toEqual([2, 2])
    expect(answerAll(s, "Holofoil")).toEqual(s)
    expect(answerAll([{ ...s[0], printing: "Reverse Holofoil" }, s[1]], "Normal").map((i) => i.printing)).toEqual(["Reverse Holofoil", "Normal"])
    const unsure = answerAll(s, null)
    expect(unsure.map((i) => [i.printing, printingsToAsk(i)])).toEqual([[null, []], [null, []]])
    expect(printingsToAsk({ ...s[0], picked: null })).toEqual([])
    expect(readStack(JSON.stringify(unsure))).toEqual(unsure)
  })
  it("a saved copy is not sent again, and scanning one more leaves one to save", () => {
    const [one] = addToStack([], "1", [card("a")], "k")
    const s = addToStack([{ ...one, saved: 1 }], "1", [card("a")], "k2")
    expect(leftToSave(s[0])).toBe(1)
  })
  it("reads itself back, and drops anything that is not a stack", () => {
    const s = addToStack([], "1", [card("a")], "k")
    expect(readStack(JSON.stringify(s))).toEqual(s)
    for (const bad of [null, "", "{", "{}", "[null]", '[{"key":"k"}]', JSON.stringify([{ ...s[0], picked: "gone" }]), JSON.stringify([{ ...s[0], quantity: 0 }])]) expect(readStack(bad)).toEqual([])
  })
})

const raw = (o: Partial<ExportRow> = {}): ExportRow => ({ kind: "raw", quantity: 2, printing: "Reverse Holofoil", grader: null, cert_number: null, grade: null, verified_subject: null, verified_year: null, verified_set: null, verified_card_number: null, card: { source_product_id: 89391, game: "pokemon", name: 'Snorlax "81", V', group_name: "Rising Rivals", set_code: "RR", card_number: "81/111", rarity: "Rare" }, ...o })
const slab: ExportRow = { ...raw(), kind: "graded", quantity: 1, printing: null, grader: "psa", cert_number: "84704893", grade: "GEM MT 10", verified_subject: "DAMIAN LILLARD", verified_year: "2012", verified_set: "PANINI PRIZM", verified_card_number: "245", card: null }

describe("taking the list out", () => {
  it("goes back in through our own importer as the same card, count and printing; a slab is pointed to its cert", () => {
    const back = parseCollectionCsv(physicalCsv([raw(), slab]))
    if (!back.ok) throw new Error(back.error)
    expect(back.rows).toEqual([{ product_id: 89391, game: "pokemon", set: "Rising Rivals", number: "81/111", name: 'Snorlax "81", V', printing: "Reverse Holofoil", quantity: 2 }])
    expect(back.skipped).toEqual({ graded: 1 })
  })
  it("a Japanese card says Japanese and goes back in by its product id; without one it is still left out", () => {
    const csv = physicalCsv([raw({ card: { ...raw().card!, game: "pokemon_jp", source_product_id: 567136 } })])
    expect(parseDelimited(csv)[1].slice(7, 10)).toEqual(["Pokemon Japan", "Japanese", "567136"])
    const back = parseCollectionCsv(csv)
    expect(back.ok && back.skipped).toEqual({})
    expect(back.ok && back.rows.map((r) => [r.product_id, r.game])).toEqual([[567136, null]])
    const noId = parseCollectionCsv(csv.replace("567136", ""))
    expect(noId.ok && [noId.rows.length, noId.skipped]).toEqual([0, { language: 1 }])
  })
  it("every game's name is one the importer knows, every line has every column, and no price is in it", () => {
    for (const game of ["pokemon", "one_piece", "lorcana", "riftbound"]) {
      const back = parseCollectionCsv(physicalCsv([raw({ card: { ...raw().card!, game } })]))
      expect(back.ok && back.rows[0].game).toBe(game)
    }
    const t = parseDelimited(physicalCsv([raw(), slab]))
    expect(t.map((r) => r.length)).toEqual([EXPORT_COLUMNS.length, EXPORT_COLUMNS.length, EXPORT_COLUMNS.length])
    expect(t[2]).toEqual(["1", "DAMIAN LILLARD", "PANINI PRIZM", "245", "", "", "", "", "", "", "PSA", "GEM MT 10", "84704893", "2012"])
    expect(EXPORT_COLUMNS.join()).not.toMatch(/price|market|value/i)
  })
  it("the missing list says the set, how many and by which count", () => {
    const slots = [{ card: { name: "Exeggcute", card_number: "001/191" }, printing: "Normal" }, { card: { name: "Promo", card_number: null }, printing: null }]
    expect(missingList("Surging Sparks", "Numbered set", slots, false)).toBe("Surging Sparks: 2 missing (numbered set)\n001/191 Exeggcute\nPromo")
    expect(missingList("S", "Every printing", slots, true)).toContain("001/191 Exeggcute (Normal)")
  })
})

const pages: Array<{ data: unknown; error: unknown }> = []
const asked: unknown[][] = []
vi.mock("@/lib/supabase", () => ({
  supabaseAdmin: { from: () => { const q: Record<string, unknown> = {}; for (const op of ["select", "eq", "order"]) q[op] = (...a: unknown[]) => { asked.push([op, ...a]); return q }; q.range = (...a: unknown[]) => { asked.push(["range", ...a]); return Promise.resolve(pages.shift()) }; return q } },
}))
const ME = "15548e5c-6241-4d15-9e49-1eaed584f2a2"
const user = vi.fn()
vi.mock("@/lib/auth/supabase-server", () => ({ requireUser: () => user() }))
describe("GET /api/physical/export", () => {
  beforeEach(() => { process.env.PHYSICAL_SCAN = "users"; process.env.PHYSICAL_SCAN_USERS = ME; pages.length = 0; asked.length = 0; user.mockReset().mockResolvedValue({ id: ME }) })
  afterEach(() => { delete process.env.PHYSICAL_SCAN; delete process.env.PHYSICAL_SCAN_USERS })
  const get = async () => (await import("@/app/api/physical/export/route")).GET(new NextRequest("https://www.rippackscity.com/api/physical/export"))
  it("walks every page of the caller's own cards", async () => {
    pages.push({ data: Array(1000).fill(raw()), error: null }, { data: [slab], error: null })
    const res = await get()
    expect(res.headers.get("content-type")).toContain("text/csv")
    expect(parseDelimited(await res.text())).toHaveLength(1002)
    expect(asked).toContainEqual(["eq", "user_id", ME])
    expect(asked.filter((a) => a[0] === "range")).toEqual([["range", 0, 999], ["range", 1000, 1999]])
  })
  it("a failed page, or more cards than it reads, is an error and never a shorter file", async () => {
    pages.push({ data: Array(1000).fill(raw()), error: null }, { data: null, error: { message: "boom" } })
    expect((await get()).status).toBeGreaterThanOrEqual(500)
    for (let i = 0; i < 6; i++) pages.push({ data: Array(1000).fill(raw()), error: null })
    expect((await get()).status).toBeGreaterThanOrEqual(500)
  })
  it("is off for an account the preview does not cover", async () => {
    user.mockResolvedValue({ id: "33a80b32-393f-4c14-87eb-b89017e65c5e" })
    expect((await get()).status).toBe(404)
    expect(asked).toEqual([])
  })
})
