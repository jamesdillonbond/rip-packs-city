// UFC Strike parity (2026-12-24): the binder's "Close to completing" callout, and the edition page's Origin ladder.
import { describe, expect, it } from "vitest"
import { loadUfcCalloutSets, orderUfcCalloutSets } from "@/lib/collection/ufc-sets-callout"
import { nearCompleteSets } from "@/lib/collection/filter-options"
import { nearCompleteCostLabel } from "@/components/collection/PortfolioSummary"
import { fetchUfcVersions, ufcVersionSetNames } from "@/lib/ufc/edition-versions"

const set = (setId: string, totalMissingCost: number | null, unpricedMissingCount = 0, missingCount = 1) =>
  ({ setId, setName: setId, missingCount, completionPct: 80, totalMissingCost, unpricedMissingCount })

describe("UFC close-to-completing callout", () => {
  it("shows the three cheapest to finish, a lower bound after a known cost, and unpriced last", () => {
    const sets = orderUfcCalloutSets([set("none", null, 1), set("part", 0.5, 1), set("dear", 9), set("cheap", 0.35), set("far", 0.1, 0, 7)])
    expect(sets.map((s) => s.setId)).toEqual(["far", "cheap", "dear", "part", "none"])
    expect(nearCompleteSets(sets).map((s) => s.setId)).toEqual(["cheap", "dear", "part"])
    expect(nearCompleteCostLabel(sets[3])).toBe(" · ≥ $0.50 (1 unpriced)")
  })
  it("a failed read is null (no callout), never an empty 'nothing close'", async () => {
    expect(await loadUfcCalloutSets("0x1", (async () => ({ ok: false, json: null })) as never)).toBeNull()
    expect(await loadUfcCalloutSets("0x1", (async () => ({ ok: true, json: { sets: [] } })) as never)).toEqual({ sets: [] })
  })
})

describe("fetchUfcVersions", () => {
  const rows = [
    { id: "s", external_id: "K-23970", set_name: "UFC 264 KO TKO", circulation_count: 23970, thumbnail_url: "t" },
    { id: "o", external_id: "K-ORIGIN-1", set_name: "UFC 264 KO TKO ORIGIN", circulation_count: 1, thumbnail_url: "t" },
  ]
  const db = (sibs: { data: unknown; error: unknown }, fmv: { data: unknown; error: unknown }) => {
    const seen: unknown[] = []
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const q = (res: unknown): any => { const c: any = { select: () => c, eq: (...a: unknown[]) => (seen.push(a), c), in: (...a: unknown[]) => (seen.push(a), c), order: () => c, limit: () => c, then: (f: any) => Promise.resolve(res).then(f) }; return c }
    return { seen, from: (t: string) => q(t === "editions" ? sibs : fmv) }
  }
  it("finds the pair from either side", async () => {
    expect(ufcVersionSetNames("UFC 264 KO TKO ORIGIN")).toEqual(ufcVersionSetNames("UFC 264 KO TKO"))
    expect(ufcVersionSetNames(" ")).toBeNull()
    const d = db({ data: rows, error: null }, { data: [{ edition_id: "s", fmv_usd: "0.27" }], error: null })
    const r = await fetchUfcVersions({ id: "o", playerName: "Tai Tuivasa", setName: "UFC 264 KO TKO ORIGIN" }, d)
    expect(r.versions.map((v) => [v.label, v.circulation, v.fmvUsd, v.isSelf])).toEqual([["Standard", 23970, 0.27, false], ["Origin", 1, null, true]])
    expect(d.seen).toContainEqual(["set_name", ["UFC 264 KO TKO", "UFC 264 KO TKO ORIGIN"]])
  })
  it("one version, no names and a failed read each render nothing; a failed FMV read keeps the ladder", async () => {
    const e = { id: "s", playerName: "Tai Tuivasa", setName: "UFC 264 KO TKO" }
    const none = { data: [], error: null }, boom = { data: null, error: { message: "x" } }
    expect(await fetchUfcVersions(e, db({ data: [rows[0]], error: null }, none))).toEqual({ ok: true, versions: [] })
    expect(await fetchUfcVersions({ ...e, setName: null }, db(boom, none))).toEqual({ ok: true, versions: [] })
    expect(await fetchUfcVersions(e, db(boom, none))).toEqual({ ok: false, versions: [] })
    expect((await fetchUfcVersions(e, db({ data: rows, error: null }, boom))).versions.map((v) => v.fmvUsd)).toEqual([null, null])
  })
})
