// @vitest-environment jsdom
import { describe, it, expect, afterEach } from "vitest"
import { render, cleanup, screen } from "@testing-library/react"
import React from "react"

import { fetchCandySetCompletionForSet, toCandySetCompleterRow, parseCandyLeaders } from "@/lib/candy/set-completers"
import CandySetCompletionSection from "@/components/candy/CandySetCompletion"

// 2026-12-11: "Closest to Completing" on Candy set pages, from candy_set_completers (the on-chain census).

afterEach(cleanup)

function fakeDb(rowsRes: { data: any; error: any }, countRes: { count: number | null; error: any } = { count: 44, error: null }) {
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
  set_id: "381ae129-7dc7-47f4-9022-dd9e0fc21e39", set_name: "2026 MLB Base Series ICONs", players: 100, holders: 542,
  completers: 58, one_away: 5, computed_at: "2026-12-12T02:00:00Z",
  leaders: [{ owner: "14tn1KgHGem42BDyPPrXSYr8udedrTZdxbqUNPuVrMnV", owned: 100 }, { owner: "99UgF7Tt4HPDpJ7mK63kvucts21mhymgWkzu1EjsLjAy", owned: 99 }],
}

describe("candy set completers — parsing", () => {
  it("drops a row missing a count instead of rendering zeros", () => {
    expect(toCandySetCompleterRow({ ...ROW, completers: null })).toBeNull()
    expect(toCandySetCompleterRow(ROW)?.completers).toBe(58)
  })
  it("keeps a base58 owner exactly as stored (case-sensitive)", () => {
    expect(parseCandyLeaders(ROW.leaders)[0].owner).toBe("14tn1KgHGem42BDyPPrXSYr8udedrTZdxbqUNPuVrMnV")
  })
})

describe("candy set completers — fetch", () => {
  it("reads candy_set_completers by set name", async () => {
    const { db, calls } = fakeDb({ data: [ROW], error: null })
    const res = await fetchCandySetCompletionForSet(db, ["2026 MLB Base Series ICONs"])
    expect(res?.rows).toHaveLength(1)
    expect(calls).toContain("from:candy_set_completers")
    expect(calls).toContain("in:set_name:2026 MLB Base Series ICONs")
  })
  it("a failed read is null (unknown), never an empty list", async () => {
    const { db } = fakeDb({ data: null, error: { message: "timeout" } })
    expect(await fetchCandySetCompletionForSet(db, ["x"])).toBeNull()
  })
  it("no row + a never-built table says built:false, not 'not ranked'", async () => {
    const { db } = fakeDb({ data: [], error: null }, { count: 0, error: null })
    expect(await fetchCandySetCompletionForSet(db, ["x"])).toEqual({ rows: [], built: false })
  })
})

describe("CandySetCompletionSection", () => {
  it("a failed read never claims nobody is completing the set", () => {
    render(<CandySetCompletionSection res={null} urlSlug="candy-mlb" />)
    expect(document.body.textContent).toContain("does not mean nobody holds it")
    expect(document.body.textContent).not.toMatch(/Not ranked|Completed/)
  })
  it("renders counts and links each leader to its Candy collection by the exact wallet", () => {
    render(<CandySetCompletionSection res={{ rows: [toCandySetCompleterRow(ROW)!], built: true }} urlSlug="candy-mlb" />)
    expect(screen.getByText("58")).toBeTruthy()
    expect(document.body.textContent).toContain("100/100 · complete")
    const href = (screen.getAllByRole("link")[0] as HTMLAnchorElement).getAttribute("href")
    expect(href).toBe("/candy-mlb/collection?wallet=14tn1KgHGem42BDyPPrXSYr8udedrTZdxbqUNPuVrMnV")
  })
})
