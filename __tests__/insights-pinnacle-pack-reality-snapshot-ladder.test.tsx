import { describe, it, expect, vi, beforeEach } from "vitest"
import { renderToStaticMarkup } from "react-dom/server"
import { readFileSync } from "node:fs"
import { join } from "node:path"

// 2026-12-21: /insights/pinnacle-pack-reality read get_pinnacle_pack_reality live under a 25 s budget,
// and board-census named it on two consecutive production deploys (3:49 and 3:54 PM PT, "1 of 1
// section could not be loaded", age=0s) while the function measured 1.9 s that hour. A build
// prerender that loses the race bakes the notice in for the page's whole hour (#33). The board is
// now on the snapshot ladder. These pin: the builder never reports a failed read as an empty board;
// the page serves a last-good snapshot when the live read fails; and the notice appears only when
// there is neither.

const db = vi.hoisted(() => ({
  rpc: { data: null as unknown, error: null as unknown },
  snapshot: null as null | { payload: Record<string, unknown>; refreshed_at: string },
}))

vi.mock("@/lib/supabase", () => {
  const admin = {
    rpc: async () => db.rpc,
    from: (table: string) => {
      if (table !== "public_board_snapshots") throw new Error(`unexpected table ${table}`)
      return {
        select: () => ({
          eq: () => ({ maybeSingle: async () => ({ data: db.snapshot, error: null }) }),
        }),
      }
    },
  }
  return { supabaseAdmin: admin, supabase: admin }
})

import { fetchPinnaclePackRealityDefault } from "@/lib/insights/pinnacle-pack-reality-default"
import { WARM_BOARDS } from "@/lib/insights/board-cache"
import Page from "@/app/insights/pinnacle-pack-reality/page"

const drop = {
  drop_name: "Star Wars Halloween Vol.1", price_usd: 49.95, dist_ids: ["8891"], packs_opened: 414,
  first_open_at: "2026-10-09T16:00:50Z", last_open_at: "2026-10-09T16:40:11Z",
  n_at_open: 414, n_at_open_rebuilt: 0, avg_value_at_open: 59.67, n_today: 414, avg_value_today: 39.83,
  median_value_today: 21, best_pull_today: 202.5, pct_today_at_or_above_price: 11.1,
}
const NOTICE = "could not be loaded"

beforeEach(() => {
  db.rpc = { data: null, error: null }
  db.snapshot = null
})

describe("fetchPinnaclePackRealityDefault", () => {
  it("a good read is ok, carries its drops, and is stamped", async () => {
    db.rpc = { data: { since: "2026-09-01", min_opens: 25, drops: [drop] }, error: null }
    const r = await fetchPinnaclePackRealityDefault()
    expect(r.ok).toBe(true)
    expect(r.rowCount).toBe(1)
    expect(r.payload.drops).toHaveLength(1)
    expect(r.payload.fetchedAt).toMatch(/^\d{4}-\d\d-\d\dT/)
  })

  it("a genuinely empty read is ok with zero drops — a different answer from a failed one", async () => {
    db.rpc = { data: { since: "2026-09-01", min_opens: 25, drops: [] }, error: null }
    const r = await fetchPinnaclePackRealityDefault()
    expect(r).toMatchObject({ ok: true, rowCount: 0 })
    expect(r.payload.drops).toEqual([])
  })

  it("a failed read is not ok, has null drops, no row count and no stamp — never cached as an empty board", async () => {
    db.rpc = { data: null, error: { message: "canceling statement due to statement timeout" } }
    const r = await fetchPinnaclePackRealityDefault()
    expect(r.ok).toBe(false)
    expect(r.rowCount).toBeNull()
    expect(r.payload.drops).toBeNull()
    expect(r.payload.fetchedAt).toBeNull()
    expect(r.error).toContain("statement timeout")
  })

  it("a body that is not the function's shape is a failure, not 'no drops'", async () => {
    db.rpc = { data: { since: "2026-09-01" }, error: null }
    const r = await fetchPinnaclePackRealityDefault()
    expect(r.ok).toBe(false)
    expect(r.payload.drops).toBeNull()
  })
})

describe("the page on the ladder", () => {
  it("serves the last-good snapshot when the live read fails — rows, and no degraded notice", async () => {
    db.rpc = { data: null, error: { message: "down" } }
    db.snapshot = {
      payload: { since: "2026-09-01", min_opens: 25, drops: [drop], fetchedAt: "2026-12-21T22:00:00Z" },
      // Older than the 10-minute freshness window, so the page must try live first and fall back.
      refreshed_at: new Date(Date.now() - 40 * 60_000).toISOString(),
    }
    const html = renderToStaticMarkup(await Page())
    expect(html).toContain("Star Wars Halloween Vol.1")
    expect(html).not.toContain(NOTICE)
    // The stale leg has no notice, so the snapshot's own age is the only tell: it must be stamped.
    expect(html).toContain("Updated")
  })

  it("a failed read carries no freshness stamp", async () => {
    db.rpc = { data: null, error: { message: "down" } }
    const html = renderToStaticMarkup(await Page())
    expect(html).not.toContain("Updated")
  })

  it("shows the notice, and never 'no drop', when there is neither a live read nor a snapshot", async () => {
    db.rpc = { data: null, error: { message: "down" } }
    const html = renderToStaticMarkup(await Page())
    expect(html).toContain(NOTICE)
    expect(html).not.toContain("No drop has")
  })

  it("a genuinely empty live read says so, with no notice", async () => {
    db.rpc = { data: { since: "2026-09-01", min_opens: 25, drops: [] }, error: null }
    const html = renderToStaticMarkup(await Page())
    expect(html).toContain("No drop has 25+ observed opens")
    expect(html).not.toContain(NOTICE)
  })
})

describe("the wiring", () => {
  const src = (...p: string[]) => readFileSync(join(process.cwd(), ...p), "utf8")

  it("the cron warms the board every tick with the page's builder", () => {
    const entry = WARM_BOARDS.find((b) => b.key === "pinnacle-pack-reality")
    expect(entry, "pinnacle-pack-reality must be in WARM_BOARDS").toBeTruthy()
    expect(entry?.warmEveryMs).toBeUndefined()
    const cron = src("app", "api", "cron", "refresh-insights-cache", "route.ts")
    expect(cron).toMatch(/"pinnacle-pack-reality":\s*\(\)\s*=>\s*fetchPinnaclePackRealityDefault\(\)/)
  })

  it("the page reads through the ladder, not the direct unladdered read", () => {
    const page = src("app", "insights", "pinnacle-pack-reality", "page.tsx")
    expect(page).toMatch(/readBoardOrLive\(\s*"pinnacle-pack-reality",\s*\(\) => fetchPinnaclePackRealityDefault\(\),\s*PINNACLE_PACK_REALITY_READ_BUDGET_MS,/)
    expect(page).not.toContain("fetchBoardForPage")
  })

  it("3 s snapshot + the live budget + 3 s snapshot fit one 60 s prerender, under service_role's 30 s", () => {
    const page = src("app", "insights", "pinnacle-pack-reality", "page.tsx")
    const m = /const PINNACLE_PACK_REALITY_READ_BUDGET_MS = ([\d_]+)/.exec(page)
    expect(m).toBeTruthy()
    const ms = Number(m![1].replace(/_/g, ""))
    expect(ms).toBeLessThan(30_000)
    expect(3_000 + ms + 3_000).toBeLessThan(60_000)
  })
})
