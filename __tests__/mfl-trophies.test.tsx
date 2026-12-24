// @vitest-environment jsdom
// MFL Players and Clubs as trophies (2026-12-24): only what the chain says the collector holds can be pinned, nothing
// shown comes from the request, a failed read is never "not yours" or "you own none", and the slab never prints a
// Moment's words (COMMON, FMV) on an MFL item.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"

const h = vi.hoisted(() => ({ user: { id: "u1" } as unknown, wallets: { data: [{ wallet_addr: "0xBD94cade097e50ac" }], error: null } as unknown, holders: vi.fn(), holdings: vi.fn(), upserts: [] as Array<Record<string, unknown>>, challenge: null as unknown, rpc: vi.fn() }))
vi.mock("@/lib/supabase", () => {
  const from = (table: string) => {
    const b: Record<string, unknown> = {}
    for (const m of ["select", "eq", "not", "limit", "order", "neq", "is"]) b[m] = () => b
    b.upsert = (row: Record<string, unknown>) => { h.upserts.push(row); return b }
    b.maybeSingle = async () => ({ data: null, error: null })
    b.single = async () => ({ data: { id: 1 }, error: null })
    b.then = (r: (v: unknown) => void) => r(table === "saved_wallets" ? h.wallets : { data: [], error: null })
    return b
  }
  const client = { from, rpc: h.rpc }
  return { supabase: client, supabaseAdmin: client }
})
vi.mock("@/lib/auth/supabase-server", () => ({ requireUser: async () => h.user, getCurrentUser: async () => h.user }))
vi.mock("@/lib/trophy/funnel-event", () => ({ logTrophyFunnelEvent: async () => {} }))
vi.mock("@/lib/og/card-warm", () => ({ warmCardsLater: () => {} }))
vi.mock("@/lib/trophy/cases", async (orig) => ({ ...(await orig<typeof import("@/lib/trophy/cases")>()), loadOwnCase: async () => ({ ok: true, case: { id: "c", challenge: h.challenge } }), refuseClosedChallenge: () => null }))
vi.mock("@/lib/flow-items/chain", async (orig) => ({ ...(await orig<typeof import("@/lib/flow-items/chain")>()), readFromHolders: (...a: unknown[]) => h.holders(...a) }))
vi.mock("@/lib/flow-items/holdings", () => ({ readHoldings: (...a: unknown[]) => h.holdings(...a) }))
vi.mock("next/link", () => ({ default: ({ children, prefetch: _p, ...p }: Record<string, unknown> & { children: React.ReactNode }) => <a {...p}>{children}</a> }))

import { POST } from "@/app/api/profile/trophy/route"
import { GET as topMoments } from "@/app/api/profile/top-moments/route"
import TrophyPickerModal from "@/components/profile/TrophyPickerModal"
import TrophySlab, { type TrophySlabData } from "@/components/TrophySlab"
import { trophySlabHref } from "@/lib/trophy/slab-href"
import { MFL_TROPHY_COLLECTION_ID as MFL, mflEmptyPoolCopy, parseMflTrophyId } from "@/lib/trophy/mfl-item"
import { mflTrophyItem, readMflTrophyPool, refreshMflTrophies } from "@/lib/trophy/mfl-trophy"

const CDN = "https://d13e14gtps4iwl.cloudfront.net"
const player = (o: Record<string, unknown> = {}) => ({ name: "Emiliano Almanza", overall: "79", positions: "RM, LM", nationalities: "MEXICO", ...o })
const held = (kind: "player" | "club" | "pack", id: string, traits: Record<string, unknown>, o: Record<string, unknown> = {}) => ({ kind, nft_id: id, read: true, name: traits.name ?? null, image_url: `${CDN}/${kind}/${id}.png`, overall: traits.overall ? Number(traits.overall) : null, positions: null, division: traits.division ? Number(traits.division) : null, traits, ...o })
const body = (o: Record<string, unknown> = {}) => ({ slot: 1, momentId: "player:44001", collectionId: MFL, playerName: "Forged", setName: "Forged", tier: "ULTIMATE", serialNumber: 1, circulationCount: 1, fmv: 9999, badges: ["x"], thumbnailUrl: "https://evil.example/x.png", videoUrl: "https://evil.example/x.mp4", ...o })
const post = (b: unknown) => POST({ json: async () => b, headers: new Headers() } as never)
const db = { from: () => { const b: Record<string, unknown> = {}; b.select = () => b; b.eq = () => b; b.then = (r: (v: unknown) => void) => r(h.wallets); return b } }

