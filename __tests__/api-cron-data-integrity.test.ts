import { describe, it, expect, beforeEach, afterEach, vi } from "vitest"
import { makeReq } from "./cron-req-helper"

// Route integration test for GET /api/cron/data-integrity.
// Fail-closed auth: the GET handler requires Bearer INGEST_SECRET_TOKEN exactly
// and 401s otherwise before any integrity/security check. Token is read at
// REQUEST time. The checks run INLINE (no after()), so the success path is
// driven by a chainable @supabase/supabase-js stub (the route calls createClient
// itself) plus an inert sendOpsAlert. Fixtures are shaped to a clean/healthy DB
// (0 security violations, 100% FMV coverage, fresh badges) so the body is
// status:"ok" with issue_count:0. We pin the guard, then assert the clean body.

// Mutable per-test config the shared client stub reads at call time. createClient
// is invoked once at module load and the returned object is reused, so mutating
// these fields between tests reconfigures the DB responses for each branch.
const cfg = vi.hoisted(() => ({
  security: { data: [] as any[] | null, error: null as any },
  coverage: {
    data: [{ measured_at: new Date().toISOString(), slug: "nba_top_shot", editions: 100, fmv_editions: 100, sold_no_fmv: 0, generative_1of1_editions: 0, generative_1of1_fmv_editions: 0 }] as any[] | null,
    error: null as any,
  },
  badge: { data: { updated_at: new Date().toISOString() } as any, error: null as any },
  // check_wallet_pack_sync_floor_drift: saved wallets whose clean pack sync left
  // no ownership floor, i.e. the stamping trigger has stopped. [] = healthy.
  floorDrift: { data: [] as any[] | null, error: null as any },
  // get_stored_media_hosts: one row per (source column, host). The healthy default is NOT
  // empty: an empty census is itself flagged ("inspected nothing").
  mediaHosts: { data: [] as any[] | null, error: null as any },
  counts: [] as Array<{ count: number | null }>,
  countIdx: 0,
  throwSingle: false,
  // When set, get_fmv_coverage never settles — the shape that took the whole
  // route down on 2026-08-18 (FUNCTION_INVOCATION_TIMEOUT at maxDuration).
  hangCoverage: false,
  // When set, EVERY db leg hangs — RPCs, the badge single, and the count reads.
  // Bounding only the two RPCs was verified insufficient against production.
  hangAll: false,
}))

const alertSpy = vi.hoisted(() => vi.fn(async (_opts: any) => ({ suppressed: false })))

const sb = vi.hoisted(() => {
  const s: any = {}
  for (const m of ["from", "select", "eq", "in", "order", "limit", "gte", "lte", "is", "not"]) s[m] = () => s
  s.single = async () => {
    if (cfg.hangAll) return new Promise(() => {})
    if (cfg.throwSingle) throw new Error("badge single boom")
    return { data: cfg.badge.data, error: cfg.badge.error }
  }
  s.maybeSingle = async () => ({ data: cfg.badge.data, error: cfg.badge.error })
  s.rpc = async (name: string) => {
    if (cfg.hangAll) return new Promise(() => {}) // every RPC hangs, not just coverage
    // 2026-11-14: the coverage leg reads the get_fmv_activity_gap() snapshot.
    if (name === "get_fmv_activity_gap") {
      if (cfg.hangCoverage) return new Promise(() => {}) // never settles
      return { data: cfg.coverage.data, error: cfg.coverage.error }
    }
    if (name === "check_wallet_pack_sync_floor_drift") {
      return { data: cfg.floorDrift.data, error: cfg.floorDrift.error }
    }
    if (name === "get_stored_media_hosts") {
      return { data: cfg.mediaHosts.data, error: cfg.mediaHosts.error }
    }
    // ⚠ Named branches, not a fallthrough. This mock USED to return the security
    // array for every unrecognised rpc name, so the floor-drift leg added on
    // 2026-09-20 silently inherited the security fixture and three tests failed
    // with issue counts that had nothing to do with what they were pinning.
    // check_public_security_invariants
    return { data: cfg.security.data, error: cfg.security.error }
  }
  // Terminal awaited reads (the two editions count queries, in order) resolve to
  // the configured counts; default 0.
  s.then = (resolve: any) => {
    if (cfg.hangAll) return undefined // thenable that never settles
    const c = cfg.counts[cfg.countIdx] ?? { count: 0 }
    cfg.countIdx++
    return resolve({ data: [], error: null, count: c.count })
  }
  return s
})
vi.mock("@supabase/supabase-js", () => ({ createClient: () => sb }))
vi.mock("@/lib/ops-alert", () => ({ sendOpsAlert: alertSpy }))

