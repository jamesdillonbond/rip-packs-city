// @vitest-environment jsdom
// BALLERZ stats and traits pages (2026-12-24, components/item-collection/BallerzTraitViews.tsx).
import { beforeEach, describe, expect, it, vi } from "vitest"
import { renderToStaticMarkup } from "react-dom/server"
import { render } from "@testing-library/react"
import type { ReactElement } from "react"

const m = vi.hoisted(() => ({ board: vi.fn(), summary: vi.fn(), team: vi.fn(), ballerz: vi.fn(), sneakerz: vi.fn(), slug: vi.fn() }))
vi.mock("next/cache", () => ({ unstable_cache: (fn: unknown) => fn }))
vi.mock("@/lib/supabase", () => ({ supabaseAdmin: {} }))
vi.mock("@/lib/flow-items/ballerz-traits-read", () => ({ readBallerzTraitBoard: () => m.board(), readSimilarBallerz: vi.fn(), ballerzTeamFromSlug: (x: string) => m.slug(x) }))
vi.mock("@/lib/flow-items/streetball", async (o) => ({ ...(await o<typeof import("@/lib/flow-items/streetball")>()), readStreetballSummary: () => m.summary() }))
vi.mock("@/lib/flow-items/read", async (o) => ({ ...(await o<typeof import("@/lib/flow-items/read")>()), readBallerz: (q: unknown) => m.ballerz(q) }))
// 2026-12-26: the team page reads its header through the kept reader.
vi.mock("@/lib/flow-items/ballerz-team", () => ({ readBallerzTeamKept: () => m.team() }))
vi.mock("@/lib/flow-items/sneakerz-read", async (o) => ({ ...(await o<typeof import("@/lib/flow-items/sneakerz-read")>()), readSneakerz: () => m.sneakerz() }))

import { BallerzTeamPage, BallerzTeamRoute, LookFilters, BallerzTeamsTab, BallerzTraits, BallerzTraitsTab, lookSpread, SimilarBallerz } from "@/components/item-collection/BallerzTraitViews"
import { accessoryRows } from "@/components/item-collection/BallerViews"
import { CourtOdds, LookChecklist, PickupSquad } from "@/components/item-collection/ItemBinder"
import { parseTraitBoard } from "@/lib/flow-items/ballerz-traits"
import type { StreetballSeasonTable } from "@/lib/flow-items/streetball"

const line = (trait: string, value: string, n: number, overall: number, over = {}) => ({ trait, value, n, overall, shooting: overall, playmaking: overall, defense: overall, dunks: overall, best: 94, best_template: 77, best_number: 1234, captains: 0, located: n, holders: 41, ...over })
const spread = { min: 60, p10: 68, p50: 80, p90: 91, p99: 98, max: 99, n90: 1261 }
const hairs = Array.from({ length: 20 }, (_, i) => line("hair", `Hair ${i}`, 100 + i, 79.5))
const board = parseTraitBoard({ total: 9902, ratings: { overall: spread, shooting: spread, playmaking: spread, defense: spread, dunks: spread }, traits: [
  line("team", "Portland Bats", 222, 79.8, { captains: 8 }), line("team", "Phoenix Skulls", 223, 80.3), line("body", "Zombie", 295, 79.2), line("body", "Alien", 69, 80.2), line("body", "Human", 20, 99), line("accessory", "3D Glasses", 17, 90), line("face", "Tongue Out", 11, 78.7), ...hairs,
] })
const season: StreetballSeasonTable = { current: 2, startsAt: 1791229401, lengthSeconds: 2419200, minGames: 10, champions: [{ season: 0, team: "Portland Bats" }], teams: [{ season: 0, team: "Portland Bats", wins: 8, losses: 4, points: 42 }, { season: 0, team: "Ghost Team", wins: 1, losses: 0, points: 2 }, { season: 1, team: "Portland Bats", wins: 1, losses: 0, points: 5 }] }
const baller = { template_id: 77, set_id: 2, baller_number: 1234, title: null, team: "Portland Bats", role: "Player", body: "Zombie", hair: "Afro", jersey: "Home", accessories: "None", jersey_number: "1", shooting: 94, playmaking: 94, defense: 94, dunks: 94, overall: 94, image_url: null, rarity_score: 1, rarity_rank: 5 }
const html = async (el: Promise<ReactElement> | ReactElement) => renderToStaticMarkup(await el)

beforeEach(() => {
  m.board.mockResolvedValue({ ok: true, value: board })
  m.summary.mockResolvedValue({ ok: true, value: { season, readAt: "2026-12-24T16:00:00Z" } })
  m.team.mockResolvedValue({ ok: true, value: { team: "Portland Bats", ballerz: 222, avg_overall: 79.8, best_overall: 94, located: 220, holders: 150, top: [] } })
  m.ballerz.mockResolvedValue({ ok: true, value: { rows: [baller], total: 222 } })
  m.sneakerz.mockResolvedValue({ ok: true, value: { rows: [], total: 0 } })
})

