import { describe, it, expect, vi } from "vitest"
import { readFileSync } from "node:fs"
import { renderToStaticMarkup } from "react-dom/server"

// 2026-12-11: Panini Set Completers — /insights/panini-set-completers, its JSON twin, and the "Closest to
// Completing" section on Panini set pages. The honesty properties pinned here: a failed read is never an empty
// board / "nobody holds it", a row missing a count is dropped (never zero-filled), and every count is labelled
// a floor.

vi.mock("@/lib/supabase", () => ({ supabaseAdmin: {} }))

import {
  fetchPaniniSetCompleters,
  fetchPaniniSetCompletionForSet,
  parseLeaders,
  toPaniniSetCompleterRow,
  paniniCollectorHref,
  PANINI_SET_COMPLETERS_METHOD,
} from "@/lib/insights/panini-set-completers"
import PaniniSetCompletion from "@/components/panini/PaniniSetCompletion"
import { getInsightsBoard } from "@/lib/insights/board-registry"

const ROW = {
  product_set_id: 2332,
  set_name: "Base Prizms Gold",
  set_slug: "base-prizms-gold",
  product_name: "2026 Panini NFT Prizm World Cup Soccer",
  sport: "Soccer",
  cards: 10,
  holders: 40,
  completers: 2,
  one_away: 3,
  leaders: [{ owner: "Jascar", owned: 10 }, { owner: "EZGOLF", owned: 9 }, { owner: "", owned: 5 }, { owner: "x", owned: null }],
  computed_at: "2026-12-12T11:11:00Z",
}

// A thenable query builder recording the filters it was given.
function fakeDb(result: { data?: unknown; error?: { message: string } | null; count?: number | null }) {
  const calls: Array<[string, unknown[]]> = []
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const q: any = {
    select: (...a: unknown[]) => (calls.push(["select", a]), q),
    order: (...a: unknown[]) => (calls.push(["order", a]), q),
    limit: (...a: unknown[]) => (calls.push(["limit", a]), q),
    in: (...a: unknown[]) => (calls.push(["in", a]), q),
    eq: (...a: unknown[]) => (calls.push(["eq", a]), q),
    or: (...a: unknown[]) => (calls.push(["or", a]), q),
    then: (res: (v: unknown) => unknown) => res({ data: result.data ?? null, error: result.error ?? null, count: result.count ?? null }),
  }
  return { db: { from: (t: string) => (calls.push(["from", [t]]), q) }, calls }
}

describe("panini set completers — row parsing", () => {
  it("drops a row missing a count instead of rendering it as zero", () => {
    expect(toPaniniSetCompleterRow({ ...ROW, completers: null })).toBeNull()
    expect(toPaniniSetCompleterRow({ ...ROW, set_name: "" })).toBeNull()
  })
  it("keeps only leaders with a username and a positive count", () => {
    expect(parseLeaders(ROW.leaders)).toEqual([{ owner: "Jascar", owned: 10 }, { owner: "EZGOLF", owned: 9 }])
    expect(parseLeaders("nope")).toEqual([])
  })
  it("links a leader to the Panini Collection tab by username", () => {
    expect(paniniCollectorHref("A B")).toBe("/panini-blockchain/collection?username=A%20B")
  })
})

describe("panini set completers — board read", () => {
  it("THROWS on a failed read (the page turns it into 'couldn't load', never an empty board)", async () => {
    const { db } = fakeDb({ error: { message: "timeout" } })
    await expect(fetchPaniniSetCompleters(db)).rejects.toThrow(/timeout/)
  })
  it("returns rows, the rebuild time and the total set count", async () => {
    const { db } = fakeDb({ data: [ROW], count: 1234 })
    const out = await fetchPaniniSetCompleters(db)
    expect(out.rows).toHaveLength(1)
    expect(out.computedAt).toBe(ROW.computed_at)
    expect(out.setsTotal).toBe(1234)
  })
  it("filters by set or product name (wildcards and or() syntax dropped) and by sport (2026-12-11 evening)", async () => {
    const { db, calls } = fakeDb({ data: [ROW], count: 1 })
    await fetchPaniniSetCompleters(db, 20, { set: "Base (Prizms), 100%_Gold", sport: "Soccer" })
    expect(calls.find((c) => c[0] === "or")![1]).toEqual(["set_name.ilike.%Base Prizms 100 Gold%,product_name.ilike.%Base Prizms 100 Gold%"])
    expect(calls.find((c) => c[0] === "eq")![1]).toEqual(["sport", "Soccer"])
  })
  it("no filters, no or()/eq()", async () => {
    const { db, calls } = fakeDb({ data: [ROW], count: 1 })
    await fetchPaniniSetCompleters(db)
    expect(calls.some((c) => c[0] === "or" || c[0] === "eq")).toBe(false)
  })
})

