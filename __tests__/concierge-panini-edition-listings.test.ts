// 2026-10-19 — get_edition_listings had no Panini arm, so every Panini "cheapest one
// listed?" came back listings_status 'unavailable' and the concierge said the live
// check failed — about a book RPC holds (panini_market_board: the lowest ask
// re-confirmed in the last 7 days, the edition page's own ask). Same shape as the
// Candy arm's test (concierge-candy-edition-listings.test.ts).

import { describe, it, expect, beforeEach, vi } from "vitest"
import { NextRequest } from "next/server"
import { makeInstrumentedSupabaseFixture, installFetchMock, jsonRoute } from "./helpers/route-harness"
import type { ScriptTurn } from "./helpers/anthropic-fixture"

const A = vi.hoisted(() => ({
  state: { script: [] as ScriptTurn[], cursor: 0 },
  createCalls: [] as Array<{ messages: Array<{ role: string; content: unknown }> }>,
  sb: null as unknown,
}))
vi.mock("next/server", async (importOriginal) => {
  const actual = await importOriginal<typeof import("next/server")>()
  return { ...actual, after: () => {} }
})
vi.mock("@/lib/auth/supabase-server", () => ({
  getSupabaseServer: async () => ({ auth: { getUser: async () => ({ data: { user: null }, error: null }) } }),
}))
vi.mock("@/lib/pro-tier", () => ({
  checkFeatureQuota: async () => ({ allowed: true, plan: "pro", daily_limit: 200 }),
  recordFeatureUsage: async () => {},
}))
vi.mock("@supabase/supabase-js", () => ({
  createClient: () => new Proxy({}, { get: (_t, prop) => (A.sb as Record<PropertyKey, unknown>)[prop] }),
}))
vi.mock("@anthropic-ai/sdk", async () => {
  const { buildAnthropicClass } = await import("./helpers/anthropic-fixture")
  const Base = buildAnthropicClass(A.state) as new () => { messages: { create: (args: unknown) => Promise<unknown>; stream: (args: unknown) => unknown } }
  return {
    default: class {
      messages = (() => {
        const inner = new Base().messages
        return {
          create: async (args: unknown) => {
            A.createCalls.push(args as never)
            return inner.create(args)
          },
          stream: inner.stream,
        }
      })()
    },
  }
})
process.env.ANTHROPIC_API_KEY = "test-key"
const { POST } = await import("@/app/api/support-chat/route")

function post(): NextRequest {
  return new NextRequest("https://t/api/support-chat", {
    method: "POST",
    headers: new Headers({ "content-type": "application/json" }),
    body: JSON.stringify({ message: "cheapest one listed?", sessionId: `p-${Math.random()}`, collectionId: "panini-blockchain" }),
  })
}
function toolResult(): Record<string, any> {
  const blocks = A.createCalls.at(-1)?.messages.at(-1)?.content as Array<{ type: string; content: string }>
  const tr = blocks?.find((b) => b.type === "tool_result")
  if (!tr) throw new Error("no tool_result")
  return JSON.parse(tr.content)
}

const KEY = "packcard-2332_486952_12683150_87"
const EDITION = { id: "ed-estevao", external_id: KEY, player_name: "Estevao", set_name: "Base Prizms Black", tier: "ULTIMATE", circulation_count: 1, collection_id: "panini" }
const ago = (h: number) => new Date(Date.now() - h * 3600_000).toISOString()

function install(board: unknown, serials: unknown = { data: [], error: null }) {
  A.sb = makeInstrumentedSupabaseFixture({
    editions: { data: [EDITION], error: null },
    fmv_current: { data: [{ fmv_usd: 120, confidence: "HIGH", edition_id: "ed-estevao" }], error: null },
    panini_market_board: board as never,
    // fetchPaniniEditionSerials reads listed serials, then reported last sales.
    panini_card_serials: [serials, { data: [], error: null }] as never,
  }).fixture
}

beforeEach(() => {
  A.createCalls.length = 0
  A.state.script = [{ tools: [{ name: "get_edition_listings", input: { editionKey: KEY } }] }, { text: "done" }]
  A.state.cursor = 0
})

