// 2026-12-24: the player and team social cards printed "PANINI BLOCKCHAIN · PLAYER"
// over a Rolling Stones song and "PANINI BLOCKCHAIN · TEAM" over the band. Panini
// files every card subject under `player_name` / `team_name`; the product's label
// set (lib/panini/label-set.ts) says which line it is, and the pages already used
// it for their headings. The cards now read the same label set.
//
// Route level, through the real GET handlers: the label set is mocked at the
// module boundary, the card text is what the route actually handed the renderer.

import { describe, it, expect, vi, afterEach, beforeEach } from "vitest"
import { NextRequest } from "next/server"
import { installOgCapture, resetOgCapture, ogText, type OgCapture } from "./helpers/og-capture"
import { ogPlayerNoun, ogTeamNoun } from "@/lib/entity-labels"

const capture: { c: OgCapture | null } = { c: null }
const labelSetCalls: Array<[string, string]> = []

function mockData(labelSet: "sports" | "entertainment" | "music", subjectWord: string | null = null) {
  vi.doMock("@/lib/supabase", () => ({
    supabaseAdmin: {
      rpc: async (name: string) => {
        if (name === "get_team_detail") return { data: [{ team_name: "The Rolling Stones", edition_count: 1235, fmv_total_usd: 0, is_franchise: false }], error: null }
        if (name === "get_team_top_editions") return { data: [{ thumbnail_url: "https://x.test/1.png" }], error: null }
        if (name === "get_player_detail") return { data: [{ name: "Paint It, Black", team: "The Rolling Stones", edition_count: 4, headshot_url: null }], error: null }
        if (name === "get_player_editions") return { data: [{ thumbnail_url: "https://x.test/1.png" }], error: null }
        return { data: null, error: null }
      },
    },
  }))
  vi.doMock("@/lib/panini/label-set", () => ({
    paniniLabelSetFor: async (column: string, name: string) => {
      labelSetCalls.push([column, name])
      return labelSet
    },
    // The player card reads the label set and its league's word in one call (2026-12-24).
    paniniPageNounsFor: async (column: string, name: string) => {
      labelSetCalls.push([column, name])
      return { labelSet, subjectWord }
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
  labelSetCalls.length = 0
})
afterEach(() => {
  vi.resetModules()
  vi.doUnmock("@/lib/supabase")
  vi.doUnmock("@/lib/panini/label-set")
  vi.doUnmock("@/lib/og/img-data")
  resetOgCapture()
})

describe("Panini social cards take their noun from the product's label set", () => {
  it("a music subject's card carries NO sports noun and no noun of its own", async () => {
    mockData("music")
    const t = await text("player", "?collection=panini-blockchain&slug=paint-it-black")
    expect(t).toContain("PANINI BLOCKCHAIN")
    expect(t).toContain("Paint It, Black")
    expect(t).not.toContain("PLAYER")
    expect(t).not.toContain("TEAM")
    expect(t).not.toContain("ARTIST")
    expect(labelSetCalls).toEqual([["player_name", "Paint It, Black"]])
  })

  it("a band's card says BAND, never TEAM", async () => {
    mockData("music")
    const t = await text("team", "?collection=panini-blockchain&slug=the-rolling-stones")
    expect(t).toContain("PANINI BLOCKCHAIN · BAND")
    expect(t).not.toContain("TEAM")
    expect(labelSetCalls).toEqual([["team_name", "The Rolling Stones"]])
  })

  it("an entertainment line reads CHARACTER and FRANCHISE", async () => {
    mockData("entertainment")
    expect(await text("player", "?collection=panini-blockchain&slug=paint-it-black")).toContain("PANINI BLOCKCHAIN · CHARACTER")
    vi.resetModules()
    mockData("entertainment")
    const t = await text("team", "?collection=panini-blockchain&slug=the-rolling-stones")
    expect(t).toContain("PANINI BLOCKCHAIN · FRANCHISE")
    expect(t).not.toContain("TEAM")
  })

  it("a Racing subject's card says DRIVER and a WWE subject's SUPERSTAR, never PLAYER", async () => {
    mockData("sports", "driver")
    const d = await text("player", "?collection=panini-blockchain&slug=paint-it-black")
    expect(d).toContain("PANINI BLOCKCHAIN · DRIVER")
    expect(d).not.toContain("PLAYER")
    vi.resetModules()
    mockData("sports", "superstar")
    const w = await text("player", "?collection=panini-blockchain&slug=paint-it-black")
    expect(w).toContain("PANINI BLOCKCHAIN · SUPERSTAR")
    expect(w).not.toContain("PLAYER")
  })

  it("CONTROL: a Panini sports product keeps PLAYER and TEAM", async () => {
    mockData("sports")
    expect(await text("player", "?collection=panini-blockchain&slug=paint-it-black")).toContain("PANINI BLOCKCHAIN · PLAYER")
    vi.resetModules()
    mockData("sports")
    expect(await text("team", "?collection=panini-blockchain&slug=the-rolling-stones")).toContain("PANINI BLOCKCHAIN · TEAM")
  })

  it("CONTROL: another collection never asks for a label set, whatever one would say", async () => {
    mockData("music")
    expect(await text("player", "?collection=nba-top-shot&slug=paint-it-black")).toContain("NBA TOP SHOT · PLAYER")
    vi.resetModules()
    mockData("music")
    expect(await text("team", "?collection=nba-top-shot&slug=the-rolling-stones")).toContain("NBA TOP SHOT · TEAM")
    expect(labelSetCalls).toEqual([])
  })
})

describe("ogPlayerNoun / ogTeamNoun", () => {
  it("covers every arm", () => {
    expect(ogPlayerNoun({ isCharacter: false, teamSubject: false })).toBe("PLAYER")
    expect(ogPlayerNoun({ isCharacter: false, teamSubject: true })).toBe("TEAM")
    expect(ogPlayerNoun({ isCharacter: true, teamSubject: false })).toBe("CHARACTER")
    expect(ogPlayerNoun({ isCharacter: false, teamSubject: false, labelSet: "entertainment" })).toBe("CHARACTER")
    expect(ogPlayerNoun({ isCharacter: false, teamSubject: true, labelSet: "music" })).toBeNull()
    expect(ogPlayerNoun({ isCharacter: false, teamSubject: false, labelSet: "sports" })).toBe("PLAYER")
    expect(ogTeamNoun({ isFranchise: false })).toBe("TEAM")
    expect(ogTeamNoun({ isFranchise: true })).toBe("FRANCHISE")
    expect(ogTeamNoun({ isFranchise: false, labelSet: "music" })).toBe("BAND")
    expect(ogTeamNoun({ isFranchise: false, labelSet: "entertainment" })).toBe("FRANCHISE")
    expect(ogTeamNoun({ isFranchise: false, labelSet: null })).toBe("TEAM")
  })
})
