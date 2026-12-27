// The BALLERZ team header is kept between visits (lib/flow-items/ballerz-team.ts, 2026-12-26).
//
// Before: 40 failed reads in 23 hours (25 on 21 team pages, 15 on the Market's
// team filter), each a visitor shown "Couldn't load this team's summary", because
// nearly every visit to a team is the first in hours and the 12,780-block read ran
// past its 8 s limit on a database that had not served that team lately.
//
// What is pinned here:
//   - a kept answer is served with THE TIME IT WAS READ, never restamped;
//   - a refresh that fails behind a request, and a fresh read that fails in front
//     of one, leave the visitor with the kept answer while it is young enough;
//   - past the last-answer limit a failed read is a failed read (no old answer);
//   - a team name no Baller is on is answered null and NEVER kept (the Market's
//     ?team= is the visitor's text), and null replaces a kept answer once that is
//     past its age: the last answer stands in for a failure, not for an answer;
//   - no page reads the header around the keep.
//
// The fake below does what `unstable_cache` does on a page rendered per request,
// read from its source (next 16, unstable-cache.js): nothing kept, it runs the
// read and keeps the result; something kept, it hands that back at once and, when
// it is past its time, runs the read again behind the request. A rejected read
// keeps nothing and leaves what was kept.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { readFileSync, readdirSync, statSync } from "node:fs"
import { join } from "node:path"

const h = vi.hoisted(() => ({
  store: new Map<string, unknown>(),
  pastItsTime: false,
  behind: [] as Promise<unknown>[],
  rpc: vi.fn(),
}))

vi.mock("next/cache", () => ({
  unstable_cache:
    (fn: (...a: unknown[]) => Promise<unknown>, keyParts: string[]) =>
    async (...args: unknown[]) => {
      const k = `${fn.toString()}-${keyParts.join(",")}-${JSON.stringify(args)}`
      if (!h.store.has(k)) {
        const v = await fn(...args)
        h.store.set(k, v)
        return v
      }
      const keptValue = h.store.get(k)
      if (h.pastItsTime) {
        h.behind.push(
          fn(...args).then(
            (v) => {
              h.store.set(k, v)
            },
            () => {}
          )
        )
      }
      return keptValue
    },
}))

vi.mock("@/lib/supabase", () => ({ supabaseAdmin: { rpc: (...a: unknown[]) => h.rpc(...a) } }))

const summaryOf = (team: string, located: number) => ({
  team,
  ballerz: 222,
  avg_overall: "80.1",
  best_overall: "96.3",
  located,
  holders: 88,
  top: [{ holder_address: "0xab08c6d1bd71756a", username: "windmill_jam19", ballerz: "6" }],
})
const answers = (team: string, located: number) => ({ data: summaryOf(team, located), error: null })
const TIMEOUT = { data: null, error: { message: "canceling statement due to statement timeout" } }

const T0 = Date.parse("2026-12-27T05:00:00Z")
const MIN = 60_000
const HOUR = 60 * MIN

async function load() {
  vi.resetModules()
  return await import("@/lib/flow-items/ballerz-team")
}

let errors: ReturnType<typeof vi.spyOn>
/** How many times a visitor was left with no header, by the one log line that says so. */
const shownFailed = () => errors.mock.calls.filter((c: unknown[]) => String(c[0]).includes("[flow-items/ballerz-team] header not shown for")).length