beforeEach(() => {
  h.upserts.length = 0
  h.challenge = null
  h.wallets = { data: [{ wallet_addr: "0xBD94cade097e50ac" }, { wallet_addr: "0xbd94cade097e50ac" }, { wallet_addr: "9xQeWvG816bUx9EPjHmaT23yvVM2ZWbrrpZb9PusVFin" }], error: null }
  h.holders.mockReset().mockResolvedValue([{ id: "44001", found: true, name: "Emiliano Almanza", img: `${CDN}/players/v2/44001/card.png?co=79`, traits: player() }])
  h.holdings.mockReset()
  h.rpc.mockReset().mockResolvedValue({ data: [], error: null })
})
afterEach(() => { cleanup(); vi.unstubAllGlobals() })

describe("what one item stores", () => {
  it("a Player: rating, positions and country; a Club: division, city and country, with art a share card can decode", () => {
    expect(mflTrophyItem({ kind: "player", id: "5", name: "A B", image: `${CDN}/p.png`, traits: player({ nationalities: "BRAZIL, SAUDI_ARABIA" }) })).toEqual({ momentId: "player:5", playerName: "A B", setName: "RM/LM · Brazil / Saudi Arabia", tier: "79 OVR", thumbnailUrl: `${CDN}/p.png` })
    expect(mflTrophyItem({ kind: "club", id: "5", name: null, image: `${CDN}/u/clubs/5/logo.webp?v=8`, traits: { city: "Guayaquil", country: "ECUADOR", division: "8" } })).toEqual({ momentId: "club:5", playerName: "Club #5", setName: "Guayaquil, Ecuador", tier: "DIV 8", thumbnailUrl: `${CDN}/u/clubs/5/logo.png?v=8` })
    expect(mflTrophyItem({ kind: "player", id: "5", name: "A", image: "https://evil.example/x.png", traits: {} })).toMatchObject({ setName: null, tier: "PLAYER", thumbnailUrl: null })
  })
  it("Player and Club ids overlap, so the kind is part of the id; anything else is not an MFL trophy", () => {
    expect(parseMflTrophyId("club:79")).toEqual({ kind: "club", id: "79" })
    for (const bad of ["79", "pack:79", "player:", "player:0", "player:1/x", "player:-1", null, 79]) expect(parseMflTrophyId(bad)).toBeNull()
  })
})

describe("POST /api/profile/trophy", () => {
  it("stores what the chain says and nothing from the request, asking each saved Flow wallet once", async () => {
    expect((await post(body())).status).toBe(200)
    expect(h.holders).toHaveBeenCalledWith([{ holder: "0xbd94cade097e50ac", kind: "player", id: "44001" }])
    expect(h.upserts[0]).toMatchObject({ moment_id: "player:44001", collection_id: MFL, player_name: "Emiliano Almanza", set_name: "RM/LM · Mexico", tier: "79 OVR", thumbnail_url: `${CDN}/players/v2/44001/card.png?co=79`, edition_id: null, serial_number: null, circulation_count: null, fmv: null, badges: null, video_url: null })
  })
  it("not held is a 403; a failed chain or wallet read is an outage; neither writes", async () => {
    h.holders.mockResolvedValueOnce([{ id: "44001", found: false }])
    expect((await post(body())).status).toBe(403)
    h.holders.mockRejectedValueOnce(new Error("flow 503"))
    expect((await post(body())).status).toBeGreaterThanOrEqual(500)
    h.wallets = { data: null, error: { message: "statement timeout" } }
    expect((await post(body())).status).toBeGreaterThanOrEqual(500)
    expect((await post(body({ momentId: "44001" }))).status).toBe(403)
    expect(h.upserts).toHaveLength(0)
  })
  it("a challenge case refuses MFL before reading the chain", async () => {
    h.challenge = { title: "Dame Time", rules: {} }
    const res = await post(body({ caseId: "4930c584-bbc1-458e-83e7-a8b9e03d68e5" }))
    expect(res.status).toBe(422)
    expect((await res.json()).error).toContain("Dame Time doesn't take MFL")
    expect(h.holders).not.toHaveBeenCalled()
  })
})

