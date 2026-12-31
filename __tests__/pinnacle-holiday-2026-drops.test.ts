import { describe, it, expect } from "vitest"
import { applyDropCorrections, openLeftoverSales, releaseBookDrops, type ReleaseBookRow, type ReleaseStockRow } from "@/lib/insights/manual-drops"
import { buildPackCalendar, type PackCalendarDrop, type PackCalendarSourceRow } from "@/lib/insights/pack-calendar"
import { dropStatusLine } from "@/lib/insights/drops-board"

// 2026-12-24: /insights/drops told collectors the Holiday 2026 draw requests "close Mon 1/4 9 AM PT". The official
// rules close all nine on Tue 12/29 9 AM PT; 1/4 is the leftover sale. The same pass found the event's $5 capsules
// and the Pin-Mas calendars on no feed, so not on the calendar at all.
const NOW = new Date("2026-12-24T16:00:00Z") // 8 AM PT
const atlas = (o: Partial<PackCalendarSourceRow>): PackCalendarSourceRow => ({
  product: "disney", dist_id: "9068", title: "Disney Princess Holiday Vol.2 Limited Edition Pack", tier: "limited_edition", pack_type: "pack",
  dist_type: "RSVP", slots: 1, retail_usd: "50", start_time: "2026-12-23T20:00:00Z", end_time: "2027-01-04T17:00:00Z", image_url: null, ...o,
} as PackCalendarSourceRow)

describe("Pinnacle draw closes", () => {
  it("the pack book's end is never published as the draw's close when no official correction exists", () => {
    const [d] = buildPackCalendar([atlas({ dist_id: "99999" })], NOW)
    applyDropCorrections([d], NOW)
    expect(d.close_unconfirmed).toBe(true)
    expect(dropStatusLine(d)).not.toMatch(/close (Mon|Tue|Wed|Thu|Fri|Sat|Sun)/)
    expect(dropStatusLine(d)).not.toContain("1/4")
  })
  it("a Top Shot pre-order keeps its own stated close", () => {
    const [d] = buildPackCalendar([atlas({ product: "nba", dist_id: "1", end_time: "2026-12-28T20:00:00Z" })], NOW)
    expect(d.close_unconfirmed).toBeUndefined()
    expect(dropStatusLine(d)).toMatch(/^Pre-orders close /)
  })
  it("the six dated Holiday 2026 draws close Tue 12/29 9 AM PT, never the leftover sale's date", () => {
    const ids = ["9068", "9082", "9074", "9064", "9084", "9076"]
    const drops = buildPackCalendar(ids.map((dist_id) => atlas({ dist_id })), NOW)
    expect(drops).toHaveLength(6)
    applyDropCorrections(drops, NOW)
    for (const d of drops) {
      expect(d.end_time, d.dist_id).toBe("2026-12-29T17:00:00.000Z")
      expect(d.close_unconfirmed, d.dist_id).toBeUndefined()
      expect(d.detail, d.dist_id).toContain("12/29 9:15 AM PT")
    }
  })
  // 2026-12-30: The Muppets' dates are back in the rules. Two draws, a first-come LE sale, and a draw a day.
  it("The Muppets: draws close Tue 1/5 9 AM PT, the LE Pack is a sale from then, and the replaced Daily Chance row is gone", () => {
    const now = new Date("2026-12-31T01:30:00Z")
    const drops = buildPackCalendar(
      ["9087", "9088", "9089", "9091"].map((dist_id) => atlas({ dist_id, start_time: "2026-12-30T20:00:00Z", end_time: "2027-01-11T17:00:00Z" })), now)
    expect(drops).toHaveLength(4)
    applyDropCorrections(drops, now)
    const by = Object.fromEntries(drops.map((d) => [d.dist_id, d]))
    expect(Object.keys(by).sort()).toEqual(["9087", "9088", "9089"])
    for (const id of ["9087", "9089"]) {
      expect(dropStatusLine(by[id])).toBe("Draw requests close Tue 9 AM PT")
      expect(by[id].detail).toContain("locked qualifying set")
    }
    expect(by["9088"]).toMatchObject({ kind: "sale", status: "upcoming" })
    expect(dropStatusLine(by["9088"])).toBe("Drops Tue 9 AM PT")
    expect(by["9088"].detail).toContain("Early Access starts Mon 1/4 9 AM PT")
  })
  it("each Muppets Daily Chance draw is open 3 AM to 1 PM PT on the day its own title names", () => {
    const days: [string, string][] = [["9099", "12/31"], ["9101", "1/1"], ["9098", "1/2"], ["9100", "1/3"], ["9102", "1/4"], ["9103", "1/5"]]
    const at = (iso: string) => new Date(iso).toLocaleString("en-US", { timeZone: "America/Los_Angeles", month: "numeric", day: "numeric", hour: "numeric" })
    const now = new Date("2026-12-31T01:30:00Z")
    const drops = buildPackCalendar(days.map(([dist_id]) => atlas({ dist_id, start_time: "2026-12-31T11:00:00Z" })), now)
    applyDropCorrections(drops, now)
    for (const [id, day] of days) {
      const d = drops.find((x) => x.dist_id === id)!
      expect([at(d.start_time), at(d.end_time!)], id).toEqual([`${day}, 3 AM`, `${day}, 1 PM`])
    }
  })
  it("after the draw closes the row is closed and names the leftover sale", () => {
    const drops = buildPackCalendar([atlas({})], NOW)
    applyDropCorrections(drops, new Date("2026-12-29T18:00:00Z"))
    expect(dropStatusLine(drops[0])).toBe("Draw requests closed")
  })
})

