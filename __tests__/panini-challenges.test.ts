import { describe, it, expect, vi, beforeEach } from "vitest"

/**
 * Panini challenges (2026-12-24): the runner's page reading, the ingest payload, the sums, and the public read. Held:
 * a card list shorter than the challenge's own count is never priced; the signed-in account's HAVE / NEED never
 * leaves the page; a card nobody is selling is counted, never $0; a failed read is never "no challenges".
 */

import { challengeRow as readRow, countdownMs, endsAtIso, pskuOfHref, requiredCards, stepOf } from "../scripts/panini-challenges.mjs"
import { challengeCost, challengeNames, challengesAreStale, parseChallengePayload, toChallengesRead, type PaniniChallenge } from "@/lib/panini/challenges"

type Row = { cards: string[] | null; [k: string]: unknown }
const challengeRow = (id: number, raw: unknown, now: number) => readRow(id, raw, now) as Row
const NOW = Date.parse("2026-12-24T20:21:00Z")
const href = (n: number, serial = "") => `/marketplace-details/packcard-2420_538247_1285570${n}_2${n}${serial}.html`
const raw = (n: number, required = n) => ({
  title: " 2026 Panini NFT Prizm WNBA - Rainbow -  Lime Green - Gabriela Jaquez",
  text: `BACK\n0/${required}\nCOLLECT ALL ${required} CARDS TO EARN THIS REWARD!\nENDS IN\n3\nD\n18\nH\n39\nM\n27\nS\nCHALLENGE #1/4\nNEED`,
  hrefs: Array.from({ length: n }, (_, i) => href(i)),
  media: ["", "https://elsewhere.example/challenge/1.mp4", "https://assets.paniniamerica.net/catalog/product/challenge/4960/a.mp4#t=0.1"],
})

describe("reading Panini's challenge page (scripts/panini-challenges.mjs)", () => {
  it("reads count, countdown, step and card keys", () => {
    expect(requiredCards("Collect all 25 cards to earn this reward!")).toBe(25)
    expect(requiredCards("nothing here")).toBeNull()
    expect(countdownMs("Ends in 0 D : 02 H : 29 M : 51 S")).toBe((2 * 60 + 29) * 60000 + 51000)
    expect(countdownMs("ENDED")).toBeNull()
    expect(endsAtIso(countdownMs("ENDS IN 3 D 18 H 39 M 27 S"), NOW)).toBe("2026-12-28T15:00:00.000Z")
    expect(stepOf("CHALLENGE # 2 / 4")).toEqual({ step: 2, steps: 4 })
    expect(stepOf("a one-off")).toEqual({ step: null, steps: null })
    expect(pskuOfHref(href(1))).toBe("packcard-2420_538247_12855701_21")
    // A card the account owns may link its own serial; only the edition is kept.
    expect(pskuOfHref(href(1, "__5_49"))).toBe("packcard-2420_538247_12855701_21")
    expect(pskuOfHref("/marketplace-details/packcard-850180_12_345.html")).toBe("packcard-850180_12_345")
    expect(pskuOfHref("/marketplace/nfts.html")).toBeNull()
  })
  it("a whole list is sent; a short one is sent as unknown, never as a shorter challenge", () => {
    const row = challengeRow(4960, raw(4), NOW)
    expect(row).toMatchObject({ id: 4960, title: "2026 Panini NFT Prizm WNBA - Rainbow - Lime Green - Gabriela Jaquez", step: 1, steps: 4, cards_required: 4, reward_media_url: "https://assets.paniniamerica.net/catalog/product/challenge/4960/a.mp4" })
    expect(row.cards).toHaveLength(4)
    expect(challengeRow(4960, raw(3, 4), NOW).cards).toBeNull()
    expect(challengeRow(4960, null, NOW)).toBeNull()
  })
  it("carries nothing about the signed-in account", () => {
    expect(Object.keys(challengeRow(4960, raw(4), NOW)).sort()).toEqual(["cards", "cards_required", "ends_at", "id", "reward_media_url", "step", "steps", "title"])
  })
})

