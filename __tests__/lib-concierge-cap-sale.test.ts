import { describe, expect, it } from "vitest"
import { capKind, capSaleSentence, isOrdinaryCapSale, pickCapSale } from "@/lib/concierge/cap-sale"

// LeBron James "The Anthology" (Top Shot 100:3345, Legendary /99) as of the 2026-12-02 snapshot.
const LEBRON_SALES = [
  { price_usd: "1380.00", sold_at: "2026-09-17T20:00:00Z", serial_number: 35 },
  { price_usd: "3200.00", sold_at: "2026-08-17T20:00:00Z", serial_number: 35 },
  { price_usd: "2950.00", sold_at: "2026-06-11T20:00:00Z", serial_number: 8 },
  { price_usd: "2000.00", sold_at: "2026-06-09T20:00:00Z", serial_number: 81 },
]

describe("capKind", () => {
  it("reads the last-sale cap from the suffix chain", () => {
    expect(capKind("1.8.3_salescap_bidpull")).toBe("salescap")
    expect(capKind("cold-tail-1.0_histcap")).toBe("histcap")
    expect(capKind("1.8.3_stalecap")).toBe("stalecap")
  })
  it("does not treat other rules as a last-sale cap", () => {
    expect(capKind("1.8.3_bidpull")).toBeNull()
    expect(capKind("1.8.3_compcap")).toBeNull()
    expect(capKind(null)).toBeNull()
  })
})

describe("isOrdinaryCapSale (the trigger's filter)", () => {
  it("above /50 counts serials over 25 only", () => {
    expect(isOrdinaryCapSale(26, 99, 23)).toBe(true)
    expect(isOrdinaryCapSale(8, 99, 23)).toBe(false)
    expect(isOrdinaryCapSale(null, 99, 23)).toBe(true)
  })
  it("at /50 or fewer excludes #1, the jersey number and the last mint", () => {
    expect(isOrdinaryCapSale(1, 49, 23)).toBe(false)
    expect(isOrdinaryCapSale(23, 49, 23)).toBe(false)
    expect(isOrdinaryCapSale(49, 49, 23)).toBe(false)
    expect(isOrdinaryCapSale(12, 49, 23)).toBe(true)
    expect(isOrdinaryCapSale(null, 49, 23)).toBe(false)
  })
})

describe("pickCapSale", () => {
  it("names the single sale the LeBron Anthology price was held to, not an average", () => {
    const sale = pickCapSale(LEBRON_SALES, {
      kind: "salescap", computedAt: "2026-12-02T19:49:00Z", circulation: 99, jersey: 23,
    })
    expect(sale).toEqual({ price_usd: 1380, sold_at: "2026-09-17T20:00:00Z", serial_number: 35 })
  })
  it("ignores sales after the snapshot", () => {
    const sale = pickCapSale(LEBRON_SALES, {
      kind: "salescap", computedAt: "2026-09-01T00:00:00Z", circulation: 99, jersey: 23,
    })
    expect(sale?.price_usd).toBe(3200)
  })
  it("salescap looks back 180 days only; histcap takes a sale of any age", () => {
    const old = [{ price_usd: 500, sold_at: "2025-01-01T00:00:00Z", serial_number: 40 }]
    const opts = { computedAt: "2026-12-02T00:00:00Z", circulation: 99, jersey: null }
    expect(pickCapSale(old, { ...opts, kind: "salescap" })).toBeNull()
    expect(pickCapSale(old, { ...opts, kind: "histcap" })?.price_usd).toBe(500)
  })
  it("returns null when no sale qualifies, so nothing is guessed", () => {
    expect(pickCapSale([], { kind: "histcap", computedAt: "2026-12-02T00:00:00Z", circulation: 99, jersey: null })).toBeNull()
  })
})

describe("pickCapSale: a special serial that sold for less (2026-12-30)", () => {
  // Joe Montana Marquee /10: the last mint sold under every ordinary sale, and that is what caps the price now.
  const opts = { computedAt: "2026-12-30T00:00:00Z", circulation: 10, jersey: 16 }
  const ordinary = { price_usd: 5000, sold_at: "2025-06-01T00:00:00Z", serial_number: 4 }
  const lastMint = { price_usd: 1312, sold_at: "2026-12-05T20:00:00Z", serial_number: 10 }
  it("names the special sale when it is the newest and lower", () => {
    expect(pickCapSale([lastMint, ordinary], { ...opts, kind: "stalecap" })?.price_usd).toBe(1312)
    expect(pickCapSale([lastMint], { ...opts, kind: "salescap" })?.serial_number).toBe(10)
  })
  it("keeps the ordinary sale when the special one sold for more", () => {
    expect(pickCapSale([{ ...lastMint, price_usd: 9000 }, ordinary], { ...opts, kind: "stalecap" })?.price_usd).toBe(5000)
  })
  it("keeps the ordinary sale when the cheaper special one is older", () => {
    const older = { ...lastMint, sold_at: "2024-01-01T00:00:00Z" }
    expect(pickCapSale([older, ordinary], { ...opts, kind: "histcap" })?.price_usd).toBe(5000)
  })
  it("never uses the rule on a 1-of-1", () => {
    const only = { price_usd: 90, sold_at: "2026-12-05T20:00:00Z", serial_number: 1 }
    expect(pickCapSale([only], { ...opts, circulation: 1, kind: "salescap" })).toBeNull()
  })
})

describe("capSaleSentence", () => {
  it("states the price, date and serial of the sale in PT", () => {
    const s = capSaleSentence({ price_usd: 1380, sold_at: "2026-09-17T20:00:00Z", serial_number: 35 }, "salescap")
    expect(s).toContain("$1380.00")
    expect(s).toContain("Sep 17, 2026")
    expect(s).toContain("serial #35")
    expect(s).not.toMatch(/average/i)
  })
})