beforeEach(() => {
  h.store.clear()
  h.pastItsTime = false
  h.behind = []
  h.rpc.mockReset()
  vi.useFakeTimers({ toFake: ["Date"] })
  vi.setSystemTime(T0)
  errors = vi.spyOn(console, "error").mockImplementation(() => {})
  vi.spyOn(console, "warn").mockImplementation(() => {})
})

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe("the BALLERZ team header is kept between visits", () => {
  it("the first visit reads the database once; the next is served the kept answer, with the time it was read", async () => {
    h.rpc.mockResolvedValue(answers("Portland Bats", 140))
    const m = await load()

    const first = await m.readBallerzTeamKept("Portland Bats")
    expect(first).toEqual({
      ok: true,
      value: {
        team: "Portland Bats", ballerz: 222, avg_overall: 80.1, best_overall: 96.3, located: 140, holders: 88,
        top: [{ holder_address: "0xab08c6d1bd71756a", username: "windmill_jam19", ballerz: 6 }],
        read_at: new Date(T0).toISOString(),
      },
    })
    expect(h.rpc).toHaveBeenCalledTimes(1)
    expect(h.rpc).toHaveBeenCalledWith("get_ballerz_team_summary", { p_team: "Portland Bats" })

    vi.setSystemTime(T0 + 20 * MIN)
    const second = await m.readBallerzTeamKept("Portland Bats")
    expect(h.rpc).toHaveBeenCalledTimes(1)
    // Not restamped: twenty minutes later it still says when it was read.
    expect(second.ok && second.value?.read_at).toBe(new Date(T0).toISOString())
  })

  it("each team has its own kept answer", async () => {
    h.rpc.mockImplementation(async (_fn: string, a: { p_team: string }) => answers(a.p_team, a.p_team === "Portland Bats" ? 140 : 9))
    const m = await load()
    const bats = await m.readBallerzTeamKept("Portland Bats")
    const skulls = await m.readBallerzTeamKept("Phoenix Skulls")
    expect(bats.ok && bats.value?.located).toBe(140)
    expect(skulls.ok && skulls.value?.team).toBe("Phoenix Skulls")
    expect(skulls.ok && skulls.value?.located).toBe(9)
    expect(h.rpc).toHaveBeenCalledTimes(2)
  })

  it("a refresh that fails behind the request leaves the visitor with the kept header, not a failure", async () => {
    h.rpc.mockResolvedValueOnce(answers("Portland Bats", 140))
    const m = await load()
    await m.readBallerzTeamKept("Portland Bats")

    // 40 minutes on: past the half hour, so a refresh starts behind the request. It times out.
    vi.setSystemTime(T0 + 40 * MIN)
    h.pastItsTime = true
    h.rpc.mockResolvedValue(TIMEOUT)
    const res = await m.readBallerzTeamKept("Portland Bats")
    await Promise.all(h.behind)

    expect(res.ok && res.value?.located).toBe(140)
    expect(res.ok && res.value?.read_at).toBe(new Date(T0).toISOString())
    expect(h.rpc).toHaveBeenCalledTimes(2)
    // ...and the failed refresh did not replace what is kept.
    h.pastItsTime = false
    const again = await m.readBallerzTeamKept("Portland Bats")
    expect(again.ok && again.value?.located).toBe(140)
  })

  it("a refresh that works replaces the kept header, for the NEXT visitor", async () => {
    h.rpc.mockResolvedValueOnce(answers("Portland Bats", 140))
    const m = await load()
    await m.readBallerzTeamKept("Portland Bats")

    vi.setSystemTime(T0 + 40 * MIN)
    h.pastItsTime = true
    h.rpc.mockResolvedValue(answers("Portland Bats", 141))
    await m.readBallerzTeamKept("Portland Bats")
    await Promise.all(h.behind)

    h.pastItsTime = false
    const next = await m.readBallerzTeamKept("Portland Bats")
    expect(next.ok && next.value?.located).toBe(141)
    expect(next.ok && next.value?.read_at).toBe(new Date(T0 + 40 * MIN).toISOString())
  })

  it("past six hours the visit waits for a fresh read and gets it", async () => {
    h.rpc.mockResolvedValueOnce(answers("Portland Bats", 140))
    const m = await load()
    expect(m.TEAM_MAX_AGE_MS).toBe(6 * HOUR)
    await m.readBallerzTeamKept("Portland Bats")

    vi.setSystemTime(T0 + 7 * HOUR)
    h.pastItsTime = true
    h.rpc.mockResolvedValue(answers("Portland Bats", 150))
    const res = await m.readBallerzTeamKept("Portland Bats")
    await Promise.all(h.behind)
    expect(res.ok && res.value?.located).toBe(150)
    expect(res.ok && res.value?.read_at).toBe(new Date(T0 + 7 * HOUR).toISOString())
  })

  it("past six hours, a fresh read that FAILS: the visitor gets the last answer with its own time, and the failure is logged", async () => {
    h.rpc.mockResolvedValueOnce(answers("Portland Bats", 140))
    const m = await load()
    await m.readBallerzTeamKept("Portland Bats")

    vi.setSystemTime(T0 + 7 * HOUR)
    h.pastItsTime = true
    h.rpc.mockResolvedValue(TIMEOUT)
    const res = await m.readBallerzTeamKept("Portland Bats")
    await Promise.all(h.behind)

    expect(res.ok).toBe(true)
    expect(res.ok && res.value?.located).toBe(140)
    // Seven hours old and it says so: the time is the read's, not the visit's.
    expect(res.ok && res.value?.read_at).toBe(new Date(T0).toISOString())
    const lines = errors.mock.calls.map((c: unknown[]) => String(c[0]))
    expect(lines.some((l: string) => l.includes("[flow-items/ballerz-team] fresh read for Portland Bats failed") && l.includes("serving the answer read 420 min ago"))).toBe(true)
  })

  it("past a day, a fresh read that fails is a failed read: no old answer stands in", async () => {
    h.rpc.mockResolvedValueOnce(answers("Portland Bats", 140))
    const m = await load()
    expect(m.TEAM_LAST_ANSWER_MS).toBe(24 * HOUR)
    await m.readBallerzTeamKept("Portland Bats")

    vi.setSystemTime(T0 + 25 * HOUR)
    h.pastItsTime = true
    h.rpc.mockResolvedValue(TIMEOUT)
    const res = await m.readBallerzTeamKept("Portland Bats")
    await Promise.all(h.behind)
    expect(res).toEqual({ ok: false, error: "canceling statement due to statement timeout" })
    expect(shownFailed()).toBe(1)
  })

  it("the 'header not shown' line is written only when a visitor gets no header", async () => {
    h.rpc.mockResolvedValueOnce(answers("Portland Bats", 140))
    const m = await load()
    await m.readBallerzTeamKept("Portland Bats")
    // A refresh failing behind the request, and a failed fresh read covered by the kept answer: no such line.
    vi.setSystemTime(T0 + 40 * MIN)
    h.pastItsTime = true
    h.rpc.mockResolvedValue(TIMEOUT)
    await m.readBallerzTeamKept("Portland Bats")
    await Promise.all(h.behind)
    vi.setSystemTime(T0 + 7 * HOUR)
    await m.readBallerzTeamKept("Portland Bats")
    await Promise.all(h.behind)
    expect(shownFailed()).toBe(0)
    // A team with nothing kept whose read fails: one line, naming the team.
    await m.readBallerzTeamKept("Phoenix Skulls")
    expect(shownFailed()).toBe(1)
    expect(errors.mock.calls.some((c: unknown[]) => String(c[0]).includes('header not shown for "Phoenix Skulls"'))).toBe(true)
  })

  it("nothing kept and the read fails: a failed read, and nothing is kept from it", async () => {
    h.rpc.mockResolvedValueOnce(TIMEOUT)
    const m = await load()
    expect(await m.readBallerzTeamKept("Portland Bats")).toEqual({ ok: false, error: "canceling statement due to statement timeout" })
    expect(h.store.size).toBe(0)

    h.rpc.mockResolvedValueOnce(answers("Portland Bats", 140))
    const next = await m.readBallerzTeamKept("Portland Bats")
    expect(next.ok && next.value?.located).toBe(140)
    expect(h.rpc).toHaveBeenCalledTimes(2)
  })
})

