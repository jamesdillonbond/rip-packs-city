// `hub=1` on the player and team cards (2026-12-10): the cross-collection hubs
// borrow these cards for their link preview (lib/seo.ts hubCardImage), and a
// borrowed card must not carry ONE collection's figures under a title that spans
// several. Pins the hub dressing, and that a card asked for WITHOUT `hub=1` is
// exactly what it was (the no-change control, in the same file and harness).

import { describe, it, expect, vi, afterEach, beforeEach } from "vitest"
import { NextRequest } from "next/server"
import { installOgCapture, resetOgCapture, ogText, type OgCapture } from "./helpers/og-capture"

const capture: { c: OgCapture | null } = { c: null }

function mockData() {
  vi.doMock("@/lib/supabase", () => ({
    supabaseAdmin: {
      rpc: async (name: string) => {
        if (name === "get_team_detail")
          return { data: [{ team_name: "Portland Trail Blazers", edition_count: 1234, fmv_total_usd: 98765, is_franchise: false }], error: null }
        if (name === "get_team_top_editions") return { data: [{ thumbnail_url: "https://x.test/1.png" }], error: null }
        if (name === "get_player_detail")
          return { data: [{ name: "Damian Lillard", team: "Portland Trail Blazers", edition_count: 412, headshot_url: null }], error: null }
        if (name === "get_player_editions") return { data: [{ thumbnail_url: "https://x.test/1.png" }], error: null }
        return { data: null, error: null }
      },
    },
  }))
  vi.doMock("@/lib/og/img-data", () => ({
    ogImageDataUri: async (u: string | null | undefined) => (u ? "data:image/png;base64,AAAA" : null),
    ogImageDataUris: async (us: string[]) => us.map(() => "data:image/png;base64,AAAA"),
    ogImageDataUriFirst: async (us: Array<string | null | undefined>) => (us.some(Boolean) ? "data:image/png;base64,AAAA" : null),
  }))
}

async function text(kind: "player" | "team", query: string): Promise<string> {
  const { GET } = await import(`@/app/api/og/${kind}/route`)
  await GET(new NextRequest(`https://www.rippackscity.com/api/og/${kind}${query}`))
  return ogText(capture.c!.element())
}

beforeEach(() => {
  resetOgCapture()
  capture.c = installOgCapture()
  mockData()
})
afterEach(() => {
  vi.resetModules()
  vi.doUnmock("@/lib/supabase")
  vi.doUnmock("@/lib/og/img-data")
  resetOgCapture()
})

describe("/api/og/team?hub=1", () => {
  it("says TEAM HUB and names the team, without the collection's edition count or aggregate FMV", async () => {
    const t = await text("team", "?collection=nba-top-shot&slug=portland-trail-blazers&hub=1")
    expect(t).toContain("TEAM HUB")
    expect(t).toContain("Portland Trail Blazers")
    expect(t).not.toContain("NBA TOP SHOT")
    expect(t).not.toContain("1,234")
    expect(t).not.toContain("Aggregate FMV")
    expect(t).not.toContain("98,765")
  })

  it("control: the same card without hub=1 still carries the collection, the count and the aggregate", async () => {
    const t = await text("team", "?collection=nba-top-shot&slug=portland-trail-blazers")
    expect(t).toContain("NBA TOP SHOT · TEAM")
    expect(t).toContain("1,234 editions")
    expect(t).toContain("Aggregate FMV")
    expect(t).not.toContain("TEAM HUB")
  })

  it("hub=0, hub=true and a bare hub are NOT the hub dressing (one spelling, so one cache key)", async () => {
    for (const q of ["&hub=0", "&hub=true", "&hub"]) {
      const t = await text("team", `?collection=nba-top-shot&slug=portland-trail-blazers${q}`)
      expect(t, q).toContain("NBA TOP SHOT · TEAM")
      vi.resetModules()
      mockData()
    }
  })
})

describe("/api/og/player?hub=1", () => {
  it("says PLAYER HUB and names the player and team, without the collection's edition count", async () => {
    const t = await text("player", "?collection=nba-top-shot&slug=damian-lillard&hub=1")
    expect(t).toContain("PLAYER HUB")
    expect(t).toContain("Damian Lillard")
    expect(t).toContain("Portland Trail Blazers")
    expect(t).not.toContain("NBA TOP SHOT")
    expect(t).not.toContain("412")
    expect(t).not.toContain("Editions")
  })

  it("control: the same card without hub=1 still carries the collection and the edition count", async () => {
    const t = await text("player", "?collection=nba-top-shot&slug=damian-lillard")
    expect(t).toContain("NBA TOP SHOT · PLAYER")
    expect(t).toContain("412")
    expect(t).toContain("Editions")
    expect(t).not.toContain("PLAYER HUB")
  })
})
