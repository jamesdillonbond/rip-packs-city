import { describe, it, expect } from "vitest"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import {
  UNKNOWN_COLLECTION,
  comparableBody,
  rowCount,
  readCollectionVocabulary,
  probeVariants,
  discoverCollectionRoutes,
  routeVerdict,
} from "../scripts/lib/collection-probe.mjs"

// scripts/qa/api-collection-probe.mjs sends every collection to every collection-scoped API route and
// compares the answers. It runs against production, on demand — so what is pinned HERE is the part
// that decides what an answer means, with planted cases for each verdict, and the discovery walk
// (with the count it inspected: a probe that found no routes has not passed).

type Rec = { value: string | null; canon: string | null; status: number; json: boolean; hash: string; rows: number | null }
const rec = (value: string | null, canon: string | null, status: number, rows: number | null, hash: string, json = true): Rec =>
  ({ value, canon, status, json, hash, rows })
const types = (records: Rec[]) => routeVerdict(records).findings.map((f: { level: string; type: string }) => `${f.level}:${f.type}`)

describe("routeVerdict", () => {
  it("a route that answers each collection with its own rows has no findings", () => {
    const v = routeVerdict([
      rec(null, null, 200, 25, "h-default"),
      rec("nba-top-shot", "nba-top-shot", 200, 25, "h-ts"),
      rec("nba_top_shot", "nba-top-shot", 200, 25, "h-ts"),
      rec("nfl-all-day", "nfl-all-day", 200, 25, "h-ad"),
      rec(UNKNOWN_COLLECTION, null, 400, 0, "h-err"),
    ])
    expect(v.kind).toBe("answers")
    expect(v.answeredCollections).toBe(2)
    expect(v.findings).toEqual([])
  })

  it("SUBSTITUTION: two different collections given the same rows is a FAIL", () => {
    expect(types([
      rec("nba-top-shot", "nba-top-shot", 200, 25, "same"),
      rec("candy-mlb", "candy-mlb", 200, 25, "same"),
      rec(UNKNOWN_COLLECTION, null, 400, 0, "e"),
    ])).toEqual(["FAIL:substitution"])
  })

  it("two SPELLINGS of one collection given the same rows is not a substitution", () => {
    expect(types([
      rec("candy-mlb", "candy-mlb", 200, 9, "same"),
      rec("candy_mlb", "candy-mlb", 200, 9, "same"),
      rec("nba-top-shot", "nba-top-shot", 200, 25, "other"),
      rec(UNKNOWN_COLLECTION, null, 404, 0, "e"),
    ])).toEqual([])
  })

  it("the default (no param) matching one collection is not a substitution — an absent param may default", () => {
    expect(types([
      rec(null, null, 200, 25, "ts"),
      rec("nba-top-shot", "nba-top-shot", 200, 25, "ts"),
      rec("nfl-all-day", "nfl-all-day", 200, 10, "ad"),
      rec(UNKNOWN_COLLECTION, null, 400, 0, "e"),
    ])).toEqual([])
  })

  it("UNKNOWN-ANSWERED: a value naming no collection that gets rows is a FAIL", () => {
    expect(types([
      rec("nba-top-shot", "nba-top-shot", 200, 25, "ts"),
      rec(UNKNOWN_COLLECTION, null, 200, 25, "ts"),
    ])).toEqual(["FAIL:unknown-answered"])
  })

  // The /api/insider-signals shape found 2026-12-04: one collection has alerts, every other value —
  // a made-up one included — gets the same well-formed empty list.
  it("an empty 200 for the unknown value and for named collections is listed for REVIEW, not failed", () => {
    expect(types([
      rec("nba-top-shot", "nba-top-shot", 200, 8, "alerts"),
      rec("laliga-golazos", "laliga-golazos", 200, 0, "empty"),
      rec("candy-mlb", "candy-mlb", 200, 0, "empty"),
      rec(UNKNOWN_COLLECTION, null, 200, 0, "empty"),
    ])).toEqual(["REVIEW:unknown-empty", "REVIEW:zero"])
  })

  it("identical EMPTY bodies across collections are never a substitution (nothing was substituted)", () => {
    const f = routeVerdict([
      rec("nba-top-shot", "nba-top-shot", 200, 5, "rows"),
      rec("mfl", "mfl", 200, 0, "empty"),
      rec("ballerz", "ballerz", 200, 0, "empty"),
      rec(UNKNOWN_COLLECTION, null, 400, 0, "e"),
    ]).findings
    expect(f.map((x: { type: string }) => x.type)).toEqual(["zero"])
    expect(f[0].detail).toContain("mfl")
    expect(f[0].detail).toContain("ballerz")
  })

  it("a route where EVERY collection is empty has no zero finding (no collection to contrast with)", () => {
    expect(types([
      rec("nba-top-shot", "nba-top-shot", 200, 0, "empty"),
      rec("nfl-all-day", "nfl-all-day", 200, 0, "empty"),
      rec(UNKNOWN_COLLECTION, null, 400, 0, "e"),
    ])).toEqual([])
  })

  it("a 5xx is a FAIL whatever else the route does", () => {
    expect(types([
      rec("nba-top-shot", "nba-top-shot", 200, 25, "ts"),
      rec("nfl-all-day", "nfl-all-day", 503, null, "x", false),
      rec(UNKNOWN_COLLECTION, null, 400, 0, "e"),
    ])).toEqual(["FAIL:server-error"])
  })

  it("a request that got no HTTP answer (the runner's 599) is a FAIL that says so, not a bare number", () => {
    const v = routeVerdict([
      rec("nba-top-shot", "nba-top-shot", 200, 25, "ts"),
      rec("nfl_all_day", "nfl-all-day", 599, null, "x", false),
      rec(UNKNOWN_COLLECTION, null, 400, 0, "e"),
    ])
    expect(v.findings).toHaveLength(1)
    expect(v.findings[0].level).toBe("FAIL")
    expect(v.findings[0].detail).toContain("nfl_all_day")
    expect(v.findings[0].detail).toContain("no answer")
    expect(v.findings[0].detail).not.toContain("599")
  })

  it("names the kind of a route it could not compare, and raises nothing about it", () => {
    expect(routeVerdict([rec("nba-top-shot", "nba-top-shot", 400, 0, "e"), rec("nba_top_shot", "nba-top-shot", 400, 0, "e")])).toMatchObject({ kind: "needs-params", findings: [] })
    expect(routeVerdict([rec("nba-top-shot", "nba-top-shot", 401, 0, "e"), rec("nba_top_shot", "nba-top-shot", 403, 0, "e")])).toMatchObject({ kind: "gated", findings: [] })
    expect(routeVerdict([rec("nba-top-shot", "nba-top-shot", 307, 0, "e"), rec("nba_top_shot", "nba-top-shot", 307, 0, "e")])).toMatchObject({ kind: "gated", findings: [] })
    expect(routeVerdict([rec("nba-top-shot", "nba-top-shot", 200, null, "html", false)])).toMatchObject({ kind: "non-json", findings: [] })
  })

  // 2026-12-04: the first full run paced at 350 ms was answered 429 by every /api/public board and
  // filed them under "needs more params". A limiter's answer says nothing about the route.
  it("a 429 is its own kind, never 'needs more params' and never clean", () => {
    const v = routeVerdict([rec("nba-top-shot", "nba-top-shot", 429, 0, "limit"), rec("nba_top_shot", "nba-top-shot", 429, 0, "limit")])
    expect(v.kind).toBe("rate-limited")
    expect(routeVerdict([rec("nba-top-shot", "nba-top-shot", 400, 0, "e"), rec("nfl-all-day", "nfl-all-day", 429, 0, "limit")]).kind).toBe("rate-limited")
  })
})

