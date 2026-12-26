// @vitest-environment node
//
// 2026-12-26: /players/<slug> renders per request behind a loading.tsx, so its 404 and its
// one-collection redirect must come from the layout. Thrown by the page they arrive after
// the 200 status line: a soft 404, and a redirect crawlers do not follow.

import { describe, it, expect, vi, beforeEach } from "vitest"

const h = vi.hoisted(() => ({
  notFound: vi.fn(() => { throw new Error("NEXT_NOT_FOUND") }),
  redirect: vi.fn((url: string) => { throw new Error(`NEXT_REDIRECT:${url}`) }),
  hub: vi.fn(),
}))
vi.mock("next/navigation", () => ({ notFound: h.notFound, redirect: h.redirect }))
vi.mock("@/lib/player-hub", async () => {
  const actual = await vi.importActual<typeof import("@/lib/player-hub")>("@/lib/player-hub")
  return { ...actual, fetchPlayerHubOnce: h.hub }
})

import PlayerHubSegmentLayout from "@/app/players/[slug]/layout"

const run = (slug: string) => PlayerHubSegmentLayout({ children: "page", params: Promise.resolve({ slug }) })
const entry = (collection_slug: string, player_slug = "damian-lillard") => ({
  collection_id: collection_slug, collection_slug, name: "Damian Lillard", player_slug, edition_count: 3, headshot_url: null, sports: ["basketball"],
})
const hubOf = (...collections: ReturnType<typeof entry>[]) => ({
  ok: true, hub: { slug: "damian-lillard", canonical_slug: "damian-lillard", name: "Damian Lillard", collections },
})

beforeEach(() => { h.hub.mockReset(); h.notFound.mockClear(); h.redirect.mockClear() })

describe("player hub layout", () => {
  it("404s a slug that names nobody, and one that cannot be a slug (without a read)", async () => {
    h.hub.mockResolvedValue({ ok: true, hub: null })
    await expect(run("nobody-at-all")).rejects.toThrow("NEXT_NOT_FOUND")
    h.hub.mockClear()
    await expect(run("%E0%A4%A")).rejects.toThrow("NEXT_NOT_FOUND")
    expect(h.hub).not.toHaveBeenCalled()
  })

  it("redirects a one-collection name to that collection's page", async () => {
    h.hub.mockResolvedValue(hubOf(entry("nba_top_shot")))
    await expect(run("damian-lillard")).rejects.toThrow("NEXT_REDIRECT:/nba-top-shot/player/damian-lillard")
  })

  it("404s a hub whose collections the site has no page for", async () => {
    h.hub.mockResolvedValue(hubOf(entry("not_a_collection")))
    await expect(run("damian-lillard")).rejects.toThrow("NEXT_NOT_FOUND")
  })

  it("lets a real hub through", async () => {
    h.hub.mockResolvedValue(hubOf(entry("nba_top_shot"), entry("panini_blockchain")))
    await expect(run("damian-lillard")).resolves.toBeTruthy()
  })

  it("a FAILED read is not a 404: the page answers", async () => {
    h.hub.mockResolvedValue({ ok: false, hub: null })
    await expect(run("damian-lillard")).resolves.toBeTruthy()
    expect(h.notFound).not.toHaveBeenCalled()
  })
})
