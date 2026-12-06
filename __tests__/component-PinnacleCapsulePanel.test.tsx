import { describe, it, expect, vi } from "vitest"
import { renderToStaticMarkup } from "react-dom/server"

// 2026-12-06: Disney Pinnacle mystery-capsule panel — the issuer's odds beside RPC's prices, on set pages.
// Reader: lib/pinnacle/capsule-ev.ts over get_pinnacle_capsule_ev.

vi.mock("@/components/TrackedOutboundLink", () => ({
  default: ({ href, children }: { href: string; children: React.ReactNode }) => <a href={href} data-out="1">{children}</a>,
}))

import PinnacleCapsulePanel, { capsuleSaleLine, capsulesPerDay, finishCostBasis } from "@/components/pinnacle/PinnacleCapsulePanel"
import {
  capsuleDatePT,
  capsuleSaleState,
  fetchPinnacleCapsuleEv,
  oneIn,
  shapeCapsuleReleases,
  type PinnacleCapsuleRelease,
} from "@/lib/pinnacle/capsule-ev"

// The RPC's row for Winnie the Pooh Gingerbread Vol.1 as read 2026-12-06 ~10:35 AM PT (pins trimmed to two).
const RAW = {
  release_id: "80c62891-b1a1-4ecc-8877-18303649fe60",
  title: "Winnie the Pooh Gingerbread Vol.1",
  set_key: "OEV1-WPGB",
  price_usd: 4.99,
  purchase_start: "2026-12-01T17:00:00+00:00",
  purchase_end: "2027-01-05T17:00:00+00:00",
  is_purchasable: true,
  total_purchase_count: 19169,
  odds_seen_at: "2026-12-06T18:34:00+00:00",
  n_pins: 60, n_matched: 60, n_priced: 60, priced_chance_pct: 100,
  packed_pool_dist_ids: [],
  ev_usd: 3.65,
  pct_worth_price: 4.3,
  finishes: [
    { variant: "Standard", n_pins: 15, chance_pct: 58.5, avg_fmv_usd: 1.47, cost_usd: 32, n_at_ask: 15, n_at_fmv: 0, n_unpriced: 0 },
    { variant: "Silver Sparkle", n_pins: 15, chance_pct: 23.58, avg_fmv_usd: 2.2, cost_usd: 53, n_at_ask: 15, n_at_fmv: 0, n_unpriced: 0 },
    { variant: "Golden", n_pins: 15, chance_pct: 14.57, avg_fmv_usd: 3.13, cost_usd: 78, n_at_ask: 15, n_at_fmv: 0, n_unpriced: 0 },
    { variant: "Digital Display", n_pins: 15, chance_pct: 3.34, avg_fmv_usd: 54.47, cost_usd: 934, n_at_ask: 14, n_at_fmv: 1, n_unpriced: 0 },
  ],
  pins: [
    { edition_id: "2996", render_id: "OEV1-WPGB-WINN-S2", name: "Winnie the Pooh", variant: "Standard", chance_pct: 3.9, fmv_usd: 2 },
    { edition_id: "2999", render_id: "OEV1-WPGB-WINN-S5", name: "Winnie the Pooh", variant: "Digital Display", chance_pct: 0.223, fmv_usd: 49 },
  ],
}
const DURING = Date.parse("2026-12-06T18:40:00Z")
const release = (over: Record<string, unknown> = {}): PinnacleCapsuleRelease => shapeCapsuleReleases([{ ...RAW, ...over }])[0]
const html = (r: PinnacleCapsuleRelease, now = DURING) => renderToStaticMarkup(<PinnacleCapsulePanel release={r} now={now} />)
const text = (s: string) => s.replace(/<[^>]+>/g, " ").replace(/&lt;/g, "<").replace(/&#x27;/g, "'").replace(/&amp;/g, "&").replace(/\s+/g, " ")

describe("PinnacleCapsulePanel", () => {
  it("shows the price, the average capsule, the share worth the price and capsules sold", () => {
    const t = text(html(release()))
    expect(t).toContain("Winnie the Pooh Gingerbread Vol.1")
    expect(t).toContain("On sale now · closes Tue, Jan 5, 2027, 9 AM PT")
    expect(t).toContain("$4.99")
    expect(t).toContain("$3.65")
    expect(t).toContain("0.73× the price")
    expect(t).toContain("4.3%")
    expect(t).toContain("19,169")
  })

  it("lists each finish with the issuer's chance, a 1-in-N, and the cost of one of every design", () => {
    const h = html(release())
    expect(h.match(/data-testid="pinnacle-capsule-finish"/g)).toHaveLength(4)
    const t = text(h)
    expect(t).toContain("Standard · 15 pins")
    expect(t).toContain("59% · 1 in 1.7")
    expect(t).toContain("3.3% · 1 in 30")
    expect(t).toContain("≈ $934.00 · 14 at live asks · 1 at FMV")
  })

  it("links the issuer's own release page and says whose odds these are", () => {
    const h = html(release())
    expect(h).toContain('href="https://disneypinnacle.com/releases/80c62891-b1a1-4ecc-8877-18303649fe60"')
    expect(text(h)).toContain("Odds are Disney Pinnacle's own")
    expect(text(h)).toContain("last read Sun, Dec 6, 2026, 10:34 AM PT")
  })

  it("⛔ never prints an FMV confidence tier", () => {
    expect(html(release())).not.toMatch(/\b(HIGH|MEDIUM|LOW|ASK_ONLY|NO_DATA|STALE)\b|confidence/i)
  })

  it("⛔ under the coverage gate the value cells are a dash with the reason — never $0.00", () => {
    const t = text(html(release({ ev_usd: null, pct_worth_price: null, priced_chance_pct: 61.2 })))
    expect(t).toContain("only 61% of the odds are priced yet")
    expect(t).toContain("not enough pins priced")
    expect(t).not.toContain("$0.00")
    expect(t).not.toContain("× the price")
  })

  it("⛔ a release that also sold limited pins from a pack pool shows odds but no capsule value", () => {
    const t = text(html(release({ ev_usd: null, pct_worth_price: null, packed_pool_dist_ids: ["8922"] })))
    expect(t).toContain("limited pins from a separate pool are not in these odds")
    expect(t).toContain("not computed for this release")
    expect(t).toContain("Standard · 15 pins")
  })

  it("an unpriced finish reads a dash and counts its unpriced pins", () => {
    const r = release({ finishes: [{ variant: "Golden", n_pins: 2, chance_pct: 0.05, avg_fmv_usd: null, cost_usd: null, n_at_ask: 0, n_at_fmv: 0, n_unpriced: 2 }] })
    const t = text(html(r))
    expect(t).toContain("<0.1% · 1 in 2,000")
    expect(t).toContain("— · 2 unpriced")
  })

  it("omits capsules sold when the issuer gave no count, and words an ended or upcoming sale", () => {
    const ended = text(html(release({ total_purchase_count: null }), Date.parse("2027-02-01T00:00:00Z")))
    expect(ended).not.toContain("Capsules sold")
    expect(ended).toContain("Sale closed Tue, Jan 5, 2027, 9 AM PT")
    expect(capsuleSaleLine(release(), Date.parse("2026-11-30T00:00:00Z"))).toBe("On sale from Tue, Dec 1, 2026, 9 AM PT")
    expect(capsuleSaleLine(release({ purchase_start: null, purchase_end: null }), DURING)).toBe("Sale window not published")
    expect(text(html(release(), Date.parse("2027-02-01T00:00:00Z")))).toContain("per Disney Pinnacle")
  })
})

describe("capsule-ev helpers", () => {
  it("capsuleSaleState follows the purchase window; an unknown window is null", () => {
    const r = release()
    expect(capsuleSaleState(r, Date.parse("2026-11-30T00:00:00Z"))).toBe("upcoming")
    expect(capsuleSaleState(r, DURING)).toBe("on_sale")
    expect(capsuleSaleState(r, Date.parse("2027-01-05T17:00:00Z"))).toBe("ended")
    expect(capsuleSaleState({ purchase_start: null, purchase_end: null }, DURING)).toBeNull()
    expect(capsuleSaleState({ purchase_start: "2026-12-01T17:00:00Z", purchase_end: null }, DURING)).toBeNull()
  })

  it("oneIn rounds above 10 and keeps a decimal below; zero has no odds", () => {
    expect(oneIn(3.34)).toBe("1 in 30")
    expect(oneIn(58.5)).toBe("1 in 1.7")
    expect(oneIn(50)).toBe("1 in 2")
    expect(oneIn(0)).toBeNull()
  })

  it("capsuleDatePT is Pacific and keeps non-zero minutes", () => {
    expect(capsuleDatePT("2027-01-05T17:00:00Z")).toBe("Tue, Jan 5, 2027, 9 AM PT")
    expect(capsuleDatePT("2026-12-06T18:34:00Z")).toBe("Sun, Dec 6, 2026, 10:34 AM PT")
  })

  it("finishCostBasis names only the non-zero parts", () => {
    expect(finishCostBasis({ variant: "x", n_pins: 3, chance_pct: 1, avg_fmv_usd: 1, cost_usd: 3, n_at_ask: 0, n_at_fmv: 3, n_unpriced: 0 })).toBe("3 at FMV")
    expect(finishCostBasis({ variant: "x", n_pins: 0, chance_pct: 0, avg_fmv_usd: null, cost_usd: null, n_at_ask: 0, n_at_fmv: 0, n_unpriced: 0 })).toBe("")
  })

  it("shapeCapsuleReleases drops a row it could not show truthfully and tolerates a non-array", () => {
    expect(shapeCapsuleReleases(null)).toEqual([])
    expect(shapeCapsuleReleases([{ title: "No id", price_usd: 1 }, { release_id: "x", title: "No price" }])).toEqual([])
    const r = shapeCapsuleReleases([{ release_id: "x", title: "Bare", price_usd: "4.99" }])[0]
    expect(r).toMatchObject({ price_usd: 4.99, ev_usd: null, pct_worth_price: null, finishes: [], pins: [], packed_pool_dist_ids: [], is_purchasable: null })
    expect(release().pins).toHaveLength(2)
  })

  it("⛔ fetchPinnacleCapsuleEv reports a failed read as ok:false — never as 'no capsule'", async () => {
    const good = { rpc: async (fn: string, args: unknown) => ({ data: fn === "get_pinnacle_capsule_ev" && (args as { p_set_name: string }).p_set_name === "S" ? [RAW] : [], error: null }) }
    expect(await fetchPinnacleCapsuleEv("S", good)).toMatchObject({ ok: true, releases: [{ title: "Winnie the Pooh Gingerbread Vol.1" }] })
    expect(await fetchPinnacleCapsuleEv("other", good)).toEqual({ ok: true, releases: [] })
    const spy = vi.spyOn(console, "error").mockImplementation(() => {})
    expect(await fetchPinnacleCapsuleEv("S", { rpc: async () => ({ data: null, error: { message: "timeout" } }) })).toEqual({ ok: false, releases: [] })
    expect(await fetchPinnacleCapsuleEv("S", { rpc: async () => { throw new Error("boom") } })).toEqual({ ok: false, releases: [] })
    spy.mockRestore()
  })
})

// 2026-12-06: an average over the sale so far (sold ÷ days open), read to Disney Pinnacle's last count.
describe("capsulesPerDay", () => {
  const open = { purchase_start: "2026-12-01T17:00:00Z", purchase_end: "2027-01-05T17:00:00Z", total_purchase_count: 19640, odds_seen_at: "2026-12-06T21:50:00Z" }
  const NOW = Date.parse("2026-12-06T22:00:00Z")
  it("sold ÷ days from the open to the last read of the count", () => {
    // 5 days 4 h 50 min = 5.2014 days → 3,776 a day.
    expect(capsulesPerDay(release(open), NOW)).toBe(3776)
    expect(text(html(release(open), NOW))).toContain("about 3,776 a day since it opened")
  })
  it("no rate in the first 12 hours, once the sale has closed, or without a count or a read time", () => {
    expect(capsulesPerDay(release({ ...open, odds_seen_at: "2026-12-02T01:00:00Z" }), Date.parse("2026-12-02T02:00:00Z"))).toBeNull()
    expect(capsulesPerDay(release(open), Date.parse("2027-01-06T00:00:00Z"))).toBeNull()
    expect(capsulesPerDay(release({ ...open, total_purchase_count: null }), NOW)).toBeNull()
    expect(capsulesPerDay(release({ ...open, odds_seen_at: null }), NOW)).toBeNull()
    expect(text(html(release(open), Date.parse("2027-01-06T00:00:00Z")))).not.toContain("a day since it opened")
  })
})
