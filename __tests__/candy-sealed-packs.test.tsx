// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { cleanup, fireEvent, render, waitFor } from "@testing-library/react"
import type React from "react"

// 2026-12-24 — sealed Candy packs of every product, and the odds of a card on its own page. Pinned: a failed read is
// never "none"; zero is worded as what RPC has seen; the Binder shows nothing until there is a pack; a long list
// starts short; a card gets odds only from a pack whose contents Candy published.

vi.mock("next/link", () => ({ default: ({ children, href }: { children: React.ReactNode; href: string }) => <a href={href}>{children}</a> }))
const db = vi.hoisted(() => ({ calls: [] as Array<[string, Record<string, unknown>]>, res: { data: null as unknown, error: null as unknown } }))
vi.mock("@/lib/supabase", () => ({ supabaseAdmin: { rpc: async (fn: string, args: Record<string, unknown>) => { db.calls.push([fn, args]); return db.res } } }))
const fj = vi.hoisted(() => ({ ok: true, json: null as unknown }))
vi.mock("@/lib/analytics/fetch-json", () => ({ fetchJson: async () => ({ ok: fj.ok, json: fj.ok ? fj.json : null }) }))

import CandySealedPacks from "@/components/candy/CandySealedPacks"
import { GET } from "@/app/api/candy-sealed-packs/route"
import { candyCardPack, GOLD_THEMES } from "@/lib/candy/pack-odds"
import { CANDY_PACK_SPECS, perPackLabel } from "@/lib/candy/pack-pull-model"
import { noteSealedPacks, sealedPackRows } from "@/lib/candy/sealed-packs"
import { toWalletSealedPacks } from "@/lib/candy/wallet-sealed-packs"
import { readCandySealedPacksForConcierge } from "@/lib/concierge/candy-boards"
import type { DasAsset } from "@/lib/chains/solana/das"
import { isPublicPath } from "@/proxy"

afterEach(cleanup)
beforeEach(() => { db.calls.length = 0; db.res = { data: null, error: null }; fj.ok = true; fj.json = null })

const WALLET = "6uKecEEDfWyWY6HLkPJ2kpKUgq8HekLRjtuTatoPqCaW"
const product = (name: string, over: Record<string, unknown> = {}) => ({ name, set_slug: "s", packs: 1, listed: 0, serials: [], asks: null, lowest_ask_usd: null, last_sale_usd: null, last_sale_at: null, ...over })

describe("the wallet panel", () => {
  it("one row a product: held, listed, numbers, ask and last sale; an unread ask is a dash and a checked empty one is none", async () => {
    fj.json = { packs: 12, products: [product("2026 MLB All-Star Game ICONs", { packs: 11, listed: 2, serials: [3, 9, 12, 14, 15, 16, 17, 18, 19], asks: 12, lowest_ask_usd: "23.18", last_sale_usd: "20.5", set_slug: "2026-mlb-all-star-game-icons" }), product("Old", { asks: 0, set_slug: null })] }
    const c = render(<CandySealedPacks wallet={WALLET} />)
    await waitFor(() => expect(c.queryByTestId("candy-sealed-packs")).not.toBeNull())
    const rows = [...c.container.querySelectorAll("tbody tr")].map((r) => [...r.children].map((x) => x.textContent))
    expect(c.container.textContent).toContain("12 sealed packs from 2 Candy collections")
    expect(rows[0]).toEqual(["2026 MLB All-Star Game ICONs#3, #9, #12, #14, #15, #16, #17, #18 and 3 more", "112 listed", "$23.18", "$20.50"])
    expect(rows[1]).toEqual(["Old", "1", "none", "—"])
    expect(c.container.querySelector('a[href="/candy-mlb/set/2026-mlb-all-star-game-icons"]')).not.toBeNull()
    expect(c.container.querySelectorAll("tbody a")).toHaveLength(1)
    expect(c.queryByRole("button")).toBeNull()
  })
  it("a failed read says so on both surfaces, and never says there are none", async () => {
    fj.ok = false
    for (const quiet of [false, true]) {
      const c = render(<CandySealedPacks wallet={WALLET} quiet={quiet} />)
      await waitFor(() => expect(c.queryByTestId("candy-sealed-packs-failed")).not.toBeNull())
      expect(c.queryByTestId("candy-sealed-packs-empty")).toBeNull()
      cleanup()
    }
  })
  it("no pack: the Packs tab says what RPC has seen, the Binder stays quiet", async () => {
    fj.json = { packs: 0, products: [] }
    const c = render(<CandySealedPacks wallet={WALLET} />)
    await waitFor(() => expect(c.queryByTestId("candy-sealed-packs-empty")).not.toBeNull())
    expect(c.container.textContent).toBe("RPC has seen no sealed Candy pack in this wallet.")
    cleanup()
    const q = render(<CandySealedPacks wallet={WALLET} quiet />)
    await new Promise((r) => setTimeout(r, 20))
    expect(q.container.textContent).toBe("")
  })
  it("a long list starts with six rows and opens to all", async () => {
    fj.json = { packs: 16, products: Array.from({ length: 16 }, (_, i) => product(`P${i}`)) }
    const c = render(<CandySealedPacks wallet={WALLET} quiet />)
    await waitFor(() => expect(c.queryByRole("button")).not.toBeNull())
    expect(c.container.querySelectorAll("tbody tr")).toHaveLength(6)
    fireEvent.click(c.getByRole("button", { name: "Show all 16" }))
    expect(c.container.querySelectorAll("tbody tr")).toHaveLength(16)
  })
  it("a malformed answer is a failed read, not an empty wallet", () => {
    for (const bad of [null, [], {}, { products: [{ name: "x" }] }, { products: [product("x", { packs: 0 })] }]) expect(toWalletSealedPacks(bad)).toBeNull()
    expect(toWalletSealedPacks({ products: [] })).toEqual({ packs: 0, products: [] })
  })
})

