// @vitest-environment jsdom
import { describe, it, expect, afterEach } from "vitest"
import { render, cleanup, screen } from "@testing-library/react"
import React from "react"

import { fetchTopShotSetCompletionForSet, toTopShotSetCompleterRow, parseTopShotLeaders } from "@/lib/topshot/set-completers"
import TopShotSetCompletionSection from "@/components/entity/TopShotSetCompletion"

// 2026-12-11: "Closest to Completing" on Top Shot set pages, from topshot_set_completers (the ownership index).
// Pins: a row missing a count is dropped (never zeros); a failed read says so (never "nobody"); a never-built table
// says it is being built; an unranked set says why (never "nobody is completing it"); counts render as floors; a
// leader shows the Top Shot username when known; a name spanning series labels each row with its series.

afterEach(cleanup)

function fakeDb(rowsRes: { data: any; error: any }, countRes: { count: number | null; error: any } = { count: 29, error: null }) {
  const calls: string[] = []
  const qb: any = {
    select: (_c: string, opts?: any) => {
      if (opts?.head) return Promise.resolve(countRes)
      return qb
    },
    in: (c: string, v: string[]) => { calls.push(`in:${c}:${v.join("|")}`); return qb },
    order: () => qb,
    limit: () => Promise.resolve(rowsRes),
  }
  return { db: { from: (t: string) => { calls.push(`from:${t}`); return qb } }, calls }
}

const ROW = {
  set_id_onchain: 226, set_name: "Clamps", series: 8, plays: 20, holders: 2480, completers: 306, one_away: 78,
  walked_share: "0.944", computed_at: "2026-12-12T02:45:00Z",
  leaders: [{ owner: "0x000e69799aee4f9b", owned: 20, username: "roen" }, { owner: "0x00051bc6697fc906", owned: 19, username: null }],
}

describe("topshot set completers — parsing", () => {
  it("drops a row missing a count instead of rendering zeros", () => {
    expect(toTopShotSetCompleterRow({ ...ROW, completers: null })).toBeNull()
    expect(toTopShotSetCompleterRow(ROW)?.completers).toBe(306)
    expect(toTopShotSetCompleterRow(ROW)?.walked_share).toBe(0.944)
  })
  it("keeps the username, null when unknown, and drops a leader with no count", () => {
    const l = parseTopShotLeaders([...ROW.leaders, { owner: "0x1", owned: null }])
    expect(l).toHaveLength(2)
    expect(l[0].username).toBe("roen")
    expect(l[1].username).toBeNull()
  })
})

describe("fetchTopShotSetCompletionForSet", () => {
  it("reads by set name and returns rows", async () => {
    const { db, calls } = fakeDb({ data: [ROW], error: null })
    const res = await fetchTopShotSetCompletionForSet(db, ["Clamps", "Clamps", ""])
    expect(calls).toContain("in:set_name:Clamps")
    expect(res?.rows).toHaveLength(1)
  })
  it("a failed read is null, never an empty answer", async () => {
    const { db } = fakeDb({ data: null, error: { message: "boom" } })
    expect(await fetchTopShotSetCompletionForSet(db, ["Clamps"])).toBeNull()
  })
  it("no row: built only if the table has rows; a failed count is null", async () => {
    expect(await fetchTopShotSetCompletionForSet(fakeDb({ data: [], error: null }, { count: 29, error: null }).db, ["Base Set"])).toEqual({ rows: [], built: true })
    expect(await fetchTopShotSetCompletionForSet(fakeDb({ data: [], error: null }, { count: 0, error: null }).db, ["Base Set"])).toEqual({ rows: [], built: false })
    expect(await fetchTopShotSetCompletionForSet(fakeDb({ data: [], error: null }, { count: null, error: { message: "x" } }).db, ["Base Set"])).toBeNull()
  })
})

describe("TopShotSetCompletionSection", () => {
  it("failed read says so and never says nobody holds it as a fact", () => {
    render(<TopShotSetCompletionSection res={null} />)
    expect(screen.getByRole("alert").textContent).toMatch(/does not mean nobody holds it/)
  })
  it("never-built and unranked states say why", () => {
    const { rerender } = render(<TopShotSetCompletionSection res={{ rows: [], built: false }} />)
    expect(screen.getByText(/still being built/)).toBeTruthy()
    rerender(<TopShotSetCompletionSection res={{ rows: [], built: true }} />)
    expect(screen.getByText(/Not ranked yet/)).toBeTruthy()
    expect(screen.queryByText(/nobody/i)).toBeNull()
  })
  it("renders floors, the username when known, and the address otherwise", () => {
    const row = toTopShotSetCompleterRow(ROW)!
    render(<TopShotSetCompletionSection res={{ rows: [row], built: true }} />)
    expect(screen.getByText("306+")).toBeTruthy()
    expect(screen.getByText("roen")).toBeTruthy()
    expect(screen.getByText("roen").closest("a")?.getAttribute("href")).toBe("/nba-top-shot/collection?wallet=0x000e69799aee4f9b")
    expect(screen.getByText(/20\/20 · complete/)).toBeTruthy()
    expect(screen.getByText(/so these are\s+floors/)).toBeTruthy()
  })
  it("a name spanning series labels each row with its series", () => {
    const a = toTopShotSetCompleterRow({ ...ROW, set_id_onchain: 260, set_name: "Signature Series", series: 8 })!
    const b = toTopShotSetCompleterRow({ ...ROW, set_id_onchain: 241, set_name: "Signature Series", series: 7 })!
    render(<TopShotSetCompletionSection res={{ rows: [a, b], built: true }} />)
    expect(screen.getAllByText(/Signature Series · /)).toHaveLength(2)
  })
})
