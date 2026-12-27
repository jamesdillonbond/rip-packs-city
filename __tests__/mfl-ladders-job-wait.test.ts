// 2026-12-27 — who may wait longer than a visitor's budget for the three MFL price ladders.
//
// lib/flow-items/read.ts reads the ladders live, bounded at 8 s by default. One caller has nobody waiting
// on it (the insights refresh job, which stores them hourly for the Player pages and the Player Prices
// board) and passes a longer wait. Every other caller answers a visitor:
//   the MFL item pages, holdings, the squad value, the concierge   readPlayerComps (stored copy first)
//   /insights/mfl-player-prices and its JSON twin                  when the stored board is absent or stale
//   the MFL Market's ladder panel                                  readCompLadder
// A longer wait in any of those turns a slow read into a slow page. So this walks the tree: the option may
// be NAMED only on the path from the refresh job down to the reader.
// Same shape as __tests__/drops-board-as-of-wait.test.ts, which pins the job's other long wait.
import { describe, it, expect } from "vitest"
import { readFileSync, readdirSync, statSync } from "node:fs"
import { join, relative, sep } from "node:path"
import { stripComments } from "../scripts/lib/strip-comments.mjs"

const ROOT = join(__dirname, "..")
const DIRS = ["app", "lib", "components"]

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    if (name === "node_modules" || name.startsWith(".")) continue
    const full = join(dir, name)
    if (statSync(full).isDirectory()) walk(full, out)
    else if (/\.(ts|tsx)$/.test(name) && !/\.test\.tsx?$/.test(name)) out.push(full)
  }
  return out
}
const rel = (f: string) => relative(ROOT, f).split(sep).join("/")
const files = DIRS.flatMap((d) => walk(join(ROOT, d))).map((f) => ({ path: rel(f), code: stripComments(readFileSync(f, "utf8")) }))

const READER = "lib/flow-items/read.ts"
const COMPS_DEFAULT = "lib/flow-items/player-comps-default.ts"
const PRICES = "lib/insights/mfl-player-prices.ts"
const PRICES_DEFAULT = "lib/insights/mfl-player-prices-default.ts"
const JOB = "app/api/cron/refresh-insights-cache/route.ts"

/** Every call of `name(` outside its own declaration, with its argument text (balanced parentheses). */
function callsOf(name: string): Array<{ path: string; args: string }> {
  const out: Array<{ path: string; args: string }> = []
  const re = new RegExp(`(?<![\\w.])${name}\\(`, "g")
  for (const f of files) {
    for (const m of f.code.matchAll(re)) {
      const before = f.code.slice(Math.max(0, m.index! - 24), m.index!)
      if (/function\s+$/.test(before)) continue
      let depth = 1
      let i = m.index! + m[0].length
      const start = i
      while (i < f.code.length && depth > 0) {
        const ch = f.code[i]
        if (ch === "(") depth++
        else if (ch === ")") depth--
        i++
      }
      out.push({ path: f.path, args: f.code.slice(start, i - 1).trim() })
    }
  }
  return out
}
/** Top-level argument count of an argument string. */
function argCount(args: string): number {
  if (args === "") return 0
  let depth = 0
  let n = 1
  for (const ch of args) {
    if ("([{".includes(ch)) depth++
    else if (")]}".includes(ch)) depth--
    else if (ch === "," && depth === 0) n++
  }
  return n
}

