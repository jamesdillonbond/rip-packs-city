// __tests__/scripts-ufc-aptos-supply.test.ts
//
// scripts/ufc-aptos-supply.mjs (2026-12-06) — how much of each UFC Strike edition exists on Aptos and who holds
// it. The lane writes numbers a public page renders ("On Aptos 190 · 87 holders"), so the row builder must turn an
// untrustworthy indexer answer into NO row (the stored value and its age survive), never into a zero.

import { describe, expect, it } from "vitest"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { holderRow, holderQuery, unmappedError, writeWithRetry, addNewEditions } from "../scripts/ufc-aptos-supply.mjs"

const read = (held: unknown, owners: unknown, issuer: unknown) => ({ h: { aggregate: { count: held, owners } }, s: { aggregate: { count: issuer } } })

describe("holderRow", () => {
  it("a consistent read → holders and issuer-held stock", () => {
    expect(holderRow(read(3873, 1137, 417), 3873)).toEqual({ holders: 1137, issuer_held: 417 })
  })
  it("a failed request (null) or a missing aggregate is no row", () => {
    expect(holderRow(null, 100)).toBeNull()
    expect(holderRow({ h: { aggregate: { count: 10 } }, s: { aggregate: { count: 1 } } }, 10)).toBeNull()
    expect(holderRow(read(10, 4, undefined), 10)).toBeNull()
  })
  it("'nobody holds any' for a collection with supply is not a reading — never written as 0 holders", () => {
    expect(holderRow(read(0, 0, 0), 250)).toBeNull()
  })
  it("impossible shapes are refused: more owners than tokens, issuer stock above the held count", () => {
    expect(holderRow(read(5, 6, 0), 5)).toBeNull()
    expect(holderRow(read(5, 2, 9), 5)).toBeNull()
  })
  it("zero issuer stock is a real answer and is kept", () => {
    expect(holderRow(read(40, 12, 0), 40)).toEqual({ holders: 12, issuer_held: 0 })
  })
})

describe("the lane's contract, read from its source", () => {
  const src = readFileSync(join(process.cwd(), "scripts/ufc-aptos-supply.mjs"), "utf8")
  it("counts DISTINCT owners and only tokens actually held (amount > 0)", () => {
    const q = holderQuery()
    expect(q).toMatch(/count\(columns: owner_address, distinct: true\)/)
    expect(q.match(/amount:\{_gt:"0"\}/g)?.length).toBe(2)
  })
  it("a collection the indexer did not return keeps its stored supply (counted, never zeroed)", () => {
    expect(src).toMatch(/if \(!r\) \{ stats\.supply_missing\+\+; continue \}/)
  })
  it("a collection outside the crosswalk is reported, never written", () => {
    expect(src).toMatch(/else stats\.unmapped_collections\.push/)
    expect(src).not.toMatch(/\.insert\(|\.upsert\(/)
  })
  it("ok is derived from the supply listing reaching its end, not hardcoded", () => {
    expect(src).toMatch(/p_ok: supplyComplete && stats\.supply_read > 0/)
  })
  it("runs after the sales and listings lanes, and before the census that is checked against its supply", () => {
    const wf = readFileSync(join(process.cwd(), ".github/workflows/ufc-aptos-sales-ingest.yml"), "utf8")
    // budget 0: the holder reads moved to the census step (one pass writes every edition's count)
    const at = wf.indexOf("node scripts/ufc-aptos-supply.mjs $flag --budget-sec 0")
    expect(at).toBeGreaterThan(wf.indexOf("ufc-aptos-listings.mjs"))
    expect(wf.indexOf("ufc-aptos-census.mjs")).toBeGreaterThan(at)
  })
})

describe("unmappedError (a new edition nobody has mapped)", () => {
  it("none → null, so the run stays green", () => {
    expect(unmappedError([])).toBeNull()
  })
  it("names the new collections and counts them", () => {
    expect(unmappedError([{ id: "0x1", name: "ILIA TOPURIA | UFC 330", supply: 12 }])).toBe("1 new UFC Strike collection on Aptos not mapped to an edition: ILIA TOPURIA | UFC 330")
    expect(unmappedError(Array.from({ length: 7 }, (_, i) => ({ id: "0x" + i, name: "N" + i })))).toMatch(/^7 new UFC Strike collections .*N4; …$/)
  })
  it("the logged row is red only for the supply listing or an unmapped collection", () => {
    const src = readFileSync(join(process.cwd(), "scripts/ufc-aptos-supply.mjs"), "utf8")
    expect(src).toMatch(/p_ok: supplyComplete && stats\.supply_read > 0 && stats\.unmapped_collections\.length === 0/)
  })
})

// 2026-12-24: a schema-cache answer on write 535 of 591 ended the step with 57 supplies unwritten.
describe("writeWithRetry", () => {
  const answers = (...codes: Array<string | null>) => { let i = 0; return { calls: () => i, write: async () => ({ error: codes[i++] ? { code: codes[i - 1], message: "x" } : null }) } }
  it("waits out PostgREST's schema-cache reload", async () => {
    const a = answers("PGRST002", "PGRST002", null)
    await writeWithRetry(a.write, async () => {})
    expect(a.calls()).toBe(3)
  })
  it("throws any other error at once, and gives up on a reload that never ends", async () => {
    const other = answers("42501", null)
    await expect(writeWithRetry(other.write, async () => {})).rejects.toMatchObject({ code: "42501" })
    expect(other.calls()).toBe(1)
    const stuck = answers(...Array(9).fill("PGRST002"))
    await expect(writeWithRetry(stuck.write, async () => {})).rejects.toMatchObject({ code: "PGRST002" })
    expect(stuck.calls()).toBe(5)
  })
})

// 2026-12-24: a new UFC Strike collection adds itself, or is held with the reason in the run's error.
describe("addNewEditions", () => {
  const u = (id: string, uri = "ipfs://" + "b".repeat(59)) => ({ id, name: "FIGHTER | UFC 330 ", supply: 5, max_supply: "50", uri, description: "d" })
  it("adds what the database accepts and holds the rest, naming why", async () => {
    const calls: Array<Record<string, unknown>> = []
    const add = async (a: Record<string, unknown>) => {
      calls.push(a)
      if (a.p_collection_id === "ok") return { data: { status: "added", external_id: "X-50" }, error: null }
      if (a.p_collection_id === "boom") return { data: null, error: { message: "timeout" } }
      return { data: { status: "held", reason: "tier \"Mythic\" is not one we carry" }, error: null }
    }
    const { added, held } = await addNewEditions([u("ok"), u("odd"), u("boom"), u("nouri", "x")], { readMeta: async () => ({ edition_id: 1 }), add })
    expect(added).toEqual([{ name: "FIGHTER | UFC 330 ", status: "added", external_id: "X-50" }])
    expect(calls[0]).toMatchObject({ p_collection_id: "ok", p_max_supply: 50, p_current_supply: 5, p_meta: { edition_id: 1 } })
    expect(held.map((h: { id: string; reason: string }) => [h.id, h.reason])).toEqual([
      ["odd", 'tier "Mythic" is not one we carry'], ["boom", "write failed: timeout"], ["nouri", "its metadata could not be read"],
    ])
    expect(unmappedError(held)).toContain('FIGHTER | UFC 330 (tier "Mythic" is not one we carry)')
  })
  it("unreadable metadata writes nothing", async () => {
    let n = 0
    const { added, held } = await addNewEditions([u("a")], { readMeta: async () => null, add: async () => { n++; return { data: null, error: null } } })
    expect([n, added.length, held.length]).toEqual([0, 0, 1])
  })
})
