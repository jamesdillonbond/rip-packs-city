import { describe, it, expect, beforeEach, vi } from "vitest"

// 2026-12-13: /api/public/insights/gacha — the public vaulted-card gacha board (Courtyard first).
// Pins: an unknown platform is REFUSED (never answered with Courtyard's machines — the substitution face); a failed or
// thrown read maps to the shared 5xx envelope (never an empty board); the machine arm 404s a machine that does not exist
// and 5xxs a failed read; the category filter is cleaned; every answer names the platform figures as the platform's.

type Res = { data: unknown; error: unknown }
const state: {
  board: Res
  machine: Res
  throwErr: Error | null
  lastBoard: { category?: string | null; limit?: number } | null
  lastMachine: unknown
} = { board: { data: [], error: null }, machine: { data: null, error: null }, throwErr: null, lastBoard: null, lastMachine: null }

vi.mock("@/lib/supabase", () => ({ supabaseAdmin: {}, supabase: {} }))
vi.mock("@/lib/insights/gacha-board", async (orig) => {
  const actual = await orig<typeof import("@/lib/insights/gacha-board")>()
  return {
    ...actual,
    fetchGachaBoard: async (_db: unknown, opts: unknown) => {
      state.lastBoard = opts as typeof state.lastBoard
      if (state.throwErr) throw state.throwErr
      return state.board
    },
    fetchGachaMachine: async (_db: unknown, platform: string, id: string) => {
      state.lastMachine = { platform, id }
      if (state.throwErr) throw state.throwErr
      return state.machine
    },
  }
})

import { GET } from "@/app/api/public/insights/gacha/route"

const req = (u: string) => ({ url: u, nextUrl: new URL(u) }) as unknown as Parameters<typeof GET>[0]
const base = "https://t/api/public/insights/gacha"
const row = { platform: "courtyard", machine_id: "pkmn-dragon-1000", title: "Dragon Pack", price_usd: 1000, stated_ev_usd: 960, sellback_return_pct: 0.8122 }

beforeEach(() => {
  state.board = { data: [], error: null }
  state.machine = { data: null, error: null }
  state.throwErr = null
  state.lastBoard = null
  state.lastMachine = null
})

describe("GET /api/public/insights/gacha — board", () => {
  it("returns the rows with the platform-figures note and a cache header", async () => {
    state.board = { data: [row], error: null }
    const res = await GET(req(base))
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.rows).toHaveLength(1)
    expect(body.meta.platform).toBe("courtyard")
    expect(body.meta.note).toMatch(/platform's own figures/)
    expect(body.meta.note).toMatch(/No RPC FMV/)
    expect(res.headers.get("Cache-Control")).toMatch(/s-maxage=600/)
  })

  it("refuses an unknown platform instead of answering with Courtyard's machines", async () => {
    state.board = { data: [row], error: null }
    const res = await GET(req(`${base}?platform=collector_crypt`))
    expect(res.status).toBe(400)
    const body = await res.json()
    expect(body.rows).toBeUndefined()
    expect(JSON.stringify(body)).not.toMatch(/Dragon Pack/)
    expect(state.lastBoard).toBeNull()
  })

  it("cleans the category filter and clamps the limit", async () => {
    await GET(req(`${base}?category=PKMN%25';--&limit=99999`))
    expect(state.lastBoard?.category).toBe("pkmn")
    expect(state.lastBoard?.limit).toBe(500)
  })

  it("maps a failed read to a 5xx, never an empty board", async () => {
    state.board = { data: null, error: { message: "timeout" } }
    const res = await GET(req(base))
    expect(res.status).toBeGreaterThanOrEqual(500)
    const body = await res.json()
    expect(body.rows).toBeUndefined()
  })

  it("maps a thrown read to a 5xx", async () => {
    state.throwErr = new Error("boom")
    const res = await GET(req(base))
    expect(res.status).toBeGreaterThanOrEqual(500)
  })
})

describe("GET /api/public/insights/gacha — machine arm", () => {
  it("answers one machine with its detail", async () => {
    state.machine = { data: { row, bands: [{ min: 527.5, max: 765, pct: 50 }], cards: [], gone: [] }, error: null }
    const res = await GET(req(`${base}?machine=PKMN-Dragon-1000`))
    expect(res.status).toBe(200)
    expect(state.lastMachine).toEqual({ platform: "courtyard", id: "pkmn-dragon-1000" })
    const body = await res.json()
    expect(body.machine.row.title).toBe("Dragon Pack")
  })

  it("404s a machine that does not exist", async () => {
    const res = await GET(req(`${base}?machine=nope`))
    expect(res.status).toBe(404)
  })

  it("5xxs a failed machine read instead of reporting the machine missing", async () => {
    state.machine = { data: null, error: { message: "timeout" } }
    const res = await GET(req(`${base}?machine=pkmn-dragon-1000`))
    expect(res.status).toBeGreaterThanOrEqual(500)
  })

  it("refuses an empty machine id", async () => {
    const res = await GET(req(`${base}?machine=%25%25`))
    expect(res.status).toBe(400)
  })
})
