import { beforeEach, describe, expect, it, vi } from "vitest"

// lib/flow-items/sneakerz-read.ts (BALLERZ Sneakerz, 2026-12-11) promises THREE states and never a
// fabricated value: { ok: false } when the read failed or came back in an unexpected shape,
// { ok: true, value: null } for an unknown template, and rows otherwise. Each reader is held to it.

type Result = { data?: unknown; error?: { message: string } | null; count?: number | null }
const state = vi.hoisted(() => ({ queue: [] as Array<Result | Error>, calls: [] as Array<[string, unknown[]]> }))

function builder() {
  const b: Record<string, unknown> = {}
  for (const m of ["from", "select", "eq", "gt", "in", "order", "range", "maybeSingle"]) {
    b[m] = (...args: unknown[]) => {
      state.calls.push([m, args])
      return b
    }
  }
  b.rpc = (...args: unknown[]) => {
    state.calls.push(["rpc", args])
    return b
  }
  b.then = (res: (v: Result) => unknown, rej: (e: unknown) => unknown) => {
    const next = state.queue.shift() ?? { data: null, error: null }
    return next instanceof Error ? Promise.reject(next).then(res, rej) : Promise.resolve(next).then(res, rej)
  }
  return b
}

vi.mock("@/lib/supabase", () => ({ supabaseAdmin: new Proxy({}, { get: (_t, k) => (builder() as Record<string, unknown>)[k as string] }) }))

import { readHeldSneakerz, readSneakerProfile, readSneakerTemplateForNft, readSneakerz, readSneakerzFacets, readSneakerzSummary, sneakerTitle } from "@/lib/flow-items/sneakerz-read"

const row = { template_id: "30709", sneaker_number: "20678", title: "Sneakerz #20678", rarity: "Custom", design: "Lowtop", style: "NYC", enhancement: "None", accessory: "Pigeon", background: "NYC", team: null, dripfactor: "4", jump: "73", image_url: null }

beforeEach(() => {
  state.queue = []
  state.calls = []
})

const called = (m: string) => state.calls.filter(([n]) => n === m).map(([, a]) => a)

describe("readSneakerz", () => {
  it("filters, sorts by Gaia's rarity tier, clamps the page, and numbers the row", async () => {
    state.queue.push({ data: [row], error: null, count: 732 })
    const r = await readSneakerz({ rarity: "Custom", design: "Lowtop", enhancement: "None", team: "Portland Bats", number: 20678, sort: "rarity", limit: 500, offset: -3 })
    expect(r).toEqual({ ok: true, value: { rows: [expect.objectContaining({ template_id: 30709, sneaker_number: 20678, jump: 73, dripfactor: 4 })], total: 732 } })
    expect(called("eq")).toEqual([["rarity", "Custom"], ["design", "Lowtop"], ["enhancement", "None"], ["team", "Portland Bats"], ["sneaker_number", 20678]])
    expect(called("order")[0]).toEqual(["rarity_tier", { ascending: true, nullsFirst: false }])
    expect(called("range")).toEqual([[0, 95]])
  })

  it("jump and drip sort highest first; the default is by number; an unknown count is null, never 0", async () => {
    for (const [sort, col] of [["jump", "jump"], ["drip", "dripfactor"], ["traits", "rarity_rank"], [undefined, "sneaker_number"]] as const) {
      state.calls = []
      state.queue.push({ data: [], error: null, count: null })
      expect(await readSneakerz(sort ? { sort } : {})).toEqual({ ok: true, value: { rows: [], total: null } })
      expect(called("order")[0][0]).toBe(col)
    }
  })

  it("a failed or thrown read is ok:false", async () => {
    state.queue.push({ data: null, error: { message: "down" } })
    expect(await readSneakerz()).toEqual({ ok: false, error: "down" })
    state.queue.push(new Error("timeout"))
    expect(await readSneakerz()).toEqual({ ok: false, error: "timeout" })
  })

  // 2026-12-25: a counted range past the end is 416 / PGRST103 from PostgREST. It was read as a failure
  // ("Couldn't load the Sneakerz catalog right now"); it is an empty page.
  it("a page past the end is an empty page, not a failed read; the first page and other errors are unchanged", async () => {
    const beyond = () => ({ data: null, error: { message: "Requested range not satisfiable", code: "PGRST103" } })
    state.queue.push(beyond())
    expect(await readSneakerz({ number: 5, offset: 48 })).toEqual({ ok: true, value: { rows: [], total: null } })
    state.queue.push(beyond())
    expect(await readSneakerz({ number: 5, offset: 0 })).toEqual({ ok: false, error: "Requested range not satisfiable" })
    state.queue.push({ data: null, error: { message: "down" } })
    expect(await readSneakerz({ offset: 48 })).toEqual({ ok: false, error: "down" })
  })
})

describe("readSneakerzFacets", () => {
  it("returns the facets, and an unexpected shape or failure is ok:false", async () => {
    state.queue.push({ data: { total: 20735, nfts: 20736, rarities: [{ v: "Iconic", n: "501" }], designs: [], enhancements: null, teams: [{ v: "Portland Bats", n: 120 }] }, error: null })
    expect(await readSneakerzFacets()).toEqual({ ok: true, value: { total: 20735, nfts: 20736, rarities: [{ v: "Iconic", n: 501 }], designs: [], enhancements: [], teams: [{ v: "Portland Bats", n: 120 }] } })
    state.queue.push({ data: { total: null, rarities: [] }, error: null })
    expect(await readSneakerzFacets()).toEqual({ ok: false, error: "sneakerz facets: unexpected shape" })
    state.queue.push({ data: null, error: { message: "down" } })
    expect(await readSneakerzFacets()).toEqual({ ok: false, error: "down" })
  })
})

