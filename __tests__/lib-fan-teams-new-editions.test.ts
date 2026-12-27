import { describe, it, expect } from "vitest"
import { isNewSince, parseNewEditions } from "@/lib/fan-teams/new-editions"

const ed = { key: "295:9552", set_name: "Mojo", tier: "LEGENDARY", printings: 1, added_at: "2026-12-03T19:29:00Z" }

describe("parseNewEditions", () => {
  it("a payload that is not the list is null (could not read), and an empty list is empty", () => {
    expect(parseNewEditions(null)).toBeNull()
    expect(parseNewEditions({ players: [] })).toBeNull()
    expect(parseNewEditions([{ slug: "x" }])).toBeNull()
    expect(parseNewEditions([])).toEqual([])
  })
  it("drops an edition with no readable date, and a player left with none", () => {
    expect(parseNewEditions([{ slug: "a", name: "A", editions: [ed, { ...ed, key: "1:2", added_at: "soon" }] }, { slug: "b", name: "B", editions: [] }]))
      .toEqual([{ slug: "a", name: "A", editions: [ed] }])
  })
})

describe("isNewSince", () => {
  it("marks only what was added after the last visit; a first visit marks nothing", () => {
    expect(isNewSince(ed.added_at, "2026-12-01T00:00:00Z")).toBe(true)
    expect(isNewSince(ed.added_at, "2026-12-04T00:00:00Z")).toBe(false)
    expect(isNewSince(ed.added_at, null)).toBe(false)
    expect(isNewSince(ed.added_at, "garbage")).toBe(false)
  })
})