describe("Teams tab", () => {
  it("ranks teams by rating and shows the crowned season, linking only teams it has a page for", async () => {
    const out = await html(BallerzTeamsTab())
    expect(out.indexOf("Phoenix Skulls</a>")).toBeGreaterThan(-1)
    const ratings = out.slice(out.indexOf("teams by rating"))
    expect(ratings.indexOf("Phoenix Skulls")).toBeLessThan(ratings.indexOf("Portland Bats"))
    expect(out).toContain("won it, crowned on chain")
    expect(out).toContain('href="/ballerz/team/portland-bats"')
    expect(out).not.toContain("/ballerz/team/ghost-team")
    expect(out).toContain("Season 3 runs to")
  })
  it("a finished season nobody crowned says so; one still running says that", async () => {
    const one = { ...season, champions: [], teams: [{ season: 1, team: "Portland Bats", wins: 1, losses: 0, points: 5 }] }
    m.summary.mockResolvedValue({ ok: true, value: { season: one, readAt: "2026-12-24T16:00:00Z" } })
    expect(await html(BallerzTeamsTab())).toContain("Nobody has crowned its champion on chain")
    m.summary.mockResolvedValue({ ok: true, value: { season: one, readAt: "2026-11-15T16:00:00Z" } })
    expect(await html(BallerzTeamsTab())).toContain("Still being played")
  })
  it("a failed chain read says so and still shows the ratings; a failed board claims no teams", async () => {
    m.summary.mockResolvedValue({ ok: false, error: "x" })
    const out = await html(BallerzTeamsTab())
    expect(out).toContain("Couldn&#x27;t load the Streetball standings")
    expect(out).not.toContain("No team has played")
    expect(out).toContain("Phoenix Skulls")
    m.board.mockResolvedValue({ ok: false, error: "x" })
    expect(await html(BallerzTeamsTab())).toContain('data-state="read-failed"')
  })
})

describe("a team's page", () => {
  it("shows its averages with ranks, its season record and its Ballerz", async () => {
    const out = await html(BallerzTeamPage({ team: "Portland Bats" }))
    expect(out).toContain("<h1")
    expect(out).toContain("No. 2 of 2 teams")
    expect(out).toContain("Season 1: 8-4, 42 points, champions.")
    expect(out).toContain("Baller #1234")
    expect(out).toContain("Captains")
  })
  it("each failed read is said in its own section and never throws", async () => {
    m.board.mockResolvedValue({ ok: false, error: "x" }); m.ballerz.mockResolvedValue({ ok: false, error: "x" }); m.team.mockResolvedValue({ ok: false, error: "x" }); m.summary.mockResolvedValue({ ok: false, error: "x" })
    const out = await html(BallerzTeamPage({ team: "Portland Bats" }))
    expect(out).toContain("Couldn&#x27;t load this team&#x27;s ratings")
    expect(out).toContain("Couldn&#x27;t load this team&#x27;s Ballerz")
    expect(out).not.toContain("Streetball record")
  })
})

describe("the team route", () => {
  it("an unknown team is a 404; a failed read is not", async () => {
    m.slug.mockResolvedValue({ ok: true, value: null })
    await expect(BallerzTeamRoute({ slug: "lakers" })).rejects.toThrow(/NEXT_HTTP_ERROR_FALLBACK;404|NEXT_NOT_FOUND/)
    m.slug.mockResolvedValue({ ok: false, error: "x" })
    expect(await html(BallerzTeamRoute({ slug: "portland-bats" }))).toContain('data-state="read-failed"')
  })
})

describe("catalog look filters", () => {
  const mins = { overall: null, shooting: 90, playmaking: null, defense: null, dunks: null }
  it("offers every look with its count and keeps what is set", () => {
    const out = renderToStaticMarkup(<LookFilters board={{ ok: true, value: board }} hair={null} face={null} accessory="3D Glasses" jersey={null} mins={mins} set={2} />)
    expect(out).toContain('<option value="3D Glasses" selected="">3D Glasses (17)</option>')
    expect(out).toContain('name="min_shooting"')
    expect(out).toContain('value="90"')
    expect(out).toContain("Look and ratings (2 set)")
  })
  it("a failed trait read does not drop the filter in the address", () => {
    const out = renderToStaticMarkup(<LookFilters board={{ ok: false, error: "x" }} hair="Afro" face="Tongue Out" accessory={null} jersey={null} mins={mins} set={1} />)
    expect(out).toContain('<option value="Afro" selected="">Afro</option>')
    expect(out).toContain('<option value="Tongue Out" selected="">Tongue Out</option>')
  })
})

