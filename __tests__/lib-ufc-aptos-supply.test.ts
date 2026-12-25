// __tests__/lib-ufc-aptos-supply.test.ts
//
// UFC Strike's collection-wide Aptos supply on the overview (2026-12-06). The totals are SUMS over every
// edition, so the contract is about partial reads: a clamped page, one unread supply, or a missing holder read
// must withhold the figure it would understate — never publish a smaller number as the total.

import { describe, expect, it, vi } from "vitest"
import { readFileSync } from "node:fs"
import { join } from "node:path"

vi.mock("@/lib/supabase", () => ({ supabaseAdmin: {} }))

import { readUfcAptosSupplyTotals } from "@/lib/ufc-aptos-supply"
import { ufcAptosSupplySentence } from "@/lib/ufc-aptos"
import { cheapestPerEdition } from "@/lib/collection-stats/read"

type Res = { data: unknown; error: unknown; count?: number | null }
function fakeDb(byTable: Record<string, Res>) {
  return {
    from(table: string) {
      const res = byTable[table] ?? { data: [], error: null }
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const b: any = { select: () => b, order: () => b, limit: () => b, gt: () => b, then: (ok: (r: Res) => unknown) => ok(res) }
      return b
    },
  }
}
const row = (i: number, o: Record<string, unknown> = {}) => ({
  aptos_collection_id: "0x" + String(i).padStart(64, "0"), edition_id: "ed-" + i, current_supply: 100, max_supply: 400, issuer_held: 5,
  supply_read_at: "2026-12-06T19:08:00Z", ...o,
})

describe("readUfcAptosSupplyTotals", () => {
  it("sums supply, mint and issuer stock; counts live listings; reports the OLDEST read", async () => {
    const db = fakeDb({
      ufc_aptos_collections: { data: [row(1), row(2, { current_supply: 50, supply_read_at: "2026-12-05T09:00:00Z" })], error: null },
      ufc_aptos_listings: { data: null, error: null, count: 7 },
    })
    expect(await readUfcAptosSupplyTotals(db)).toEqual({
      ok: true,
      totals: { onAptos: 150, minted: 800, editions: 2, listed: 7, issuerHeld: 10, readAt: "2026-12-05T09:00:00Z" },
    })
  })
  it("a failed collections read is ok:false — no totals at all", async () => {
    expect(await readUfcAptosSupplyTotals(fakeDb({ ufc_aptos_collections: { data: null, error: { message: "timeout" } } }))).toEqual({ ok: false })
  })
  it("one edition with an unread supply withholds the total (a partial sum is not the total)", async () => {
    const db = fakeDb({ ufc_aptos_collections: { data: [row(1), row(2, { current_supply: null })], error: null } })
    expect(await readUfcAptosSupplyTotals(db)).toEqual({ ok: false })
  })
  it("a page at the 1000-row cap may be clamped: refused", async () => {
    const db = fakeDb({ ufc_aptos_collections: { data: Array.from({ length: 1000 }, (_, i) => row(i)), error: null } })
    expect(await readUfcAptosSupplyTotals(db)).toEqual({ ok: false })
  })
  it("issuer stock is withheld until EVERY edition's holder read exists; supply still answers", async () => {
    const db = fakeDb({
      ufc_aptos_collections: { data: [row(1), row(2, { issuer_held: null })], error: null },
      ufc_aptos_listings: { data: null, error: null, count: 3 },
    })
    const r = await readUfcAptosSupplyTotals(db)
    expect(r.ok && r.totals.issuerHeld).toBeNull()
    expect(r.ok && r.totals.onAptos).toBe(200)
  })
  it("a failed listings count is null (unknown), never 0", async () => {
    const db = fakeDb({ ufc_aptos_collections: { data: [row(1)], error: null }, ufc_aptos_listings: { data: null, error: { message: "x" } } })
    const r = await readUfcAptosSupplyTotals(db)
    expect(r.ok && r.totals.listed).toBeNull()
  })
  it("the pack-insert row (no edition) is not an edition and is left out", async () => {
    const db = fakeDb({ ufc_aptos_collections: { data: [row(1), row(2, { edition_id: null, current_supply: 10, max_supply: 10 })], error: null } })
    const r = await readUfcAptosSupplyTotals(db)
    expect(r.ok && r.totals.editions).toBe(1)
    expect(r.ok && r.totals.minted).toBe(400)
  })
  it("supply above the mint is two sources out of step: refused", async () => {
    const db = fakeDb({ ufc_aptos_collections: { data: [row(1, { current_supply: 900 })], error: null } })
    expect(await readUfcAptosSupplyTotals(db)).toEqual({ ok: false })
  })
})

