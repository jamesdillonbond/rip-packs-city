import { describe, it, expect, beforeEach, vi } from "vitest"

// Route integration test for /api/fmv/demo (public, no-auth sample endpoint).
// Mocks @supabase/supabase-js; the handler chains .from().select().order()
// .limit() on fmv_snapshots then .from().select().in() on editions.

const tables: Record<string, { data: any; error?: any }> = {}
const filters: string[] = []

vi.mock("@supabase/supabase-js", () => {
  const builder = (table: string) => {
    const payload = () => tables[table] ?? { data: [], error: null }
    const b: any = {
      select: () => b,
      order: () => b,
      // Filters are RECORDED (the mock returns whatever the test seeded): the priced-only test
      // below asserts the route asks for priced, sales-backed snapshots.
      eq: (col: string, v: unknown) => { filters.push(`${table}.eq:${col}:${String(v)}`); return b },
      gt: (col: string, v: unknown) => { filters.push(`${table}.gt:${col}:${String(v)}`); return b },
      in: (col: string, v: unknown[]) => { filters.push(`${table}.in:${col}:${v.join(",")}`); return b },
      limit: () => b,
      then: (resolve: any) => resolve(payload()),
    }
    return b
  }
  // 2026-10-10 (#18): the example premiums come from the same fitted batch call /api/fmv makes.
  return { createClient: () => ({
    from: (t: string) => builder(t),
    rpc: async (name: string) => (name === "serial_fmv_multiplier_batch" ? (tables.__serial ?? { data: [], error: null }) : { data: [], error: null }),
  }) }
})

import { GET } from "@/app/api/fmv/demo/route"

beforeEach(() => {
  for (const k of Object.keys(tables)) delete tables[k]
  filters.length = 0
})

