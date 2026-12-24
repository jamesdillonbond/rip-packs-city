import { describe, it, expect, beforeEach, afterEach, vi } from "vitest"
import { NextRequest } from "next/server"
import {
  makeSupabaseFixture,
  installFetchMock,
  jsonRoute,
  type FetchStub,
  type InstalledFetchMock,
} from "./helpers/route-harness"

// Pins the `Detector Health (GitHub Actions)` sentinel arm: for each of three
// daily detector workflows it counts CONSECUTIVE failures from the newest
// completed run backwards, and the worst streak decides — warn at 3, critical at
// 7 by default, both overridable from sentinel_threshold_config.
//
// api-sentinel-branches.test.ts covers the 401 anonymous fallback and one point
// inside each band (1, 3, 12). These sit on both sides of each edge, and pin the
// three ways the arm can fail to READ a detector, none of which may come out
// reading as a green one.

const state = vi.hoisted(() => ({ sb: null as unknown }))

vi.mock("@supabase/supabase-js", () => ({
  createClient: () =>
    new Proxy({}, { get: (_t, prop) => (state.sb as Record<PropertyKey, unknown>)[prop] }),
}))

process.env.INGEST_SECRET_TOKEN = "sentinel-token"
// No notification env: these tests are about check classification, not delivery.
delete process.env.TELEGRAM_BOT_TOKEN
delete process.env.TELEGRAM_CHAT_ID
delete process.env.RESEND_API_KEY
delete process.env.ALERT_EMAIL

const { POST } = await import("@/app/api/sentinel/route")

interface Check { name: string; status: string; detail: string; value?: string | number }
type Config = Array<{ check_name: string; warn_at: number | null; crit_at: number | null; enabled: boolean }>
type Run = { status: string; conclusion: string | null }
type Answer = { runs: Run[] } | { http: number } | { throws: string }

const ARM = "Detector Health (GitHub Actions)"
const GH = "api.github.com"
const WATCHED = ["edge-fn-drift.yml", "db-pin-staleness.yml", "migration-parity.yml"] as const
// The sentence the arm may only say about detectors it actually read.
const GREEN = /watched detectors green/

const completed = (...conclusions: string[]): Run[] =>
  conclusions.map((conclusion) => ({ status: "completed", conclusion }))
const done = (...conclusions: string[]): Answer => ({ runs: completed(...conclusions) })
const failures = (n: number) => Array<string>(n).fill("failure")
/** `n` consecutive failures, newest first, then a success that ends the streak. */
const streak = (n: number): Answer => done(...failures(n), "success")
const green = done("success", "success")

function post(): NextRequest {
  return new NextRequest("https://t/api/sentinel", {
    method: "POST",
    headers: new Headers({ authorization: "Bearer sentinel-token" }),
  })
}

/** One stub answering each watched workflow by the file name in its URL; an
 *  unnamed workflow answers green, so a case states only what it is about. */
function github(per: Partial<Record<(typeof WATCHED)[number], Answer>>): FetchStub {
  const answerFor = (url: string) => per[WATCHED.find((wf) => url.includes(`/${wf}/`))!] ?? green
  return {
    match: (url) => url.includes(GH),
    respond: (url) => {
      const a = answerFor(url)
      if ("throws" in a) throw new Error(a.throws)
      if ("http" in a) return { status: a.http, json: { message: "nope" } }
      return { json: { workflow_runs: a.runs } }
    },
  }
}

let fetchStub: InstalledFetchMock | null = null
async function runCheck(per: Parameters<typeof github>[0] = {}, config: Config = []): Promise<Check> {
  state.sb = makeSupabaseFixture({ sentinel_threshold_config: { data: config, error: null } })
  // The Sniper Feed check makes a real fetch too; stub it so it cannot reach out.
  fetchStub = installFetchMock([jsonRoute("sniper-feed", { deals: [] }), github(per)])
  const report = await (await POST(post())).json()
  const c = (report.checks as Check[]).find((x) => x.name === ARM)
  if (!c) throw new Error(`${ARM} check missing from report`)
  return c
}
const githubCalls = () => fetchStub!.calls.filter((c) => c.url.includes(GH))

const ambientToken = process.env.GITHUB_ACTIONS_READ_TOKEN
beforeEach(() => {
  process.env.GITHUB_ACTIONS_READ_TOKEN = "gh-test"
})
afterEach(() => {
  fetchStub?.restore()
  fetchStub = null
  if (ambientToken === undefined) delete process.env.GITHUB_ACTIONS_READ_TOKEN
  else process.env.GITHUB_ACTIONS_READ_TOKEN = ambientToken
  vi.restoreAllMocks()
})

