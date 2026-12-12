import { beforeEach, describe, expect, it, vi } from "vitest"
import { NextRequest } from "next/server"

// /api/og/item (2026-12-11): the link-preview card for one MFL Player, Club or Pack. What is pinned:
// the art is asked for in a format satori can draw (a Club's .webp logo → its .png twin); a failed
// item read is `readFailed` (cached briefly), never a confident "Player #N" card; only MFL routes
// to an item read — anything else renders the plain brand card without a query.

const state = vi.hoisted(() => ({ item: null as unknown, opts: null as Record<string, unknown> | null, art: [] as unknown[], reads: 0 }))

vi.mock("@/lib/og/entity-card", () => ({
  renderEntityOg: async (o: Record<string, unknown>) => {
    state.opts = o
    return new Response("png")
  },
}))
vi.mock("@/lib/og/img-data", () => ({
  ogImageDataUriFirst: async (urls: unknown[]) => {
    state.art = urls
    return "data:image/png;base64,AAAA"
  },
}))
vi.mock("@/lib/flow-items/read", () => ({
  readItem: async () => {
    state.reads++
    return state.item
  },
}))

import { GET } from "@/app/api/og/item/route"
import { mflOgArt } from "@/lib/flow-items/format"

const req = (q: string) => new NextRequest(`https://rpc.test/api/og/item?${q}`)

beforeEach(() => {
  state.item = null
  state.opts = null
  state.art = []
  state.reads = 0
})

describe("mflOgArt", () => {
  it("swaps a Club's .webp logo for its .png twin, keeps PNG art, refuses other hosts", () => {
    expect(mflOgArt("https://d13e14gtps4iwl.cloudfront.net/u/clubs/11/logo.webp?v=6")).toBe("https://d13e14gtps4iwl.cloudfront.net/u/clubs/11/logo.png?v=6")
    expect(mflOgArt("https://d13e14gtps4iwl.cloudfront.net/players/v2/400764/card.png?co=63")).toBe("https://d13e14gtps4iwl.cloudfront.net/players/v2/400764/card.png?co=63")
    expect(mflOgArt("https://evil.example/x.png")).toBeNull()
    expect(mflOgArt(null)).toBeNull()
  })
})

describe("GET /api/og/item", () => {
  it("a Player: its art, name, positions and rating", async () => {
    state.item = { ok: true, value: { kind: "player", nft_id: 400764, name: "Laurens Zwaan", image_url: "https://d13e14gtps4iwl.cloudfront.net/players/v2/400764/card.png?co=63", overall: 63, positions: ["CB", "RB"], division: null } }
    await GET(req("collection=mfl&kind=player&id=400764"))
    expect(state.opts).toMatchObject({ eyebrow: "MFL · PLAYER", title: "Laurens Zwaan", subtitle: "CB / RB", statLabel: "Rating", statValue: "63", artFailed: false, heroShape: "portrait" })
    expect((state.opts!.images as string[]).length).toBe(1)
  })

  it("a Club: the PNG twin of its logo and its division", async () => {
    state.item = { ok: true, value: { kind: "club", nft_id: 11, name: "Empire FC", image_url: "https://d13e14gtps4iwl.cloudfront.net/u/clubs/11/logo.webp?v=6", overall: null, positions: null, division: 4 } }
    await GET(req("collection=mfl&kind=club&id=11"))
    expect(state.art).toEqual(["https://d13e14gtps4iwl.cloudfront.net/u/clubs/11/logo.png?v=6"])
    expect(state.opts).toMatchObject({ title: "Empire FC", statLabel: "Division", statValue: "4" })
  })

  it("a failed read is readFailed, not a confident card", async () => {
    state.item = { ok: false, error: "timeout" }
    await GET(req("collection=mfl&kind=player&id=5"))
    expect(state.opts).toMatchObject({ readFailed: true })
    expect(state.opts!.statValue).toBeUndefined()
  })

  it("only MFL item kinds read anything", async () => {
    await GET(req("collection=ballerz&kind=baller&id=5"))
    await GET(req("collection=mfl&kind=edition&id=5"))
    await GET(req("collection=mfl&kind=player&id=abc"))
    expect(state.reads).toBe(0)
    expect(state.opts).toMatchObject({ eyebrow: "RIP PACKS CITY", images: [] })
  })
})