describe("only a team that exists is kept", () => {
  it("a name no Baller is on answers null, is never kept, and is read again each time", async () => {
    h.rpc.mockResolvedValue({ data: null, error: null })
    const m = await load()
    expect(await m.readBallerzTeamKept("Nope")).toEqual({ ok: true, value: null })
    expect(await m.readBallerzTeamKept("Nope")).toEqual({ ok: true, value: null })
    expect(h.store.size).toBe(0)
    expect(h.rpc).toHaveBeenCalledTimes(2)
    expect(shownFailed()).toBe(0)
    // "No such team" is an answer, not a failure: nothing is logged as a failed fresh read.
    expect(errors.mock.calls.some((c: unknown[]) => String(c[0]).includes("fresh read"))).toBe(false)
  })

  it("an answer for ANOTHER team is refused and never kept under this one", async () => {
    h.rpc.mockResolvedValue(answers("Phoenix Skulls", 9))
    const m = await load()
    expect(await m.readBallerzTeamKept("Portland Bats")).toEqual({ ok: false, error: "the answer is another team's summary" })
    expect(h.store.size).toBe(0)
  })

  it("an answer of the wrong shape is a failed read and never kept", async () => {
    h.rpc.mockResolvedValue({ data: { team: "Portland Bats", ballerz: 1 }, error: null })
    const m = await load()
    expect((await m.readBallerzTeamKept("Portland Bats")).ok).toBe(false)
    expect(h.store.size).toBe(0)
  })

  it("a kept team that stops existing: past six hours the answer is null, not the kept header", async () => {
    h.rpc.mockResolvedValueOnce(answers("Portland Bats", 140))
    const m = await load()
    await m.readBallerzTeamKept("Portland Bats")

    vi.setSystemTime(T0 + 7 * HOUR)
    h.pastItsTime = true
    h.rpc.mockResolvedValue({ data: null, error: null })
    const res = await m.readBallerzTeamKept("Portland Bats")
    await Promise.all(h.behind)
    expect(res).toEqual({ ok: true, value: null })
  })
})