describe("panini set completers — set page read", () => {
  it("returns null (not []) on a failed read", async () => {
    const { db } = fakeDb({ error: { message: "boom" } })
    expect(await fetchPaniniSetCompletionForSet(db, ["Base"], null)).toBeNull()
  })
  it("scopes a product page to its product name and de-duplicates set names", async () => {
    const { db, calls } = fakeDb({ data: [ROW] })
    await fetchPaniniSetCompletionForSet(db, ["Base Prizms Gold", "Base Prizms Gold"], "2026 Panini NFT Prizm World Cup Soccer")
    expect(calls).toContainEqual(["in", ["set_name", ["Base Prizms Gold"]]])
    expect(calls).toContainEqual(["eq", ["product_name", "2026 Panini NFT Prizm World Cup Soccer"]])
  })
  it("an empty read on an EMPTY table reports built:false (not 'this set has no holders')", async () => {
    const { db } = fakeDb({ data: [], count: 0 })
    expect(await fetchPaniniSetCompletionForSet(db, ["Base"], null)).toEqual({ rows: [], built: false })
  })
  it("an empty read on a built table reports built:true", async () => {
    const { db } = fakeDb({ data: [], count: 3000 })
    expect(await fetchPaniniSetCompletionForSet(db, ["Base"], null)).toEqual({ rows: [], built: true })
  })
  it("does not filter by product on a shared set-name page", async () => {
    const { db, calls } = fakeDb({ data: [] })
    await fetchPaniniSetCompletionForSet(db, ["Base"], null)
    expect(calls.some(([k]) => k === "eq")).toBe(false)
  })
})

describe("PaniniSetCompletion section", () => {
  it("a failed read says so and never claims nobody holds the set", () => {
    const html = renderToStaticMarkup(<PaniniSetCompletion res={null} />)
    expect(html).toContain("Couldn")
    expect(html).toContain("does not mean nobody holds it")
  })
  it("labels counts as floors and links leaders", () => {
    const row = toPaniniSetCompleterRow(ROW)!
    const html = renderToStaticMarkup(<PaniniSetCompletion res={{ rows: [row], built: true }} />)
    expect(html).toContain("at least")
    expect(html).toContain("/panini-blockchain/collection?username=Jascar")
    expect(html).toContain("10/10 · complete")
    expect(html).not.toContain("9/10 · complete")
  })
  it("a table never built says so instead of 'not ranked'", () => {
    const html = renderToStaticMarkup(<PaniniSetCompletion res={{ rows: [], built: false }} />)
    expect(html).toContain("being built for the first time")
    expect(html).not.toContain("Not ranked")
  })
  it("the method note states counts are floors", () => {
    expect(PANINI_SET_COMPLETERS_METHOD).toMatch(/at least/)
  })
})

describe("panini set completers — wiring", () => {
  it("is a registered public board", () => {
    expect(getInsightsBoard("panini-set-completers")?.publicApi).toBe(true)
  })
  it("the refresh migration revokes anon EXECUTE and schedules as cron_heavy with one statement", () => {
    const fn = readFileSync("supabase/migrations/20261212002349_audit_20261211_panini_set_completers.sql", "utf8")
    expect(fn).toMatch(/REVOKE EXECUTE ON FUNCTION public\.refresh_panini_set_completers\(\) FROM PUBLIC, anon, authenticated/)
    const sched = readFileSync("supabase/migrations/20261212002423_audit_20261211_panini_set_completers_schedule.sql", "utf8")
    expect(sched).toMatch(/SET LOCAL ROLE cron_heavy;\s*SELECT cron\.schedule\('rpc-panini-set-completers', '11 11 \* \* \*', \$\$SELECT public\.refresh_panini_set_completers\(\)\$\$\);/)
  })
})