// measured_at: the census is a pg_cron snapshot since 2026-12-21; a healthy read is fresh.
const HEALTHY_MEDIA_HOSTS = (measuredAt: string | null = new Date().toISOString()) => [
  { src: "editions.thumbnail_url", kind: "image", host: "assets.nbatopshot.com", n: 5559, n_plain_http: 0, sample: "https://assets.nbatopshot.com/a.png", measured_at: measuredAt },
  { src: "editions.video_url", kind: "video", host: "arweave.net", n: 9931, n_plain_http: 0, sample: "https://arweave.net/x", measured_at: measuredAt },
]

function resetCfg() {
  cfg.security = { data: [], error: null }
  cfg.coverage = {
    data: [{ measured_at: new Date().toISOString(), slug: "nba_top_shot", editions: 100, fmv_editions: 100, sold_no_fmv: 0, generative_1of1_editions: 0, generative_1of1_fmv_editions: 0 }],
    error: null,
  }
  cfg.badge = { data: { updated_at: new Date().toISOString() }, error: null }
  cfg.floorDrift = { data: [], error: null }
  cfg.mediaHosts = { data: HEALTHY_MEDIA_HOSTS(), error: null }
  cfg.counts = []
  cfg.countIdx = 0
  cfg.throwSingle = false
  cfg.hangCoverage = false
  cfg.hangAll = false
  alertSpy.mockClear()
}

import { GET } from "@/app/api/cron/data-integrity/route"

const req = (auth?: string) =>
  ({
    headers: new Headers(auth ? { authorization: auth } : {}),
    nextUrl: new URL("https://t/api/cron/data-integrity"),
  }) as any

const savedIngest = process.env.INGEST_SECRET_TOKEN
const url = "https://t/api/cron/data-integrity"

beforeEach(() => {
  process.env.INGEST_SECRET_TOKEN = "test-ingest-secret"
  resetCfg()
})

afterEach(() => {
  if (savedIngest === undefined) delete process.env.INGEST_SECRET_TOKEN
  else process.env.INGEST_SECRET_TOKEN = savedIngest
})

describe("GET /api/cron/data-integrity — auth guards", () => {
  it("401s with no authorization header", async () => {
    expect((await GET(req())).status).toBe(401)
  })

  it("401s with a wrong bearer token", async () => {
    expect((await GET(req("Bearer wrong-token"))).status).toBe(401)
  })
})

describe("GET /api/cron/data-integrity — success path (inline checks, clean DB)", () => {
  it("200s with status:'ok' and issue_count:0 on a healthy DB", async () => {
    const res = await GET(makeReq({ url, method: "GET", auth: "Bearer test-ingest-secret" }))
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.status).toBe("ok")
    expect(body.issue_count).toBe(0)
    expect(body.issues).toEqual([])
    expect(body.stats.security_invariant_violations).toBe(0)
    expect(body.stats.fmv_coverage_pct).toBe(100)
    expect(typeof body.checked_at).toBe("string")
    expect(alertSpy).not.toHaveBeenCalled()
  })
})

const authedReq = () => makeReq({ url, method: "GET", auth: "Bearer test-ingest-secret" })