describe("ufcAptosSupplySentence", () => {
  const base = { onAptos: 526719, minted: 1990001, editions: 590, listed: 554, issuerHeld: 4100, readAt: null }
  it("states the share, the listed count and UFC's own stock", () => {
    const s = ufcAptosSupplySentence(base)
    expect(s).toContain("526,719 of 1,990,001 minted Moments (26%)")
    expect(s).toContain("554 are listed on Rarible.")
    expect(s).toContain("UFC Strike's own account holds 4,100.")
  })
  it("says nothing about a figure it does not have", () => {
    const s = ufcAptosSupplySentence({ ...base, listed: null, issuerHeld: null })
    expect(s).not.toMatch(/listed|own account/)
  })
})

describe("cheapestPerEdition", () => {
  it("keeps the first listing of each edition, in order, and never merges listings without a key", () => {
    const deals = [{ editionKey: "A", p: 1 }, { editionKey: "A", p: 2 }, { editionKey: "B", p: 3 }, { editionKey: null, p: 4 }, { editionKey: null, p: 5 }]
    expect(cheapestPerEdition(deals).map((d) => d.p)).toEqual([1, 3, 4, 5])
  })
})

describe("overview wiring", () => {
  const src = readFileSync(join(process.cwd(), "app/(collections)/[collection]/overview/CollectionOverviewClient.tsx"), "utf8")
  it("the client imports only the client-safe module (never the server reader)", () => {
    expect(src).toContain('from "@/lib/ufc-aptos"')
    expect(src).not.toContain('from "@/lib/ufc-aptos-supply"')
  })
  it("a failed supply read renders a couldn't-load line, and the KPI only renders with real totals", () => {
    expect(src).toContain("Couldn't load how much of UFC Strike's supply is on Aptos right now.")
    expect(src).toMatch(/isUfc && stats\?\.aptos_supply \? \(/)
  })
})

// 2026-12-11: "N migrated since <day>" from ufc_aptos_supply_daily — the migration woke up 12-08 (+2,325 in four
// days after +232 in three weeks) and nothing on the page said so.
describe("migrated since (ufc_aptos_supply_daily)", () => {
  const now = new Date("2026-12-12T02:00:00Z")
  it("anchors on the newest snapshot a week old, else the oldest at least 3 days old, else none", async () => {
    const { pickRecentAnchor } = await import("@/lib/ufc-aptos-supply")
    const rows = [
      { day: "2026-12-12", aptos_supply: 529058 },
      { day: "2026-12-07", aptos_supply: 526733 },
      { day: "2026-12-06", aptos_supply: 526719 },
    ]
    expect(pickRecentAnchor(rows, now)).toEqual({ day: "2026-12-06", supply: 526719 })
    expect(pickRecentAnchor([...rows, { day: "2026-12-04", aptos_supply: 526700 }, { day: "2026-12-01", aptos_supply: 526650 }], now)).toEqual({ day: "2026-12-04", supply: 526700 })
    expect(pickRecentAnchor([{ day: "2026-12-11", aptos_supply: 1 }, { day: "2026-12-12", aptos_supply: 2 }], now)).toBeNull()
    expect(pickRecentAnchor([{ day: "2026-12-01", aptos_supply: null }, { day: "garbage", aptos_supply: 5 }], now)).toBeNull()
  })
  it("the sentence says how many migrated since the anchor; a failed daily read drops only that clause", async () => {
    const base = { ufc_aptos_collections: { data: [row(1, { current_supply: 529058, max_supply: 1990001 })], error: null }, ufc_aptos_listings: { data: null, error: null, count: 555 } }
    const good = await readUfcAptosSupplyTotals(fakeDb({ ...base, ufc_aptos_supply_daily: { data: [{ day: "2026-12-07", aptos_supply: 526733 }], error: null } }), now)
    if (!good.ok) throw new Error("read failed")
    expect(good.totals.recent).toEqual({ sinceDay: "2026-12-07", added: 2325 })
    expect(ufcAptosSupplySentence(good.totals)).toContain("2,325 migrated since Dec 7.")
    const bad = await readUfcAptosSupplyTotals(fakeDb({ ...base, ufc_aptos_supply_daily: { data: null, error: { message: "boom" } } }), now)
    if (!bad.ok) throw new Error("the supply total must survive a failed daily read")
    expect(bad.totals.recent).toBeUndefined()
    expect(ufcAptosSupplySentence(bad.totals)).not.toContain("migrated since")
    expect(ufcAptosSupplySentence({ ...good.totals, recent: { sinceDay: "2026-12-07", added: 0 } })).toContain("None migrated since Dec 7.")
  })
})
