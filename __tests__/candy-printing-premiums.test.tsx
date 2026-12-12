// @vitest-environment jsdom
import { describe, it, expect, afterEach } from "vitest"
import { render, cleanup } from "@testing-library/react"
import { vi } from "vitest"
vi.mock("@/lib/supabase", () => ({ supabaseAdmin: {} }))
import { fetchCandyPrintingPremiums } from "@/lib/candy/printing-premiums-server"
import {
  computeCandyPrintingPremiums,
  printingLabel,
  quantile,
  type CandyPrintingPremiumsRead,
} from "@/lib/candy/printing-premiums"
import CandyPrintingPremiumsSection, { showCandyPrintingPremiums } from "@/components/candy/CandyPrintingPremiums"

/**
 * Candy Printing Premiums (2026-12-11): what each printing sells for against the same player's widest printing.
 * - ratios of SALES per player, the median across players; serial #1 sales left out;
 * - a printing shows only with >= 5 players compared;
 * - a failed or truncated read is a failure the section states, never fewer rows or a smaller multiple;
 * - never an FMV, never confidence.
 */
afterEach(cleanup)

const ed = (player: number, circ: number, suffix = "") => ({
  id: `e-${player}-${circ}${suffix}`,
  player_id: `p${player}`,
  name: `Player ${player}${suffix ? ` - ${suffix}` : ""}`,
  circulation_count: circ,
})
const sale = (edition: string, usd: number, serial = 50) => ({ edition_id: edition, price_usd: usd, serial_number: serial })

function fiveSalesSet(mult: number, players = 5) {
  const eds = []
  const sales = []
  for (let p = 1; p <= players; p++) {
    eds.push(ed(p, 225), ed(p, 50))
    for (let i = 0; i < 3; i++) sales.push(sale(`e-${p}-225`, 1))
    for (let i = 0; i < 2; i++) sales.push(sale(`e-${p}-50`, mult))
  }
  return { eds, sales }
}

describe("computeCandyPrintingPremiums", () => {
  it("medians per-player sale ratios against the widest printing", () => {
    const { eds, sales } = fiveSalesSet(9)
    const r = computeCandyPrintingPremiums(eds, sales)
    expect(r.baseCirculation).toBe(225)
    expect(r.rows).toEqual([{ label: "Standard", circulation: 50, printings: 5, playersCompared: 5, medianMultiple: 9, p25: 9, p75: 9, sales: 10 }])
  })
  it("needs 5 players: 4 comparable players show nothing", () => {
    const { eds, sales } = fiveSalesSet(9, 4)
    expect(computeCandyPrintingPremiums(eds, sales).rows).toEqual([])
  })
  it("leaves serial #1 out — a #1 sale cannot move the multiple", () => {
    const { eds, sales } = fiveSalesSet(9)
    const withOnes = [...sales, ...[1, 2, 3, 4, 5].map((p) => sale(`e-${p}-50`, 5000, 1))]
    expect(computeCandyPrintingPremiums(eds, withOnes).rows[0].medianMultiple).toBe(9)
  })
  it("a player whose widest printing has < 3 sales is not compared", () => {
    const { eds, sales } = fiveSalesSet(9)
    const fewer = sales.filter((s, i) => !(s.edition_id === "e-1-225" && i % 5 === 0))
    expect(computeCandyPrintingPremiums(eds, fewer).rows).toEqual([])
  })
  it("names a colour printing and keeps it apart from a standard printing of the same size", () => {
    const eds = []
    const sales = []
    for (let p = 1; p <= 5; p++) {
      eds.push(ed(p, 225), ed(p, 15, "BLUE"), ed(p, 15, "Home Run Derby"))
      for (let i = 0; i < 3; i++) sales.push(sale(`e-${p}-225`, 2))
      for (let i = 0; i < 2; i++) sales.push(sale(`e-${p}-15BLUE`, 100), sale(`e-${p}-15Home Run Derby`, 140))
    }
    const rows = computeCandyPrintingPremiums(eds, sales).rows
    expect(rows.map((r) => [r.label, r.medianMultiple])).toEqual([["BLUE", 50], ["Home Run Derby", 70]])
  })
  it("ignores a zero or junk price rather than counting it", () => {
    const { eds, sales } = fiveSalesSet(9)
    const junk = [...sales, sale("e-1-50", 0), { edition_id: "e-1-50", price_usd: "x", serial_number: 9 }]
    expect(computeCandyPrintingPremiums(eds, junk as any).rows[0].sales).toBe(10)
  })
  it("labels and quantiles", () => {
    expect(printingLabel("Aaron Judge - BLUE")).toBe("BLUE")
    expect(printingLabel("Aaron Judge")).toBe("Standard")
    expect(printingLabel(null)).toBe("Standard")
    expect(quantile([1, 2, 3, 4], 0.5)).toBe(2.5)
    expect(quantile([1, 2, 3, 4], 0.25)).toBe(1.75)
  })
})