describe("GET /api/cron/data-integrity — degrade + flag branches", () => {
  it("degrades safely (null, unflagged) when the security-invariant check errors", async () => {
    cfg.security = { data: null, error: { message: "sec boom" } }
    const res = await GET(authedReq())
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.status).toBe("ok")
    expect(body.stats.security_invariant_violations).toBeNull()
    expect(body.issues).toEqual([])
  })

  it("flags security-invariant violations and pages ops", async () => {
    cfg.security = { data: [{}, {}], error: null }
    const res = await GET(authedReq())
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.status).toBe("issues_found")
    expect(body.issue_count).toBe(1)
    expect(body.issues[0]).toContain("2 security invariant violation")
    expect(body.stats.security_invariant_violations).toBe(2)
    expect(alertSpy).toHaveBeenCalledTimes(1)
    expect(alertSpy.mock.calls[0][0]).toMatchObject({ key: "data-integrity" })
  })

  // Inverted 2026-11-14: an EMPTY snapshot answer means the pg_cron writer never ran.
  // That used to read as a quiet "ok"; a gap nobody ever measured is not a gap of 0.
  it("flags a never-measured activity gap (empty snapshot) instead of reading it as ok", async () => {
    cfg.coverage = { data: [], error: null }
    const res = await GET(authedReq())
    const body = await res.json()
    expect(body.status).toBe("issues_found")
    expect(body.stats.fmv_coverage_pct).toBeNull()
    expect(body.stats.fmv_activity_gap).toBeNull()
    expect(body.issues.some((i: string) => /never been measured/.test(i))).toBe(true)
  })

  it("reports the coverage and activity gap UNKNOWN (null) when the snapshot read errors", async () => {
    cfg.coverage = { data: null, error: { message: "cov boom" } }
    const res = await GET(authedReq())
    const body = await res.json()
    expect(body.stats.fmv_coverage_pct).toBeNull()
    expect(body.stats.fmv_activity_gap).toBeNull()
  })

  // Regression pin for 2026-08-18: get_fmv_coverage() did not finish in 55s, the
  // 30s lambda died with FUNCTION_INVOCATION_TIMEOUT, and the route returned
  // NOTHING — so the security-invariant result went dark because a *coverage*
  // check was slow. A HANG is not an ERROR: the branch above cannot catch it, and
  // no amount of error handling in this route ever could. Only the bound can.
  //
  // ⚠ Fake timers deliberately — a real 10s wait here would be a CI flake.
  it("survives a coverage RPC that HANGS, and still reports the security check", async () => {
    cfg.hangCoverage = true
    vi.useFakeTimers()
    try {
      const pending = GET(authedReq())
      // Past COVERAGE_RPC_TIMEOUT_MS (10s) so the bound, not the RPC, settles it.
      await vi.advanceTimersByTimeAsync(11_000)
      const res = await pending
      expect(res.status).toBe(200)
      const body = await res.json()
      // Coverage is unknown, and says so — it must NOT read as a measured 0%.
      expect(body.stats.fmv_coverage_pct).toBeNull()
      // The property the bound exists for: the OTHER checks still reported.
      expect(body.stats.security_invariant_violations).toBe(0)
      // A hung dependency is not an integrity issue — it must not page ops.
      expect(body.issues).toEqual([])
      expect(alertSpy).not.toHaveBeenCalled()
    } finally {
      vi.useRealTimers()
    }
  })

  // Regression pin for the SECOND production failure, 2026-08-18: with both RPCs
  // bounded at 8+10s the route STILL 504'd at exactly 30s. The three table reads
  // had been left unbounded because their SQL measured fast (461ms / 503ms /
  // 9.5ms) — but those numbers came off a direct SQL connection, while the route
  // reaches them through PostgREST, where a request can sit in an acquire queue
  // far longer than its statement takes to run.
  //
  // ⚠ "The query is fast" is NOT a bound. This pins the property that matters:
  // no combination of hung legs can push the handler past its budget.
  it("returns within budget even when EVERY db leg hangs", async () => {
    cfg.hangAll = true
    vi.useFakeTimers()
    try {
      const pending = GET(authedReq())
      // Past the sum of every budget (6 + 8 + 3 + 3 + 3 = 23s), still under the
      // 30s maxDuration this route died at in production.
      await vi.advanceTimersByTimeAsync(25_000)
      const res = await pending
      expect(res.status).toBe(200)
      const body = await res.json()
      // Everything unknown — and every one of them says UNKNOWN, not a measured 0.
      expect(body.stats.fmv_coverage_pct).toBeNull()
      expect(body.stats.security_invariant_violations).toBeNull()
      expect(body.stats.editions_no_set).toBeNull()
      expect(body.stats.editions_no_player_real).toBeNull()
      // A wholly unreachable DB is not an integrity finding, and must not page.
      expect(body.issues).toEqual([])
      expect(alertSpy).not.toHaveBeenCalled()
    } finally {
      vi.useRealTimers()
    }
  })

  // 2026-09-20. The leg watches a guard that disarms SILENTLY: if the trigger
  // stamping pack_wallet_sync.last_clean_sync_at stops, every floor reads NULL,
  // get_wallet_pack_history stops suppressing departed packs, and users see
  // packs they no longer own back in their inventory as unopened. Nothing
  // throws, so this alert is the only thing that would ever say so.
  it("flags saved wallets whose clean pack sync left no ownership floor", async () => {
    cfg.floorDrift = {
      data: [
        { wallet: "0xaaaa", requested_at: "2026-09-20T00:00:00Z", completed_at: "2026-09-20T00:05:00Z", last_clean_sync_at: null },
        { wallet: "0xbbbb", requested_at: "2026-09-20T00:00:00Z", completed_at: "2026-09-20T00:05:00Z", last_clean_sync_at: null },
      ],
      error: null,
    }
    const res = await GET(authedReq())
    const body = await res.json()
    expect(body.stats.wallet_pack_sync_floor_drift).toBe(2)
    expect(body.issues.join(" ")).toMatch(/no ownership floor/)
  })

  // ── 5. stored media hosts (2026-12-04) ──────────────────────────────────
  it("a census whose hosts are all in the CSP reads 0 and reports how many URLs it inspected", async () => {
    const body = await (await GET(authedReq())).json()
    expect(body.stats.stored_media_hosts_outside_policy).toBe(0)
    expect(body.stats.stored_media_values_inspected).toBe(5559 + 9931)
    expect(body.stats.stored_media_sources_inspected).toBe(2)
    expect(body.issues).toEqual([])
  })

  it("flags a stored host the CSP will not load, naming host, count and column, and pages ops", async () => {
    // The 2026-12-04 case, replayed against a host that is still outside the policy.
    cfg.mediaHosts = { data: [...HEALTHY_MEDIA_HOSTS(), { src: "editions.thumbnail_url", kind: "image", host: "cdn.example-cards.io", n: 4, n_plain_http: 0, sample: "https://cdn.example-cards.io/a.png" }], error: null }
    const body = await (await GET(authedReq())).json()
    expect(body.status).toBe("issues_found")
    expect(body.stats.stored_media_hosts_outside_policy).toBe(1)
    expect(body.issues.join(" ")).toContain("cdn.example-cards.io (4 in editions.thumbnail_url)")
    expect(alertSpy).toHaveBeenCalledTimes(1)
  })

  it("a failed census is UNKNOWN (null), never a measured zero, and flags nothing", async () => {
    cfg.mediaHosts = { data: null, error: new Error("boom") }
    const body = await (await GET(authedReq())).json()
    expect(body.stats.stored_media_hosts_outside_policy).toBeNull()
    expect(body.stats.stored_media_values_inspected).toBeNull()
    expect(body.issues).toEqual([])
  })

  it("an EMPTY census is flagged: it inspected nothing, which is not 'found nothing'", async () => {
    cfg.mediaHosts = { data: [], error: null }
    const body = await (await GET(authedReq())).json()
    expect(body.stats.stored_media_values_inspected).toBe(0)
    expect(body.stats.stored_media_hosts_outside_policy).toBeNull()
    expect(body.issues.join(" ")).toMatch(/inspected nothing/)
  })

  it("a census snapshot older than 26 h is flagged as not current, not read as clean (2026-12-21)", async () => {
    cfg.mediaHosts = { data: HEALTHY_MEDIA_HOSTS(new Date(Date.now() - 30 * 3_600_000).toISOString()), error: null }
    const body = await (await GET(authedReq())).json()
    expect(body.status).toBe("issues_found")
    expect(body.stats.stored_media_census_age_hours).toBeGreaterThan(26)
    expect(body.issues.join(" ")).toMatch(/census snapshot is 30(\.\d)?h old/)
  })

  it("an UNDATED census snapshot is flagged, never treated as fresh", async () => {
    cfg.mediaHosts = { data: HEALTHY_MEDIA_HOSTS(null), error: null }
    const body = await (await GET(authedReq())).json()
    expect(body.stats.stored_media_census_age_hours).toBeNull()
    expect(body.issues.join(" ")).toMatch(/census snapshot is undated/)
  })

  it("a fresh census snapshot reports its age and flags nothing", async () => {
    const body = await (await GET(authedReq())).json()
    expect(body.stats.stored_media_census_age_hours).toBeLessThan(1)
    expect(body.issues).toEqual([])
  })

  it("a census with a row it cannot read is UNKNOWN, not clean", async () => {
    cfg.mediaHosts = { data: [...HEALTHY_MEDIA_HOSTS(), { src: "editions.thumbnail_url", kind: "image", host: null, n: 3 }], error: null }
    const body = await (await GET(authedReq())).json()
    expect(body.stats.stored_media_hosts_outside_policy).toBeNull()
    expect(body.stats.stored_media_values_inspected).toBeNull()
    expect(body.issues).toEqual([])
  })

  it("reports the floor-drift leg as UNKNOWN on error, never a measured zero", async () => {
    // ⚠ The distinction this file exists for: `0` here would claim we checked
    // and every wallet was fine. We did not check.
    cfg.floorDrift = { data: null, error: new Error("boom") }
    const res = await GET(authedReq())
    const body = await res.json()
    expect(body.stats.wallet_pack_sync_floor_drift).toBeNull()
    expect(body.issues).toEqual([])
  })

  it("a healthy floor reads 0 and flags nothing", async () => {
    // The satisfiable-at-zero control: the guard must not punish its own success.
    const res = await GET(authedReq())
    const body = await res.json()
    expect(body.stats.wallet_pack_sync_floor_drift).toBe(0)
    expect(body.issues).toEqual([])
  })

  // Inverted 2026-11-14 (Trevor, Candy FMV coverage handoff): low overall coverage is
  // NOT an integrity issue by itself — Candy's never-traded catalogue held it at 76.9 %
  // and the old < 95 % flag fired every day. It is still REPORTED, both ways.
  it("does NOT flag low overall coverage when every edition with a sale has an FMV", async () => {
    cfg.coverage = {
      data: [
        { measured_at: new Date().toISOString(), slug: "candy_mlb", editions: 21472, fmv_editions: 463, sold_no_fmv: 0, generative_1of1_editions: 10036, generative_1of1_fmv_editions: 0 },
      ],
      error: null,
    }
    const res = await GET(authedReq())
    const body = await res.json()
    expect(body.status).toBe("ok")
    expect(body.issues).toEqual([])
    expect(body.stats.fmv_coverage_pct).toBe(2.2)
    expect(body.stats.fmv_coverage_pct_excl_generative_1of1).toBe(4)
    expect(body.stats.fmv_activity_gap).toBe(0)
    expect(alertSpy).not.toHaveBeenCalled()
  })

  it("flags editions with a recorded sale but no FMV, by collection, and pages ops", async () => {
    cfg.coverage = {
      data: [
        { measured_at: new Date().toISOString(), slug: "candy_mlb", editions: 100, fmv_editions: 90, sold_no_fmv: 3, generative_1of1_editions: 0, generative_1of1_fmv_editions: 0 },
        { measured_at: new Date().toISOString(), slug: "nba_top_shot", editions: 100, fmv_editions: 100, sold_no_fmv: 0, generative_1of1_editions: 0, generative_1of1_fmv_editions: 0 },
      ],
      error: null,
    }
    const res = await GET(authedReq())
    const body = await res.json()
    expect(body.status).toBe("issues_found")
    expect(body.stats.fmv_activity_gap).toBe(3)
    expect(body.issues).toEqual(["3 edition(s) with a recorded sale but no FMV (candy_mlb 3)"])
    expect(alertSpy).toHaveBeenCalledTimes(1)
  })

  it("flags a STALE snapshot instead of reporting its 0 as current", async () => {
    cfg.coverage = {
      data: [{ measured_at: new Date(Date.now() - 30 * 3_600_000).toISOString(), slug: "nba_top_shot", editions: 100, fmv_editions: 100, sold_no_fmv: 0, generative_1of1_editions: 0, generative_1of1_fmv_editions: 0 }],
      error: null,
    }
    const res = await GET(authedReq())
    const body = await res.json()
    expect(body.status).toBe("issues_found")
    expect(body.issues.some((i: string) => /30(\.0)?h old/.test(i) && /not a current measurement/.test(i))).toBe(true)
  })

  it("flags stale badge data (> 72h) and reports the age", async () => {
    cfg.badge = {
      data: { updated_at: new Date(Date.now() - 100 * 3600_000).toISOString() },
      error: null,
    }
    const res = await GET(authedReq())
    const body = await res.json()
    expect(body.status).toBe("issues_found")
    expect(body.stats.badge_data_age_hours).toBeGreaterThanOrEqual(99)
    expect(body.issues.some((i: string) => i.includes("Badge data is"))).toBe(true)
  })

  it("skips the badge check when no badge row / updated_at is present", async () => {
    cfg.badge = { data: null, error: null }
    const res = await GET(authedReq())
    const body = await res.json()
    expect(body.status).toBe("ok")
    expect(body.stats.badge_data_age_hours).toBeUndefined()
  })

  // ⚠ INVERTED, AND THE OLD TITLE WAS THE DEFECT SPELLED OUT: "coalesces null
  // orphan counts to 0". A null count means the read produced no number; reporting
  // it as 0 states "there are no orphans" — a measurement — out of a failed read.
  // The ordering half was correct and is kept.
  //   Unlike the sibling `stale-fmv-monitor` (where the same `?? 0` made
  // `dataIntegrityOk` true and SUPPRESSED an alert), nothing here is gated on these,
  // so this was cosmetic. It is fixed anyway because this file's own convention two
  // blocks up is "on error, reported null, never flagged", and the log line beside
  // it already prints `?? "?"` for an unknown badge age.
  it("passes non-null counts through in order, and reports an unread count as UNKNOWN", async () => {
    cfg.counts = [{ count: 5 }, { count: 7 }]
    const res = await GET(authedReq())
    const body = await res.json()
    expect(body.stats.editions_no_set).toBe(5)
    expect(body.stats.editions_no_player_real).toBe(7)

    resetCfg()
    cfg.counts = [{ count: null }, { count: null }]
    const res2 = await GET(authedReq())
    const body2 = await res2.json()
    expect(body2.stats.editions_no_set).toBeNull()
    expect(body2.stats.editions_no_player_real).toBeNull()
    // ⚠ Still informational: an unreadable orphan count must NOT start flagging an
    // issue, or a transient count failure pages ops on a daily cron.
    expect(body2.status).toBe("ok")
    expect(body2.issue_count).toBe(0)
  })

  it("aggregates multiple issues into one ops page", async () => {
    cfg.security = { data: [{}], error: null }
    cfg.coverage = {
      data: [{ measured_at: new Date().toISOString(), slug: "x", editions: 100, fmv_editions: 10, sold_no_fmv: 5, generative_1of1_editions: 0, generative_1of1_fmv_editions: 0 }],
      error: null,
    }
    const res = await GET(authedReq())
    const body = await res.json()
    expect(body.status).toBe("issues_found")
    expect(body.issue_count).toBe(2)
    expect(alertSpy).toHaveBeenCalledTimes(1)
    expect(alertSpy.mock.calls[0][0].subject).toContain("2 issue")
  })

  it("500s with status:'error' when a check throws", async () => {
    cfg.throwSingle = true
    const res = await GET(authedReq())
    expect(res.status).toBe(500)
    const body = await res.json()
    expect(body.status).toBe("error")
    expect(body.error).toContain("badge single boom")
  })
})
