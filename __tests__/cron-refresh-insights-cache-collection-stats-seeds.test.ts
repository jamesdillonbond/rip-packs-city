import { describe, it, expect, beforeEach, vi } from "vitest"

// /api/cron/refresh-insights-cache also refreshes the collection Overview pages' stored first frames
// (lib/collection-stats/seed-warm.ts, 2026-12-26). This file pins how that result reaches the run's row:
// a seed whose write has stopped landing fails the run; one failed seed read does not, and is named; the
// reasons stay in pipeline_runs and out of the HTTP answer.

type RunArgs = { p_ok: boolean; p_error: string | null; p_extra: { warmed: number; collection_stats_seeds: unknown & { stored?: string[] } } }
const rec: { rpcCalls: { name: string; args: RunArgs }[] } = { rpcCalls: [] }

vi.mock("@/lib/supabase", () => {
  const admin: Record<string, unknown> = {}
  Object.assign(admin, {
    from: () => admin,
    select: () => admin,
    eq: () => admin,
    maybeSingle: async () => ({ data: null, error: null }),
    upsert: async () => ({ data: null, error: null }),
    rpc: async (name: string, args: RunArgs) => {
      rec.rpcCalls.push({ name, args })
      return { data: null, error: null }
    },
  })
  return { supabaseAdmin: admin, supabase: admin }
})

// Every board builder answers ok: this file is about the seeds only.
vi.mock("@/lib/insights/board-cache", async (orig) => {
  const real = await orig<typeof import("@/lib/insights/board-cache")>()
  return {
    ...real,
    warmBoard: async (key: string) => ({ key, ok: true, rowCount: 1 }),
    readBoardSnapshotAges: async () => real.WARM_BOARDS.map(({ key }) => ({ key, ageMs: 60_000, refreshedAt: "2026-12-26T23:00:00Z" })),
  }
})

const seeds = vi.fn()
vi.mock("@/lib/collection-stats/seed-warm", () => ({
  warmCollectionStatsSeeds: (...a: unknown[]) => seeds(...a),
}))

import type { NextRequest } from "next/server"
import { POST } from "@/app/api/cron/refresh-insights-cache/route"

const req = () => ({ headers: { get: (k: string) => (k.toLowerCase() === "authorization" ? "Bearer test-token" : null) } }) as unknown as NextRequest
const RESULT = {
  population: 7,
  ages_known: true,
  attempted: ["nba_top_shot", "disney_pinnacle", "ufc"],
  stored: ["nba_top_shot", "ufc"],
  failed: [{ slug: "disney_pinnacle", why: "read failed: 57014 canceling statement due to statement timeout" }],
  deferred: 4,
  oldest_age_min: 61,
  stale: [] as { slug: string; age_min: number }[],
  never_stored: [] as string[],
}

beforeEach(() => {
  rec.rpcCalls = []
  seeds.mockReset()
  process.env.INGEST_SECRET_TOKEN = "test-token"
})
const logged = () => rec.rpcCalls.find((c) => c.name === "log_pipeline_run")!.args

describe("the Overview seeds ride the warm job's run", () => {
  it("runs the seed warm once per tick and records its whole result in `extra`", async () => {
    seeds.mockResolvedValue(RESULT)
    await POST(req())
    expect(seeds).toHaveBeenCalledTimes(1)
    expect(logged().p_extra.collection_stats_seeds).toEqual(RESULT)
  })
  it("one failed seed read does not fail the run, and is named with its cause in p_error", async () => {
    seeds.mockResolvedValue(RESULT)
    await POST(req())
    expect(logged().p_ok).toBe(true)
    expect(logged().p_error).toBe("collection-stats:disney_pinnacle: read failed: 57014 canceling statement due to statement timeout")
  })
  it("no failure anywhere: p_error is null", async () => {
    seeds.mockResolvedValue({ ...RESULT, stored: RESULT.attempted, failed: [] })
    await POST(req())
    expect(logged().p_ok).toBe(true)
    expect(logged().p_error).toBeNull()
  })
  it("a stored seed past its reportable age FAILS the run and leads the error", async () => {
    seeds.mockResolvedValue({ ...RESULT, stale: [{ slug: "disney_pinnacle", age_min: 135 }] })
    const res = await POST(req())
    expect(logged().p_ok).toBe(false)
    expect(logged().p_error).toBe(
      "STALE collection-stats:disney_pinnacle: stored copy 135min old; collection-stats:disney_pinnacle: read failed: 57014 canceling statement due to statement timeout",
    )
    expect((await res.json()).ok).toBe(false)
  })
  it("the HTTP answer carries slugs and counts, never a reason string", async () => {
    seeds.mockResolvedValue({ ...RESULT, stale: [{ slug: "disney_pinnacle", age_min: 135 }] })
    const body = await (await POST(req())).json()
    expect(body.collection_stats_seeds).toEqual({
      attempted: RESULT.attempted,
      stored: RESULT.stored,
      failed: ["disney_pinnacle"],
      deferred: 4,
      stale: ["disney_pinnacle"],
    })
    expect(JSON.stringify(body)).not.toContain("57014")
    expect(JSON.stringify(body)).not.toContain("statement timeout")
  })
  it("a seed warm that throws does not lose the boards' run: the row is written, ok, and says the seeds threw", async () => {
    seeds.mockRejectedValue(new Error("registry exploded"))
    const res = await POST(req())
    expect(res.status).toBe(200)
    expect(logged().p_ok).toBe(true)
    expect(logged().p_error).toBe("collection-stats:*: threw: registry exploded")
    expect(logged().p_extra.collection_stats_seeds.stored).toEqual([])
    expect(logged().p_extra.warmed).toBeGreaterThan(0)
  })
})