describe("the API", () => {
  const req = (q: string) => ({ nextUrl: new URL(`https://t/api/candy-sealed-packs?${q}`) }) as never
  it("passes a Solana key through untouched, refuses anything else before a read, and a failed read is an error", async () => {
    db.res = { data: { packs: 2, products: [product("A", { packs: 2 })] }, error: null }
    const res = await GET(req(`wallet=${WALLET}`))
    expect(res.status).toBe(200)
    expect(db.calls).toEqual([["get_candy_wallet_sealed_packs", { p_wallet: WALLET }]])
    // The page parses the API's own shape with the same function.
    expect(toWalletSealedPacks(await res.json())).toMatchObject({ packs: 2, products: [{ name: "A", packs: 2, setSlug: "s" }] })
    db.calls.length = 0
    expect((await GET(req("wallet=0xbd94cade097e50ac"))).status).toBe(400)
    expect(db.calls).toHaveLength(0)
    db.res = { data: null, error: { message: "boom" } }
    expect((await GET(req(`wallet=${WALLET}`))).status).toBeGreaterThanOrEqual(500)
  })
  it("is open to a signed-out visitor, for reading only", () => {
    expect(isPublicPath("/api/candy-sealed-packs", "GET")).toBe(true)
    expect(isPublicPath("/api/candy-sealed-packs", "POST")).toBe(false)
  })
})

describe("filing the packs a walk saw", () => {
  const asset = (id: string, type: string, over: Record<string, unknown> = {}) => ({ id, burnt: false, ownership: { owner: "W1" }, grouping: [{ group_key: "collection", group_value: "COLL" }], content: { metadata: { name: `${id} (3/50)`, attributes: [{ trait_type: "Item Type", value: type }] } }, ...over }) as unknown as DasAsset
  it("keeps sealed packs only, under the chain's owner or the wallet that was read", () => {
    const assets = [asset("p", "Pack"), asset("c", "Collectible"), asset("b", "Pack", { burnt: true }), asset("n", "Pack", { ownership: {} }), asset("g", "Pack", { grouping: [] })]
    expect(sealedPackRows(assets).map((r) => [r.token_mint, r.pack_collection, r.owner])).toEqual([["p", "COLL", "W1"]])
    expect(sealedPackRows(assets, "ME").map((r) => [r.token_mint, r.owner])).toEqual([["p", "ME"], ["n", "ME"]])
  })
  it("returns a failure instead of throwing, and makes no call when there is nothing to say", async () => {
    const calls: unknown[] = []
    const ok = { rpc: async (_f: string, a: unknown) => { calls.push(a); return { data: { written: 1, removed: 2 }, error: null } } }
    expect(await noteSealedPacks(ok, [], { seenAt: "t" })).toEqual({ written: 0, removed: 0, error: null })
    expect(calls).toHaveLength(0)
    // A whole read of a wallet with no pack still has to clear the packs it used to hold.
    expect(await noteSealedPacks(ok, [], { seenAt: "t", completeWallet: "W" })).toEqual({ written: 1, removed: 2, error: null })
    expect((await noteSealedPacks({ rpc: async () => ({ data: null, error: { message: "x" } }) }, [], { seenAt: "t", gone: ["a"] })).error).toBe("x")
    expect((await noteSealedPacks({ rpc: async () => { throw new Error("net") } }, [], { seenAt: "t", gone: ["a"] })).error).toBe("net")
  })
})

