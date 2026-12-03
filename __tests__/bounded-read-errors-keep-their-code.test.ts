import { describe, it, expect } from "vitest"
import { readdirSync, readFileSync, statSync } from "node:fs"
import path from "node:path"

// 2026-12-02 — a route that reads through `boundedRead` and then rethrows the error as
// `new Error(error.message)` DROPS its code. A Postgres 57014 still reads as a timeout (its message
// says so), but the route's own read bound (RPC_READ_TIMEOUT, "read exceeded 8000ms") is recognised
// ONLY by its code — so a retryable timeout answered 500 "internal". Found live on
// /api/wallet-hold-time (6:20 PM PT 12-02), then the same expression in three more routes
// (wallet-cost-basis ×4, wallet-sales-history ×3, topshot-serial-search ×1). Rethrow the object.
//
// Tree walk over app/api/**/route.ts (not a curated list), a ban at zero.

const ROOT = path.resolve(__dirname, "..")
const API = path.join(ROOT, "app", "api")
const BAN = /throw\s+new\s+Error\(\s*[A-Za-z_$][\w$]*\.message\s*\)/

function routes(dir: string): string[] {
  const out: string[] = []
  for (const name of readdirSync(dir)) {
    const p = path.join(dir, name)
    if (statSync(p).isDirectory()) out.push(...routes(p))
    else if (name === "route.ts") out.push(p)
  }
  return out
}

describe("a boundedRead error keeps its code when a route rethrows it", () => {
  const files = routes(API).filter((f) => readFileSync(f, "utf8").includes("boundedRead"))

  it("inspects the routes it claims to (not a vacuous pass)", () => {
    // 2026-12-02: ~200 routes import boundedRead; a walk that finds none is broken, not clean.
    expect(files.length).toBeGreaterThan(50)
  })

  it("no route using boundedRead rethrows an error as `new Error(x.message)`", () => {
    const offenders: string[] = []
    for (const f of files) {
      readFileSync(f, "utf8").split("\n").forEach((line, i) => {
        if (BAN.test(line)) offenders.push(`${path.relative(ROOT, f)}:${i + 1}: ${line.trim()}`)
      })
    }
    expect(offenders).toEqual([])
  })

  it("the ban matches the shape it exists for (planted control)", () => {
    expect(BAN.test("      if (error) throw new Error(error.message)")).toBe(true)
    expect(BAN.test("if (pinErr) throw new Error(pinErr.message)")).toBe(true)
    expect(BAN.test("if (error) throw error")).toBe(false)
    expect(BAN.test('throw new Error("get_wallet_hold_time_buckets returned an unexpected shape")')).toBe(false)
  })
})
