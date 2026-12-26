import { describe, it, expect, beforeEach, afterEach, vi } from "vitest"
import { readFileSync } from "node:fs"
import { join } from "node:path"

// The Candy league / brand board (lib/candy/properties.ts) is kept for an hour
// since 2026-12-25. Before that every caller asked the database, and a slow
// read after a deploy took the "League or brand" bar off a visitor's Market tab
// (three times in nine hours on 12-25).
//
// What must stay true:
//   - a kept answer is served with NO database read;
//   - a refresh that fails behind a request costs the visitor nothing: the kept
//     answer is still the answer;
//   - past BOARD_MAX_AGE_MS the kept answer is not served. The request waits for
//     a fresh read, and if that fails the caller is told the read failed. It is
//     NEVER handed the old board in the failure's place (no page that shows the
//     board shows when it was read);
//   - a failed read, and an answer of the wrong shape, are never kept;
//   - the board is not kept for a shorter time than either page that reads it
//     re-renders, so no page renders more often because of this.
//
// The fake below does what `unstable_cache` does, read from its source (next 16,
// unstable-cache.js). With something kept and past its time there are TWO
// behaviours, and this board is read in both:
//   - in a route handler (/api/candy-properties) it hands the kept value back at
//     once and runs the read again behind the request;
//   - in a page render whose result is itself cached (/leagues, the Candy
//     overview: `willConsumerServerCache`) it WAITS for that read, hands back the
//     fresh value if it worked and the kept one if it failed (`h.foreground`).

const h = vi.hoisted(() => ({
  store: new Map<string, unknown>(),
  pastItsTime: false,
  // true: a cached page render. The refresh is awaited; a failed one hands back the kept value.
  foreground: false,
  behind: [] as Promise<unknown>[],
  rpc: vi.fn(),
}))

vi.mock("next/cache", () => ({
  unstable_cache:
    (fn: (...a: unknown[]) => Promise<unknown>, keyParts: string[]) =>
    async (...args: unknown[]) => {
      const k = `${fn.toString()}-${keyParts.join(",")}-${JSON.stringify(args)}`
      if (!h.store.has(k)) {
        const v = await fn(...args)
        h.store.set(k, v)
        return v
      }
      const keptValue = h.store.get(k)
      if (h.pastItsTime && h.foreground) {
        return await fn(...args).then(
          (v) => {
            h.store.set(k, v)
            return v
          },
          () => keptValue
        )
      }
      if (h.pastItsTime) {
        h.behind.push(
          fn(...args).then(
            (v) => {
              h.store.set(k, v)
            },
            () => {}
          )
        )
      }
      return keptValue
    },
}))

vi.mock("@/lib/supabase", () => ({ supabaseAdmin: { rpc: (...a: unknown[]) => h.rpc(...a) } }))

const boardOf = (name: string) => ({
  computed_at: "2026-12-25T20:00:00Z",
  properties: [{ slug: "mlb", name, heading: "leagues", category: "sports", listed_editions: 4 }],
  set_property: {},
  unplaced_collections: 0,
})

const T0 = Date.parse("2026-12-26T04:00:00Z")

async function load() {
  vi.resetModules()
  return await import("@/lib/candy/properties")
}

let errors: ReturnType<typeof vi.spyOn>

