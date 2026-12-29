import { describe, it, expect } from "vitest"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { ALLDAY_SQUEEZE_PAGE_DEFAULT, fetchAllDaySqueezeDefault, fetchSqueezeDefault, SQUEEZE_PAGE_DEFAULT } from "@/lib/insights/squeeze-board"
import { WARM_BOARDS } from "@/lib/insights/board-cache"

// fetchSqueezeDefault is the `squeeze` board's builder (2026-11-26): the page reads it
// through readBoardOrLive and the warm cron writes it into public_board_snapshots.
// What must hold, because the ladder trusts it:
//   · a FAILED read is ok:false (so it is never cached) and carries NO freshness stamp
//     and NO rows — a failure must not be cached as "nothing is squeezed";
//   · a successful read is ok:true with the rows and a real read time;
//   · a successful EMPTY read is still ok:true (a genuinely empty board is a fact).

/** A chainable PostgREST stand-in: every builder method returns itself, awaiting resolves `result`. */
function db(result: { data: unknown[] | null; error: { message: string } | null }) {
  const calls: { method: string; args: unknown[] }[] = []
  const chain: any = new Proxy(
    {},
    {
      get(_t, prop: string) {
        if (prop === "then") return (resolve: (v: unknown) => void) => resolve(result)
        return (...args: unknown[]) => {
          calls.push({ method: prop, args })
          return chain
        }
      },
    },
  )
  return { client: { from: (view: string) => (calls.push({ method: "from", args: [view] }), chain) }, calls }
}

describe("fetchSqueezeDefault (the squeeze board's cached default view)", () => {
  it("a failed read is not cacheable and claims no freshness and no rows", async () => {
    const { client } = db({ data: null, error: { message: "canceling statement due to statement timeout" } })
    const res = await fetchSqueezeDefault(client)
    expect(res.ok).toBe(false)
    expect(res.payload.fetched_at).toBeNull()
    expect(res.payload.rows).toEqual([])
    expect(res.rowCount).toBeNull()
    expect(res.error).toContain("topshot_squeeze_board")
    expect(res.error).toContain("statement timeout")
  })

  it("a successful read is cacheable, with its rows and a real read time", async () => {
    const { client, calls } = db({ data: [{ edition_id: "a" }, { edition_id: "b" }], error: null })
    const before = Date.now()
    const res = await fetchSqueezeDefault(client)
    expect(res.ok).toBe(true)
    expect(res.payload.rows).toHaveLength(2)
    expect(res.rowCount).toBe(2)
    expect(res.error).toBeUndefined()
    const t = new Date(res.payload.fetched_at as string).getTime()
    expect(t).toBeGreaterThanOrEqual(before)
    // It reads the page's own default view: the Top Shot board, 50%+ squeezed, top 200.
    expect(calls[0]).toEqual({ method: "from", args: ["topshot_squeeze_board"] })
    expect(calls).toContainEqual({ method: "gte", args: ["squeeze_pct", SQUEEZE_PAGE_DEFAULT.minSqueeze] })
    expect(calls).toContainEqual({ method: "limit", args: [SQUEEZE_PAGE_DEFAULT.limit] })
    // 2026-12-29: 1-of-1s are 100 % squeezed by arithmetic, and 200 of them were the whole board.
    expect(calls).toContainEqual({ method: "gte", args: ["circulation", 2] })
  })

  it("a successful EMPTY read is still a fact (ok, zero rows), not a failure", async () => {
    const { client } = db({ data: [], error: null })
    const res = await fetchSqueezeDefault(client)
    expect(res.ok).toBe(true)
    expect(res.payload.rows).toEqual([])
    expect(res.rowCount).toBe(0)
    expect(res.payload.fetched_at).not.toBeNull()
  })
})

// 2026-12-04: NFL All Day's board joined the ladder (key `allday-squeeze`). Its page had read
// allday_squeeze_board directly on every 5-minute regeneration and overran the 8 s board budget 6 times
// in a week, each one served as "couldn't load" for the window.
describe("fetchAllDaySqueezeDefault (the allday-squeeze board's cached default view)", () => {
  it("reads All Day's OWN view with the page's default filter — not Top Shot's", async () => {
    const { client, calls } = db({ data: [{ edition_id: "ad1" }], error: null })
    const res = await fetchAllDaySqueezeDefault(client)
    expect(calls[0]).toEqual({ method: "from", args: ["allday_squeeze_board"] })
    expect(calls).toContainEqual({ method: "gte", args: ["squeeze_pct", ALLDAY_SQUEEZE_PAGE_DEFAULT.minSqueeze] })
    expect(calls).toContainEqual({ method: "limit", args: [ALLDAY_SQUEEZE_PAGE_DEFAULT.limit] })
    expect(calls).toContainEqual({ method: "gte", args: ["circulation", 2] })
    expect(res).toMatchObject({ ok: true, rowCount: 1 })
    expect(res.payload.rows).toEqual([{ edition_id: "ad1" }])
    expect(res.payload.fetched_at).not.toBeNull()
  })

  it("a failed read is not cacheable, claims no rows and no freshness, and names All Day's view", async () => {
    const { client } = db({ data: null, error: { message: "canceling statement due to statement timeout" } })
    const res = await fetchAllDaySqueezeDefault(client)
    expect(res.ok).toBe(false)
    expect(res.payload.rows).toEqual([])
    expect(res.payload.fetched_at).toBeNull()
    expect(res.rowCount).toBeNull()
    expect(res.error).toContain("allday_squeeze_board")
    expect(res.error).not.toContain("topshot_squeeze_board")
  })

  it("Top Shot's builder still reads Top Shot's view (the shared helper did not cross the two)", async () => {
    const { client, calls } = db({ data: [], error: null })
    await fetchSqueezeDefault(client)
    expect(calls.filter((c) => c.method === "from")).toEqual([{ method: "from", args: ["topshot_squeeze_board"] }])
  })
})

describe("the allday-squeeze wiring", () => {
  const src = (...p: string[]) => readFileSync(join(process.cwd(), ...p), "utf8")

  it("the cron warms it every tick with the same builder the page reads", () => {
    const entry = WARM_BOARDS.find((b) => b.key === "allday-squeeze")
    expect(entry, "allday-squeeze must be in WARM_BOARDS").toBeTruthy()
    expect(entry?.warmEveryMs).toBeUndefined()
    expect(src("app", "api", "cron", "refresh-insights-cache", "route.ts")).toMatch(
      /"allday-squeeze":\s*\(\)\s*=>\s*fetchAllDaySqueezeDefault\(\)/,
    )
  })

  it("the page reads through the ladder under its own key, and no longer reads the view directly", () => {
    const page = src("app", "insights", "allday-squeeze", "page.tsx")
    expect(page).toMatch(/await readBoardOrLive\("allday-squeeze", \(\) => fetchAllDaySqueezeDefault\(\)\)/)
    // The direct, unladdered read is what served a failure for the whole window.
    expect(page).not.toContain("withBoardBudget")
    expect(page).not.toMatch(/fetchSqueezeBoard\(/)
  })
})
