import { describe, it, expect } from "vitest"
import { applyDropCorrections, releaseBookDrops, type ReleaseBookRow, type ReleaseStockRow } from "@/lib/insights/manual-drops"
import { buildPackCalendar, type PackCalendarDrop, type PackCalendarSourceRow } from "@/lib/insights/pack-calendar"
import { dropStatusLine } from "@/lib/insights/drops-board"

// 2026-12-24: /insights/drops told collectors the Holiday 2026 draw requests "close Mon 1/4 9 AM PT". The official
// rules close all nine on Tue 12/29 9 AM PT; 1/4 is the leftover sale. The same pass found the event's $5 capsules
// and the Pin-Mas calendars on no feed, so not on the calendar at all.
const NOW = new Date("2026-12-24T16:00:00Z") // 8 AM PT
const AFTER_OPEN = new Date("2026-12-24T18:00:00Z") // 10 AM PT, after The Muppets' first announced open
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
  // 2026-12-26: the rules took every Muppets date down ("Date coming soon"); the pack book still says 12/29.
  it("The Muppets' four products are not on the calendar while the rules give no dates, and nothing else is removed", () => {
    for (const now of [NOW, AFTER_OPEN, new Date("2026-12-27T17:30:00Z"), new Date("2026-12-30T00:00:00Z")]) {
      const drops = buildPackCalendar([
        atlas({ dist_id: "9068" }),
        ...["9087", "9088", "9089"].map((dist_id) => atlas({ dist_id, start_time: "2026-12-29T17:00:00Z", end_time: "2027-01-09T17:00:00Z" })),
        atlas({ dist_id: "9091", dist_type: null, start_time: "2026-12-29T17:00:00Z", end_time: "2027-01-09T17:00:00Z" }),
        atlas({ dist_id: "9065", dist_type: null, start_time: "2026-12-29T17:00:00Z" }),
      ], now)
      expect(drops).toHaveLength(6)
      applyDropCorrections(drops, now)
      expect(drops.map((d) => d.dist_id).sort()).toEqual(["9065", "9068"])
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