describe("releaseBookDrops — a release on sale that no feed carries is listed", () => {
  const rel = (o: Partial<ReleaseBookRow> = {}): ReleaseBookRow => ({
    release_id: "r1", title: "Pixar Gingerbread Vol.1", set_key: "LRV1-PXGB", price_usd: "5.00", purchase_start: "2026-12-23T20:00:00Z",
    purchase_end: "2027-01-04T17:00:00Z", dist_ids: [], last_seen_at: "2026-12-24T12:50:00Z", capsule_pins: 24, ...o,
  })
  const stock = (o: Partial<ReleaseStockRow> = {}): ReleaseStockRow => ({ release_id: "r1", is_purchasable: true, max_total: null, total_purchase_count: 823, ...o })
  const run = (r: ReleaseBookRow[], s: ReleaseStockRow[], have: PackCalendarDrop[] = [], draws = new Set<string>()) => releaseBookDrops(r, s, have, NOW, draws)

  it("a Limited Release capsule sale (LRV render ids) becomes a priced, dated capsule row", () => {
    const [d] = run([rel()], [stock()])
    expect(d).toMatchObject({ dist_id: "LRV1-PXGB", kind: "capsule", retail_usd: 5, status: "open", end_time: "2027-01-04T17:00:00.000Z" })
    expect(dropStatusLine(d)).toBe("Capsules on sale now")
  })
  it("a pooled sale with no odds is a sale, linked to its pack page", () => {
    const [d] = run([rel({ title: "Pin-Mas Stocking Stuffer", dist_ids: ["9042"], capsule_pins: 0, price_usd: "10" })], [stock({ max_total: 600, total_purchase_count: 334 })])
    expect(d).toMatchObject({ dist_id: "9042", kind: "sale", detail_href: "/disney-pinnacle/pack/dist/9042" })
  })
  it("never twice: a row already listed by id or by title is left alone", () => {
    const have = run([rel()], [stock()])
    expect(run([rel()], [stock()], have)).toEqual([])
    expect(run([rel({ set_key: "OTHER" })], [stock()], [{ ...have[0], dist_id: "x", title: "Pixar Gingerbread Vol.1 (Limited Release)" }])).toEqual([])
  })
  it("sold out, closed, unpriced, undated and draw-pool releases are not listed", () => {
    expect(run([rel({ capsule_pins: 0, dist_ids: ["9036"] })], [stock({ max_total: 16, total_purchase_count: 16 })])).toEqual([])
    expect(run([rel({ purchase_end: "2026-12-20T17:00:00Z" })], [stock()])).toEqual([])
    expect(run([rel({ price_usd: null })], [stock()])).toEqual([])
    expect(run([rel({ purchase_start: null })], [stock()])).toEqual([])
    expect(run([rel({ capsule_pins: 0, dist_ids: ["9064"] })], [stock()], [], new Set(["9064"]))).toEqual([])
  })
  it("a non-capsule release whose stock was not read is not called on sale", () => {
    expect(run([rel({ capsule_pins: 0, dist_ids: ["9042"] })], [])).toEqual([])
  })
})

// 2026-12-30: the Pixar $50 LE Pack read "Draw requests closed" under "Ended" while 193 of its 335 leftovers were on sale.
describe("openLeftoverSales — a draw that did not sell out is on sale again", () => {
  const T = new Date("2026-12-31T01:30:00Z")
  const book = (o: Partial<ReleaseBookRow> = {}): ReleaseBookRow => ({
    release_id: "r", title: "Pixar Winter Holiday Vol.1 Limited Edition Pack", set_key: "LEV1-PXWH", price_usd: "50", purchase_start: "2026-12-29T17:15:00Z",
    purchase_end: "2027-01-04T17:00:00Z", dist_ids: ["9064"], last_seen_at: "2026-12-31T00:50:00Z", capsule_pins: 0, ...o,
  })
  const left = (o: Partial<ReleaseStockRow> = {}): ReleaseStockRow => ({ release_id: "r", is_purchasable: true, max_total: 335, total_purchase_count: 142, ...o })
  const run = (id = "9064", r = book(), s = left()) => {
    const drops = buildPackCalendar([atlas({ dist_id: id })], T)
    applyDropCorrections(drops, T)
    expect(dropStatusLine(drops[0])).toBe("Draw requests closed")
    openLeftoverSales(drops, [r], [s], T)
    return drops[0]
  }
  it("unsold leftovers are a sale with the book's close", () => {
    const d = run()
    expect(d).toMatchObject({ kind: "sale", status: "open", end_time: "2027-01-04T17:00:00.000Z" })
    expect(dropStatusLine(d)).toBe("On sale until Mon 9 AM PT")
  })
  it("sold out, not purchasable, count unread, stale, or the draw's own waiting room: still a closed draw", () => {
    for (const d of [
      run("9064", book(), left({ max_total: 46, total_purchase_count: 46 })),
      run("9064", book(), left({ is_purchasable: false })),
      run("9064", book(), left({ total_purchase_count: null })),
      run("9064", book({ last_seen_at: "2026-12-30T01:00:00Z" })),
      run("9064", book({ purchase_start: "2026-12-29T16:00:00Z" })),
    ]) expect(d).toMatchObject({ kind: "rsvp", status: "ended" })
  })
  it("leftovers kept for collectors with an entry are not offered to everyone", () => {
    expect(run("9084", book({ dist_ids: ["9084"] }))).toMatchObject({ kind: "rsvp", status: "ended" })
  })
})