describe("the longer wait for the MFL price ladders", () => {
  it("inspected the tree and found the live reader's callers", () => {
    expect(files.length).toBeGreaterThan(1500)
    const live = [...callsOf("readPlayerCompsLiveDetailed"), ...callsOf("readPlayerCompsLive")].map((c) => c.path)
    expect([...new Set(live)].sort()).toEqual([COMPS_DEFAULT, READER, PRICES].sort())
  })

  it("the option is named only on the path from the refresh job to the reader", () => {
    const naming = files.filter((f) => /\bladdersTimeoutMs\b/.test(f.code)).map((f) => f.path).sort()
    expect(naming).toEqual([JOB, COMPS_DEFAULT, PRICES_DEFAULT, PRICES].sort())
  })

  it("outside the reader, a live ladder read is given a wait only by the two board builders, and only the passed-down one", () => {
    const outside = [...callsOf("readPlayerCompsLiveDetailed"), ...callsOf("readPlayerCompsLive")].filter((c) => c.path !== READER)
    expect(outside.length).toBe(2)
    for (const c of outside) {
      expect(argCount(c.args)).toBe(3)
      expect(c.args).toMatch(/\{ timeoutMs: opts\.laddersTimeoutMs \}$/)
    }
    // no number is written at either site: the only number is the job's constant
    expect(outside.some((c) => /timeoutMs:\s*[\d_]+/.test(c.args))).toBe(false)
  })

  it("the page reader and the Market's ladder panel pass no wait", () => {
    const page = callsOf("readPlayerComps")
    expect(page.length).toBeGreaterThanOrEqual(3)
    expect(page.filter((c) => argCount(c.args) > 2).map((c) => c.path)).toEqual([])
    const ladder = callsOf("readCompLadder").filter((c) => c.path !== READER)
    expect(ladder.length).toBeGreaterThanOrEqual(1)
    expect(ladder.filter((c) => argCount(c.args) > 1).map((c) => c.path)).toEqual([])
  })

  it("only the refresh job builds either board with options; a page's live read passes none", () => {
    const prices = callsOf("fetchMflPlayerPricesDefault")
    expect(prices.filter((c) => c.args !== "").map((c) => c.path)).toEqual([JOB])
    expect(prices.filter((c) => c.args === "").map((c) => c.path)).toContain("app/insights/mfl-player-prices/page.tsx")
    const comps = callsOf("fetchMflPlayerCompsDefault")
    expect(comps.map((c) => c.path)).toEqual([JOB])
    // the board's own fetcher: the JSON twin passes nothing, the default passes what it was given
    const fetcher = callsOf("fetchMflPlayerPrices")
    expect(fetcher.filter((c) => c.args !== "").map((c) => `${c.path}: ${c.args}`)).toEqual([`${PRICES_DEFAULT}: Date.now(), opts`])
    expect(fetcher.filter((c) => c.args === "").map((c) => c.path)).toContain("app/api/public/insights/mfl-player-prices/route.ts")
  })

  it("the job's wait is longer than a page's, at most half of the function's limit, and the same for both boards", () => {
    const job = files.find((f) => f.path === JOB)!.code
    const wait = Number((job.match(/const MFL_LADDERS_WAIT_MS = ([\d_]+)/)?.[1] ?? "").replace(/_/g, ""))
    const limit = Number(job.match(/export const maxDuration = (\d+)/)?.[1])
    expect(Number.isFinite(wait) && Number.isFinite(limit)).toBe(true)
    expect(wait).toBeGreaterThan(8_000)
    expect(wait).toBeLessThanOrEqual((limit * 1000) / 2)
    // one constant, given to both: two different waits would be two reads of the same ladders
    expect(job).toMatch(/fetchMflPlayerPricesDefault\(\{ laddersTimeoutMs: MFL_LADDERS_WAIT_MS \}\)/)
    expect(job).toMatch(/fetchMflPlayerCompsDefault\(\{ laddersTimeoutMs: MFL_LADDERS_WAIT_MS \}\)/)
    expect([...job.matchAll(/laddersTimeoutMs:\s*([\w.]+)/g)].map((m) => m[1])).toEqual(["MFL_LADDERS_WAIT_MS", "MFL_LADDERS_WAIT_MS"])
  })

  it("both boards ask for the same window, so the shared read is one read", () => {
    const prices = readFileSync(join(ROOT, PRICES), "utf8")
    const store = readFileSync(join(ROOT, "lib/flow-items/player-comps-store.ts"), "utf8")
    const a = Number(prices.match(/export const PRICE_DAYS = (\d+)/)?.[1])
    const b = Number(store.match(/export const PLAYER_COMPS_STORED_DAYS = (\d+)/)?.[1])
    expect(Number.isFinite(a)).toBe(true)
    expect(a).toBe(b)
  })
})
