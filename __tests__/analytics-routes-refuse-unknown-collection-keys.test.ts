import { describe, it, expect, vi, beforeEach } from "vitest"
import { readdirSync, readFileSync, statSync } from "node:fs"
import path from "node:path"
import { pathToFileURL } from "node:url"

// 2026-12-24. Every /api/analytics route that takes `?collections=` hands the keys to
// an RPC that matches them against a column, so a key no collection has matched no row
// and the route answered 200 with an empty board: "no sales", "0 packs" out of a typo.
// One route of twenty-five refused it. This walks the tree and CALLS each route.
//
// What it claims: a key that is neither a registry short key nor a registry database
// slug is refused with a 400 BEFORE any read, and a database slug reaches the RPC as
// the short key (the one spelling every analytics RPC matches).

const calls: { n: number; args: string[] } = { n: 0, args: [] }
const answer = async (...a: unknown[]) => {
  calls.n += 1
  calls.args.push(JSON.stringify(a))
  return { data: null, error: null }
}
const chain: any = new Proxy(function () {}, {
  get: (_t, p) => (p === "then" ? undefined : p === "rpc" ? answer : chain),
  apply: () => chain,
})
vi.mock("@/lib/supabase", () => ({ supabaseAdmin: { rpc: answer, from: () => chain }, supabase: { rpc: answer, from: () => chain } }))
vi.mock("next/cache", () => ({
  unstable_cache: (fn: (...a: unknown[]) => unknown) => fn,
  revalidateTag: () => {},
  revalidatePath: () => {},
}))

const root = path.resolve(__dirname, "..")
function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = path.join(dir, name)
    if (statSync(p).isDirectory()) walk(p, out)
    else if (name === "route.ts") out.push(p)
  }
  return out
}
const routes = walk(path.join(root, "app", "api"))
  .filter((f) => readFileSync(f, "utf8").includes("parseCollections("))
  .map((f) => path.relative(root, f).split(path.sep).join("/"))
  .sort()

// The flowty_* tables keep a real "unknown" bucket; the routes they feed accept it.
const FLOWTY_FED = /\/analytics\/(loans|listings|pulse)\//

const call = async (rel: string, qs: string) => {
  const mod = await import(pathToFileURL(path.join(root, rel)).href)
  expect(typeof mod.GET, `${rel} exports GET`).toBe("function")
  const url = `https://t/${rel.replace(/^app\//, "").replace(/\/route\.ts$/, "")}?${qs}`
  return mod.GET({ url, nextUrl: new URL(url), headers: new Headers() } as any) as Promise<Response>
}

beforeEach(() => { calls.n = 0; calls.args = [] })

describe("analytics routes that take ?collections=", () => {
  it("the walk found them (a walk that inspects nothing proves nothing)", () => {
    expect(routes.length).toBeGreaterThanOrEqual(25)
  })

  it.each(routes)("%s refuses a key no collection has, before any read", async (rel) => {
    const res = await call(rel, "collections=topshoot")
    expect(res.status).toBe(400)
    const body = await res.json()
    expect(body.error).toBe("invalid_collection")
    expect(body.unknown).toEqual(["topshoot"])
    expect(Object.keys(body).sort()).toEqual(["code", "error", "retryable", "unknown"])
    expect(calls.n, "a refused request must not reach the database").toBe(0)
  })

  it.each(routes)("%s refuses the request when one key of several is unknown", async (rel) => {
    const res = await call(rel, "collections=topshot,nope")
    expect(res.status).toBe(400)
    expect((await res.json()).unknown).toEqual(["nope"])
    expect(calls.n).toBe(0)
  })

  it.each(routes)("CONTROL: %s does not refuse a registry key, or no key at all", async (rel) => {
    for (const qs of ["collections=topshot", "collections=allday,golazos", "collections=candy_mlb", ""]) {
      const res = await call(rel, qs).catch(() => ({ status: 500 }) as Response)
      expect(res.status, `${rel}?${qs}`).not.toBe(400)
    }
  })

  it.each(routes)("%s: the flowty 'unknown' bucket is accepted only where flowty tables feed the route", async (rel) => {
    const res = await call(rel, "collections=unknown").catch(() => ({ status: 500 }) as Response)
    if (FLOWTY_FED.test(rel)) expect(res.status, "a real bucket there, not a typo").not.toBe(400)
    else expect(res.status).toBe(400)
  })

  // The RPCs agree only on the short spelling (lib/analytics/window.ts), so the long
  // one must never reach them: it answered "no data" on most of these routes.
  it("no route hands the database the long spelling of a collection", async () => {
    let routesThatRead = 0
    for (const rel of routes) {
      calls.n = 0
      calls.args = []
      const res = await call(rel, "collections=nba_top_shot,nfl_all_day").catch(() => ({ status: 500 }) as Response)
      expect(res.status, rel).not.toBe(400)
      if (calls.n > 0) routesThatRead += 1
      for (const a of calls.args) {
        expect(a, rel).not.toContain("nba_top_shot")
        expect(a, rel).not.toContain("nfl_all_day")
      }
    }
    // Not vacuous: most routes pass the keys to an RPC, and the mock saw them do it.
    expect(routesThatRead).toBeGreaterThanOrEqual(15)
  })

  it("both arms of the 'unknown' rule are exercised", () => {
    expect(routes.filter((r) => FLOWTY_FED.test(r)).length).toBeGreaterThan(0)
    expect(routes.filter((r) => !FLOWTY_FED.test(r)).length).toBeGreaterThan(0)
  })
})