describe("comparableBody / rowCount", () => {
  it("two bodies that differ only in their echo of the collection and their timestamps compare equal", () => {
    const a = { collection: "nba_top_shot", slug: "nba_top_shot", meta: { fetched_at: "2026-12-04T08:00:00Z", total: 2 }, rows: [{ p: 1 }, { p: 2 }] }
    const b = { rows: [{ p: 1 }, { p: 2 }], meta: { total: 2, fetched_at: "2026-12-04T09:00:00Z" }, slug: "candy_mlb", collection: "candy_mlb" }
    expect(JSON.stringify(comparableBody(a))).toBe(JSON.stringify(comparableBody(b)))
  })

  it("bodies with different rows do not compare equal", () => {
    expect(JSON.stringify(comparableBody({ rows: [{ p: 1 }] }))).not.toBe(JSON.stringify(comparableBody({ rows: [{ p: 2 }] })))
  })

  it("counts the longest array within three levels, and 0 for a body with none", () => {
    expect(rowCount({ meta: { total: 3 }, rows: [1, 2, 3] })).toBe(3)
    expect(rowCount({ data: { items: [1, 2] }, other: [1] })).toBe(2)
    expect(rowCount({ status: "healthy" })).toBe(0)
    expect(rowCount([])).toBe(0)
  })
})

