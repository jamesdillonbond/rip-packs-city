import { describe, it, expect } from "vitest"
import { readFileSync } from "node:fs"
import { fetchAllDaySupplySince, supplySinceLine, fmtLedgerDay, type SupplySinceRead } from "@/lib/allday/edition-supply-since"

// 2026-12-26: the All Day edition page's "Since Dec 11: −N burned · M unsealed from packs" line, read from
// allday_supply_edition_changes (changes-only, first day = every ledgered edition). The contract:
//   failed read → NOTHING (never a zero) · edition absent from the ledger → NOTHING · one row / equal counts →
//   the measured "No burns or pack opens" line · changes → the numbers · impossible direction → NOTHING.
// Planted defect: `plantedLine` below is the shape a careless fix ships (a failed read coalesced to zero
// deltas); the last test proves the "failed read" assertion reds against it.

type Res = { data: unknown; error: unknown }
function fakeDb(first: Res, last: Res) {
  return {
    from: () => {
      let asc = true
      const chain = {
        select: () => chain,
        eq: () => chain,
        order: (_c: string, o: { ascending: boolean }) => { asc = o.ascending; return chain },
        limit: () => Promise.resolve(asc ? first : last),
      }
      return chain
    },
  }
}

const row = (day: string, burned: number, in_packs: number) => ({ day, burned, in_packs })

describe("All Day supply-since line", () => {
  it("a failed read renders nothing — never a zero line", async () => {
    const read = await fetchAllDaySupplySince("1019", fakeDb({ data: null, error: { message: "boom" } }, { data: [row("2026-12-26", 0, 0)], error: null }))
    expect(read.ok).toBe(false)
    const line = supplySinceLine(read)
    expect(line).toBeNull()
    expect(line ?? "").not.toMatch(/No burns|0 burned/)
  })

  it("a thrown read renders nothing", async () => {
    const db = { from: () => { throw new Error("socket") } }
    expect(supplySinceLine(await fetchAllDaySupplySince("1019", db))).toBeNull()
  })

  it("an edition with NO ledger rows renders nothing (absent from the ledger is not a measured zero)", async () => {
    const read = await fetchAllDaySupplySince("x", fakeDb({ data: [], error: null }, { data: [], error: null }))
    expect(read).toEqual({ ok: true, first: null, last: null })
    expect(supplySinceLine(read)).toBeNull()
  })

  it("a single baseline row (no change rows since) reads the measured no-burns line", async () => {
    const r = row("2026-12-11", 1086, 482)
    const read = await fetchAllDaySupplySince("1019", fakeDb({ data: [r], error: null }, { data: [r], error: null }))
    expect(supplySinceLine(read)).toBe("No burns or pack opens since Dec 11")
  })

  it("change rows that moved only `locked` still read no burns / no pack opens", () => {
    const read: SupplySinceRead = { ok: true, first: row("2026-12-11", 1086, 482), last: row("2026-12-21", 1086, 482) }
    expect(supplySinceLine(read)).toBe("No burns or pack opens since Dec 11")
  })

  it("changes render the burned and unsealed deltas", async () => {
    const read = await fetchAllDaySupplySince("1013", fakeDb({ data: [row("2026-12-11", 10, 1400)], error: null }, { data: [row("2026-12-26", 12, 150)], error: null }))
    expect(supplySinceLine(read)).toBe("Since Dec 11: −2 burned · 1,250 unsealed from packs")
    const packsOnly: SupplySinceRead = { ok: true, first: row("2026-12-11", 0, 4), last: row("2026-12-18", 0, 2) }
    expect(supplySinceLine(packsOnly)).toBe("Since Dec 11: 0 burned · 2 unsealed from packs")
  })

  it("an impossible direction (un-burn, re-seal) renders nothing", () => {
    expect(supplySinceLine({ ok: true, first: row("2026-12-11", 5, 4), last: row("2026-12-20", 4, 4) })).toBeNull()
    expect(supplySinceLine({ ok: true, first: row("2026-12-11", 0, 2), last: row("2026-12-20", 0, 3) })).toBeNull()
  })

  it("one side missing is a failed read, not a baseline", async () => {
    const read = await fetchAllDaySupplySince("1019", fakeDb({ data: [row("2026-12-11", 0, 0)], error: null }, { data: [], error: null }))
    expect(read.ok).toBe(false)
    expect(supplySinceLine(read)).toBeNull()
  })

  it("formats ledger days without a zone shift", () => {
    expect(fmtLedgerDay("2026-12-11")).toBe("Dec 11")
    expect(fmtLedgerDay("2027-01-01")).toBe("Jan 1")
    expect(fmtLedgerDay("nope")).toBeNull()
  })

  it("planted defect: a line that coalesces a failed read to zero deltas fails the failed-read assertion", () => {
    const plantedLine = (r: SupplySinceRead) =>
      r.ok ? supplySinceLine(r) : `No burns or pack opens since Dec 11`
    const failed: SupplySinceRead = { ok: false }
    expect(plantedLine(failed)).not.toBeNull()
    expect(() => expect(plantedLine(failed)).toBeNull()).toThrow()
  })

  it("the edition page renders the line for All Day only, inside its own Suspense", () => {
    const src = readFileSync("app/(collections)/[collection]/edition/[slug]/page.tsx", "utf8")
    expect(src).toMatch(/\{isAllDay && detail\.external_id && \(\s*<Suspense fallback=\{null\}>\s*<AllDaySupplySinceLine externalId=\{detail\.external_id\} \/>/)
    expect(src).toContain('const isAllDay = collection === "nfl-all-day"')
  })
})
