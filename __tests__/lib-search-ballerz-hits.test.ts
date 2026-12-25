import { beforeEach, describe, expect, it, vi } from "vitest"
// BALLERZ in site search (2026-12-24, lib/search/ballerz-hits.ts).
const m = vi.hoisted(() => ({ board: vi.fn(), ballerz: vi.fn(), sneakerz: vi.fn(), catalog: [] as unknown[] }))
vi.mock("next/cache", () => ({ unstable_cache: (fn: unknown) => fn }))
vi.mock("@/lib/supabase", () => ({ supabaseAdmin: { rpc: async (fn: string) => ({ data: fn === "rpc_search_catalog" ? m.catalog : [], error: null }), from: () => ({ select: async () => ({ data: [], error: null }) }) } }))
vi.mock("@/lib/flow-items/ballerz-traits-read", () => ({ readBallerzTraitBoard: () => m.board() }))
vi.mock("@/lib/flow-items/read", async (o) => ({ ...(await o<typeof import("@/lib/flow-items/read")>()), readBallerz: (q: unknown) => m.ballerz(q), searchItems: async () => ({ ok: true, value: [] }) }))
vi.mock("@/lib/flow-items/sneakerz-read", async (o) => ({ ...(await o<typeof import("@/lib/flow-items/sneakerz-read")>()), readSneakerz: (q: unknown) => m.sneakerz(q) }))

import { GET } from "@/app/api/search/route"
import { ballerzHits, matchTeams, parseBallerzQuery } from "@/lib/search/ballerz-hits"
import { searchKindLabel } from "@/lib/search/href"
import type { TraitBoard } from "@/lib/flow-items/ballerz-traits"

const t = (trait: string, value: string, n: number) => ({ trait, value, n }) as never
const board = { total: 9902, ratings: {}, traits: [t("team", "Portland Bats", 222), t("team", "Portland Creatures", 246), t("team", "New York Golden Bulls", 222), t("body", "Zombie", 295), t("body", "Bright Zombie", 53), t("face", "Tongue Out", 11), t("accessory", "None", 3372)] } as unknown as TraitBoard
const req = (qs: string) => ({ nextUrl: new URL("http://localhost/api/search" + qs) }) as never

beforeEach(() => {
  m.catalog = []
  m.board.mockResolvedValue({ ok: true, value: board })
  m.ballerz.mockReset(); m.ballerz.mockResolvedValue({ ok: true, value: { rows: [{ template_id: 1741, baller_number: 1769, team: "Seattle Scream", overall: 84.8, image_url: null }], total: 1 } })
  m.sneakerz.mockResolvedValue({ ok: true, value: { rows: [{ template_id: 30709, sneaker_number: 6374, rarity: "Common", design: "Trainer", image_url: null }], total: 1 } })
})

it("a face is found by name when BALLERZ is named", async () => {
  const r = await ballerzHits(parseBallerzQuery("tongue out ballerz", null)!)
  expect(r).toMatchObject({ ok: true, value: [expect.objectContaining({ label: "Tongue Out" })] })
  expect(JSON.stringify(r)).toContain("11 Ballerz have this face")
})

describe("parseBallerzQuery", () => {
  it("takes a number only when BALLERZ is named or searched", () => {
    for (const q of ["baller 1769", "Ballerz #1769", "baller#1769"]) expect(parseBallerzQuery(q, null)).toMatchObject({ kind: "baller", number: 1769 })
    expect(parseBallerzQuery("sneakerz 6374", null)).toMatchObject({ kind: "sneaker", number: 6374 })
    expect(parseBallerzQuery("1769", null)).toBeNull()
    expect(parseBallerzQuery("1769", "ballerz")).toMatchObject({ number: 1769 })
  })
  it("another collection's scope never asks BALLERZ", () => {
    expect(parseBallerzQuery("baller 1769", "nba-top-shot")).toBeNull()
  })
})

describe("teams", () => {
  it("a nickname or the whole name finds a team; a bare city does not", () => {
    const names = (words: string, named = false) => matchTeams(board, { words, named }).map((x) => x.team)
    expect(names("bats")).toEqual(["Portland Bats"])
    expect(names("golden bulls")).toEqual(["New York Golden Bulls"])
    expect(names("portland bats")).toEqual(["Portland Bats"])
    expect(names("portland")).toEqual([])
    expect(names("port")).toEqual([])
    expect(names("portland", true)).toEqual(["Portland Bats", "Portland Creatures"])
  })
})

describe("ballerzHits", () => {
  it("a number leads to the Baller's own page", async () => {
    const r = await ballerzHits(parseBallerzQuery("baller 1769", null)!)
    expect(r).toMatchObject({ ok: true, value: [{ kind: "baller", label: "Baller #1769", sublabel: "Seattle Scream · 84.8 OVR", href: "/ballerz/item/baller/t1741", collection: "ballerz" }] })
  })
  it("a look needs BALLERZ named, and never offers None", async () => {
    expect(await ballerzHits(parseBallerzQuery("zombie", null)!)).toEqual({ ok: true, value: [] })
    const r = await ballerzHits(parseBallerzQuery("zombie ballerz", null)!)
    expect(r.ok && r.value.map((x) => x.href)).toEqual(["/ballerz/market?body=Bright+Zombie&sort=overall", "/ballerz/market?body=Zombie&sort=overall"])
    expect(await ballerzHits(parseBallerzQuery("none ballerz", null)!)).toEqual({ ok: true, value: [] })
  })
  it("the name alone leads to the catalog", async () => {
    expect(await ballerzHits(parseBallerzQuery("ballerz", null)!)).toMatchObject({ value: [{ href: "/ballerz/market" }] })
  })
})

describe("/api/search", () => {
  it("adds BALLERZ rows and says it searched them; a failed read adds nothing and does not claim it", async () => {
    const j = await (await GET(req("?q=baller%201769"))).json()
    expect(j.results.map((r: { kind: string }) => r.kind)).toContain("baller")
    expect(j.meta.searches).toContain("Baller, BALLERZ team or look")
    m.ballerz.mockResolvedValue({ ok: false, error: "x" })
    const f = await (await GET(req("?q=baller%201769"))).json()
    expect(f.results).toEqual([])
    expect(f.meta.searches).not.toContain("Baller, BALLERZ team or look")
  })
  it("scoped to BALLERZ, a failed read is an outage, not 'no match'", async () => {
    m.ballerz.mockResolvedValue({ ok: false, error: "x" })
    expect((await GET(req("?q=1769&collection=ballerz"))).status).toBe(503)
    m.ballerz.mockResolvedValue({ ok: true, value: { rows: [], total: 0 } })
    expect((await GET(req("?q=1769&collection=ballerz"))).status).toBe(200)
  })
  it("each kind has a plain label", () => {
    expect(["baller", "sneaker", "ballerz_team", "ballerz_look", "ballerz_page"].map((k) => searchKindLabel(k, false))).toEqual(["BALLER", "SNEAKER", "TEAM", "LOOK", "CATALOG"])
  })
})
