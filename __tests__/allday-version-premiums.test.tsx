// @vitest-environment jsdom
import { describe, it, expect, afterEach } from "vitest"
import { render, screen, cleanup } from "@testing-library/react"
import React from "react"
import { readFileSync } from "node:fs"
import AllDayVersionPremiumsClient from "@/app/insights/allday-version-premiums/AllDayVersionPremiumsClient"
import {
  comparisonLabel,
  fetchAllDayVersionPremiums,
  summarizeVersionPremiums,
  toAllDayVersionPremiumRow,
  type AllDayVersionPremiumRow,
} from "@/lib/insights/allday-version-premiums"

// 2026-12-11 — NFL All Day Version Premiums: each scarcer version of a play priced by its median SALE against the
// widest version's median (get_allday_version_premiums). Three states; a row missing a price is dropped, never 0.

const RAW = {
  edition_id: "e1", external_id: "4672", player_name: "Khalil Shakir", team_name: "Buffalo Bills",
  set_name: "Wideout Wonders (Parallel)", tier: "RARE", circulation: 25, thumbnail_url: null,
  version_sales: 4, version_median_usd: "31.00", widest_edition_id: "e0", widest_external_id: "4670",
  widest_tier: "RARE", widest_circulation: 299, widest_sales: 9, widest_median_usd: "1.00", premium_mult: "31.00",
}

function row(over: Partial<AllDayVersionPremiumRow>): AllDayVersionPremiumRow {
  return { ...(toAllDayVersionPremiumRow(RAW) as AllDayVersionPremiumRow), ...over }
}

describe("toAllDayVersionPremiumRow", () => {
  it("parses numeric strings", () => {
    const r = toAllDayVersionPremiumRow(RAW)
    expect(r?.premium_mult).toBe(31)
    expect(r?.widest_median_usd).toBe(1)
  })
  it("⛔ a row missing a price, a mint or a key is dropped, never coerced to 0", () => {
    expect(toAllDayVersionPremiumRow({ ...RAW, version_median_usd: null })).toBeNull()
    expect(toAllDayVersionPremiumRow({ ...RAW, widest_median_usd: "0" })).toBeNull()
    expect(toAllDayVersionPremiumRow({ ...RAW, circulation: null })).toBeNull()
    expect(toAllDayVersionPremiumRow({ ...RAW, external_id: "" })).toBeNull()
  })
})

describe("comparisonLabel / summarizeVersionPremiums", () => {
  it("names a same-tier parallel by mint, a tier pair by tier and mint", () => {
    expect(comparisonLabel(row({}))).toBe("/25 vs /299")
    expect(comparisonLabel(row({ tier: "LEGENDARY", circulation: 30, widest_tier: "RARE", widest_circulation: 300 }))).toBe("Legendary /30 vs Rare /300")
  })
  it("medians per comparison and drops comparisons under the row minimum", () => {
    const rows = [row({ premium_mult: 2 }), row({ premium_mult: 4 }), row({ premium_mult: 10 }), row({ circulation: 50, premium_mult: 9 })]
    const s = summarizeVersionPremiums(rows)
    expect(s).toEqual([{ label: "/25 vs /299", rows: 3, median_mult: 4 }])
  })
})

describe("fetchAllDayVersionPremiums", () => {
  it("throws on a failed read (the page shows couldn't load, never an empty board)", async () => {
    const db = { rpc: async () => ({ data: null, error: { message: "boom" } }) }
    await expect(fetchAllDayVersionPremiums(db)).rejects.toThrow(/boom/)
  })
  it("sorts by premium and builds the summary", async () => {
    const db = { rpc: async (_fn: string, args: Record<string, number>) => {
      expect(args).toEqual({ p_days: 180, p_min_sales: 3 })
      return { data: [{ ...RAW, edition_id: "a", premium_mult: "2" }, { ...RAW, edition_id: "b", premium_mult: "31" }], error: null }
    } }
    const p = await fetchAllDayVersionPremiums(db)
    expect(p.rows.map((r) => r.edition_id)).toEqual(["b", "a"])
    expect(p.fetchedAt).not.toBeNull()
  })
})

describe("AllDayVersionPremiumsClient", () => {
  afterEach(cleanup)
  it("renders rows with edition links", () => {
    render(<AllDayVersionPremiumsClient data={{ rows: [row({})], summary: [], fetchedAt: "2026-12-12T03:40:00Z" }} failed={false} />)
    expect(screen.getAllByText("Khalil Shakir").length).toBeGreaterThan(0)
    const hrefs = Array.from(document.querySelectorAll("a")).map((a) => a.getAttribute("href"))
    expect(hrefs).toContain("/nfl-all-day/edition/4672")
    expect(hrefs).toContain("/nfl-all-day/edition/4670")
  })
  it("⛔ a failed read says it couldn't load — never 'no version qualifies'", () => {
    render(<AllDayVersionPremiumsClient data={{ rows: [], summary: [], fetchedAt: null }} failed={true} />)
    expect(document.body.textContent).toMatch(/Couldn.t load/)
    expect(document.body.textContent).not.toMatch(/No version qualifies/)
    expect(document.body.textContent).not.toMatch(/No All Day version has 3 sales/)
  })
  it("an empty successful read says so", () => {
    render(<AllDayVersionPremiumsClient data={{ rows: [], summary: [], fetchedAt: "2026-12-12T03:40:00Z" }} failed={false} />)
    expect(document.body.textContent).toMatch(/No All Day version has 3 sales/)
  })
})

describe("concierge + edition page reach the board", () => {
  it("get_insight_board offers and routes allday_version_premiums", () => {
    const src = readFileSync("app/api/support-chat/route.ts", "utf8")
    expect(src).toContain('if (toolInput.board === "allday_version_premiums") {')
    expect(src).toMatch(/"allday_supply", "allday_version_premiums", /)
  })
  it("the edition page's All Day versions section links the board", () => {
    const src = readFileSync("app/(collections)/[collection]/edition/[slug]/page.tsx", "utf8")
    expect(src).toContain('href="/insights/allday-version-premiums"')
  })
})