describe("readSneakerProfile", () => {
  const prof = { sneaker: row, total: 20735, jump_rank: 15831, counts: { rarity: 732 }, nft: { nft_id: 37627, holder_address: "0xf5dac02e7209e709", holder_checked_at: "t", username: "will_da_sneak", label: null }, sales: { n: 2, last_price_usd: "12.5", last_sold_at: "2026-03-01T00:00:00Z", last_venue: "dapper" } }

  it("parses the profile with its holder and recorded sales", async () => {
    state.queue.push({ data: prof, error: null })
    const r = await readSneakerProfile(30709)
    expect(r).toMatchObject({ ok: true, value: { total: 20735, jump_rank: 15831, nft: { nft_id: 37627, username: "will_da_sneak" }, sales: { n: 2, last_price_usd: 12.5, last_venue: "dapper" } } })
    expect(called("rpc")).toEqual([["get_sneaker_profile", { p_template_id: 30709 }]])
  })

  it("no NFT known: holder and sales are null, never zero", async () => {
    state.queue.push({ data: { ...prof, nft: null, sales: null }, error: null })
    expect(await readSneakerProfile(30709)).toMatchObject({ ok: true, value: { nft: null, sales: null } })
  })

  it("an unknown template is null; a failure or bad shape is ok:false", async () => {
    state.queue.push({ data: null, error: null })
    expect(await readSneakerProfile(1)).toEqual({ ok: true, value: null })
    state.queue.push({ data: { total: 1 }, error: null })
    expect(await readSneakerProfile(1)).toEqual({ ok: false, error: "sneaker profile: unexpected shape" })
    state.queue.push({ data: null, error: { message: "down" } })
    expect(await readSneakerProfile(1)).toEqual({ ok: false, error: "down" })
  })
})

describe("readSneakerTemplateForNft", () => {
  it("returns the template, null for an unread NFT, ok:false on failure", async () => {
    state.queue.push({ data: { template_id: "30709" }, error: null })
    expect(await readSneakerTemplateForNft(37627)).toEqual({ ok: true, value: 30709 })
    expect(called("eq")).toContainEqual(["kind", "sneaker"])
    state.queue.push({ data: null, error: null })
    expect(await readSneakerTemplateForNft(1)).toEqual({ ok: true, value: null })
    state.queue.push({ data: null, error: { message: "down" } })
    expect(await readSneakerTemplateForNft(1)).toEqual({ ok: false, error: "down" })
  })
})

describe("readSneakerzSummary", () => {
  it("parses the census with the EVM count apart; a failure or bad shape is ok:false", async () => {
    state.queue.push({ data: { total: 20735, located: 20595, holders: 3743, system_held: 0, evm_held: 3, evm_wallets: 2, oldest_check: null, by_rarity: [{ rarity: "Iconic", n: 501, located: 500 }], top: [{ holder_address: "0xf5dac02e7209e709", username: null, sneakerz: "900", iconic: 2, legendary: 9, team_colorways: 30 }] }, error: null })
    expect(await readSneakerzSummary(5)).toEqual({ ok: true, value: expect.objectContaining({ located: 20595, evm_held: 3, evm_wallets: 2, top: [expect.objectContaining({ sneakerz: 900 })] }) })
    state.queue.push({ data: { total: 1, top: null, by_rarity: [] }, error: null })
    expect(await readSneakerzSummary()).toEqual({ ok: false, error: "sneakerz summary: unexpected shape" })
    state.queue.push(new Error("boom"))
    expect(await readSneakerzSummary()).toEqual({ ok: false, error: "boom" })
  })
})

describe("sneakerTitle", () => {
  it("names by number, else by title", () => {
    expect(sneakerTitle({ sneaker_number: 5, title: "x" })).toBe("Sneaker #5")
    expect(sneakerTitle({ sneaker_number: null, title: "Sneakerz #5" })).toBe("Sneakerz #5")
    expect(sneakerTitle({ sneaker_number: null, title: null })).toBe("Sneaker")
  })
})

describe("readHeldSneakerz", () => {
  it("joins the wallet's Sneaker NFTs to their catalog rows", async () => {
    state.queue.push({ data: [{ nft_id: 37627, template_id: 30709 }, { nft_id: 1, template_id: null }], error: null })
    state.queue.push({ data: [row], error: null })
    expect(await readHeldSneakerz("0xf5dac02e7209e709")).toEqual({ ok: true, value: { complete: true, rows: [expect.objectContaining({ nft_id: 37627, template_id: 30709, jump: 73 })] } })
    expect(called("eq")).toContainEqual(["holder_address", "0xf5dac02e7209e709"])
  })

  it("a wallet past the cap, or an NFT whose template is missing, is not complete; a failed read is ok:false", async () => {
    state.queue.push({ data: Array.from({ length: 1000 }, (_, i) => ({ nft_id: i, template_id: 30709 })), error: null })
    state.queue.push({ data: [row], error: null })
    const capped = await readHeldSneakerz("0xa", 1000)
    expect(capped).toMatchObject({ ok: true, value: { complete: false } })
    state.queue.push({ data: [{ nft_id: 9, template_id: 999 }], error: null })
    state.queue.push({ data: [], error: null })
    expect(await readHeldSneakerz("0xa")).toEqual({ ok: true, value: { rows: [], complete: false } })
    state.queue.push({ data: null, error: { message: "down" } })
    expect(await readHeldSneakerz("0xa")).toEqual({ ok: false, error: "down" })
  })
})