describe("get_edition_listings — Panini reads RPC's confirmed-ask board (2026-10-19)", () => {
  it("listed: the confirmed low ask is the floor, with its confirmation time and the Panini link", async () => {
    install({ data: [{ low_ask_usd: 95, listed_count: 3, ask_confirmed_at: ago(5) }], error: null })
    await POST(post())
    const r = toolResult()
    expect(r.listings_status).toBe("listed")
    expect(r.floor_ask).toBe(95)
    expect(r.listings_count).toBe(3)
    expect(r.floor_listed_at).toBeTruthy()
    expect(r.floor_buy_url).toBe(`https://nft.paniniamerica.net/marketplace-details/${KEY}.html`)
    expect(String(r.listings_note)).toMatch(/last 7 days/)
  })
  it("no confirmed ask is none_listed — the board answered — not 'unavailable'", async () => {
    install({ data: [], error: null })
    await POST(post())
    const r = toolResult()
    expect(r.listings_status).toBe("none_listed")
    expect(r.floor_ask).toBeNull()
    expect(r.floor_buy_url).toBeNull()
  })
  it("a FAILED board read is 'unavailable', never 'none_listed'", async () => {
    install({ data: null, error: { message: "canceling statement due to statement timeout" } })
    await POST(post())
    const r = toolResult()
    expect(r.listings_status).toBe("unavailable")
    expect(r.floor_ask).toBeNull()
  })
  it("a listed #1 serial is surfaced as a chase serial; a failed serial read says so instead of 'none'", async () => {
    install(
      { data: [{ low_ask_usd: 95, listed_count: 2, ask_confirmed_at: ago(5) }], error: null },
      { data: [{ serial_number: 1, mint_cap: 1, price_usd: 900, captured_at: ago(2), is_number_one: true }, { serial_number: 7, mint_cap: 1, price_usd: 95, captured_at: ago(2) }], error: null },
    )
    await POST(post())
    let r = toolResult()
    expect(r.special_serials_listed).toHaveLength(1)
    expect(r.special_serials_listed[0]).toMatchObject({ serial: 1, ask_usd: 900, tag: "#1" })
    A.createCalls.length = 0
    A.state.cursor = 0
    install({ data: [{ low_ask_usd: 95, listed_count: 2, ask_confirmed_at: ago(5) }], error: null }, { data: null, error: { message: "boom" } })
    await POST(post())
    r = toolResult()
    expect(String(r.special_serials_note)).toMatch(/failed/)
  })
})

describe("check_wallet on a Panini page reads the Panini username — never a Top Shot account of the same name", () => {
  it("routes to /api/panini-collection and never calls resolve_topshot_username", async () => {
    const inst = makeInstrumentedSupabaseFixture({})
    A.sb = inst.fixture
    const f = installFetchMock([jsonRoute("/api/panini-collection", {
      username: "joe", cardsSeen: 1, listedNow: 0, editions: 1, specialSerials: 0, fmvSeenUsd: 10, fmvPricedCards: 1, lastSeenAt: ago(3), cards: [],
      profile: { walk: null, cards: [] },
    })])
    A.state.script = [{ tools: [{ name: "check_wallet", input: { walletAddress: "joe" } }] }, { text: "done" }]
    A.state.cursor = 0
    try {
      await POST(post())
      const r = toolResult()
      expect(r.status).toBe("ok")
      expect(r.username).toBe("joe")
      expect(r.seen_on_marketplace.cards_seen).toBe(1)
      expect(f.calls.some((c) => c.url.includes("/api/panini-collection?username=joe"))).toBe(true)
      expect(inst.rpcCalls.some((c) => c.name === "resolve_topshot_username")).toBe(false)
      expect(inst.rpcCalls.some((c) => c.name === "get_wallet_collection_snapshot")).toBe(false)
    } finally {
      f.restore()
    }
  })
  it("a Flow address on Panini is refused — Panini has no wallets", async () => {
    A.sb = makeInstrumentedSupabaseFixture({}).fixture
    A.state.script = [{ tools: [{ name: "check_wallet", input: { walletAddress: "0x0b2a3299cc857e29" } }] }, { text: "done" }]
    A.state.cursor = 0
    await POST(post())
    expect(toolResult().status).toBe("unsupported_collection")
  })
})

