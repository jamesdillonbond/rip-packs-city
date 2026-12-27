/**
 * The recently sold second walker's list (2026-12-06, lib/chains/panini/hot-walk.ts).
 * The window is the contract: a card under 36 h old needs no walk, and a card over 120 h old is the
 * scheduled walk's next target — serving it would walk it twice, since both processes read their
 * lists at the start of a run.
 */
import { describe, it, expect } from "vitest"
import { selectHotPskus, selectSoldUncatalogued } from "@/lib/chains/panini/hot-walk"

const H = 3_600_000
const NOW = Date.parse("2026-12-06T20:00:00Z")
const row = (i: number, ageH: number | null, set = 2332) => ({
  external_id: `packcard-${set}_1_${i}_1`,
  last_seen_at: ageH === null ? null : new Date(NOW - ageH * H).toISOString(),
})
// stalest first, NULL first — the order the route reads the catalogue in
const rows = [row(0, null), row(1, 150), row(2, 121), row(3, 119), row(4, 80), row(5, 80, 9999), row(6, 37), row(7, 35), row(8, 2)]
const all = new Set(rows.map((r) => r.external_id))
const admitted = new Set([2332])

describe("selectHotPskus", () => {
  it("serves sold cards last seen 36-120 h ago, stalest first", () => {
    expect(selectHotPskus({ rows, sold: all, admitted, nowMs: NOW })).toEqual([rows[3].external_id, rows[4].external_id, rows[6].external_id])
  })

  it("never serves a card the scheduled walk is about to reach (over 120 h) or one with no date", () => {
    const out = selectHotPskus({ rows, sold: all, admitted, nowMs: NOW })
    expect(out).not.toContain(rows[0].external_id)
    expect(out).not.toContain(rows[1].external_id)
    expect(out).not.toContain(rows[2].external_id)
  })

  it("never serves a fresh card, an unsold card, or a card of a product that is not admitted", () => {
    const out = selectHotPskus({ rows, sold: all, admitted, nowMs: NOW })
    expect(out).not.toContain(rows[7].external_id)
    expect(out).not.toContain(rows[8].external_id)
    expect(out).not.toContain(rows[5].external_id)
    expect(selectHotPskus({ rows, sold: new Set([rows[4].external_id]), admitted, nowMs: NOW })).toEqual([rows[4].external_id])
  })

  it("is capped, keeping the stalest; and an empty sold set serves nothing", () => {
    expect(selectHotPskus({ rows, sold: all, admitted, nowMs: NOW, cap: 2 })).toEqual([rows[3].external_id, rows[4].external_id])
    expect(selectHotPskus({ rows, sold: new Set(), admitted, nowMs: NOW })).toEqual([])
    expect(selectHotPskus({ rows, sold: all, admitted, nowMs: NOW, cap: 0 })).toEqual([])
  })
})

describe("selectSoldUncatalogued — cards RPC knows only from a sale", () => {
  const base = { sold: ["packcard-2332_1_1_1", "packcard-2332_1_2_1", "packcard-9_1_1_1", "junk"], catalogued: new Set(["packcard-2332_1_1_1"]), walkSet: new Set([2332]) }
  it("keeps only a card with no catalogue row, in a walked product", () => {
    expect(selectSoldUncatalogued({ ...base, catalogueComplete: true })).toEqual({ first: ["packcard-2332_1_2_1"], rest: [] })
  })
  it("a truncated catalogue proves no absence, so it serves nothing", () => {
    expect(selectSoldUncatalogued({ ...base, catalogueComplete: false })).toEqual({ first: [], rest: [] })
  })
  it("loses no card past the cap", () => {
    const sold = ["packcard-2332_1_5_1", "packcard-2332_1_6_1", "packcard-2332_1_7_1"]
    expect(selectSoldUncatalogued({ ...base, sold, catalogueComplete: true, cap: 2 })).toEqual({ first: sold.slice(0, 2), rest: sold.slice(2) })
  })
})
