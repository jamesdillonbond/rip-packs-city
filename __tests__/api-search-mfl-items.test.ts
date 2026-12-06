import { describe, it, expect, beforeEach, vi } from "vitest"

// 2026-12-06: MFL Players and Clubs in site search. Pinned: they are appended AFTER the catalog's
// rows and never hub-merged; an unscoped search that cannot read MFL adds nothing and does not
// claim it searched MFL; ?collection=mfl with a failed read is a 503, never "no match"; another
// collection's scope never asks MFL; an MFL match suppresses the "closest matches" fallback.

const state = vi.hoisted(() => ({
  catalog: { data: [] as unknown[], error: null as { message: string } | null },
  items: { ok: true, value: [] as unknown[] } as { ok: true; value: unknown[] } | { ok: false; error: string },
  itemCalls: [] as unknown[][],
  rpcCalls: [] as string[],
}))

vi.mock("@/lib/supabase", () => ({
  supabaseAdmin: {
    rpc: async (fn: string) => {
      state.rpcCalls.push(fn)
      if (fn === "rpc_search_catalog") return state.catalog
      return { data: [], error: null }
    },
    from: () => ({ select: async () => ({ data: [], error: null }) }),
  },
}))
vi.mock("@/lib/flow-items/read", async (orig) => ({
  ...(await orig<typeof import("@/lib/flow-items/read")>()),
  searchItems: async (...a: unknown[]) => {
    state.itemCalls.push(a)
    return state.items
  },
}))

import { GET } from "@/app/api/search/route"
import { mflRowsToResults, wantsMflHits } from "@/lib/search/item-hits"
import { searchKindLabel } from "@/lib/search/href"

const TS = "95f28a17-224a-4025-96ad-adf8a4c63bfd"
const req = (qs: string) => ({ nextUrl: new URL("http://localhost/api/search" + qs) }) as never
const hoffmann = { kind: "player", nft_id: 257943, name: "Philipp Hoffmann", image_url: "https://d13e14gtps4iwl.cloudfront.net/p.png", overall: 83, positions: ["ST"], division: null }
const lillard = { kind: "player", label: "Damian Lillard", sublabel: null, slug: "damian-lillard", collection_id: TS, collection_slug: "nba_top_shot", thumbnail_url: null, edition_count: 65, score: 0.9 }

beforeEach(() => {
  state.catalog = { data: [], error: null }
  state.items = { ok: true, value: [] }
  state.itemCalls = []
  state.rpcCalls = []
})

describe("/api/search — MFL Players and Clubs", () => {
  it("an MFL Player is found by name, linked to its item page, after the catalog's rows", async () => {
    state.catalog = { data: [lillard], error: null }
    state.items = { ok: true, value: [hoffmann, { kind: "club", nft_id: 460, name: "UTRECHT NACHTDWALERS MFC", image_url: null, overall: null, positions: null, division: 10 }] }
    const j = await (await GET(req("?q=hoffmann"))).json()
    const kinds = j.results.map((r: { kind: string }) => r.kind)
    expect(kinds.indexOf("mfl_player")).toBeGreaterThan(kinds.indexOf("player"))
    const p = j.results.find((r: { kind: string }) => r.kind === "mfl_player")
    expect(p).toMatchObject({ label: "Philipp Hoffmann", sublabel: "83 OVR · ST", href: "/mfl/item/player/257943", collection: "mfl", editionCount: null })
    expect(j.results.find((r: { kind: string }) => r.kind === "mfl_club")).toMatchObject({ href: "/mfl/item/club/460", sublabel: "Division 10" })
    expect(j.meta.searches).toContain("MFL Player or Club")
    expect(state.itemCalls[0][1]).toBe("hoffmann")
  })

  it("an MFL match is not 'no exact match': the closest-names fallback does not run", async () => {
    state.items = { ok: true, value: [hoffmann] }
    const j = await (await GET(req("?q=hoffmann"))).json()
    expect(j.meta.fuzzy).toBeUndefined()
    expect(state.rpcCalls).not.toContain("rpc_search_names_fuzzy")
    expect(j.results).toHaveLength(1)
  })

  it("unscoped + MFL read failed: the catalog answer stands, nothing is added, and MFL is not claimed as searched", async () => {
    state.catalog = { data: [lillard], error: null }
    state.items = { ok: false, error: "timeout" }
    const res = await GET(req("?q=lillard"))
    expect(res.status).toBe(200)
    const j = await res.json()
    expect(j.results.some((r: { kind: string }) => r.kind.startsWith("mfl_"))).toBe(false)
    expect(j.meta.searches).not.toContain("MFL Player or Club")
  })

  it("?collection=mfl + failed read is a 503 — never an empty 200", async () => {
    state.items = { ok: false, error: "timeout" }
    const res = await GET(req("?q=hoffmann&collection=mfl"))
    expect(res.status).toBe(503)
    expect((await res.json()).results).toBeUndefined()
  })

  it("another collection's scope, or a query under 3 characters, never asks MFL", async () => {
    await GET(req("?q=hoffmann&collection=nba-top-shot"))
    await GET(req("?q=ho"))
    expect(state.itemCalls).toHaveLength(0)
    expect(wantsMflHits("hoffmann", null)).toBe(true)
    expect(wantsMflHits("hoffmann", "mfl")).toBe(true)
    expect(wantsMflHits("hoffmann", "ballerz")).toBe(false)
    expect(wantsMflHits("%%%", null)).toBe(false)
  })

  it("rows without a name, and Packs, are not results; the chip says PLAYER / CLUB", () => {
    expect(mflRowsToResults([{ ...hoffmann, name: null }, { ...hoffmann, kind: "pack" }] as never)).toEqual([])
    expect(searchKindLabel("mfl_player", false)).toBe("PLAYER")
    expect(searchKindLabel("mfl_club", false)).toBe("CLUB")
  })
})