describe("faces", () => {
  it("have their own table, linked to the catalog, and say they are not on-chain data", async () => {
    const out = await html(BallerzTraitsTab())
    expect(out).toContain('data-trait="face"')
    expect(out).toContain('href="/ballerz/market?face=Tongue+Out&amp;sort=overall"')
    expect(out).toContain("Faces are not in the on-chain data")
  })
  it("the binder names the matchup with the squad on the court, and links it only when every Baller is known", () => {
    const pick = (id: string, templateId: number | null) => ({ baller: { nftId: id, templateId, name: `Baller #${id}`, team: "A", role: "Player", shooting: 80, playmaking: 80, defense: 80, dunks: 80 }, salary: 5, sneaker: null, skills: { shooting: 80, playmaking: 80, defense: 80, dunks: 80 } })
    const court = (t: number | null) => ({ chance: 0.612, tried: 60, rival: [{ name: "Baller #9", templateId: 9 }], squad: { picks: [pick("1", 1), pick("2", 2), pick("3", t)], payroll: 15, cap: 21, total: 960, sameTeam: null, captains: 0 } })
    const out = renderToStaticMarkup(<CourtOdds court={court(3)} />)
    expect(out).toContain("winning 61% of games")
    expect(out).toContain("Of this wallet&#x27;s 60 strongest squads")
    expect(out).toContain('href="/ballerz/market?kind=pickup&amp;a1=t1&amp;a2=t2&amp;a3=t3&amp;b=court"')
    expect(renderToStaticMarkup(<CourtOdds court={court(null)} />)).not.toContain("b=court")
  })
})

describe("Traits tab", () => {
  it("says what a good rating is and lists looks rarest first, long lists folded", async () => {
    const out = await html(BallerzTraitsTab())
    expect(out).toContain("91+")
    expect(out).toContain('href="/ballerz/market?min_shooting=90&amp;sort=shooting"')
    expect(out.indexOf(">Human<")).toBeLessThan(out.indexOf(">Alien<"))
    expect(out).toContain('href="/ballerz/market?body=Zombie&amp;sort=overall"')
    expect(out).toContain("8 more, by how few Ballerz have them")
  })
  it("the look-versus-rating sentence uses looks with enough Ballerz and leaves the all-99 Ballerz out", () => {
    // 3D Glasses (17 Ballerz, 90) and Human (all 99) would each fake a trend.
    expect(lookSpread(board)).toMatchObject({ low: { value: "Zombie" }, high: { value: "Alien" } })
    expect(lookSpread({ ...board, traits: [] })).toBeNull()
  })
  it("a failed read says so", async () => {
    m.board.mockResolvedValue({ ok: false, error: "x" })
    expect(await html(BallerzTraitsTab())).toContain('data-state="read-failed"')
  })
  it("every trait section can be jumped to", () => {
    const { container } = render(<BallerzTraits board={board} />)
    for (const a of container.querySelectorAll('a[href^="#"]')) expect(container.querySelector(a.getAttribute("href")!)).not.toBeNull()
  })
})

describe("pieces", () => {
  it("look-alikes name what is shared, and show nothing on a failed read", () => {
    const out = renderToStaticMarkup(<SimilarBallerz similar={{ ok: true, value: [{ baller, shared: [{ trait: "hair", value: "Afro" }, { trait: "body", value: "Zombie" }] }] }} />)
    expect(out).toContain("Same Afro, Zombie")
    expect(renderToStaticMarkup(<SimilarBallerz similar={{ ok: false, error: "x" }} />)).toBe("")
  })
  it("each accessory gets its own count; without the counts the row keeps the exact combination", () => {
    expect(accessoryRows("Headband, Goggles", 4, new Map([["Headband", 3076], ["Goggles", 119]]))).toEqual([
      expect.objectContaining({ label: "Accessory", value: "Headband", n: 3076 }), expect.objectContaining({ value: "Goggles", n: 119 }),
    ])
    expect(accessoryRows("Headband, Goggles", 4, null)).toEqual([expect.objectContaining({ label: "Accessories", value: "Headband, Goggles", n: 4 })])
  })
  it("the squad states payroll and cap and promises no win; the checklist links what is missing", () => {
    const pick = (id: string) => ({ baller: { nftId: id, templateId: 5, name: `Baller #${id}`, team: "A", role: "Player", shooting: 80, playmaking: 80, defense: 80, dunks: 80 }, salary: 5, sneaker: null, skills: { shooting: 80, playmaking: 80, defense: 80, dunks: 80 } })
    const out = renderToStaticMarkup(<PickupSquad squad={{ picks: [pick("1"), pick("2"), pick("3")], payroll: 15, cap: 21, total: 960, sameTeam: null, captains: 0 }} partial={false} />)
    expect(out).toContain("using 15 of the 21 salary cap")
    // Ballerz are not priced: a game salary must never look like money.
    expect(out).not.toMatch(/\$\d/)
    expect(out).toContain("an edge, not a win")
    const look = renderToStaticMarkup(<LookChecklist traits={[{ trait: "body", held: 1, of: 2, missing: ["Devil"] }, { trait: "hair", held: 1, of: 1, missing: [] }]} partial />)
    expect(look).toContain('href="/ballerz/market?body=Devil&amp;sort=overall"')
    expect(look).toContain("Hairstyles: all 1 held.")
    expect(look).toContain("only the Ballerz read this time")
  })
})