beforeEach(() => {
  h.store.clear()
  h.pastItsTime = false
  h.foreground = false
  h.behind = []
  h.rpc.mockReset()
  vi.useFakeTimers({ toFake: ["Date"] })
  vi.setSystemTime(T0)
  errors = vi.spyOn(console, "error").mockImplementation(() => {})
  vi.spyOn(console, "warn").mockImplementation(() => {})
})

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe("the Candy league / brand board is kept", () => {
  it("the first request reads the database once; the next one is served the kept answer with no read", async () => {
    h.rpc.mockResolvedValue({ data: boardOf("MLB"), error: null })
    const m = await load()

    const first = await m.readCandyPropertyBoard()
    expect(first.ok && first.board.properties[0].name).toBe("MLB")
    expect(h.rpc).toHaveBeenCalledTimes(1)
    expect(h.rpc).toHaveBeenCalledWith("get_candy_property_board")

    vi.setSystemTime(T0 + 20 * 60_000)
    const second = await m.readCandyPropertyBoard()
    expect(second.ok && second.board.properties[0].name).toBe("MLB")
    expect(h.rpc).toHaveBeenCalledTimes(1)
  })

  it("a refresh that fails behind the request leaves the visitor with the kept board, not a failure", async () => {
    h.rpc.mockResolvedValueOnce({ data: boardOf("MLB"), error: null })
    const m = await load()
    await m.readCandyPropertyBoard()

    // 70 minutes on: past the hour, so a refresh starts behind the request. It times out.
    vi.setSystemTime(T0 + 70 * 60_000)
    h.pastItsTime = true
    h.rpc.mockResolvedValue({ data: null, error: { message: "canceling statement due to statement timeout" } })
    const res = await m.readCandyPropertyBoard()
    await Promise.all(h.behind)

    expect(res.ok && res.board.properties[0].name).toBe("MLB")
    expect(h.rpc).toHaveBeenCalledTimes(2)
    // ...and the failed refresh did not replace what is kept.
    h.pastItsTime = false
    const again = await m.readCandyPropertyBoard()
    expect(again.ok && again.board.properties[0].name).toBe("MLB")
  })

  it("a refresh that works replaces the kept board", async () => {
    h.rpc.mockResolvedValueOnce({ data: boardOf("MLB"), error: null })
    const m = await load()
    await m.readCandyPropertyBoard()

    vi.setSystemTime(T0 + 70 * 60_000)
    h.pastItsTime = true
    h.rpc.mockResolvedValue({ data: boardOf("Major League Baseball"), error: null })
    await m.readCandyPropertyBoard()
    await Promise.all(h.behind)

    h.pastItsTime = false
    const next = await m.readCandyPropertyBoard()
    expect(next.ok && next.board.properties[0].name).toBe("Major League Baseball")
  })

  it("past its last day the kept board is not served: a failed fresh read is a failed read, never the old board", async () => {
    h.rpc.mockResolvedValueOnce({ data: boardOf("MLB"), error: null })
    const m = await load()
    await m.readCandyPropertyBoard()

    vi.setSystemTime(T0 + m.BOARD_MAX_AGE_MS + 60_000)
    h.pastItsTime = true
    h.rpc.mockResolvedValue({ data: null, error: { message: "canceling statement due to statement timeout" } })
    const res = await m.readCandyPropertyBoard()
    await Promise.all(h.behind)

    expect(res).toEqual({ ok: false, board: null })
  })

  it("one millisecond inside its last day the kept board is still the answer", async () => {
    h.rpc.mockResolvedValueOnce({ data: boardOf("MLB"), error: null })
    const m = await load()
    await m.readCandyPropertyBoard()

    vi.setSystemTime(T0 + m.BOARD_MAX_AGE_MS - 1)
    h.pastItsTime = true
    h.rpc.mockResolvedValue({ data: null, error: { message: "boom" } })
    const res = await m.readCandyPropertyBoard()
    await Promise.all(h.behind)
    expect(res.ok && res.board.properties[0].name).toBe("MLB")
  })

  it("past its last day a fresh read that works is the answer, and it is one read, not two", async () => {
    h.rpc.mockResolvedValueOnce({ data: boardOf("MLB"), error: null })
    const m = await load()
    await m.readCandyPropertyBoard()

    vi.setSystemTime(T0 + m.BOARD_MAX_AGE_MS + 60_000)
    h.pastItsTime = true
    h.rpc.mockResolvedValue({ data: boardOf("Major League Baseball"), error: null })
    const res = await m.readCandyPropertyBoard()
    await Promise.all(h.behind)

    expect(res.ok && res.board.properties[0].name).toBe("Major League Baseball")
    expect(h.rpc).toHaveBeenCalledTimes(2)
  })

  describe("in a cached page render, where the refresh is waited for", () => {
    it("a refresh that fails hands the page the kept board", async () => {
      h.rpc.mockResolvedValueOnce({ data: boardOf("MLB"), error: null })
      const m = await load()
      await m.readCandyPropertyBoard()

      vi.setSystemTime(T0 + 70 * 60_000)
      h.pastItsTime = true
      h.foreground = true
      h.rpc.mockResolvedValue({ data: null, error: { message: "canceling statement due to statement timeout" } })
      const res = await m.readCandyPropertyBoard()

      expect(res.ok && res.board.properties[0].name).toBe("MLB")
      expect(h.rpc).toHaveBeenCalledTimes(2)
    })

    it("a refresh that works hands the page the fresh board, with one read", async () => {
      h.rpc.mockResolvedValueOnce({ data: boardOf("MLB"), error: null })
      const m = await load()
      await m.readCandyPropertyBoard()

      vi.setSystemTime(T0 + 70 * 60_000)
      h.pastItsTime = true
      h.foreground = true
      h.rpc.mockResolvedValue({ data: boardOf("Major League Baseball"), error: null })
      const res = await m.readCandyPropertyBoard()

      expect(res.ok && res.board.properties[0].name).toBe("Major League Baseball")
      expect(h.rpc).toHaveBeenCalledTimes(2)
    })

    it("past its last day a failed refresh is a failed read: the page is not handed the old board", async () => {
      h.rpc.mockResolvedValueOnce({ data: boardOf("MLB"), error: null })
      const m = await load()
      await m.readCandyPropertyBoard()

      vi.setSystemTime(T0 + m.BOARD_MAX_AGE_MS + 60_000)
      h.pastItsTime = true
      h.foreground = true
      h.rpc.mockResolvedValue({ data: null, error: { message: "canceling statement due to statement timeout" } })
      expect(await m.readCandyPropertyBoard()).toEqual({ ok: false, board: null })
    })
  })

  it("a failed read is not kept: the next request reads again", async () => {
    h.rpc.mockResolvedValueOnce({ data: null, error: { message: "canceling statement due to statement timeout" } })
    const m = await load()
    expect(await m.readCandyPropertyBoard()).toEqual({ ok: false, board: null })
    expect(h.store.size).toBe(0)

    h.rpc.mockResolvedValue({ data: boardOf("MLB"), error: null })
    const res = await m.readCandyPropertyBoard()
    expect(res.ok && res.board.properties[0].name).toBe("MLB")
    expect(h.rpc).toHaveBeenCalledTimes(2)
  })

  it("an answer of the wrong shape is a failed read and is not kept", async () => {
    h.rpc.mockResolvedValue({ data: { properties: "not a list" }, error: null })
    const m = await load()
    expect(await m.readCandyPropertyBoard()).toEqual({ ok: false, board: null })
    expect(h.store.size).toBe(0)
  })

  it("a kept copy that is not a board is a failed read, not an empty board", async () => {
    h.rpc.mockResolvedValue({ data: boardOf("MLB"), error: null })
    const m = await load()
    await m.readCandyPropertyBoard()
    for (const k of [...h.store.keys()]) h.store.set(k, { readAt: Date.now() })
    expect(await m.readCandyPropertyBoard()).toEqual({ ok: false, board: null })
  })

  it("a failed read says why in the log", async () => {
    h.rpc.mockResolvedValue({ data: null, error: { message: "canceling statement due to statement timeout" } })
    const m = await load()
    await m.readCandyPropertyBoard()
    const lines = errors.mock.calls.map((c: unknown[]) => String(c[0]))
    expect(lines.some((l: string) => l.includes("[candy/property-board]") && l.includes("canceling statement due to statement timeout"))).toBe(true)
  })

  it("a caller that hands in its own client reads through it every time and keeps nothing", async () => {
    const m = await load()
    const own = { rpc: vi.fn().mockResolvedValue({ data: boardOf("MLB"), error: null }) }
    await m.readCandyPropertyBoard(own)
    await m.readCandyPropertyBoard(own)
    expect(own.rpc).toHaveBeenCalledTimes(2)
    expect(h.rpc).not.toHaveBeenCalled()
    expect(h.store.size).toBe(0)
  })

  it("the board is kept at least as long as each page that reads it, so no page renders more often for it", async () => {
    const m = await load()
    // `unstable_cache` lowers a prerendered page's revalidate to its own when that is smaller.
    const pages = ["app/leagues/page.tsx", "app/(collections)/[collection]/overview/layout.tsx"]
    for (const file of pages) {
      const found = /^export const revalidate = (\d+)\s*$/m.exec(readFileSync(join(process.cwd(), file), "utf8"))
      expect(found, `${file} states its revalidate as a plain number`).not.toBeNull()
      expect(m.BOARD_KEEP_SECONDS, `kept no shorter than ${file}`).toBeGreaterThanOrEqual(Number(found![1]))
    }
    expect(m.BOARD_MAX_AGE_MS).toBeGreaterThan(m.BOARD_KEEP_SECONDS * 1000)
  })
})