describe("the picker's list", () => {
  const items = [held("player", "1", player({ name: "Low", overall: "42", nationalities: "BRAZIL" })), held("pack", "9", {}), held("player", "2", player({ name: "Top" })), held("club", "2", { name: "Star FC", division: "10", city: "Verona", country: "ITALY" }), held("club", "3", { name: "Best FC", division: "2", city: "Oslo", country: "NORWAY" }), { ...held("player", "4", {}), read: false }]
  const get = (q = "") => topMoments({ nextUrl: new URL(`https://t/api/profile/top-moments?collection=mfl${q}`) } as never)
  it("Clubs by division, then Players by rating; no Packs; pages; every word must match", async () => {
    h.holdings.mockResolvedValue({ wallet: "0xw", counts: { player: 5, club: 2, pack: 1 }, capped: true, unread: 1, items })
    const all = await readMflTrophyPool(db, "u1", { query: null, limit: 3, offset: 0 })
    expect(all.rows.map((r) => r.moment_id)).toEqual(["club:3", "club:2", "player:2"])
    expect(all.hasMore).toBe(true)
    // 1 unreadable + 2 the wallet read did not reach (8 held, 6 listed)
    expect(all.unread).toBe(3)
    expect((await readMflTrophyPool(db, "u1", { query: null, limit: 3, offset: 3 })).rows.map((r) => r.moment_id)).toEqual(["player:1"])
    expect((await readMflTrophyPool(db, "u1", { query: "brazil low", limit: 9, offset: 0 })).rows.map((r) => r.moment_id)).toEqual(["player:1"])
  })
  it("the route answers from the chain, never from the Moment index; a failed read is not an empty list", async () => {
    h.holdings.mockResolvedValue({ wallet: "0xw", counts: { club: 2 }, capped: false, unread: 0, items: items.slice(3, 5) })
    const res = await get()
    expect(res.status).toBe(200)
    expect(await res.json()).toMatchObject({ moments: [{ moment_id: "club:3" }, { moment_id: "club:2" }], hasMore: false, unread: 0 })
    expect(h.rpc).not.toHaveBeenCalled()
    h.holdings.mockRejectedValue(new Error("flow 503"))
    expect((await get()).status).toBeGreaterThanOrEqual(500)
  })
})

describe("the daily refresh", () => {
  const row = (id: number, moment_id: string, o: Record<string, unknown> = {}) => ({ id, moment_id, player_name: "Emiliano Almanza", set_name: "RM/LM · Mexico", tier: "79 OVR", thumbnail_url: `${CDN}/players/v2/44001/card.png?co=79`, ...o })
  const fake = (rows: unknown[], writeError: unknown = null) => {
    const writes: Array<{ patch: Record<string, unknown>; where: Array<[string, unknown]> }> = []
    return { writes, from: () => {
      const b: Record<string, unknown> = {}
      let w: (typeof writes)[number] | null = null
      b.select = () => b; b.order = () => b
      b.eq = (c: string, v: unknown) => { w?.where.push([c, v]); return b }
      b.limit = async () => ({ data: rows, error: null })
      b.update = (patch: Record<string, unknown>) => { w = { patch, where: [] }; writes.push(w); return b }
      b.then = (r: (v: unknown) => void) => r(writeError ? { data: null, error: writeError } : { data: [{ id: 1 }], error: null })
      return b
    } }
  }
  it("rewrites only what changed, matching the pin it read; an item the contract did not return is counted, not blanked", async () => {
    const d = fake([row(1, "player:44001"), row(2, "player:44001", { tier: "78 OVR" }), row(3, "club:7"), row(4, "player:8")])
    const runScript = vi.fn(async (code: string) => (code.includes("getClubData") ? { "7": { name: "Best FC", image: `${CDN}/u/clubs/7/logo.webp?v=1`, traits: { city: "Oslo", country: "NORWAY", division: "1" } } } : { "44001": player() }))
    expect(await refreshMflTrophies(d, { runScript })).toEqual({ pinned: 4, updated: 2, missing: 1 })
    expect(d.writes.map((w) => [w.where, w.patch.tier])).toEqual([[[["id", 2], ["moment_id", "player:44001"]], "79 OVR"], [[["id", 3], ["moment_id", "club:7"]], "DIV 1"]])
  })
  it("nothing pinned asks the chain nothing; a failed read or write throws", async () => {
    const runScript = vi.fn(async () => ({}))
    expect(await refreshMflTrophies(fake([]), { runScript })).toEqual({ pinned: 0, updated: 0, missing: 0 })
    expect(runScript).not.toHaveBeenCalled()
    await expect(refreshMflTrophies(fake([row(1, "player:1")]), { runScript: async () => { throw new Error("flow 429") } })).rejects.toThrow("flow 429")
    await expect(refreshMflTrophies(fake([row(2, "player:44001", { tier: "x" })], { message: "timeout" }), { runScript: async () => ({ "44001": player() }) })).rejects.toThrow("timeout")
  })
})

