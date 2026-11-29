import { describe, it, expect } from "vitest"
import { appendUniqueRows } from "@/lib/collection/append-rows"
import type { MomentRow } from "@/lib/collection/types"

const row = (id: string, locked = false) => ({ momentId: id, isLocked: locked, lockKnown: true } as unknown as MomentRow)

describe("appendUniqueRows", () => {
  it("drops a Moment already loaded (the offset-overlap page from 2026-11-29)", () => {
    const page1 = [row("1"), row("47038246", true), row("3")]
    const overlap = [row("47038246", true), row("4")]
    const out = appendUniqueRows(page1, overlap)
    expect(out.map((r) => r.momentId)).toEqual(["1", "47038246", "3", "4"])
  })
  it("dedupes within the incoming page and keeps the previous array when nothing is new", () => {
    const prev = [row("1")]
    expect(appendUniqueRows(prev, [row("1")])).toBe(prev)
    expect(appendUniqueRows([], [row("2"), row("2")]).length).toBe(1)
  })
})