describe("sentinel — Detector Health (GitHub Actions)", () => {
  it("is ok at a streak of 2 and warn at 3", async () => {
    const two = await runCheck({ "edge-fn-drift.yml": streak(2) })
    expect(two.status).toBe("ok")
    expect(two.value).toBe(2)

    const three = await runCheck({ "edge-fn-drift.yml": streak(3) })
    expect(three.status).toBe("warn")
    expect(three.value).toBe(3)
    expect(three.detail).toContain("edge-fn-drift 3x")
  })

  it("is warn at a streak of 6 and critical at 7", async () => {
    expect((await runCheck({ "db-pin-staleness.yml": streak(6) })).status).toBe("warn")

    const seven = await runCheck({ "db-pin-staleness.yml": streak(7) })
    expect(seven.status).toBe("critical")
    expect(seven.value).toBe(7)
  })

  it("takes both edges from sentinel_threshold_config, on both sides of each", async () => {
    const config: Config = [{ check_name: ARM, warn_at: 2, crit_at: 4, enabled: true }]
    const statusAt = async (n: number) => (await runCheck({ "migration-parity.yml": streak(n) }, config)).status
    // 2 and 4 sit inside the DEFAULT ok and warn bands, so each line fails if the
    // configured value is ignored in favour of the fallback.
    expect(await statusAt(1)).toBe("ok")
    expect(await statusAt(2)).toBe("warn")
    expect(await statusAt(3)).toBe("warn")
    expect(await statusAt(4)).toBe("critical")
  })

  it("the WORST detector decides, whichever position it is read in", async () => {
    for (const wf of WATCHED) {
      const c = await runCheck({ [wf]: streak(7) })
      expect(c.status, wf).toBe("critical")
      expect(c.value, wf).toBe(7)
      // Only the detector that is red is named as streaking.
      expect(c.detail, wf).toContain(`streaks: ${wf.replace(".yml", "")} 7x (warn`)
    }
  })

  it("counts the streak from the newest COMPLETED run, and stops at the first success", async () => {
    // Ten old failures under a newer success are history, not a streak.
    const recovered = await runCheck({ "edge-fn-drift.yml": done("success", ...failures(10)) })
    expect(recovered.status).toBe("ok")
    expect(recovered.value).toBe(0)

    // A run still in flight has no conclusion yet; it must not end a red streak.
    const inFlight = await runCheck({
      "edge-fn-drift.yml": { runs: [{ status: "in_progress", conclusion: null }, ...completed(...failures(3), "success")] },
    })
    expect(inFlight.status).toBe("warn")
    expect(inFlight.value).toBe(3)
  })

  // 2026-12-23. Only `failure` used to count, and any other conclusion ENDED the
  // streak as if it were a pass: twelve timed-out runs read "All 3 watched
  // detectors green". A detector that never reached a verdict is not a green one.
  it("a run that ended with no verdict (timed_out, startup_failure, action_required) is red, exactly as a failure is", async () => {
    for (const conclusion of ["timed_out", "startup_failure", "action_required"]) {
      const c = await runCheck({ "db-pin-staleness.yml": done(conclusion, conclusion, conclusion, "success") })
      expect(c.status, conclusion).toBe("warn")
      expect(c.value, conclusion).toBe(3)
      expect(c.detail, conclusion).not.toMatch(GREEN)
    }

    // Mixed with failures it is ONE streak, and it reaches the paging edge.
    const mixed = await runCheck({
      "migration-parity.yml": done("timed_out", "failure", "startup_failure", "failure", "timed_out", "failure", "failure", "success"),
    })
    expect(mixed.status).toBe("critical")
    expect(mixed.value).toBe(7)

    // Twelve in a row, no success in the page at all: the case that read green.
    const twelve = await runCheck({ "edge-fn-drift.yml": done(...Array<string>(12).fill("timed_out")) })
    expect(twelve.status).toBe("critical")
    expect(twelve.value).toBe(12)
    expect(twelve.detail).not.toMatch(GREEN)
  })

  it("a cancelled or skipped run neither extends a red streak nor ends one", async () => {
    // Stepped over inside a streak: three failures, not five and not one.
    const through = await runCheck({
      "edge-fn-drift.yml": done("failure", "cancelled", "failure", "skipped", "failure", "success"),
    })
    expect(through.status).toBe("warn")
    expect(through.value).toBe(3)

    // Newest run cancelled, the one before it red: still a streak of 1, not green.
    const behind = await runCheck({ "edge-fn-drift.yml": done("cancelled", "failure", "success") })
    expect(behind.value).toBe(1)
    expect(behind.detail).not.toMatch(GREEN)

    // And a cancelled run above a success does not turn a green detector red.
    const calm = await runCheck({ "edge-fn-drift.yml": done("cancelled", "skipped", "success", "failure") })
    expect(calm.status).toBe("ok")
    expect(calm.value).toBe(0)
    expect(calm.detail).toMatch(GREEN)
  })

  it("a detector whose every completed run was cancelled or skipped is UNREAD — never ok, never counted green", async () => {
    const one = await runCheck({ "edge-fn-drift.yml": done("cancelled", "skipped", "cancelled") })
    expect(one.status).toBe("warn")
    expect(one.detail).toContain("UNREAD: edge-fn-drift.yml (no conclusive runs")
    // Two were read, so the green sentence may name two and no more.
    expect(one.detail).toContain("All 2 watched detectors green")

    const none = done("cancelled")
    const all = await runCheck({ "edge-fn-drift.yml": none, "db-pin-staleness.yml": none, "migration-parity.yml": none })
    expect(all.status).toBe("warn")
    expect(all.detail).not.toMatch(GREEN)
    expect(all.detail).toContain("Could not read ANY watched workflow")
  })

  it("with no token it is a forced ok that says NOT CONFIGURED — never the measured-green sentence, never a streak of 0", async () => {
    delete process.env.GITHUB_ACTIONS_READ_TOKEN
    const c = await runCheck()
    expect(c.status).toBe("ok")
    expect(c.detail).toMatch(/^\[NOT CONFIGURED\]/)
    expect(c.detail).toContain("unwatched")
    expect(c.detail).not.toMatch(GREEN)
    // `value` is the measured worst streak; an arm that read nothing has none.
    expect(c.value).toBeUndefined()
    expect(githubCalls()).toHaveLength(0)
  })

  it("when EVERY GitHub read fails it is never ok and never says the detectors are green", async () => {
    const all = { "edge-fn-drift.yml": { http: 500 }, "db-pin-staleness.yml": { http: 500 }, "migration-parity.yml": { http: 500 } }
    const c = await runCheck(all)
    expect(c.status).not.toBe("ok")
    expect(c.status).toBe("warn")
    expect(c.detail).not.toMatch(GREEN)
    expect(c.value).toBeUndefined()
    expect(c.detail).toContain("edge-fn-drift.yml (HTTP 500)")
    expect(githubCalls()).toHaveLength(3)
  })

  it("ONE failed read is never ok, and the unread detector is not counted among the green ones", async () => {
    const c = await runCheck({ "db-pin-staleness.yml": { http: 502 } })
    expect(c.status).not.toBe("ok")
    expect(c.status).toBe("warn")
    expect(c.detail).not.toContain("All 3 watched detectors green")
    expect(c.detail).toContain("All 2 watched detectors green")
    expect(c.detail).toContain("UNREAD: db-pin-staleness.yml (HTTP 502)")
  })

  it("a THROWN fetch is never ok and is named as unread", async () => {
    const c = await runCheck({ "migration-parity.yml": { throws: "ECONNRESET" } })
    expect(c.status).not.toBe("ok")
    expect(c.detail).not.toContain("All 3 watched detectors green")
    expect(c.detail).toContain("UNREAD: migration-parity.yml (ECONNRESET)")
  })

  it("a 200 with no completed run is no evidence — never ok, never green", async () => {
    const empty: Answer = { runs: [] }
    const queued: Answer = { runs: [{ status: "queued", conclusion: null }] }
    const c = await runCheck({ "edge-fn-drift.yml": empty, "db-pin-staleness.yml": queued, "migration-parity.yml": empty })
    expect(c.status).not.toBe("ok")
    expect(c.detail).not.toMatch(GREEN)
    expect(c.value).toBeUndefined()
    expect(c.detail).toContain("db-pin-staleness.yml (no completed runs)")
  })

  it("an unread detector neither hides nor softens a streak on another", async () => {
    const c = await runCheck({ "edge-fn-drift.yml": { http: 500 }, "migration-parity.yml": streak(7) })
    expect(c.status).toBe("critical")
    expect(c.detail).toContain("migration-parity 7x")
    expect(c.detail).toContain("UNREAD: edge-fn-drift.yml (HTTP 500)")
  })
})
