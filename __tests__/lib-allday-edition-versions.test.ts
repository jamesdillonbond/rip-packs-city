import { describe, it, expect } from "vitest"
import { readFileSync } from "node:fs"
import { fetchAllDayVersions, allDayTierLabel, withPremiums, ALLDAY_COLLECTION_ID } from "@/lib/allday/edition-versions"

// 2026-12-11 — All Day's versions of a play (Rare /300 + Legendary /30; parallels
// /299 · /50 · /25) are separate numeric editions sharing play_id_onchain inside one
// set. 551 plays had a ladder the edition page never showed.

type Rows = Array<Record<string, unknown>>

function fakeDb(self: Rows, sibs: Rows, opts: { selfError?: boolean; sibError?: boolean; fmv?: Rows; fmvError?: boolean } = {}) {
  const eqCalls: Array<[string, unknown]> = []
  const q = (rows: unknown[], error: unknown) => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const chain: any = {
      select: () => chain,
      eq: (col: string, v: unknown) => { eqCalls.push([col, v]); return chain },
      in: () => chain,
      order: () => chain,
      limit: () => chain,
      then: (f: (v: unknown) => unknown) => Promise.resolve({ data: error ? null : rows, error }).then(f),
    }
    return chain
  }
  let n = 0
  const db = {
    from: (t: string) => {
      if (t === "editions") {
        const first = n++ === 0
        return first ? q(self, opts.selfError ? { message: "boom" } : null) : q(sibs, opts.sibError ? { message: "boom" } : null)
      }
      return q(opts.fmv ?? [], opts.fmvError ? { message: "boom" } : null)
    },
  }
  return { db, eqCalls }
}

const LADDER: Rows = [
  { id: "a", external_id: "4425", tier: "RARE", circulation_count: 299, thumbnail_url: null },
  { id: "b", external_id: "4426", tier: "RARE", circulation_count: 50, thumbnail_url: null },
  { id: "c", external_id: "4427", tier: "RARE", circulation_count: 25, thumbnail_url: null },
]

describe("fetchAllDayVersions", () => {
  it("reads the play's versions inside the edition's own set and All Day only", async () => {
    const { db, eqCalls } = fakeDb([{ play_id_onchain: 4245, set_id_onchain: 116 }], LADDER, { fmv: [{ edition_id: "b", fmv_usd: "12.5" }] })
    const r = await fetchAllDayVersions("b", db)
    expect(r.ok).toBe(true)
    expect(r.versions.map((v) => v.externalId)).toEqual(["4425", "4426", "4427"])
    expect(r.versions.find((v) => v.isSelf)?.externalId).toBe("4426")
    expect(r.versions.find((v) => v.id === "b")?.fmvUsd).toBe(12.5)
    expect(eqCalls).toContainEqual(["play_id_onchain", 4245])
    expect(eqCalls).toContainEqual(["set_id_onchain", 116])
    expect(eqCalls.some(([c]) => c === "set_id")).toBe(false)
    expect(eqCalls.filter(([c, v]) => c === "collection_id" && v === ALLDAY_COLLECTION_ID)).toHaveLength(2)
  })

  it("labels a tier ladder by tier, never 'Standard' or 'Base'", async () => {
    const { db } = fakeDb([{ play_id_onchain: 1506, set_id_onchain: 37 }], [
      { id: "r", external_id: "1546", tier: "RARE", circulation_count: 300 },
      { id: "l", external_id: "1506", tier: "LEGENDARY", circulation_count: 30 },
    ])
    const r = await fetchAllDayVersions("l", db)
    expect(r.versions.map((v) => v.label)).toEqual(["Rare", "Legendary"])
    expect(r.versions.some((v) => /standard|base/i.test(v.label))).toBe(false)
  })

  it("⛔ a failed FMV read keeps the ladder with unknown prices — never $0", async () => {
    const { db } = fakeDb([{ play_id_onchain: 4245, set_id_onchain: 116 }], LADDER, { fmvError: true })
    const r = await fetchAllDayVersions("a", db)
    expect(r.ok).toBe(true)
    expect(r.versions).toHaveLength(3)
    expect(r.versions.every((v) => v.fmvUsd === null)).toBe(true)
  })

  it("three states: failed read → ok:false; one version → ok:true and empty", async () => {
    expect((await fetchAllDayVersions("a", fakeDb([], [], { selfError: true }).db)).ok).toBe(false)
    expect((await fetchAllDayVersions("a", fakeDb([{ play_id_onchain: 1, set_id_onchain: 9 }], [], { sibError: true }).db)).ok).toBe(false)
    const one = await fetchAllDayVersions("a", fakeDb([{ play_id_onchain: 1, set_id_onchain: 9 }], [LADDER[0]]).db)
    expect(one).toEqual({ ok: true, versions: [] })
    const noPlay = await fetchAllDayVersions("a", fakeDb([{ play_id_onchain: null, set_id_onchain: 9 }], LADDER).db)
    expect(noPlay).toEqual({ ok: true, versions: [] })
  })

  it("allDayTierLabel", () => {
    expect(allDayTierLabel("ULTIMATE")).toBe("Ultimate")
    expect(allDayTierLabel(" common ")).toBe("Common")
    expect(allDayTierLabel(null)).toBe("Version")
    expect(allDayTierLabel("")).toBe("Version")
  })

  it("the edition page renders the section for All Day only", () => {
    const src = readFileSync("app/(collections)/[collection]/edition/[slug]/page.tsx", "utf8")
    expect(src).toContain('collection === "nfl-all-day" && (')
    expect(src).toContain("<AllDayVersionsSection")
    expect(src).toContain("fetchAllDayVersions(editionId)")
  })
  describe("withPremiums — price vs the widest-mint version", () => {
    const v = (id: string, circulation: number | null, fmvUsd: number | null) =>
      ({ id, externalId: id, label: "Rare", circulation, thumbnailUrl: null, fmvUsd, isSelf: false })

    it("divides each scarcer version by the widest version's price", () => {
      const r = withPremiums([v("w", 299, 1.2), v("m", 50, 3.6), v("s", 25, 12)])
      expect(r.map((x) => x.premiumVsWidest)).toEqual([null, 3.6 / 1.2, 12 / 1.2])
    })

    it("⛔ an unknown price on either side is no premium — never a ratio against 0", () => {
      expect(withPremiums([v("w", 299, null), v("s", 25, 12)]).map((x) => x.premiumVsWidest)).toEqual([null, null])
      expect(withPremiums([v("w", 299, 0), v("s", 25, 12)]).map((x) => x.premiumVsWidest)).toEqual([null, null])
      expect(withPremiums([v("w", 299, 1), v("s", 25, null)]).map((x) => x.premiumVsWidest)).toEqual([null, null])
    })

    it("a version tied with the widest on mint gets no premium", () => {
      expect(withPremiums([v("a", 299, 1), v("b", 299, 5)]).map((x) => x.premiumVsWidest)).toEqual([null, null])
    })
  })

  it("the page renders the premium chip only through isPremiumShown", () => {
    const src = readFileSync("app/(collections)/[collection]/edition/[slug]/page.tsx", "utf8")
    expect(src).toContain("isPremiumShown(s.premiumVsWidest) && widestMint != null")
  })
})