// The same class on `?window=`: parseWindow turns a value it does not know into "all",
// so a typo ("l31", "30d") answered all-time numbers under the caller's label, on the
// slowest read these routes have. Found by import, not by a list.
const windowRoutes = walk(path.join(root, "app", "api"))
  .filter((f) => /\bparseWindow\b[^\n]*from "@\/lib\/analytics\/window"/.test(readFileSync(f, "utf8")))
  .map((f) => path.relative(root, f).split(path.sep).join("/"))
  .sort()

describe("analytics routes that take ?window=", () => {
  it("the walk found them", () => {
    expect(windowRoutes.length).toBeGreaterThanOrEqual(8)
  })

  it.each(windowRoutes)("%s refuses a window that names none, before any read", async (rel) => {
    for (const w of ["l31", "30d", "constructor", "all%20time"]) {
      calls.n = 0
      const res = await call(rel, `window=${w}`)
      expect(res.status, w).toBe(400)
      const body = await res.json()
      expect(body.error).toBe("invalid_window")
      expect(body.allowed).toContain("l30")
      expect(calls.n, "a refused request must not reach the database").toBe(0)
    }
  })

  it.each(windowRoutes)("CONTROL: %s does not refuse a real window, a legacy bare year, or none", async (rel) => {
    for (const qs of ["window=l7", "window=L30", "window=ytd", "window=all", "window=2025", "window=", ""]) {
      const res = await call(rel, qs).catch(() => ({ status: 500 }) as Response)
      expect(res.status, `${rel}?${qs}`).not.toBe(400)
    }
  })
})

describe("refuseUnknownCollections", () => {
  it("echoes at most ten keys, each cut to 64 characters", async () => {
    const { refuseUnknownCollections } = await import("@/lib/analytics/refuse-unknown-collections")
    const many = Array.from({ length: 30 }, (_, i) => `k${i}` + "x".repeat(200))
    const res = refuseUnknownCollections(many)
    expect(res).not.toBeNull()
    const body = await res!.json()
    expect(body.unknown).toHaveLength(10)
    expect(body.unknown.every((k: string) => k.length === 64)).toBe(true)
    expect(res!.headers.get("cache-control")).toBe("no-store")
  })
  it("answers null for no keys and for known keys", async () => {
    const { refuseUnknownCollections } = await import("@/lib/analytics/refuse-unknown-collections")
    expect(refuseUnknownCollections(null)).toBeNull()
    expect(refuseUnknownCollections(["topshot", "nba_top_shot", "ufc", "candy_mlb"])).toBeNull()
    expect(refuseUnknownCollections(["unknown"])).not.toBeNull()
    expect(refuseUnknownCollections(["unknown"], { alsoKnown: ["unknown"] })).toBeNull()
  })
})
