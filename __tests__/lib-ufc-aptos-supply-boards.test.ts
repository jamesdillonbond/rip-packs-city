// __tests__/lib-ufc-aptos-supply-boards.test.ts
//
// UFC overview supply lists (2026-12-06): "Fewest on Aptos" and "Still Held by UFC Strike". Both are RANKINGS
// over every edition, so the contract is about partial data: an edition with an unread count is left out, and
// the lists are withheld until nearly every edition has a holder count (a ranking over a third names the wrong five).

import { describe, expect, it, vi } from "vitest"

vi.mock("@/lib/supabase", () => ({ supabaseAdmin: {} }))

import { pickUfcAptosSupplyBoards } from "@/lib/ufc-aptos"
import { readUfcAptosSupplyBoards, MIN_HOLDER_COVERAGE } from "@/lib/ufc-aptos-supply-boards"

const c = (id: string, cur: number | null, max: number | null, holders: number | null, iss: number | null) => ({
  aptos_collection_id: "0x" + id, edition_id: id, current_supply: cur, max_supply: max, holders, issuer_held: iss,
})

describe("pickUfcAptosSupplyBoards", () => {
  it("scarcest = smallest collector float (on Aptos minus UFC Strike's stock), at least 1; the larger mint breaks a tie", () => {
    const { scarcest } = pickUfcAptosSupplyBoards([c("a", 10, 3000, 4, 8), c("b", 2, 1000, 2, 0), c("c", 2, 500, 1, 0), c("d", 5, 100, 1, 5), c("e", 900, 3000, 300, 10), c("f", 1, 1, 1, 0)])
    expect(scarcest.map((r) => `${r.editionId}:${r.float}`)).toEqual(["a:2", "b:2", "c:2", "e:890"])
    // a 1-of-1 whose one Moment is on Aptos is scarce by its mint, not by migration: not in this list
    expect(scarcest.find((r) => r.editionId === "f")).toBeUndefined()
    expect(scarcest.find((r) => r.editionId === "d")).toBeUndefined() // all of it is UFC Strike's own: no collector float
  })
  it("store stock = most held by UFC Strike, at least 1", () => {
    const { storeStock } = pickUfcAptosSupplyBoards([c("a", 500, 3000, 90, 417), c("b", 300, 1000, 2, 0), c("c", 50, 500, 1, 12)])
    expect(storeStock.map((r) => `${r.editionId}:${r.issuerHeld}`)).toEqual(["a:417", "c:12"])
  })
  it("an edition with any unread or impossible count is in neither list (a missing read is not 0)", () => {
    const { scarcest, storeStock } = pickUfcAptosSupplyBoards([c("a", 3, 100, null, 0), c("b", 3, 100, 2, null), c("c", null, 100, 1, 0), c("d", 200, 100, 5, 0), c("e", 5, 100, 2, 9)])
    expect(scarcest).toEqual([])
    expect(storeStock).toEqual([])
  })
  it("keeps at most the limit", () => {
    const rows = Array.from({ length: 20 }, (_, i) => c("e" + String(i).padStart(2, "0"), i + 1, 100, 1, 1))
    const b = pickUfcAptosSupplyBoards(rows, 5)
    expect(b.scarcest).toHaveLength(5)
    expect(b.storeStock).toHaveLength(5)
  })
})

type Res = { data: unknown; error: unknown }
function fakeDb(byTable: Record<string, Res>) {
  return {
    from(table: string) {
      const res = byTable[table] ?? { data: [], error: null }
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const b: any = { select: () => b, order: () => b, limit: () => b, in: () => b, then: (ok: (r: Res) => unknown) => ok(res) }
      return b
    },
  }
}

describe("readUfcAptosSupplyBoards", () => {
  const full = [c("a", 3, 3000, 2, 0), c("b", 500, 3000, 90, 417)]
  const eds = [{ id: "a", external_id: "101", player_name: "Royce Gracie", set_name: "UFC 4 SUBMISSION" }, { id: "b", external_id: "102", player_name: "Jiri Prochazka", set_name: "UFC FIGHT NIGHT" }]
  it("names the picked editions", async () => {
    const r = await readUfcAptosSupplyBoards(fakeDb({ ufc_aptos_collections: { data: full, error: null }, editions: { data: eds, error: null } }))
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.boards.scarcest[0]).toMatchObject({ editionId: "a", editionKey: "101", fighter: "Royce Gracie", float: 3, minted: 3000, holders: 2 })
    expect(r.boards.storeStock[0]).toMatchObject({ editionId: "b", issuerHeld: 417, onAptos: 500 })
  })
  it("a failed read, a clamped page or a failed name read is ok:false, never a shorter list", async () => {
    expect(await readUfcAptosSupplyBoards(fakeDb({ ufc_aptos_collections: { data: null, error: { message: "x" } } }))).toEqual({ ok: false })
    const clamp = Array.from({ length: 1000 }, (_, i) => c("e" + i, 1, 10, 1, 0))
    expect(await readUfcAptosSupplyBoards(fakeDb({ ufc_aptos_collections: { data: clamp, error: null } }))).toEqual({ ok: false })
    expect(await readUfcAptosSupplyBoards(fakeDb({ ufc_aptos_collections: { data: full, error: null }, editions: { data: null, error: { message: "x" } } }))).toEqual({ ok: false })
  })
  it("withholds the rankings until nearly every edition has a holder count", async () => {
    expect(MIN_HOLDER_COVERAGE).toBeGreaterThanOrEqual(0.9)
    const partial = [...Array.from({ length: 6 }, (_, i) => c("u" + i, 5, 100, null, null)), ...Array.from({ length: 4 }, (_, i) => c("k" + i, 5, 100, 2, 0))]
    expect(await readUfcAptosSupplyBoards(fakeDb({ ufc_aptos_collections: { data: partial, error: null }, editions: { data: [], error: null } }))).toEqual({ ok: false })
  })
})
