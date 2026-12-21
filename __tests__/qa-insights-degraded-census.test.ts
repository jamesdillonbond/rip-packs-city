import { describe, it, expect } from "vitest"
import { renderToString } from "react-dom/server"
import { createElement } from "react"
import { existsSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { readDegraded, boardVerdict, isBoardPage, discoverInsightsBoards, permanentlyRedirectedBoards } from "../scripts/lib/insights-degraded.mjs"
import DegradedDataNotice from "@/components/insights/DegradedDataNotice"
import { boardStatus, summarizeDegraded } from "@/lib/insights/board-status"

// scripts/qa/insights-degraded-census.mjs reads the SERVED HTML of every /insights board for the
// degraded notice. A board whose read failed during a deploy's build prerender serves that notice
// at HTTP 200 until its next regeneration, and no runtime log records a build-time render — two
// boards were found that way by hand on 2026-12-04. These pin the parser against the REAL
// component's markup, so a change to DegradedDataNotice cannot quietly blind the census.

const notice = (ok: boolean) =>
  renderToString(createElement(DegradedDataNotice, { summary: summarizeDegraded([boardStatus("Parallel premiums", ok)]) }))

describe("readDegraded", () => {
  it("finds the notice the real component renders for a failed board, and its headline", () => {
    const html = `<html><body>${notice(false)}<main>rows</main></body></html>`
    const d = readDegraded(html)
    expect(d.notice).toBeTruthy()
    expect(d.notice).toContain("Parallel premiums")
    expect(d.notice).toContain("could not be loaded")
  })

  it("a healthy board renders no notice element, even though the page still names the class in CSS", () => {
    const healthy = notice(true)
    // The stylesheet that ships with the component names the class on every page.
    const html = `<html><head><style>.rpc-ins-degraded{border:1px solid}</style></head><body>${healthy}<main>rows</main></body></html>`
    expect(readDegraded(html)).toEqual({ notice: null, failedCopy: null })
  })

  it("finds a board client's own failed-read sentence when there is no notice", () => {
    const html = `<main><div>Couldn&#x27;t load these filters just now — this says nothing about which parallels match.</div></main>`
    const d = readDegraded(html)
    expect(d.notice).toBeNull()
    expect(d.failedCopy).toContain("Couldn't load these filters just now")
  })
})

const page = (board: string, body: string) =>
  `<html><head><link rel="canonical" href="https://www.rippackscity.com/insights/${board}"/></head><body>${body}</body></html>`

describe("boardVerdict", () => {
  it("a 200 with the notice is DEGRADED, and carries the cache state it was served from", () => {
    const v = boardVerdict({ board: "parallel-premiums", status: 200, html: page("parallel-premiums", notice(false)), cache: "HIT", age: "129" })
    expect(v).toMatchObject({ verdict: "DEGRADED", cache: "HIT", age: "129" })
  })

  it("a 200 that is this board's own page with neither marker is ok", () => {
    expect(boardVerdict({ board: "squeeze", status: 200, html: page("squeeze", "<main>rows</main>"), cache: "HIT", age: "3" }).verdict).toBe("ok")
  })

  it("a 200 that is NOT this board's page is UNREADABLE, never ok — a challenge page has no notice in it either", () => {
    const challenge = "<html><head><title>Vercel Security Checkpoint</title></head><body>Verifying your browser</body></html>"
    expect(boardVerdict({ board: "squeeze", status: 200, html: challenge, cache: null, age: null }).verdict).toBe("UNREADABLE")
    // Another board's page served at this path is not this board either.
    expect(boardVerdict({ board: "squeeze", status: 200, html: page("deals", "<main>rows</main>"), cache: null, age: null }).verdict).toBe("UNREADABLE")
  })

  it("a page that did not answer 200 is NOT-200, never ok — an unread page proves nothing", () => {
    expect(boardVerdict({ board: "squeeze", status: 503, html: "", cache: null, age: null }).verdict).toBe("NOT-200")
    expect(boardVerdict({ board: "squeeze", status: 307, html: "", cache: null, age: null }).verdict).toBe("NOT-200")
  })
})

describe("isBoardPage", () => {
  it("matches the board's self-canonical, with or without a trailing slash, and nothing else", () => {
    expect(isBoardPage(page("pack-reality", ""), "pack-reality")).toBe(true)
    expect(isBoardPage('<link rel="canonical" href="https://www.rippackscity.com/insights/pack-reality/"/>', "pack-reality")).toBe(true)
    expect(isBoardPage(page("pinnacle-pack-reality", ""), "pack-reality")).toBe(false)
    expect(isBoardPage("<html></html>", "pack-reality")).toBe(false)
  })
})

describe("discoverInsightsBoards", () => {
  it("is the tree: every directory under app/insights with a page.tsx, and nothing dynamic", () => {
    const boards = discoverInsightsBoards(process.cwd())
    expect(boards.length).toBeGreaterThan(30)
    for (const b of boards) {
      expect(existsSync(join(process.cwd(), "app", "insights", b, "page.tsx")), b).toBe(true)
      expect(b.startsWith("[")).toBe(false)
    }
    expect(boards).toContain("parallel-premiums")
    expect(boards).toContain("autographs")
  })
  it("leaves out a board next.config.ts permanently redirects (retired), and only that kind", () => {
    const cfg = `[
      { source: "/insights/old-board", has: [{ type: "query", key: "c", value: "x" }], destination: "/a", permanent: true },
      { source: "/insights/old-board", destination: "/b", permanent: true },
      { source: "/insights/conditional", has: [{ type: "query", key: "c", value: "x" }], destination: "/c", permanent: true },
      { source: "/insights/temporary", destination: "/d", permanent: false },
    ]`
    expect([...permanentlyRedirectedBoards(cfg)]).toEqual(["old-board"])
    // live: the 12-21 retirement of the Pack Sniper board
    const boards = discoverInsightsBoards(process.cwd())
    const live = permanentlyRedirectedBoards(readFileSync(join(process.cwd(), "next.config.ts"), "utf8"))
    for (const b of live) expect(boards).not.toContain(b)
    expect(live.has("pack-sniper")).toBe(true)
  })
})

describe("the wiring: Smoke Tests runs the census after every production deploy", () => {
  const wf = readFileSync(join(process.cwd(), ".github", "workflows", "smoke-tests.yml"), "utf8")
  const job = wf.slice(wf.indexOf("\n  board-census:"))

  it("there is a board-census job, gated like the smoke job, that runs the script", () => {
    expect(wf.indexOf("\n  board-census:")).toBeGreaterThan(-1)
    expect(job).toMatch(/github\.event\.deployment_status\.state == 'success'/)
    expect(job).toContain("node scripts/qa/insights-degraded-census.mjs")
  })

  it("exit 2 (could not read the boards) is a warning, and any other non-zero exit fails the job", () => {
    expect(job).toMatch(/if \[ "\$code" = "2" \]; then\s+echo "::warning::[^"]+"\s+exit 0/)
    expect(job).toMatch(/if \[ "\$code" != "0" \]; then\s+echo "::error::[^"]+"\s+exit 1/)
  })

  it("a run that printed no count line fails: silence is not a pass", () => {
    expect(job).toMatch(/if ! grep -q '\^insights-degraded-census — \[0-9\]\[0-9\]\* boards asked' census\.log; then\s+echo "::error::[^"]+"\s+exit 1/)
    // …and the script really does print that line, in that shape.
    const script = readFileSync(join(process.cwd(), "scripts", "qa", "insights-degraded-census.mjs"), "utf8")
    expect(script).toContain("`insights-degraded-census — ${results.length} boards asked, ")
  })
})