// A tiny PostgREST stand-in: every builder method returns itself; awaiting resolves per table.
type Res = { data: unknown; error: unknown; count?: number | null }
function db(tables: Record<string, Res | ((args: any) => Res)>) {
  return {
    from(t: string) {
      const args: Record<string, unknown> = {}
      const b: any = {}
      for (const m of ["select", "eq", "in", "gt", "order", "limit"]) b[m] = (...a: unknown[]) => { args[m] = a; return b }
      b.range = (from: number, to: number) => { args.range = [from, to]; return b }
      b.then = (res: any) => {
        const head = (args.select as any)?.[1]?.head === true
        if (head && `${t}:count` in tables) {
          const c = tables[`${t}:count`]
          return res(typeof c === "function" ? c(args) : c)
        }
        const v = tables[t]
        const out = typeof v === "function" ? v(args) : v ?? { data: [], error: null }
        // A head count of a table given only rows counts those rows (null when the read failed).
        if (head) return res({ data: null, error: out.error, count: Array.isArray(out.data) ? out.data.length : null })
        return res(out)
      }
      return b
    },
  }
}

describe("fetchCandyPrintingPremiums", () => {
  const { eds, sales } = fiveSalesSet(9)
  it("reads the set's editions and sales and computes", async () => {
    const r = await fetchCandyPrintingPremiums(db({
      sets: { data: [{ id: "s1" }], error: null },
      editions: { data: eds, error: null },
      sales_market: { data: sales.map((s, i) => ({ ...s, id: `x${i}` })), error: null },
    }), ["2026 MLB All-Star Game ICONs"])
    expect(r.ok && r.premiums.rows[0].medianMultiple).toBe(9)
  })
  it("a failed sales read is a failure, never fewer rows", async () => {
    const r = await fetchCandyPrintingPremiums(db({
      sets: { data: [{ id: "s1" }], error: null },
      editions: { data: eds, error: null },
      sales_market: { data: null, error: { message: "boom" } },
    }), ["S"])
    expect(r.ok).toBe(false)
  })
  it("a truncated sales read is a failure, never a partial median", async () => {
    const full = Array.from({ length: 1000 }, (_, i) => ({ ...sale("e-1-50", 9), id: `x${i}` }))
    const r = await fetchCandyPrintingPremiums(db({
      sets: { data: [{ id: "s1" }], error: null },
      editions: { data: eds, error: null },
      sales_market: { data: full, error: null },
    }), ["S"])
    expect(r.ok).toBe(false)
  })
  it("a failed set or editions read is a failure", async () => {
    expect((await fetchCandyPrintingPremiums(db({ sets: { data: null, error: { message: "x" } } }), ["S"])).ok).toBe(false)
    expect((await fetchCandyPrintingPremiums(db({ sets: { data: [{ id: "s1" }], error: null }, editions: { data: null, error: { message: "x" } } }), ["S"])).ok).toBe(false)
  })
  it("a set with one printing per player is ok with no rows — and reads no sales", async () => {
    let salesRead = false
    const r = await fetchCandyPrintingPremiums(db({
      sets: { data: [{ id: "s1" }], error: null },
      editions: { data: [1, 2, 3, 4, 5, 6].map((p) => ed(p, 250)), error: null },
      sales_market: () => { salesRead = true; return { data: [], error: null } },
    }), ["S"])
    expect(r).toEqual({ ok: true, premiums: { rows: [], baseCirculation: null } })
    expect(salesRead).toBe(false)
  })
  it("a set over MAX_EDITIONS is skipped on its COUNT — the capped editions read (which logs a partial-read error) never runs", async () => {
    let edsRead = false
    let salesRead = false
    const r = await fetchCandyPrintingPremiums(db({
      sets: { data: [{ id: "s1" }], error: null },
      "editions:count": { data: null, error: null, count: 4996 },
      editions: () => { edsRead = true; return { data: eds, error: null } },
      sales_market: () => { salesRead = true; return { data: [], error: null } },
    }), ["2022 Leadoff ICONs"])
    expect(r).toEqual({ ok: true, premiums: { rows: [], baseCirculation: null } })
    expect(edsRead).toBe(false)
    expect(salesRead).toBe(false)
  })
  it("a failed or missing editions COUNT is a failure, never read as 0", async () => {
    for (const c of [{ data: null, error: { message: "x" }, count: null }, { data: null, error: null, count: null }]) {
      const r = await fetchCandyPrintingPremiums(db({
        sets: { data: [{ id: "s1" }], error: null },
        "editions:count": c,
        editions: { data: eds, error: null },
        sales_market: { data: sales.map((s, i) => ({ ...s, id: `x${i}` })), error: null },
      }), ["S"])
      expect(r.ok).toBe(false)
    }
  })
  it("no set names → ok and empty, no reads", async () => {
    expect(await fetchCandyPrintingPremiums(db({}), [])).toEqual({ ok: true, premiums: { rows: [], baseCirculation: null } })
  })
})

