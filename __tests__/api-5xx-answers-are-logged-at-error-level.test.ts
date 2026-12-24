import { describe, it, expect } from "vitest"
import { readFileSync, readdirSync, statSync } from "node:fs"
import { join, relative } from "node:path"

// 2026-12-24: 114 failure branches in API routes logged with console.log and then
// answered 5xx. Vercel groups errors by level, so none of those failures reached
// an error group: the whole Analytics family (38 routes, 74 branches) timed out
// 21 times in one night with nothing to show for it, and the nightly pass closed
// its wallet-intel item on "no error group for two nights" while the route's own
// info-level line recorded three 25 s timeouts.
//
// Rule: in app/api/**/route.ts, a `console.log(` in the three lines before a
// response with `status: 5xx` is a failure logged where nothing reads it. Log it
// with console.error (or answer through lib/api-error.ts, which does). A walk
// over the tree, banned at zero. The suppression is the curated list: a line
// directly above the console.log that carries `info-level-5xx: <reason>`.

const ROOT = join(__dirname, "..")

function walk(dir: string, out: string[] = []): string[] {
  for (const e of readdirSync(dir)) {
    if (e === "node_modules" || e.startsWith(".")) continue
    const p = join(dir, e)
    if (statSync(p).isDirectory()) walk(p, out)
    else if (e === "route.ts" || e === "route.tsx") out.push(p)
  }
  return out
}

const STATUS_5XX = /status:\s*5\d\d/
const SUPPRESSED = /info-level-5xx:\s*\S+/

/** 1-based lines of a console.log that is the only log before a 5xx answer. */
export function infoLevel5xxLogs(src: string): number[] {
  const L = src.split("\n")
  const out = new Set<number>()
  for (let i = 0; i < L.length; i++) {
    if (!STATUS_5XX.test(L[i])) continue
    const lo = Math.max(0, i - 3)
    const window = L.slice(lo, i + 1)
    if (window.some((x) => x.includes("console.error("))) continue
    for (let j = lo; j <= i; j++) {
      if (!L[j].includes("console.log(")) continue
      if (j > 0 && SUPPRESSED.test(L[j - 1])) continue
      out.add(j + 1)
    }
  }
  return [...out]
}

export function suppressions(src: string): number {
  return src.split("\n").filter((l) => SUPPRESSED.test(l)).length
}

describe("a route that answers 5xx logs the failure at error level", () => {
  it("catches a planted info-level failure log, on one line and across lines", () => {
    expect(
      infoLevel5xxLogs(
        ['if (error) {', '  console.log("[x] rpc_error", error.message)', '  return NextResponse.json({ error: "x_failed" }, { status: 500 })', "}"].join("\n"),
      ),
    ).toEqual([2])
    expect(
      infoLevel5xxLogs(["console.log(", "  `[x] upstream failed ${name}`,", ")", "return new NextResponse(null, { status: 502 })"].join("\n")),
    ).toEqual([1])
  })

  it("accepts console.error, a 4xx answer, and a stated suppression", () => {
    expect(infoLevel5xxLogs(['console.error("[x] rpc_error", e.message)', "return NextResponse.json({}, { status: 500 })"].join("\n"))).toEqual([])
    expect(infoLevel5xxLogs(['console.log("[x] bad wallet")', "return NextResponse.json({}, { status: 400 })"].join("\n"))).toEqual([])
    expect(
      infoLevel5xxLogs(
        ["// info-level-5xx: an upstream image host failed", 'console.log("[x] upstream failed")', "return new NextResponse(null, { status: 502 })"].join("\n"),
      ),
    ).toEqual([])
    // a bare marker with no reason does not suppress
    expect(
      infoLevel5xxLogs(["// info-level-5xx:", 'console.log("[x] upstream failed")', "return new NextResponse(null, { status: 502 })"].join("\n")),
    ).toEqual([2])
  })

  it("finds none under app/api, inspected the routes, and the suppressions are the three image-proxy lines", () => {
    const files = walk(join(ROOT, "app", "api"))
    const bad: string[] = []
    let answers5xx = 0
    let suppressed = 0
    const suppressedIn = new Set<string>()
    for (const f of files) {
      const src = readFileSync(f, "utf8")
      answers5xx += src.split("\n").filter((l) => STATUS_5XX.test(l)).length
      const n = suppressions(src)
      if (n) {
        suppressed += n
        suppressedIn.add(relative(ROOT, f).split("\\").join("/"))
      }
      for (const line of infoLevel5xxLogs(src)) bad.push(`${relative(ROOT, f)}:${line}`)
    }
    // not vacuous: the walk reached the routes and their 5xx answers
    expect(files.length).toBeGreaterThan(300)
    expect(answers5xx).toBeGreaterThan(300)
    expect(bad, "use console.error (or apiErrorResponse) for a failure that is answered 5xx").toEqual([])
    // the curated list: widen it deliberately, with a reason on the line
    expect([...suppressedIn].sort()).toEqual(["app/api/moment-thumbnail/route.ts", "app/api/public/avatar-media/route.ts"])
    expect(suppressed).toBe(3)
  })
})