describe("wallet and team tools on a Panini page say what Panini lacks — never 'none found' (2026-10-19)", () => {
  // Panini owners are usernames (no wallets). Without these guards a name resolved as a TOP SHOT
  // username (another person's wallet). Re-pinned 2026-10-25 (premise changed): the TEAM tools left
  // this list — panini_edition_team_keys now places Panini cards on franchises — and are pinned below.
  // Re-pinned 2026-10-26 (premise changed): analyze_wallet_holdings and find_quirky_serials both
  // ANSWER Panini now, over the Panini username. The property this block exists for still holds and
  // is still exercised: neither ever resolves a name as a Top Shot username.
  it.each([
    ["find_quirky_serials", { walletAddress: "joe" }, "panini_collection_export"],
    ["analyze_wallet_holdings", { walletAddress: "joe" }, "panini_holdings_breakdown"],
  ])("%s on Panini reads the Panini username — never the Top Shot resolver", async (tool, input, rpc) => {
    const inst = makeInstrumentedSupabaseFixture({})
    A.sb = inst.fixture
    A.state.script = [{ tools: [{ name: tool, input }] }, { text: "done" }]
    A.state.cursor = 0
    await POST(post())
    expect(inst.rpcCalls.some((c) => c.name === "resolve_topshot_username")).toBe(false)
    expect(inst.rpcCalls.some((c) => c.name === rpc && (c.args as any)?.p_username === "joe")).toBe(true)
  })
})

describe("Top Shot wallet tools on a Panini page never look a Panini username up as a Top Shot account (2026-10-26)", () => {
  it.each([
    ["get_set_completion_cost", { walletAddress: "joe", setName: "Gold" }, "panini_set_progress_all"],
    ["get_cheapest_sets_to_complete", { walletAddress: "joe" }, "panini_set_progress_all"],
  ])("%s answers from Panini's set tracker", async (tool, input, rpc) => {
    const inst = makeInstrumentedSupabaseFixture({})
    A.sb = inst.fixture
    A.state.script = [{ tools: [{ name: tool, input }] }, { text: "done" }]
    A.state.cursor = 0
    await POST(post())
    expect(inst.rpcCalls.some((c) => c.name === "resolve_topshot_username")).toBe(false)
    expect(inst.rpcCalls.some((c) => c.name === rpc && (c.args as any)?.p_username === "joe")).toBe(true)
  })
  it.each([
    ["check_wallet_squeeze", { walletAddress: "joe" }],
    ["get_collector_report", { walletAddress: "joe" }],
    ["get_collection_snapshot", { walletAddress: "joe" }],
  ])("%s refuses a Panini username and never resolves it as Top Shot", async (tool, input) => {
    const inst = makeInstrumentedSupabaseFixture({})
    A.sb = inst.fixture
    A.state.script = [{ tools: [{ name: tool, input }] }, { text: "done" }]
    A.state.cursor = 0
    await POST(post())
    const r = toolResult()
    expect(r.status).toBe("unsupported_collection")
    expect(String(r.message)).toMatch(/not a Top Shot account/)
    expect(inst.rpcCalls.some((c) => c.name === "resolve_topshot_username")).toBe(false)
  })
})

/** 2026-12-24 — INVERTED: get_challenges refused here because "Panini has none". It runs its own. */
describe("get_challenges on a Panini page answers from Panini's own challenges", () => {
  const card = (id: string, ask: number | null, owned: number | null) => ({ external_id: id, player_name: "Gabriela Jaquez", set_name: "Base", parallel: "Red", mint_cap: 9, thumbnail_url: null, product_name: "X", fmv_usd: 5, low_ask_usd: ask, owned })
  const read = (over: Record<string, unknown> = {}) => ({
    read_at: new Date().toISOString(), username: "joe", source: "seen", username_seen: true,
    challenges: [
      { id: 1, title: "2026 Panini NFT Prizm WNBA - Rainbow - Lime Green - Gabriela Jaquez", step: 1, steps: 4, cards_required: 3, ends_at: "2099-01-01T15:00:00Z", reward_media_url: null, cards: [card("a", 7.5, 1), card("b", 4, 0), card("c", null, 0)] },
      { id: 2, title: "2026 Panini NFT Short - Colorize - Sehorn", step: null, steps: null, cards_required: 4, ends_at: "2099-01-01T15:00:00Z", reward_media_url: null, cards: [] },
    ], ...over,
  })
  const ask = async (input: Record<string, unknown>, answer: { data: unknown; error: unknown }) => {
    const inst = makeInstrumentedSupabaseFixture({ "rpc:get_panini_challenges": answer as never })
    A.sb = inst.fixture
    A.state.script = [{ tools: [{ name: "get_challenges", input }] }, { text: "done" }]
    A.state.cursor = 0
    await POST(post())
    return { r: toolResult(), rpcs: inst.rpcCalls.map((c) => c.name) }
  }
  it("a username gets what is still needed, never a Top Shot lookup or a Top Shot challenge", async () => {
    const { r, rpcs } = await ask({ walletAddress: "joe" }, { data: read(), error: null })
    expect(r).toMatchObject({ status: "ok", collection: "panini-blockchain", active_count: 2 })
    expect(r.challenges[0]).toMatchObject({ cards_held: 1, cards_still_needed: 2, cost_of_needed_cards_on_sale_usd: 4, needed_cards_not_for_sale: 1, complete: false })
    expect(r.challenges[1]).toHaveProperty("cost_unknown")
    expect(r.challenges[1]).not.toHaveProperty("cost_of_needed_cards_on_sale_usd")
    expect(r.username_note).toContain("may hold more")
    expect(rpcs).not.toContain("resolve_topshot_username")
    expect(rpcs).not.toContain("get_active_challenges")
  })
  it("a failed read, a list never read and an old empty list never say there are none", async () => {
    expect((await ask({}, { data: null, error: { message: "boom" } })).r.status).toBe("error")
    expect((await ask({}, { data: read({ read_at: null, challenges: [] }), error: null })).r.status).toBe("not_read_yet")
    const old = (await ask({}, { data: read({ read_at: "2026-01-01T00:00:00Z", challenges: [] }), error: null })).r
    expect(old.active_count).toBeNull()
    expect(old.note).toContain("old")
    expect(old.note).not.toContain("no challenge running")
  })
})

