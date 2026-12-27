// 2026-12-26 — who may wait longer than a visitor's budget for a pack's "opens as of" read.
//
// lib/pack-dist/observed-as-of.ts reads a drop's opens up to its summary's own stamp, bounded at 8 s by
// default. One caller has nobody waiting on it (the insights refresh job, building the Drops board) and passes
// a longer wait. Every other caller answers a visitor or runs in a short function:
//   /api/packs/chase       a visitor, and the concierge calls it with a 9 s limit of its own
//   /api/alerts/pack-chase a 10 s function
//   the pack page          a visitor
// A longer wait in any of those turns a slow read into a slow page or a killed function. So this walks the
// tree: the option may be NAMED only where the refresh job's wait is passed down.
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

const READER = "lib/pack-dist/observed-as-of.ts"
const BOARD = "lib/insights/drops-board.ts"
const DEFAULT = "lib/insights/drops-default.ts"
const JOB = "app/api/cron/refresh-insights-cache/route.ts"

describe("the longer wait for a pack's opens-as-of read", () => {
  const importers = files.filter((f) => f.path !== READER && /from\s+["']@\/lib\/pack-dist\/observed-as-of["']/.test(f.code))

  it("inspected the tree and found the reader's callers", () => {
    expect(files.length).toBeGreaterThan(1500)
    // the Drops board, the Chase route, the alert route, the alert builder and the pack page's reader
    expect(importers.map((f) => f.path).sort()).toEqual(
      ["app/api/alerts/pack-chase/route.ts", "app/api/packs/chase/route.ts", BOARD, "lib/pack-dist/fetchers.ts", "lib/packs/chase-alerts.ts"].sort(),
    )
  })

  it("only the Drops board passes the reader a wait; every other caller keeps the default", () => {
    const passing = importers.filter((f) => /\btimeoutMs\b/.test(f.code)).map((f) => f.path)
    expect(passing).toEqual([BOARD])
  })

  it("the Drops board's wait option is named only by the board and the refresh job", () => {
    const naming = files.filter((f) => /\basOfTimeoutMs\b/.test(f.code)).map((f) => f.path).sort()
    expect(naming).toEqual([JOB, BOARD].sort())
  })

  it("only the refresh job builds the Drops board with options; a page's live read passes none", () => {
    const calls = files.flatMap((f) => [...f.code.matchAll(/\bfetchDropsDefault\(([^)]*)\)/g)].map((m) => ({ path: f.path, args: m[1].trim() })))
    // the declaration in drops-default.ts is `fetchDropsDefault(opts: …)`: not a call
    const real = calls.filter((c) => c.path !== DEFAULT)
    expect(real.length).toBeGreaterThanOrEqual(2)
    expect(real.filter((c) => c.args !== "").map((c) => c.path)).toEqual([JOB])
    expect(real.filter((c) => c.args === "").map((c) => c.path)).toContain("app/insights/drops/page.tsx")
    // and nothing else calls the board builder with a sixth argument
    const direct = files.filter((f) => f.path !== DEFAULT && f.path !== BOARD && /\bfetchDropsBoard\(/.test(f.code)).map((f) => f.path)
    expect(direct).toEqual([])
  })

  it("the job's wait is longer than a page's and at most half of the function's limit", () => {
    const job = files.find((f) => f.path === JOB)!.code
    const wait = Number((job.match(/const DROPS_AS_OF_WAIT_MS = ([\d_]+)/)?.[1] ?? "").replace(/_/g, ""))
    const limit = Number(job.match(/export const maxDuration = (\d+)/)?.[1])
    expect(Number.isFinite(wait) && Number.isFinite(limit)).toBe(true)
    expect(wait).toBeGreaterThan(8_000)
    expect(wait).toBeLessThanOrEqual((limit * 1000) / 2)
    // and it is that constant the builder is given, not a second number
    expect(job).toMatch(/fetchDropsDefault\(\{ asOfTimeoutMs: DROPS_AS_OF_WAIT_MS \}\)/)
  })
})