describe("CandyPrintingPremiumsSection", () => {
  const ok: CandyPrintingPremiumsRead = {
    ok: true,
    premiums: {
      baseCirculation: 225,
      rows: [
        { label: "Standard", circulation: 125, printings: 60, playersCompared: 60, medianMultiple: 1.98, p25: 1.44, p75: 2.41, sales: 511 },
        { label: "BLUE", circulation: 15, printings: 6, playersCompared: 6, medianMultiple: 49.82, p25: 44, p75: 57.45, sales: 31 },
      ],
    },
  }
  it("renders each printing with its multiple, against the named base", () => {
    const { getByTestId } = render(<CandyPrintingPremiumsSection res={ok} />)
    const t = getByTestId("candy-printing-premiums").textContent ?? ""
    expect(t).toContain("the same player\u2019s /225,")
    expect(t).not.toMatch(/player.s (the|that)/)
    expect(t).toContain("/125")
    expect(t).toContain("1.98×")
    expect(t).toContain("BLUE /15")
    expect(t).toContain("50×")
    expect(t).toContain("60 of 60")
    expect(t).not.toMatch(/FMV|confidence|HIGH|MEDIUM|LOW/)
  })
  it("with no single base size it says 'most common printing', once", () => {
    const { getByTestId } = render(<CandyPrintingPremiumsSection res={{ ok: true, premiums: { ...ok.premiums, baseCirculation: null } } as CandyPrintingPremiumsRead} />)
    const t = getByTestId("candy-printing-premiums").textContent ?? ""
    expect(t).toContain("the same player\u2019s most common printing,")
    expect(t).not.toMatch(/player.s (the|that)/)
  })
  it("a failed read says it couldn't load", () => {
    const { container } = render(<CandyPrintingPremiumsSection res={{ ok: false }} />)
    expect(container.textContent).toMatch(/Couldn.t load/)
  })
  it("shows only on a failure or with rows", () => {
    expect(showCandyPrintingPremiums(null)).toBe(false)
    expect(showCandyPrintingPremiums({ ok: false })).toBe(true)
    expect(showCandyPrintingPremiums({ ok: true, premiums: { rows: [], baseCirculation: null } })).toBe(false)
    expect(showCandyPrintingPremiums(ok)).toBe(true)
  })
})