describe("get_panini_crafting answers from the Crafting page's own read (2026-12-24)", () => {
  const card = (id: string, fmv: number | null) => ({ external_id: id, player_name: id, set_name: "Base", parallel: "Base", mint_cap: 500, thumbnail_url: null, product_name: "X", fmv_usd: fmv, low_ask_usd: 3, room: 9, owned: 1 })
  const read = (over: Record<string, unknown> = {}) => ({
    read_at: new Date().toISOString(), username: "joe", source: "seen", username_seen: true, points_per_card: 10,
    packs: [{ pack_id: "783", name: "WC Saga Stickers", price_points: 100, remaining: 40, last_sale_usd: 13, low_ask_usd: 15 }],
    events: [{ cid: 1, name: "2024 Prizm WNBA", rarity: "Common", burned: 5, remaining: 800, ends_at: "2099-01-31T15:00:00Z", cards_known: 2, low_ask_usd: 2, cards: [] }],
    mine: { copies: 3, cards: [card("cheap", 0.5), card("dear", 4), card("unpriced", null)] }, ...over,
  })
  const ask = async (input: Record<string, unknown>, answer: { data: unknown; error: unknown }) => {
    const inst = makeInstrumentedSupabaseFixture({ "rpc:get_panini_crafting": answer as never })
    A.sb = inst.fixture
    A.state.script = [{ tools: [{ name: "get_panini_crafting", input }] }, { text: "done" }]
    A.state.cursor = 0
    await POST(post())
    return toolResult()
  }
  it("values a burn at the pack's last sale and compares it with each card's FMV, never its ask", async () => {
    const r = await ask({ username: "@joe" }, { data: read(), error: null })
    expect(r).toMatchObject({ status: "ok", points_per_burned_card: 10, burned_card_value_usd: 1.3, cheapest_burnable_card_ask_usd: 2, my_burnable_copies: 3, my_cards_better_burned: 1 })
    expect(r.my_burnable_cards.map((c: any) => c.burn_pays_more_than_fmv)).toEqual([true, false, null])
    // An AGE, not a clock: given "10:00 PM PT" the model compared it with UTC and said "about 8 hours ago" (12-24).
    expect(r.read_from_panini).toMatch(/ago|just now/i)
    expect(r.products_with_burns_left[0]).toMatchObject({ product: "2024 Prizm WNBA", burns_left: 800 })
    expect(r.username_note).toContain("may hold more")
    expect(r.note).toContain("permanent")
  })
  it("no measured rate: no value and no verdict", async () => {
    const r = await ask({ username: "joe" }, { data: read({ points_per_card: null }), error: null })
    expect([r.burned_card_value_usd, r.value_basis, r.my_cards_better_burned]).toEqual([null, null, null])
    expect(r.my_burnable_cards.every((c: any) => c.burn_pays_more_than_fmv === null)).toBe(true)
    expect(r.note).toContain("give no value and no verdict")
  })
  it("a failed read, a page never read, a bad name and an unknown one never say nothing can burn", async () => {
    expect((await ask({}, { data: null, error: { message: "boom" } })).status).toBe("error")
    expect((await ask({}, { data: read({ read_at: null, events: [], packs: [], mine: null }), error: null })).status).toBe("not_read_yet")
    expect((await ask({ username: "not a name!!" }, { data: read(), error: null })).status).toBe("bad_username")
    const ghost = await ask({ username: "ghost" }, { data: read({ username_seen: false, source: null, mine: { copies: 0, cards: [] } }), error: null })
    expect(ghost).not.toHaveProperty("my_burnable_copies")
    expect(ghost.username_note).toContain("Never say they hold none")
  })
})