describe("the ingest payload", () => {
  it("keeps good rows, counts bad ones, and refuses a card list that does not add up", () => {
    const good = challengeRow(4960, raw(4), NOW)
    const { rows, rejected } = parseChallengePayload({ rows: [good, { ...good, id: 2, cards: good.cards!.slice(1) }, { ...good, id: "x" }, { ...good, id: 3, ends_at: "soon" }, good, { ...good, id: 4, reward_media_url: "https://evil.example/a.png", cards: ["not-a-card", ...good.cards!.slice(1)] }] })
    expect(rows.map((r) => [r.challenge_id, r.cards?.length ?? null])).toEqual([[4960, 4], [2, null], [4, null]])
    expect(rejected).toBe(3)
    expect(rows[2].reward_media_url).toBeNull()
    expect(parseChallengePayload(null)).toEqual({ rows: [], rejected: 0 })
  })
})

const card = (id: string, ask: number | null, owned: number | null = null) => ({ external_id: id, player_name: "P", set_name: "S", parallel: "S", mint_cap: 25, thumbnail_url: null, product_name: "X", fmv_usd: 9, low_ask_usd: ask, owned })
const challenge = (cards: PaniniChallenge["cards"], required = cards.length): PaniniChallenge => ({ id: 1, title: "2026 Panini NFT Track Kings Racing - Rainbow Ruby - Connor Zilisch", step: null, steps: null, cards_required: required, ends_at: "2026-12-28T15:00:00Z", cards })

describe("what finishing costs", () => {
  it("sums asks on the cards still needed and counts the ones not for sale", () => {
    expect(challengeCost(challenge([card("a", 30), card("b", 2.5), card("c", null)]))).toEqual({ known: true, have: null, need: 3, cost: 32.5, notForSale: 1, complete: false })
    expect(challengeCost(challenge([card("a", 30, 1), card("b", 2.5, 0), card("c", null, 0)]))).toEqual({ known: true, have: 1, need: 2, cost: 2.5, notForSale: 1, complete: false })
    expect(challengeCost(challenge([card("a", 30, 2)])).complete).toBe(true)
  })
  it("an unread card list is not known, and never complete", () => {
    expect(challengeCost(challenge([], 25))).toMatchObject({ known: false, have: null, complete: false })
  })
  it("names the product and the reward", () => {
    expect(challengeNames("2026 Panini NFT Track Kings Racing - Rainbow Ruby - Connor Zilisch")).toEqual({ product: "2026 Track Kings Racing", reward: "Rainbow Ruby · Connor Zilisch" })
  })
  it("three missed scans make the list old; never read is old too", () => {
    expect(challengesAreStale("2026-12-24T02:00:00Z", NOW)).toBe(false)
    expect(challengesAreStale("2026-12-23T02:00:00Z", NOW)).toBe(true)
    expect(challengesAreStale(null, NOW)).toBe(true)
  })
  it("an answer that is not the read is a failure, never an empty list", () => {
    for (const bad of [null, [], {}, { error: "x" }, { challenges: [{ id: 1 }] }]) expect(toChallengesRead(bad)).toBeNull()
    expect(toChallengesRead({ read_at: null, challenges: [] })).toMatchObject({ read_at: null, challenges: [] })
  })
})

const db = vi.hoisted(() => ({ rpc: vi.fn() }))
vi.mock("@/lib/supabase", () => ({ supabaseAdmin: db }))
import { GET } from "@/app/api/panini-challenges/route"

describe("GET /api/panini-challenges", () => {
  const get = (qs = "") => GET({ nextUrl: new URL(`https://t/api/panini-challenges${qs}`) } as never)
  beforeEach(() => { db.rpc.mockReset() })
  it("asks for the username, and keeps that answer out of the shared cache", async () => {
    db.rpc.mockResolvedValue({ data: { read_at: "2026-12-24T20:00:00Z", username: "bob", source: "seen", username_seen: true, challenges: [] }, error: null })
    const res = await get("?username=Bob")
    expect(res.status).toBe(200)
    expect(db.rpc).toHaveBeenCalledWith("get_panini_challenges", { p_username: "bob" })
    expect(res.headers.get("cache-control")).toContain("private")
    expect((await get()).headers.get("cache-control")).toContain("s-maxage")
  })
  it("a malformed username is a 400 before any read; a failed read is a 5xx without a list", async () => {
    expect((await get("?username=a%20b%3Bdrop")).status).toBe(400)
    expect(db.rpc).not.toHaveBeenCalled()
    db.rpc.mockResolvedValue({ data: null, error: { message: "boom", code: "57014" } })
    const res = await get()
    expect(res.status).toBeGreaterThanOrEqual(500)
    expect(await res.json()).not.toHaveProperty("challenges")
  })
})
