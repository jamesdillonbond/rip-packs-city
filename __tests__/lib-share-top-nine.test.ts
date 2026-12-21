import { describe, it, expect } from "vitest"
import { shapeTopNine, fetchTopNine, topNineItemHref, serialLabel, topNineMoney, topNineShareUrl } from "@/lib/share/top-nine"

// Wallet Top 9 (2026-12-20). Pinned: a failed read is ok:false, never an empty grid; rows
// that cannot be named are dropped; never more than nine; links go to the edition page.

const ITEM = { collection: "nba_top_shot", name: "LeBron James", set: "Base Set", tier: "COMMON", serial: 555, mint: 1000, fmv_usd: 665, link_key: "2:133", image: "https://assets.nbatopshot.com/media/174394/image?width=512" }

describe("shapeTopNine", () => {
  it("drops nameless rows and caps at nine", () => {
    const raw = [{ ...ITEM, name: "" }, ...Array.from({ length: 12 }, (_, i) => ({ ...ITEM, serial: i + 1 }))]
    const out = shapeTopNine(raw)
    expect(out).toHaveLength(9)
    expect(out[0].serial).toBe(1)
  })
  it("tolerates a non-array", () => {
    expect(shapeTopNine(null)).toEqual([])
  })
})

describe("fetchTopNine", () => {
  it("a failed read is ok:false", async () => {
    const r = await fetchTopNine("0xabc", { rpc: () => Promise.resolve({ data: null, error: { message: "timeout" } }) })
    expect(r).toEqual({ ok: false })
  })
  it("an empty wallet is ok with no items", async () => {
    const r = await fetchTopNine("0xabc", { rpc: () => Promise.resolve({ data: [], error: null }) })
    expect(r).toEqual({ ok: true, items: [] })
  })
  it("passes the wallet through", async () => {
    let arg: unknown
    const r = await fetchTopNine("0xabc", { rpc: (_: string, a: unknown) => { arg = a; return Promise.resolve({ data: [ITEM], error: null }) } })
    expect(arg).toEqual({ p_wallet: "0xabc" })
    expect(r.ok && r.items[0].name).toBe("LeBron James")
  })
})

describe("formatting", () => {
  it("links the edition and labels the serial", () => {
    expect(topNineItemHref(ITEM)).toBe("/nba-top-shot/edition/2%3A133")
    expect(topNineItemHref({ ...ITEM, link_key: null })).toBeNull()
    expect(serialLabel(ITEM)).toBe("#555 / 1,000")
    expect(serialLabel({ serial: null, mint: 10 })).toBeNull()
    expect(topNineMoney(665)).toBe("$665.00")
    expect(topNineMoney(12345.6)).toBe("$12,346")
    expect(topNineMoney(null)).toBeNull()
    expect(topNineShareUrl("0xabc")).toBe("https://www.rippackscity.com/share/0xabc/top9")
  })
})
