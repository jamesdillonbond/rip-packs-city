import { describe, it, expect } from "vitest"
import { renderToString } from "react-dom/server"
import { createElement } from "react"
import { existsSync } from "node:fs"
import { join } from "node:path"
import { readDegraded, boardVerdict, discoverInsightsBoards } from "../scripts/lib/insights-degraded.mjs"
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

describe("boardVerdict", () => {
  it("a 200 with the notice is DEGRADED, and carries the cache state it was served from", () => {
    const v = boardVerdict({ status: 200, html: notice(false), cache: "HIT", age: "129" })
    expect(v).toMatchObject({ verdict: "DEGRADED", cache: "HIT", age: "129" })
  })

  it("a 200 with neither marker is ok", () => {
    expect(boardVerdict({ status: 200, html: "<main>rows</main>", cache: "HIT", age: "3" }).verdict).toBe("ok")
  })

  it("a page that did not answer 200 is NOT-200, never ok — an unread page proves nothing", () => {
    expect(boardVerdict({ status: 503, html: "", cache: null, age: null }).verdict).toBe("NOT-200")
    expect(boardVerdict({ status: 307, html: "", cache: null, age: null }).verdict).toBe("NOT-200")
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
})