// ── no page reads the header around the keep ────────────────────────────────

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    if (name === "node_modules" || name.startsWith(".")) continue
    const p = join(dir, name)
    if (statSync(p).isDirectory()) walk(p, out)
    else if (/\.(ts|tsx)$/.test(name)) out.push(p)
  }
  return out
}

/** Files under `roots` that name the live reader as a word of its own (`readBallerzTeamKept` does not count). */
export function liveReaderUsers(files: Array<{ path: string; text: string }>): string[] {
  return files.filter((f) => /(?<![\w$])readBallerzTeam(?![\w$])/.test(f.text)).map((f) => f.path)
}

describe("pages read the team header through the keep", () => {
  it("the reader of this guard sees the live name and not the kept one", () => {
    expect(liveReaderUsers([{ path: "a.tsx", text: 'import { readBallerzTeam } from "@/lib/flow-items/read"' }])).toEqual(["a.tsx"])
    expect(liveReaderUsers([{ path: "b.tsx", text: "const [x] = await Promise.all([readBallerzTeam(team)])" }])).toEqual(["b.tsx"])
    expect(liveReaderUsers([{ path: "c.tsx", text: 'import { readBallerzTeamKept } from "@/lib/flow-items/ballerz-team"\nreadBallerzTeamKept(team)' }])).toEqual([])
  })

  it("nothing under app/ or components/ names the live reader", () => {
    const root = process.cwd()
    const files = [...walk(join(root, "app")), ...walk(join(root, "components"))].map((path) => ({ path: path.slice(root.length + 1), text: readFileSync(path, "utf8") }))
    // The walk must have seen the tree: a guard that inspected nothing passes everything.
    expect(files.length).toBeGreaterThan(1300)
    const keptUsers = files.filter((f) => f.text.includes("readBallerzTeamKept(")).map((f) => f.path).sort()
    expect(keptUsers).toEqual(["components/item-collection/BallerzCatalog.tsx", "components/item-collection/BallerzTraitViews.tsx"])
    expect(liveReaderUsers(files)).toEqual([])
  })
})
