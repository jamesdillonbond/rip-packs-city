import { describe, it, expect, vi, beforeEach } from "vitest"

// 2026-12-28: Candy's 34 NASCAR drivers were headed "Player". The word comes from the ONE brand every set on the
// page belongs to; anything short of that keeps "Player".
const st = vi.hoisted(() => ({ editions: {} as any, sets: {} as any, props: {} as any, reads: [] as string[], filters: [] as unknown[] }))
vi.mock("@/lib/supabase", () => ({
  supabaseAdmin: {
    from: (t: string) => {
      st.reads.push(t)
      const b: any = {}
      for (const m of ["select", "neq", "limit", "in"]) b[m] = () => b
      b.eq = (c: string, v: unknown) => {
        if (t === "publisher_properties") st.filters.push([c, v])
        return b
      }
      b.then = (r: any) => r(t === "editions" ? st.editions : t === "candy_collections" ? st.sets : st.props)
      return b
    },
  },
}))

import { candySubjectWordFor, singleCandyBrand } from "@/lib/candy/page-nouns"
import { getEntityLabels } from "@/lib/entity-labels"
import { playerPageMetadata } from "@/lib/seo"

const set = (name: string, property_slug: string | null, display_name: string | null = null) => ({ name, display_name, property_slug })

beforeEach(() => {
  st.editions = { data: [{ set_name: "2022 NASCAR Driver ICONs" }, { set_name: "2022 NASCAR Driver ICONs" }], error: null }
  st.sets = { data: [set("2022 NASCAR Driver ICONs", "nascar")], error: null }
  st.props = { data: [{ subject_word: "driver" }], error: null }
  st.reads.length = 0
  st.filters.length = 0
  vi.spyOn(console, "warn").mockImplementation(() => {})
})

describe("candySubjectWordFor", () => {
  it("a NASCAR card's page is a driver's, asked of Candy's own registry row", async () => {
    expect(await candySubjectWordFor("AJ Allmendinger")).toBe("driver")
    expect(st.filters).toEqual([["publisher", "candy"], ["slug", "nascar"]])
  })
  it("CONTROL: a baseball page keeps Player", async () => {
    st.sets = { data: [set("2022 NASCAR Driver ICONs", "mlb")], error: null }
    st.props = { data: [{ subject_word: "player" }], error: null }
    expect(await candySubjectWordFor("Aaron Judge")).toBeNull()
  })
  it("two brands, a set with no brand, or a set the registry lacks: no brand is asked", async () => {
    st.editions = { data: [{ set_name: "A" }, { set_name: "B" }], error: null }
    for (const rows of [[set("A", "nascar"), set("B", "mlb")], [set("A", "nascar"), set("B", null)], [set("A", "nascar")]]) {
      st.sets = { data: rows, error: null }
      st.reads.length = 0
      expect(await candySubjectWordFor("Someone")).toBeNull()
      expect(st.reads).not.toContain("publisher_properties")
    }
  })
  it("a full page of editions may hide another brand, so it names none", async () => {
    st.editions = { data: Array.from({ length: 200 }, () => ({ set_name: "2022 NASCAR Driver ICONs" })), error: null }
    expect(await candySubjectWordFor("Someone")).toBeNull()
  })
  it("a failed read at any step keeps Player, is logged, and never throws", async () => {
    for (const k of ["editions", "sets", "props"] as const) {
      const was = st[k]
      st[k] = { data: null, error: { message: "timeout" } }
      expect(await candySubjectWordFor("AJ Allmendinger")).toBeNull()
      st[k] = was
    }
    expect(console.warn).toHaveBeenCalled()
  })
  it("a word the site cannot spell is not printed", async () => {
    st.props = { data: [{ subject_word: "pilot" }], error: null }
    expect(await candySubjectWordFor("AJ Allmendinger")).toBeNull()
  })
  it("a renamed set answers to its display name only", () => {
    expect(singleCandyBrand(["New"], [set("Old", "nascar", "New")])).toBe("nascar")
    expect(singleCandyBrand(["Old"], [set("Old", "nascar", "New")])).toBeNull()
  })
})

describe("the word reaches the heading and the description", () => {
  it("heading nouns follow the word; the unit stays Card; no word keeps Player", () => {
    const d = getEntityLabels("candy-mlb", null, "driver")
    expect([d.player, d.players, d.unit]).toEqual(["Driver", "Drivers", "Card"])
    expect(getEntityLabels("candy-mlb").player).toBe("Player")
  })
  it("the description says (Driver), never (Player)", () => {
    const m = playerPageMetadata({ name: "Alex Bowman", edition_count: 3 }, "candy-mlb", "alex-bowman", null, "driver")
    expect(m.description).toContain("Alex Bowman (Driver)")
    expect(m.description).not.toContain("(Player)")
  })
})
