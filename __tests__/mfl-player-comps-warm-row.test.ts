import { describe, expect, it, vi } from "vitest"

// The MFL price ladders are stored by the warm job as one more hourly row (2026-12-26). This file holds
// the wiring between the three places that must agree: the warm list, the job's builder map and the key
// the reader asks for. A row the job never writes, or writes under another key, is a reader that always
// falls through to the database: nothing fails, and the saving is silently zero.

vi.mock("@/lib/supabase", () => ({ supabaseAdmin: {}, supabase: {} }))

import { readFileSync } from "node:fs"
import { join } from "node:path"
import { BOARD_CACHE_FRESH_MS, WARM_BOARDS, freshMsFor } from "@/lib/insights/board-cache"
import { PLAYER_COMPS_BOARD_KEY, PLAYER_COMPS_STALE_CEILING_MS } from "@/lib/flow-items/player-comps-store"

const src = (p: string) => readFileSync(join(process.cwd(), p), "utf8")

describe("the stored MFL price ladders are warmed under the key the reader asks for", () => {
  const entry = WARM_BOARDS.find((b) => b.key === PLAYER_COMPS_BOARD_KEY)

  it("is on the warm list, hourly", () => {
    expect(entry).toBeDefined()
    expect(entry?.warmEveryMs).toBe(60 * 60 * 1000)
  })

  it("stays fresh for the whole hour between warms, and longer than the plain 20-minute window", () => {
    expect(freshMsFor(PLAYER_COMPS_BOARD_KEY)).toBeGreaterThan(entry?.warmEveryMs ?? Infinity)
    expect(freshMsFor(PLAYER_COMPS_BOARD_KEY)).toBeGreaterThan(BOARD_CACHE_FRESH_MS)
  })

  it("the fallback ceiling is longer than the fresh window (else the fallback could never apply) and bounded", () => {
    expect(PLAYER_COMPS_STALE_CEILING_MS).toBeGreaterThan(freshMsFor(PLAYER_COMPS_BOARD_KEY))
    expect(PLAYER_COMPS_STALE_CEILING_MS).toBeLessThanOrEqual(24 * 60 * 60_000)
  })

  it("the warm job builds that key with the ladder builder", () => {
    const route = src("app/api/cron/refresh-insights-cache/route.ts")
    // 2026-12-27: called with the job's longer wait (pinned in __tests__/mfl-ladders-job-wait.test.ts).
    expect(route).toMatch(/"mfl-player-comps":\s*\(\)\s*=>\s*fetchMflPlayerCompsDefault\(/)
    expect(route).toMatch(/import \{ fetchMflPlayerCompsDefault \} from "@\/lib\/flow-items\/player-comps-default"/)
  })

  it("the builder and the price board read the DATABASE; only the page reader takes the stored copy", () => {
    const builder = src("lib/flow-items/player-comps-default.ts")
    expect(builder).toContain("readPlayerCompsLiveDetailed(")
    expect(builder).not.toMatch(/\breadPlayerComps\(/)
    const board = src("lib/insights/mfl-player-prices.ts")
    // The database reader, whatever wait it is given (2026-12-27: the job's wait is passed down as a third argument).
    expect(board).toMatch(/\breadPlayerCompsLive\(PRICE_DAYS[,)]/)
    expect(board).not.toMatch(/\breadPlayerComps\(/)
  })
})
