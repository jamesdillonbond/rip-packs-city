// UFC Strike on Aptos: the binder's Paid column (2026-12-24). A collector's Aptos rows take the price /api/cost-basis
// returns for them; a row with none keeps no price, and a Flow row is never touched by an Aptos entry.
import { describe, it, expect } from "vitest"
import { aptosHoldingToRow, withAptosCostBasis, type UfcAptosHolding } from "@/lib/ufc-aptos"
import type { MomentRow } from "@/lib/collection/types"

const held = (t: string): UfcAptosHolding => ({ token_data_id: t, edition_id: "e", name: null, player_name: "P", set_name: "S", tier: null, serial_number: 1, circulation_count: 10, thumbnail_url: null, fmv_usd: 5 })
const entry = (buyPrice: number) => ({ buyPrice, acquiredDate: "2026-01-01T00:00:00Z", acquisitionMethod: "marketplace", costBasisLabel: "Bought" })
const flow = { momentId: "123", flowId: "123", playerName: "F", setName: "S", chain: "flow" } as MomentRow

describe("withAptosCostBasis", () => {
  it("puts the paid price and date on the Aptos row it belongs to", () => {
    const [a, b] = withAptosCostBasis([held("0xt1"), held("0xt2")].map(aptosHoldingToRow), new Map([["aptos:0xt1", entry(12)]]))
    expect(a).toMatchObject({ costBasis: 12, costBasisLabel: "Bought", acquisitionMethod: "marketplace", acquiredAt: "2026-01-01T00:00:00Z" })
    expect(b.costBasis).toBeUndefined()
    expect(b.acquiredAt).toBeUndefined()
  })
  it("never sets a zero price, and leaves Flow rows alone", () => {
    const rows = [aptosHoldingToRow(held("0xt1")), flow]
    const out = withAptosCostBasis(rows, new Map([["aptos:0xt1", entry(0)], ["123", entry(9)]]))
    expect(out[0].costBasis).toBeUndefined()
    expect(out[1]).toBe(flow)
  })
  it("returns the same rows when there is no cost basis to show", () => {
    const rows = [aptosHoldingToRow(held("0xt1"))]
    expect(withAptosCostBasis(rows, new Map())).toBe(rows)
  })
})