describe("what the collector sees", () => {
  const slab = (o: Partial<TrophySlabData>) => ({ id: 1, slot: 1, moment_id: "player:44001", edition_id: null, player_name: "Emiliano Almanza", set_name: "RM/LM · Mexico", serial_number: null, circulation_count: null, tier: "79 OVR", thumbnail_url: `${CDN}/c.png`, video_url: null, fmv: null, fmv_confidence: null, badges: null, note: null, collection_id: MFL, collection_slug: "mfl", collection_display_name: "MFL", play_description: null, team_name: null, series: null, pinned_at: null, acquired_price: null, acquisition_method: null, ...o }) as TrophySlabData
  it("the slab links to the MFL page, shows the whole card, and prints neither COMMON nor FMV", () => {
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, json: async () => ({}) })))
    const { container } = render(<TrophySlab slab={slab({})} slot={1} mode="public" />)
    expect(container.querySelector('a[href="/mfl/item/player/44001"]')).toBeTruthy()
    expect(container.textContent).toContain("79 OVR")
    expect(container.textContent).not.toMatch(/COMMON|FMV|—/)
    expect((container.querySelector("img") as HTMLImageElement).style.objectFit).toBe("contain")
    expect(trophySlabHref({ moment_id: "44001", collection_id: MFL })).toEqual({ kind: "none" })
  })
  const open = (moments: unknown, props: Record<string, unknown> = {}) => {
    const calls: Array<[string, RequestInit | undefined]> = []
    vi.stubGlobal("fetch", vi.fn(async (url: unknown, init?: RequestInit) => { calls.push([String(url), init]); return (String(url).includes("collection=mfl") ? moments : { ok: true, status: 200, json: async () => ({ moments: [], hasMore: false }) }) as Response }))
    render(<TrophyPickerModal slot={2} ownerKey={null} onClose={() => {}} onPinned={() => {}} savedChains={["flow"]} {...props} />)
    return calls
  }
  it("the MFL chip lists rating and division, and a pick sends the item's own id", async () => {
    const calls = open({ ok: true, status: 200, json: async () => ({ moments: [{ moment_id: "club:2", collection_id: MFL, collection_slug: "mfl", wallet_address: "0xw", player_name: "Star FC", set_name: "Verona, Italy", tier: "DIV 10", serial_number: null, mint_count: null, fmv_usd: null, image_url: null, is_locked: false, series_number: null, edition_key: null }], hasMore: false, unread: 4 }) })
    fireEvent.click(await screen.findByTitle("MFL"))
    fireEvent.click(await screen.findByText("Star FC"))
    expect(screen.getByText("DIV 10")).toBeTruthy()
    expect(screen.queryByText("FMV unknown")).toBeNull()
    fireEvent.click(screen.getByText("Pin trophy"))
    await waitFor(() => expect(calls.some(([u]) => u === "/api/profile/trophy")).toBe(true))
    expect(JSON.parse(String(calls.find(([u]) => u === "/api/profile/trophy")![1]!.body))).toMatchObject({ slot: 2, momentId: "club:2", collectionId: MFL })
  })
  it("a failed read, an empty wallet and no Flow wallet are three different answers", async () => {
    open({ ok: false, status: 503, json: async () => ({}) })
    fireEvent.click(await screen.findByTitle("MFL"))
    expect(await screen.findByText(/Couldn.t load your MFL Players and Clubs/)).toBeTruthy()
    cleanup()
    open({ ok: true, status: 200, json: async () => ({ moments: [], hasMore: false, unread: 0 }) })
    fireEvent.click(await screen.findByTitle("MFL"))
    expect(await screen.findByText("No MFL Players or Clubs in your saved wallets.")).toBeTruthy()
    expect(mflEmptyPoolCopy(["solana"])).toContain("haven’t added a Flow wallet")
    expect(mflEmptyPoolCopy(null)).not.toContain("haven’t added")
  })
  it("a challenge case does not offer MFL", async () => {
    open({ ok: true, status: 200, json: async () => ({ moments: [] }) }, { challengeSlug: "dame-time", caseId: "c" })
    expect(await screen.findByTitle("All")).toBeTruthy()
    expect(screen.queryByTitle("MFL")).toBeNull()
  })
})
