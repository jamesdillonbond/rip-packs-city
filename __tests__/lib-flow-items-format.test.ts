import { describe, expect, it } from "vitest"
import { flowscanTxHref, itemHref, itemSubtitle, shortDatePt, timeAgo, VENUE_LABEL } from "@/lib/flow-items/format"

// Display helpers for the MFL / BALLERZ pages (2026-11-28). The rules pinned: an absent or
// unreadable time renders "—" (never "just now" or a 1970 date), dates read in PT, and a
// trait that was not read says so instead of rendering as a value.

const NOW = Date.parse("2026-11-28T20:00:00Z")

describe("timeAgo", () => {
  it("steps through seconds, minutes, hours, days", () => {
    expect(timeAgo("2026-11-28T19:59:30Z", NOW)).toBe("just now")
    expect(timeAgo("2026-11-28T19:45:00Z", NOW)).toBe("15 min ago")
    expect(timeAgo("2026-11-28T15:00:00Z", NOW)).toBe("5 h ago")
    expect(timeAgo("2026-11-25T20:00:00Z", NOW)).toBe("3 d ago")
  })
  it("a future stamp clamps to 'just now'; missing or junk is a dash, not a time", () => {
    expect(timeAgo("2026-11-28T21:00:00Z", NOW)).toBe("just now")
    expect(timeAgo(null, NOW)).toBe("—")
    expect(timeAgo("not a date", NOW)).toBe("—")
  })
})

describe("shortDatePt", () => {
  it("renders in Pacific time, so a late-evening UTC stamp keeps its PT date", () => {
    // 2026-01-06 03:00 UTC is Jan 5, 7 PM PST.
    expect(shortDatePt("2026-01-06T03:00:00Z")).toBe("Jan 5, 2026")
  })
  it("missing or junk is a dash", () => {
    expect(shortDatePt(undefined)).toBe("—")
    expect(shortDatePt("nope")).toBe("—")
  })
})

describe("itemSubtitle — an unread trait says so", () => {
  it("player: rating and positions, or 'Rating not read'", () => {
    expect(itemSubtitle("player", 84, ["ST", "CF"], null)).toBe("84 OVR · ST/CF")
    expect(itemSubtitle("player", null, ["GK"], null)).toBe("GK")
    expect(itemSubtitle("player", null, null, null)).toBe("Rating not read")
  })
  it("club: division, or 'Division not read' (never 'Division 0')", () => {
    expect(itemSubtitle("club", null, null, 3)).toBe("Division 3")
    expect(itemSubtitle("club", null, null, null)).toBe("Division not read")
  })
  it("pack and baller", () => {
    expect(itemSubtitle("pack", null, null, null)).toBe("Pack")
    expect(itemSubtitle("baller", null, null, null)).toBe("Baller")
  })
})

describe("links and labels", () => {
  it("builds item and Flowscan links", () => {
    expect(itemHref("mfl", "player", 42)).toBe("/mfl/item/player/42")
    expect(flowscanTxHref("abc")).toBe("https://www.flowscan.io/tx/abc")
  })
  it("labels every venue the ingest writes", () => {
    for (const v of ["dapper_storefront_v1", "dapper_storefront_v2", "dapper_offers_v2"]) expect(VENUE_LABEL[v]).toBeTruthy()
  })
})

// 2026-12-06: a Baller's page key is its Gaia template, written "t<id>".
import { ballerHref, shortAddress, topPercent } from "@/lib/flow-items/format"

describe("Baller page helpers", () => {
  it("ballerHref marks a template id so it can never be read as an NFT id", () => {
    expect(ballerHref(1741)).toBe("/ballerz/item/baller/t1741")
  })
  it("topPercent rounds up, floors at 1, and is null for an unreadable rank", () => {
    expect(topPercent(1, 9902)).toBe(1)
    expect(topPercent(1047, 9902)).toBe(11)
    expect(topPercent(9902, 9902)).toBe(100)
    expect(topPercent(0, 9902)).toBeNull()
    expect(topPercent(5, 0)).toBeNull()
  })
  it("shortAddress keeps both ends", () => {
    expect(shortAddress("0xab08c6d1bd71756a")).toBe("0xab08…756a")
  })
})