describe("find_quirky_serials on a Panini page scans the Panini USERNAME (2026-10-26)", () => {
  const row = (sku: string, serial: number, over: Record<string, unknown> = {}) => ({
    sku, edition_key: "packcard-1_2_3_4", player: "Caitlin Clark", set: "Base", sport: "WNBA", serial, mint_cap: 99,
    is_listed: false, ask_usd: null, last_sale_usd: null, last_sale_at: null, is_number_one: serial === 1, is_jersey_mint: false,
    is_perfect_mint: false, catalogued: true, fmv_usd: 10, ...over,
  })
  it("finds #1 / palindrome / Panini jersey-mint serials, never as a price signal", async () => {
    const inst = makeInstrumentedSupabaseFixture({ "rpc:panini_collection_export": { data: { username: "joe", source: "profile", rows: [
      row("a", 1), row("b", 121), row("c", 22, { is_jersey_mint: true }), row("d", 37),
    ] }, error: null } })
    A.sb = inst.fixture
    A.state.script = [{ tools: [{ name: "find_quirky_serials", input: { walletAddress: "joe" } }] }, { text: "done" }]
    A.state.cursor = 0
    await POST(post())
    const r = toolResult()
    expect(r.status).toBe("ok")
    expect(r.cards_scanned).toBe(4)
    expect(r.scan_complete).toBe(true)
    const kinds = r.findings.flatMap((f: any) => f.quirks.map((q: any) => q.kind))
    expect(kinds).toEqual(expect.arrayContaining(["first_serial", "palindrome", "jersey_match"]))
    expect(r.findings.some((f: any) => f.serial === 37)).toBe(false)
    expect(String(r.not_a_price_signal)).toMatch(/NO value premium/)
    expect(r.findings[0].edition_url).toMatch(/\/panini-blockchain\/edition\//)
  })
  it("a failed page fails the tool — never a partial scan reported as complete", async () => {
    const inst = makeInstrumentedSupabaseFixture({ "rpc:panini_collection_export": { data: null, error: { message: "timeout" } } })
    A.sb = inst.fixture
    A.state.script = [{ tools: [{ name: "find_quirky_serials", input: { walletAddress: "joe" } }] }, { text: "done" }]
    A.state.cursor = 0
    await POST(post())
    const r = toolResult()
    expect(r.status).toBe("error")
    expect(String(r.message)).toMatch(/never say this collector has no quirky serials/)
  })
})

describe("analyze_wallet_holdings on a Panini page answers over the Panini USERNAME (2026-10-26)", () => {
  const BD = {
    username: "spinotron", source: "profile", last_walk_at: "2026-10-26T12:17:58Z", last_complete_at: null, profile_state: "public",
    reported_total: 7585, total_cards: 7584, cards: 767, fmv_usd: 103880.5, fmv_priced_cards: 758, cards_not_on_a_team: null, cards_sport_unknown: 0,
    groups: [{ key: "WNBA", cards: 767, fmv_usd: 103880.5, fmv_priced_cards: 758 }],
    top_cards: [{ player: "Caitlin Clark", set: "Base", sport: "WNBA", fmv_usd: 900, edition_key: "packcard-1_2_3_4", confidence: "HIGH" }],
  }
  const teams = { "teams_master": { data: [{ league: "NBA", slug: "blazers", team_name: "Portland Trail Blazers" }], error: null } }
  it("reads panini_holdings_breakdown with the username — never the Top Shot resolver — and says which source it covers", async () => {
    const inst = makeInstrumentedSupabaseFixture({ "rpc:panini_holdings_breakdown": { data: BD, error: null } })
    A.sb = inst.fixture
    A.state.script = [{ tools: [{ name: "analyze_wallet_holdings", input: { walletAddress: "Spinotron", sport: "WNBA", groupBy: "sport", tier: "RARE" } }] }, { text: "done" }]
    A.state.cursor = 0
    await POST(post())
    const r = toolResult()
    expect(r.status).toBe("ok")
    expect(r.source).toBe("profile")
    expect(String(r.source_note)).toMatch(/PARTIAL/)
    expect(r.cards).toBe(767)
    expect(r.ignored_filters).toEqual(["tier"])
    expect(r.top_cards[0].edition_url).toMatch(/\/panini-blockchain\/edition\/packcard-1_2_3_4$/)
    expect(JSON.stringify(r)).not.toMatch(/HIGH|MEDIUM|confidence/)
    const call = inst.rpcCalls.find((c) => c.name === "panini_holdings_breakdown")
    expect((call?.args as any)?.p_username).toBe("Spinotron")
    expect((call?.args as any)?.p_sport).toBe("WNBA")
    expect(inst.rpcCalls.some((c) => c.name === "resolve_topshot_username" || c.name === "concierge_wallet_breakdown")).toBe(false)
  })
  it("an OLDER complete walk does not make TODAY's partial read complete (2026-10-27)", async () => {
    const inst = makeInstrumentedSupabaseFixture({ "rpc:panini_holdings_breakdown": { data: { ...BD, last_complete_at: "2026-10-19T09:00:00Z", reported_total: null }, error: null } })
    A.sb = inst.fixture
    A.state.script = [{ tools: [{ name: "analyze_wallet_holdings", input: { walletAddress: "Spinotron" } }] }, { text: "done" }]
    A.state.cursor = 0
    await POST(post())
    expect(String(toolResult().source_note)).toMatch(/PARTIAL/)
  })
  it("CONTROL: the latest walk completed → no partial caveat", async () => {
    const inst = makeInstrumentedSupabaseFixture({ "rpc:panini_holdings_breakdown": { data: { ...BD, last_complete_at: BD.last_walk_at }, error: null } })
    A.sb = inst.fixture
    A.state.script = [{ tools: [{ name: "analyze_wallet_holdings", input: { walletAddress: "Spinotron" } }] }, { text: "done" }]
    A.state.cursor = 0
    await POST(post())
    expect(String(toolResult().source_note)).not.toMatch(/PARTIAL/)
  })
  it("a team filter resolves to the franchise key and states that team counts are floors", async () => {
    const inst = makeInstrumentedSupabaseFixture({ ...teams, "rpc:panini_holdings_breakdown": { data: { ...BD, source: "seen", cards: 12, cards_not_on_a_team: 3 }, error: null } })
    A.sb = inst.fixture
    A.state.script = [{ tools: [{ name: "analyze_wallet_holdings", input: { walletAddress: "adlcards", team: "Blazers" } }] }, { text: "done" }]
    A.state.cursor = 0
    await POST(post())
    const r = toolResult()
    expect(r.status).toBe("ok")
    expect(String(r.source_note)).toMatch(/NOT the whole collection/)
    expect(r.filters.team).toBe("Portland Trail Blazers")
    expect(String(r.team_note)).toMatch(/floors/)
    expect((inst.rpcCalls.find((c) => c.name === "panini_holdings_breakdown")?.args as any)?.p_franchise_key).toBe("NBA:blazers")
  })
  it("a failed read says the check failed, and a never-seen username is 'not seen', never 'holds nothing'", async () => {
    let inst = makeInstrumentedSupabaseFixture({ "rpc:panini_holdings_breakdown": { data: null, error: { message: "timeout" } } })
    A.sb = inst.fixture
    A.state.script = [{ tools: [{ name: "analyze_wallet_holdings", input: { walletAddress: "adlcards" } }] }, { text: "done" }]
    A.state.cursor = 0
    await POST(post())
    let r = toolResult()
    expect(r.status).toBe("error")
    expect(String(r.message)).toMatch(/never say this collector holds nothing/)
    inst = makeInstrumentedSupabaseFixture({ "rpc:panini_holdings_breakdown": { data: { ...BD, source: "seen", total_cards: 0, cards: 0, groups: [], top_cards: [] }, error: null } })
    A.sb = inst.fixture
    A.state.script = [{ tools: [{ name: "analyze_wallet_holdings", input: { walletAddress: "nobody1" } }] }, { text: "done" }]
    A.state.cursor = 0
    await POST(post())
    r = toolResult()
    expect(r.status).toBe("not_seen")
    expect(String(r.message)).toMatch(/does NOT mean they hold nothing/)
  })
  it("a player typed without accents is searched with the resolver's spelling (#207)", async () => {
    const inst = makeInstrumentedSupabaseFixture({
      "rpc:resolve_player_name": { data: { status: "one", query: "luka doncic", player: { name: "Luka Dončić", labels: ["Luka Dončić"] }, namesakes: [] }, error: null },
      "rpc:panini_holdings_breakdown": { data: BD, error: null },
    })
    A.sb = inst.fixture
    A.state.script = [{ tools: [{ name: "analyze_wallet_holdings", input: { walletAddress: "adlcards", player: "luka doncic" } }] }, { text: "done" }]
    A.state.cursor = 0
    await POST(post())
    expect((inst.rpcCalls.find((c) => c.name === "panini_holdings_breakdown")?.args as any)?.p_player).toBe("Luka Dončić")
    expect((inst.rpcCalls.find((c) => c.name === "resolve_player_name")?.args as any)?.p_collection_id).toBe("d1a0a7f5-609a-49f4-a1a7-4eaac55b020b")
  })
  it("refuses a groupBy Panini has no data for (tier / series)", async () => {
    const inst = makeInstrumentedSupabaseFixture({ "rpc:panini_holdings_breakdown": { data: BD, error: null } })
    A.sb = inst.fixture
    A.state.script = [{ tools: [{ name: "analyze_wallet_holdings", input: { walletAddress: "adlcards", groupBy: "tier" } }] }, { text: "done" }]
    A.state.cursor = 0
    await POST(post())
    expect(toolResult().status).toBe("error")
    expect(inst.rpcCalls.some((c) => c.name === "panini_holdings_breakdown")).toBe(false)
  })
})

describe("team tools on a Panini page answer from the Panini team map (2026-10-25)", () => {
  // Same property as 10-19 — never a Top Shot team lookup, never "no such team" — now with data.
  const lakers = { "teams_master": { data: [
    { league: "NBA", slug: "lakers", team_name: "Los Angeles Lakers" },
    { league: "NFL", slug: "giants", team_name: "New York Giants" },
    { league: "MLB", slug: "giants", team_name: "San Francisco Giants" },
  ], error: null } }
  it.each([
    ["get_team_checklist", { team: "Lakers" }],
    ["get_team_intel", { team: "Lakers" }],
  ])("%s reads the franchise panel, states coverage, links the hub, and never touches the Top Shot resolver", async (tool, input) => {
    const inst = makeInstrumentedSupabaseFixture({
      ...lakers,
      "rpc:get_panini_franchise_panel": { data: { edition_count: 569, player_count: 40, fmv_total_usd: 9000, coverage: { sport: "Basketball", mapped: 10898, catalogued: 11085 } }, error: null },
      "rpc:get_panini_franchise_editions": { data: [{ route_slug: "packcard-1_2_3_4", player_name: "LeBron James", set_name: "Base", fmv_usd: 50, fmv_confidence: "HIGH", circulation_count: 99 }], error: null },
    })
    A.sb = inst.fixture
    A.state.script = [{ tools: [{ name: tool, input }] }, { text: "done" }]
    A.state.cursor = 0
    await POST(post())
    const r = toolResult()
    expect(r.status).toBe("ok")
    expect(r.team).toBe("Los Angeles Lakers")
    expect(String(r.hub_url)).toMatch(/\/teams\/nba\/lakers$/)
    expect(r.coverage.cards_placed_on_a_team).toBe(10898)
    expect(String(r.how_teams_are_assigned)).toMatch(/not counted/)
    expect(JSON.stringify(r)).not.toMatch(/HIGH|MEDIUM|confidence/)
    expect(inst.rpcCalls.some((c) => c.name === "get_panini_franchise_panel" && (c.args as any)?.p_team_slug === "lakers")).toBe(true)
    expect(inst.rpcCalls.some((c) => c.name === "resolve_team_name")).toBe(false)
  })
  it("a team with nothing placed is 'not placed yet', never 'no cards'", async () => {
    const inst = makeInstrumentedSupabaseFixture({ ...lakers, "rpc:get_panini_franchise_panel": { data: null, error: null }, "rpc:get_panini_franchise_editions": { data: [], error: null } })
    A.sb = inst.fixture
    A.state.script = [{ tools: [{ name: "get_team_intel", input: { team: "Lakers" } }] }, { text: "done" }]
    A.state.cursor = 0
    await POST(post())
    const r = toolResult()
    expect(r.status).toBe("none_placed_yet")
    expect(String(r.message)).toMatch(/never that Panini has no cards/)
  })
  it("a name two leagues share asks which", async () => {
    const inst = makeInstrumentedSupabaseFixture({ ...lakers })
    A.sb = inst.fixture
    A.state.script = [{ tools: [{ name: "get_team_checklist", input: { team: "Giants" } }] }, { text: "done" }]
    A.state.cursor = 0
    await POST(post())
    const r = toolResult()
    expect(r.status).toBe("ambiguous")
    expect(r.candidates).toHaveLength(2)
    expect(inst.rpcCalls.some((c) => c.name === "get_panini_franchise_panel")).toBe(false)
  })
  it("a failed panel read says the check failed, never 'no cards'", async () => {
    const inst = makeInstrumentedSupabaseFixture({ ...lakers, "rpc:get_panini_franchise_panel": { data: null, error: { message: "timeout" } } })
    A.sb = inst.fixture
    A.state.script = [{ tools: [{ name: "get_team_intel", input: { team: "Los Angeles Lakers" } }] }, { text: "done" }]
    A.state.cursor = 0
    await POST(post())
    const r = toolResult()
    expect(r.status).toBe("error")
    expect(String(r.message)).toMatch(/check failed/)
  })
})

describe("readPaniniQuirkySerialsForConcierge refuses a scan whose source changed between pages (2026-10-27)", () => {
  const page = (n: number, start: number) => Array.from({ length: n }, (_, i) => ({
    sku: `s${String(start + i).padStart(6, "0")}`, edition_key: "k", player: "P", set: "Base", serial: 1, mint_cap: 99,
    is_jersey_mint: false, catalogued: true,
  }))
  const db = (sources: string[]) => {
    let call = 0
    return { rpc: async () => {
      const i = call++
      return { data: { source: sources[i], rows: page(i < sources.length - 1 ? 1000 : 3, i * 1000) }, error: null }
    } }
  }
  it("a profile page followed by an observed page fails the tool — two reads are never stitched into one scan", async () => {
    const { readPaniniQuirkySerialsForConcierge } = await import("@/lib/concierge/panini-boards")
    const r = JSON.parse(await readPaniniQuirkySerialsForConcierge(db(["profile", "observed"]) as never, "https://x", "joe", 10))
    expect(r.status).toBe("error")
    expect(String(r.message)).toMatch(/changed while it was being read/)
  })
  it("CONTROL: the same source on every page scans every page", async () => {
    const { readPaniniQuirkySerialsForConcierge } = await import("@/lib/concierge/panini-boards")
    const r = JSON.parse(await readPaniniQuirkySerialsForConcierge(db(["profile", "profile"]) as never, "https://x", "joe", 10))
    expect(r.status).toBe("ok")
    expect(r.cards_scanned).toBe(1003)
  })
})

describe("paniniTeamEditionKeys never cuts a franchise at its page cap (2026-10-27)", () => {
  const db = (pageLen: (from: number) => number) => ({
    from: (table: string) => {
      if (table === "teams_master") {
        const q: any = { select: () => q, in: () => q, eq: () => q, limit: async () => ({ data: [{ league: "NBA", slug: "lakers", team_name: "Los Angeles Lakers" }], error: null }) }
        return q
      }
      const q: any = { select: () => q, contains: () => q, order: () => q,
        range: async (from: number) => ({ data: Array.from({ length: pageLen(from) }, (_, i) => ({ external_id: `k${from + i}` })), error: null }) }
      return q
    },
  })
  it("full pages all the way to the cap are an ERROR, not 20,000 keys presented as the whole team", async () => {
    const { paniniTeamEditionKeys } = await import("@/lib/concierge/panini-boards")
    const r = await paniniTeamEditionKeys(db(() => 1000) as never, "Lakers")
    expect(r.status).toBe("error")
  })
  it("CONTROL: a short page ends the walk with every key", async () => {
    const { paniniTeamEditionKeys } = await import("@/lib/concierge/panini-boards")
    const r = await paniniTeamEditionKeys(db((from) => (from === 0 ? 1000 : 569)) as never, "Lakers")
    expect(r.status).toBe("ok")
    expect(r.status === "ok" && r.keys.size).toBe(1569)
  })
})