describe("the vocabulary and the walk, against this tree", () => {
  const vocabulary = readCollectionVocabulary(readFileSync(join(process.cwd(), "lib/collections.ts"), "utf8"))

  it("reads the registry ids and the id → DB-slug bridge from lib/collections.ts", () => {
    expect(vocabulary.ids).toContain("nba-top-shot")
    expect(vocabulary.ids).toContain("candy-mlb")
    expect(vocabulary.bridge["ufc"]).toBe("ufc_strike")
    expect(vocabulary.bridge["nba-top-shot"]).toBe("nba_top_shot")
  })

  it("refuses a source it cannot read collections from", () => {
    expect(() => readCollectionVocabulary("export const COLLECTIONS = []")).toThrow(/registry ids/)
  })

  it("sends both spellings of a collection, tagged as ONE collection, plus no param and one unknown", () => {
    const v = probeVariants(vocabulary)
    expect(v[0]).toEqual({ value: null, canon: null })
    expect(v.at(-1)).toEqual({ value: UNKNOWN_COLLECTION, canon: null })
    expect(v).toContainEqual({ value: "nba-top-shot", canon: "nba-top-shot" })
    expect(v).toContainEqual({ value: "nba_top_shot", canon: "nba-top-shot" })
    expect(v).toContainEqual({ value: "ufc_strike", canon: "ufc" })
    expect(vocabulary.ids).not.toContain(UNKNOWN_COLLECTION)
  })

  it("finds the collection-scoped routes by walking app/api, and never offers a gated or writing one", () => {
    const { filesWalked, routes } = discoverCollectionRoutes(join(process.cwd(), "app/api"))
    expect(filesWalked).toBeGreaterThan(300)
    const sent = routes.filter((r: { skip: string | null }) => !r.skip).map((r: { path: string }) => r.path)
    expect(sent.length).toBeGreaterThanOrEqual(40)
    // The two routes this probe was built from are in the set.
    expect(sent).toContain("/api/market-analytics")
    expect(sent).toContain("/api/insider-signals")
    for (const p of sent) {
      expect(p, p).not.toMatch(/^\/api\/(admin|cron)\//)
      expect(p, p).not.toContain("[")
      const src = readFileSync(join(process.cwd(), "app", p.slice(1), "route.ts"), "utf8")
      expect(src, p).not.toMatch(/CRON_SECRET|INGEST_SECRET|tokenMatches\(/)
      expect(src, p).not.toMatch(/\.(?:insert|upsert|update|delete)\(/)
    }
    // And the skips are reasons, not silence.
    const skipped = routes.filter((r: { skip: string | null }) => r.skip)
    expect(skipped.length).toBeGreaterThan(5)
    expect(skipped.find((r: { path: string }) => r.path === "/api/cache-refresh")?.skip).toBe("secret-gated in source")
  })
})