describe("the odds of one card", () => {
  it("copies minted ÷ packs made, for the packs Candy described", () => {
    const at = (slug: string, supply: number) => perPackLabel(candyCardPack(slug, supply)!.perPack)
    expect(at("2026-mlb-base-series-icons", 250)).toBe("1 in 10 packs")
    expect(at("2026-mlb-base-series-icons", 15)).toBe("1 in 167 packs")
    expect(at("2026-mlb-all-star-game-icons", 225)).toBe("1 in 11 packs")
    expect(at("2026-mlb-postseason-icons", 1)).toBe("1 in 1,005 packs")
    // The Award Winners have their own set page and ship only in the Postseason pack.
    expect(candyCardPack("2026-mlb-award-winners", 25)).toMatchObject({ name: "2026 MLB Postseason ICONs", packs: 1005 })
  })
  it("the Base pack adds up too: 100 cards of 250 are 2,500 packs of ten, and 25 Rainbows of 15 are its 15 % bonus", () => {
    const b = candyCardPack("2026-mlb-base-series-icons", 250)!
    expect(100 * b.perPack).toBe(b.slots)
    expect((25 * 15) / b.packs).toBe(0.15)
  })
  it("Gold: a card's pack is its player's theme, 36 packs of six, one copy of each player a pack", () => {
    const gold = (key: string, supply: number) => candyCardPack("2026-mlb-gold-series-icons", supply, key)
    expect(gold("gold26:aaron-judge-legendary-8iGGRQDyBaFh", 1)).toMatchObject({ name: "2026 MLB Gold Series: Award Winners", packs: 36, slots: 6, priceUsd: null })
    expect(perPackLabel(gold("gold26:aaron-judge-epic", 10)!.perPack)).toBe("1 in 3.6 packs")
    expect(gold("gold26:paul-skenes-rare", 25)?.name).toContain("Aces")
    expect(gold("gold26:juan-soto-pixicons-insert", 5)?.name).toContain("Power")
    // Six themes of six, no player in two: 36 packs × 6 = the theme's 6 × (25 + 10 + 1) regular cards.
    const all = Object.values(GOLD_THEMES).flat()
    expect(Object.values(GOLD_THEMES).map((t) => t.length)).toEqual([6, 6, 6, 6, 6, 6])
    expect(new Set(all).size).toBe(36)
    // No key, or a player RPC has not tied to a theme: no odds.
    expect(gold("gold26:someone-new-rare", 25)).toBeNull()
    expect(candyCardPack("2026-mlb-gold-series-icons", 25)).toBeNull()
  })
  it("DC3 Super Power Packs: three comics a pack, so the five printings fill the packs exactly; a sixth comic gets no odds", () => {
    const at = (supply: number) => candyCardPack("dc3-super-power-packs-series-justice-league-vs-suicide-squad", supply)
    expect([5000, 4750, 2750, 1750, 750].reduce((s, c) => s + at(c)!.perPack, 0)).toBeCloseTo(3, 10)
    expect(perPackLabel(at(750)!.perPack)).toBe("1 in 6.7 packs")
    expect(at(181)).toBeNull()
    const bats = [2090, 1938, 1413, 1026, 520].map((c) => candyCardPack("dc3-super-power-packs-series-batman", c)!.perPack)
    expect(bats.reduce((s, x) => s + x, 0)).toBeCloseTo(3, 10)
    // 11,690 comics do not divide by three: RPC does not know its pack count.
    expect(candyCardPack("dc3-super-power-packs-series-superman", 3481)).toBeNull()
  })
  it("no odds without known contents: older sets, an unknown mint count", () => {
    expect(candyCardPack("2022-leadoff-icons", 850)).toBeNull()
    expect(candyCardPack("2026-mlb-base-series-icons", null)).toBeNull()
    expect(candyCardPack(null, 250)).toBeNull()
    for (const s of CANDY_PACK_SPECS) expect(candyCardPack(s.setSlug, 10)?.packs).toBe(s.packs)
  })
})

describe("the concierge", () => {
  it("answers by product, and a failed read tells it never to say none", async () => {
    const ok = await readCandySealedPacksForConcierge({ rpc: async () => ({ data: { products: [product("A", { packs: 3, listed: 1 })] }, error: null }) }, WALLET)
    expect(ok).toMatchObject({ status: "ok", packs: 3, products_total: 1, products: [{ pack: "A", held: 3, listed_for_sale: 1 }] })
    const bad = await readCandySealedPacksForConcierge({ rpc: async () => ({ data: null, error: { message: "x" } }) }, WALLET)
    expect(bad.status).toBe("error")
    expect(String(bad.message)).toContain("never say this wallet has no sealed packs")
  })
})
