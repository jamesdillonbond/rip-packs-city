// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest"
import { render, screen, cleanup, waitFor } from "@testing-library/react"
import { getCollectionUuid, publishedCollections } from "@/lib/collections"

const state: { held: Set<string>; failOn: string | null; probes: Array<Record<string, string>> } = { held: new Set(), failOn: null, probes: [] }
vi.mock("@/lib/supabase", () => ({
  supabaseAdmin: {
    from: () => ({
      select: () => {
        const eq: Record<string, string> = {}
        const q: any = {
          eq: (c: string, v: string) => { eq[c] = v; return q },
          limit: async () => {
            state.probes.push(eq)
            if (eq.collection_id === state.failOn) return { data: null, error: { message: "boom" } }
            return { data: state.held.has(eq.collection_id) ? [{}] : [], error: null }
          },
        }
        return q
      },
    }),
  },
}))

import { NextRequest } from "next/server"
import { GET } from "@/app/api/public/wallet-collections/route"
import HeldElsewhereNote from "@/components/collection/HeldElsewhereNote"

const W = "0xbd94cade097e50ac"
const uuid = (s: string) => getCollectionUuid(s)!
const call = (w: string) => GET(new NextRequest("http://x/api/public/wallet-collections?wallet=" + encodeURIComponent(w)))

beforeEach(() => { state.held = new Set(); state.failOn = null; state.probes = [] })
afterEach(() => { cleanup(); vi.unstubAllGlobals() })

describe("GET /api/public/wallet-collections", () => {
  it("names the collections held, probing every published Flow collection with the lowercased wallet", async () => {
    state.held = new Set([uuid("nba-top-shot"), uuid("disney-pinnacle")])
    const res = await call(W.toUpperCase().replace("0X", "0x"))
    expect(res.status).toBe(200)
    expect((await res.json()).collections.sort()).toEqual(["disney-pinnacle", "nba-top-shot"])
    const flow = publishedCollections().filter((c) => c.dbChain === "flow")
    expect(flow.length).toBeGreaterThanOrEqual(5)
    expect(state.probes).toHaveLength(flow.length)
    expect(state.probes.every((p) => p.wallet_address === W)).toBe(true)
  })
  it("fails whole when one probe fails, never a short list", async () => {
    state.held = new Set([uuid("nba-top-shot")])
    state.failOn = uuid("ufc")
    const res = await call(W)
    expect(res.status).toBeGreaterThanOrEqual(500)
    expect((await res.json()).collections).toBeUndefined()
  })
  it("does not cache an empty answer, and refuses anything that is not a Flow address", async () => {
    expect((await call(W)).headers.get("cache-control")).toBe("no-store")
    state.probes = []
    expect((await call("9xQeWvG816bUx9EPjHmaT23yvVM2ZWbrrpZb9PusVFin")).status).toBe(400)
    expect(state.probes).toHaveLength(0)
  })
})

describe("<HeldElsewhereNote />", () => {
  const answer = (ok: boolean, body: unknown) => {
    const f = vi.fn(async () => ({ ok, json: async () => body }))
    vi.stubGlobal("fetch", f)
    return f
  }
  it("links the other collections with the wallet, and leaves out the empty one being viewed", async () => {
    answer(true, { collections: ["nba-top-shot", "laliga-golazos"] })
    render(<HeldElsewhereNote wallet={W} collectionSlug="laliga-golazos" />)
    const link = await screen.findByRole("link", { name: "NBA Top Shot" })
    expect(link.getAttribute("href")).toBe(`/nba-top-shot/collection?wallet=${W}`)
    expect(screen.getAllByRole("link")).toHaveLength(1)
  })
  it.each([[false, { error: "x" }], [true, { collections: [] }]])("says nothing on a failed read or an empty answer (ok=%s)", async (ok, body) => {
    const f = answer(ok, body)
    const { container } = render(<HeldElsewhereNote wallet={W} collectionSlug="ufc" />)
    await waitFor(() => expect(f).toHaveBeenCalled())
    await new Promise((r) => setTimeout(r, 10))
    expect(container.textContent).toBe("")
  })
})