describe("GET /api/fmv/demo", () => {

  // 2026-12-20 (visitor check): the home card read "EDITION 292:9646 · $1.00" — a bare key and the
  // newest $1 common. Each sample now says whose Moment it is, and the priciest recent one leads.
  it("names each sample and leads with the highest recent FMV", async () => {
    tables.fmv_snapshots = { data: [
      { edition_id: "c1", fmv_usd: 0.17, confidence: "HIGH", computed_at: "2026-12-20T03:00:00Z" },
      { edition_id: "l1", fmv_usd: 46.5, confidence: "MEDIUM", computed_at: "2026-12-20T02:00:00Z" },
      { edition_id: "r1", fmv_usd: 3.5, confidence: "MEDIUM", computed_at: "2026-12-20T01:00:00Z" },
    ] }
    tables.editions = { data: [
      { id: "c1", external_id: "126:4923", player_name: "Kyle Lowry", set_name: "Fresh Threads", tier: "COMMON" },
      { id: "l1", external_id: "268:9113", player_name: "Napheesa Collier", set_name: "WNBA Holo Icon", tier: "LEGENDARY" },
      { id: "r1", external_id: "168:5761", player_name: null, set_name: "  ", tier: null },
    ] }
    const body = await (await GET()).json()
    expect((body.samples as Array<{ edition: string }>).map((s) => s.edition)).toEqual(["268:9113", "168:5761", "126:4923"])
    expect(body.samples[0]).toMatchObject({ player: "Napheesa Collier", set: "WNBA Holo Icon", tier: "LEGENDARY" })
    // a missing name is null — never invented, never blank
    expect(body.samples[1]).toMatchObject({ player: null, set: null, tier: null })
  })


  // 2026-12-10: the newest snapshots were a batch of UFC "no price" rows (fmv_usd NULL, NO_DATA)
  // and the home page's live card read "$0.00" for the edition, its #1 and its #23.
  it("asks only for priced, sales-backed snapshots", async () => {
    tables.fmv_snapshots = { data: [{ edition_id: "u1", fmv_usd: 100, confidence: "HIGH", computed_at: "2026-12-10T00:00:00Z" }] }
    tables.editions = { data: [{ id: "u1", external_id: "73:2785" }] }
    await GET()
    expect(filters).toContain("fmv_snapshots.gt:fmv_usd:0")
    expect(filters).toContain("fmv_snapshots.in:confidence:HIGH,MEDIUM")
  })

  // 2026-12-10: the response says its keys are Top Shot's (`editionKeyFormat`), so the sample
  // must be Top Shot's. Unscoped, it answered with Panini `packcard-…` keys under that statement.
  it("samples the collection whose key format the response documents (Top Shot)", async () => {
    tables.fmv_snapshots = { data: [{ edition_id: "u1", fmv_usd: 100, confidence: "HIGH", computed_at: "2026-12-10T00:00:00Z" }] }
    tables.editions = { data: [{ id: "u1", external_id: "73:2785" }] }
    const res = await GET()
    const body = await res.json()
    expect(body.editionKeyFormat).toMatch(/Top Shot/)
    expect(filters).toContain("fmv_snapshots.eq:collection_id:95f28a17-224a-4025-96ad-adf8a4c63bfd")
  })

  it("never publishes a snapshot with no price as a price of zero, whatever the read returned", async () => {
    tables.fmv_snapshots = { data: [
      { edition_id: "n1", fmv_usd: null, confidence: "NO_DATA", computed_at: "2026-12-11T02:28:49Z" },
      { edition_id: "z1", fmv_usd: 0, confidence: "NO_DATA", computed_at: "2026-12-11T02:28:49Z" },
      { edition_id: "u1", fmv_usd: 12.5, confidence: "MEDIUM", computed_at: "2026-12-11T02:00:00Z" },
    ] }
    tables.editions = { data: [
      { id: "n1", external_id: "MATT-HUGHES-UFC-52-SUBMISSION-99" },
      { id: "z1", external_id: "ZERO-ED" },
      { id: "u1", external_id: "73:2785" },
    ] }
    const body = await (await GET()).json()
    expect(body.samples.map((x: any) => x.edition)).toEqual(["73:2785"])
    expect(body.samples.every((x: any) => x.fmv > 0)).toBe(true)
  })

  it("answers the honest empty shape when no returned snapshot carries a price", async () => {
    tables.fmv_snapshots = { data: [{ edition_id: "n1", fmv_usd: null, confidence: "NO_DATA", computed_at: "2026-12-11T02:28:49Z" }] }
    tables.editions = { data: [{ id: "n1", external_id: "MATT-HUGHES-UFC-52-SUBMISSION-99" }] }
    const body = await (await GET()).json()
    expect(body.sampleCount).toBe(0)
    expect(body.samples).toEqual([])
    expect(body.note).toContain("No FMV data available")
    expect(JSON.stringify(body)).not.toContain("Real FMV data")
  })
  it("returns the empty-state payload when there are no snapshots", async () => {
    tables.fmv_snapshots = { data: [] }
    const body = await (await GET()).json()
    expect(body.sampleCount).toBe(0)
    expect(body.samples).toEqual([])
    expect(body.note).toContain("No FMV data available")
  })

  it("500s on a snapshot query error", async () => {
    tables.fmv_snapshots = { data: null, error: { message: "db down" } }
    const res = await GET()
    expect(res.status).toBe(500)
    // The driver message must NOT be published — lib/api-error.ts classifies it.
    expect((await res.json()).error).not.toContain("db down")
  })

  it("builds samples whose serial examples come from the fitted batch call (re-pinned 2026-10-10, #18)", async () => {
    tables.fmv_snapshots = {
      data: [{ edition_id: "u1", fmv_usd: 100, confidence: "HIGH", computed_at: "2026-07-12T00:00:00Z" }],
    }
    tables.editions = { data: [{ id: "u1", external_id: "73:2785" }] }
    tables.__serial = { data: [
      { edition_id: "u1", serial: 1, multiplier: 7.66, basis: "first" },
      { edition_id: "u1", serial: 23, multiplier: 1, basis: "no_premium" },
      { edition_id: "u1", serial: 100, multiplier: 1, basis: "no_premium" },
    ], error: null }
    const body = await (await GET()).json()
    expect(body.sampleCount).toBe(1)
    const s = body.samples[0]
    expect(s.edition).toBe("73:2785")
    expect(s.fmv).toBe(100)
    expect(s.confidence).toBe("high") // lower-cased
    expect(s.exampleAdjustments.serial1).toMatchObject({ serialMult: 7.66, serialBasis: "first", adjustedFmv: 766 })
    expect(s.exampleAdjustments.serial23).toMatchObject({ serialMult: 1, adjustedFmv: 100 })
  })

  // 2026-11-14 (home review): an UNKNOWN multiplier is no adjusted value. The base price under
  // "#1" told the public home page a #1 serial is worth exactly the base.
  it("a serial with no multiplier (circulation unknown) has adjustedFmv null, never the base FMV", async () => {
    tables.fmv_snapshots = {
      data: [{ edition_id: "u1", fmv_usd: 100, confidence: "HIGH", computed_at: "2026-07-12T00:00:00Z" }],
    }
    tables.editions = { data: [{ id: "u1", external_id: "73:2785" }] }
    tables.__serial = { data: [
      { edition_id: "u1", serial: 1, multiplier: null, basis: "circulation_unknown" },
    ], error: null }
    const s = (await (await GET()).json()).samples[0]
    expect(s.exampleAdjustments.serial1).toMatchObject({ serialMult: null, adjustedFmv: null })
    expect(s.exampleAdjustments.serial1.adjustedFmv).not.toBe(100)
  })

  it("does not publish premiums it could not compute: a failed fitted read is a failure", async () => {
    tables.fmv_snapshots = {
      data: [{ edition_id: "u1", fmv_usd: 100, confidence: "HIGH", computed_at: "2026-07-12T00:00:00Z" }],
    }
    tables.editions = { data: [{ id: "u1", external_id: "73:2785" }] }
    tables.__serial = { data: null, error: { message: "estimator down" } }
    const res = await GET()
    expect(res.status).toBeGreaterThanOrEqual(500)
    expect(JSON.stringify(await res.json())).not.toContain("exampleAdjustments")
  })

  // HONESTY CANON. The `editions` read builds the id→external_id map every
  // sample is keyed on. It used to destructure only `data`, so a failed read
  // left the map empty, the sample loop `continue`d past every row, and the
  // route answered `sampleCount: 0, samples: []` next to the note "Real FMV
  // data from our LiveToken-powered ingest pipeline" — at HTTP 200, cached
  // `public, max-age=3600`, on the surface whose whole job is to show a
  // developer what the API returns. Pinned as the ABSENCE of the claim.
  it("does not publish an empty sample set when the editions read errored", async () => {
    tables.fmv_snapshots = {
      data: [{ edition_id: "u1", fmv_usd: 100, confidence: "HIGH", computed_at: "2026-07-12T00:00:00Z" }],
    }
    tables.editions = { data: null, error: { message: "canceling statement due to statement timeout" } }
    const res = await GET()
    expect(res.status).toBeGreaterThanOrEqual(500)
    const body = await res.json()
    expect(body.sampleCount).toBeUndefined()
    expect(JSON.stringify(body)).not.toContain("Real FMV data")
    // and the driver message stays server-side
    expect(JSON.stringify(body)).not.toContain("canceling statement")
  })

  it("dedupes samples by external edition id", async () => {
    tables.fmv_snapshots = {
      data: [
        { edition_id: "u1", fmv_usd: 100, confidence: "HIGH", computed_at: "2026-07-12T00:00:00Z" },
        { edition_id: "u1", fmv_usd: 90, confidence: "HIGH", computed_at: "2026-07-11T00:00:00Z" },
      ],
    }
    tables.editions = { data: [{ id: "u1", external_id: "73:2785" }] }
    const body = await (await GET()).json()
    expect(body.sampleCount).toBe(1)
  })
})
