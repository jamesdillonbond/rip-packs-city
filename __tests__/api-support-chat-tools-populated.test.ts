import { describe, it, expect, beforeEach, afterEach, vi } from "vitest"
import { NextRequest } from "next/server"
import {
  makeInstrumentedSupabaseFixture,
  installFetchMock,
  jsonRoute,
  type FetchStub,
} from "./helpers/route-harness"
import type { ScriptTurn } from "./helpers/anthropic-fixture"

// Concierge TOOL-ARM coverage — the DATA-SHAPING (populated-fixture) half.
//
// api-support-chat-tools.test.ts drives the guard / empty / no-data branches of
// each tool; the ~25 bespoke per-tool Supabase fixtures needed to light the
// data-shaping bodies (the maps/formatters/thresholds that turn a DB row into a
// tool_result) were the deferred gap called out in vitest.config.ts. This file
// supplies POPULATED fixtures so those success paths actually run, and asserts on
// the handler-COMPUTED fields (avg/discount/first-mint/EV-vs-price rollups), not
// just that a fixture echoed back. Same harness + mocks as the sibling file.

const A = vi.hoisted(() => ({
  state: { script: [] as ScriptTurn[], cursor: 0 },
  createCalls: [] as Array<{ messages: Array<{ role: string; content: unknown }> }>,
  sb: null as unknown,
  authedEmail: null as string | null,
}))

vi.mock("next/server", async (importOriginal) => {
  const actual = await importOriginal<typeof import("next/server")>()
  return { ...actual, after: () => {} }
})
vi.mock("@/lib/auth/supabase-server", () => ({
  getSupabaseServer: async () => ({
    auth: {
      getUser: async () =>
        A.authedEmail
          ? { data: { user: { id: "user-1", email: A.authedEmail } }, error: null }
          : { data: { user: null }, error: null },
    },
  }),
}))
vi.mock("@/lib/pro-tier", () => ({
  checkFeatureQuota: async () => ({ allowed: true, plan: "pro", daily_limit: 200 }),
  recordFeatureUsage: async () => {},
}))
vi.mock("@supabase/supabase-js", () => ({
  createClient: () =>
    new Proxy({}, { get: (_t, prop) => (A.sb as Record<PropertyKey, unknown>)[prop] }),
}))
vi.mock("@anthropic-ai/sdk", async () => {
  const { buildAnthropicClass } = await import("./helpers/anthropic-fixture")
  const Base = buildAnthropicClass(A.state) as new () => {
    messages: { create: (args: unknown) => Promise<unknown>; stream: (args: unknown) => unknown }
  }
  return {
    default: class {
      messages = (() => {
        const inner = new Base().messages
        return {
          create: async (args: unknown) => {
            A.createCalls.push(args as { messages: Array<{ role: string; content: unknown }> })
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

type Fixtures = Parameters<typeof makeInstrumentedSupabaseFixture>[0]
function install(fixtures: Fixtures) {
  const spy = makeInstrumentedSupabaseFixture(fixtures)
  A.sb = spy.fixture
  return spy
}

function post(message: string, extra: Record<string, unknown> = {}): NextRequest {
  return new NextRequest("https://t/api/support-chat", {
    method: "POST",
    headers: new Headers({ "content-type": "application/json" }),
    body: JSON.stringify({ message, sessionId: `pop-${Math.random()}`, ...extra }),
  })
}

function script(toolName: string, input: unknown) {
  A.state.script = [{ tools: [{ name: toolName, input }] }, { text: "done" }]
  A.state.cursor = 0
}

/** The tool_result JSON the handler produced, as fed to iteration 2. */
function toolResult(): Record<string, unknown> {
  const secondCall = A.createCalls.at(-1)
  const lastMsg = secondCall?.messages.at(-1)
  const blocks = lastMsg?.content as Array<{ type: string; content: string }>
  const tr = blocks?.find((b) => b.type === "tool_result")
  if (!tr) throw new Error("no tool_result in the follow-up model call")
  return JSON.parse(tr.content)
}

let fetchMock: ReturnType<typeof installFetchMock> | null = null
function stubFetch(stubs: FetchStub[]) {
  fetchMock = installFetchMock(stubs)
  return fetchMock
}
afterEach(() => {
  fetchMock?.restore()
  fetchMock = null
})
beforeEach(() => {
  install({})
  A.createCalls.length = 0
  A.authedEmail = null
})

const WALLET = "0xbd94cade097e50ac"

describe("concierge tools — check_wallet indexed-cache success path", () => {
  it("returns full-portfolio totals, the per-collection detail, and the standing best-offer total", async () => {
    install({
      "rpc:get_wallet_collection_snapshot": {
        data: {
          totalMoments: 42,
          totalFmv: 5123.5,
          perCollection: [{ slug: "nba_top_shot", moments: 30, fmv: 4000 }],
          topMoments: [{ player: "Dame", fmv: 900 }],
          rarest: { player: "Dame", serial: 1 },
          badgeCount: 7,
        },
        error: null,
      },
      wallet_moments_cache: {
        data: [
          { player_name: "Dame", set_name: "Base", tier: "RARE", serial_number: 1, mint_count: 499, fmv_usd: 900 },
        ],
        error: null,
      },
      "rpc:get_wallet_best_offer_total": { data: 2500, error: null },
    })
    // collectionId in the request body populates effectiveCollectionUuid so the
    // per-collection detail branch (wmc top-moments) runs.
    script("check_wallet", { walletAddress: WALLET })
    await POST(post("what's my portfolio worth?", { collectionId: "nba-top-shot" }))

    const r = toolResult()
    expect(r.status).toBe("ok")
    expect(r.source).toBe("indexed_cache")
    expect(r.total_moments_all_collections).toBe(42)
    expect(r.total_fmv_all_collections).toBe(5123.5)
    expect((r.per_collection as unknown[]).length).toBe(1)
    // The standing-best-offer total is a bid signal, folded in when > 0.
    expect(r.standing_best_offer_total_usd).toBe(2500)
    // collection_detail is built from perCollection + the wmc top-moments query.
    const cd = r.collection_detail as Record<string, unknown>
    expect(cd.total_moments).toBe(30)
    expect((cd.top_moments as Array<Record<string, unknown>>)[0]).toMatchObject({ player: "Dame", serial: 1 })
  })

  // 2026-11-04: get_wallet_collection_snapshot COALESCEs an unpriced rarest Moment's FMV to 0.
  it("an unpriced rarest holding reaches the model as fmv null, never $0; a priced one survives (control)", async () => {
    install({
      "rpc:get_wallet_collection_snapshot": {
        data: { totalMoments: 3, totalFmv: 60, perCollection: [], topMoments: [], rarest: { playerName: "Minnesota Vikings", serial: 1, mintCount: 1, fmv: 0 } },
        error: null,
      },
      "rpc:get_wallet_best_offer_total": { data: 0, error: null },
    })
    script("check_wallet", { walletAddress: WALLET })
    await POST(post("what's my rarest?"))
    const r = toolResult()
    expect((r.rarest as Record<string, unknown>).fmv).toBeNull()
    expect((r.rarest as Record<string, unknown>).playerName).toBe("Minnesota Vikings")

    A.createCalls.length = 0
    install({
      "rpc:get_wallet_collection_snapshot": {
        data: { totalMoments: 3, totalFmv: 60, perCollection: [], topMoments: [], rarest: { playerName: "Dame", serial: 1, mintCount: 1, fmv: 412.5 } },
        error: null,
      },
      "rpc:get_wallet_best_offer_total": { data: 0, error: null },
    })
    script("check_wallet", { walletAddress: WALLET })
    await POST(post("what's my rarest?"))
    expect((toolResult().rarest as Record<string, unknown>).fmv).toBe(412.5)
  })

  it("omits the best-offer total when it is zero (never surfaces a $0 bid)", async () => {
    install({
      "rpc:get_wallet_collection_snapshot": {
        data: { totalMoments: 3, totalFmv: 60, perCollection: [], topMoments: [] },
        error: null,
      },
      "rpc:get_wallet_best_offer_total": { data: 0, error: null },
    })
    script("check_wallet", { walletAddress: WALLET })
    await POST(post("portfolio?"))
    const r = toolResult()
    expect(r.status).toBe("ok")
    expect(r).not.toHaveProperty("standing_best_offer_total_usd")
    // No collectionId in the request → no per-collection detail block.
    expect(r).not.toHaveProperty("collection_detail")
  })

  it("resolves a username via the cache RPC before pulling the snapshot", async () => {
    install({
      "rpc:resolve_topshot_username": { data: { found: true, wallet_address: WALLET.slice(2) }, error: null },
      "rpc:get_wallet_collection_snapshot": {
        data: { totalMoments: 5, totalFmv: 99, perCollection: [], topMoments: [] },
        error: null,
      },
      "rpc:get_wallet_best_offer_total": { data: null, error: null },
    })
    script("check_wallet", { walletAddress: "jamesdillonbond" })
    await POST(post("what does jamesdillonbond hold"))
    const r = toolResult()
    expect(r.status).toBe("ok")
    // The bare-hex RPC result was 0x-normalized into the wallet key.
    expect(r.wallet).toBe(WALLET)
    expect(r.username_input).toBe("jamesdillonbond")
  })
})

describe("concierge tools — analyze_wallet_holdings breakdown", () => {
  it("passes the resolved wallet + filters to the breakdown RPC and shapes the result", async () => {
    const spy = install({
      "rpc:concierge_wallet_breakdown": {
        data: {
          total_moments: 30,
          total_fmv: 4000,
          groups: [{ key: "Damian Lillard", moments: 12, fmv: 2200 }],
        },
        error: null,
      },
    })
    script("analyze_wallet_holdings", { walletAddress: WALLET, groupBy: "player", limit: 5 })
    await POST(post("break my wallet down by player"))
    const r = toolResult()
    expect(r.collection).toBe("nba-top-shot")
    expect((r.groups as unknown[]).length).toBe(1)
    const call = spy.rpcCalls.find((c) => c.name === "concierge_wallet_breakdown")
    expect(call?.args).toMatchObject({ p_wallet: WALLET, p_group_by: "player", p_limit: 5 })
  })

  it("rejects an invalid groupBy without calling the breakdown RPC", async () => {
    const spy = install({})
    script("analyze_wallet_holdings", { walletAddress: WALLET, groupBy: "colour" })
    await POST(post("group by colour"))
    expect(toolResult()).toMatchObject({ status: "error" })
    expect(spy.rpcCalls.some((c) => c.name === "concierge_wallet_breakdown")).toBe(false)
  })
})

describe("concierge tools — explain_fmv", () => {
  it("shapes the plain-English explanation from the edition + latest snapshot", async () => {
    install({
      editions: { data: [{ id: "ed-1", player_name: "Dame", set_name: "Base", tier: "RARE" }], error: null },
      fmv_snapshots: {
        data: [{
          fmv_usd: 120,
          confidence: "HIGH",
          wap_usd: 110,
          floor_price_usd: 95,
          computed_at: new Date().toISOString(),
          sales_count_30d: 8,
          days_since_sale: 1,
          ask_proxy_fmv: 130,
          algo_version: "1.7.0",
        }],
        error: null,
      },
    })
    script("explain_fmv", { editionKey: "3:45" })
    await POST(post("why is this priced like that"))
    const r = toolResult()
    expect(r.status).toBe("ok")
    expect(r.player_name).toBe("Dame")
    expect(r.fmv_usd).toBe(120)
    expect(String(r.explanation)).toContain("$120.00")
    expect(String(r.explanation)).toContain("across 8 recent sales")
    // Never echoes the raw confidence enum inside the prose.
    expect(String(r.explanation)).not.toContain("HIGH")
  })

  it("⛔ a Panini edition's 0 sales count is UNKNOWN — never handed to the model as 'no sales in 30 days'", async () => {
    install({
      editions: { data: [{ id: "ed-p", player_name: "Caitlin Clark", set_name: "Prizm", tier: null, collection_id: "d1a0a7f5-609a-49f4-a1a7-4eaac55b020b" }], error: null },
      fmv_snapshots: {
        data: [{ fmv_usd: 42, confidence: "HIGH", wap_usd: 40, floor_price_usd: 38, computed_at: new Date().toISOString(), sales_count_30d: 0, days_since_sale: 3, ask_proxy_fmv: null, algo_version: "panini-1.3.0" }],
        error: null,
      },
    })
    script("explain_fmv", { editionKey: "panini:123" })
    await POST(post("why is this priced like that"))
    const r = toolResult()
    expect(r.status).toBe("ok")
    expect(r.sales_count_30d).toBeNull()
    expect(String(r.explanation)).not.toContain("30-day average")
    expect(String(r.explanation)).toContain("no 30-day sale count")
  })

  // 2026-10-19: `floor_price_usd || 0` / `wap_usd || 0` printed "$0.00" for an
  // UNKNOWN value — every Panini snapshot carries no floor (36,511 of 36,511).
  it("⛔ an unknown floor is never 'Floor price is $0.00' (Panini points at the live ask instead)", async () => {
    install({
      editions: { data: [{ id: "ed-p", player_name: "Caitlin Clark", set_name: "Prizm", tier: null, collection_id: "d1a0a7f5-609a-49f4-a1a7-4eaac55b020b" }], error: null },
      fmv_snapshots: {
        data: [{ fmv_usd: 42, confidence: "HIGH", wap_usd: null, floor_price_usd: null, computed_at: new Date().toISOString(), sales_count_30d: 0, days_since_sale: 3, ask_proxy_fmv: null, algo_version: "panini-1.3.1" }],
        error: null,
      },
    })
    script("explain_fmv", { editionKey: "panini:123" })
    await POST(post("why is this priced like that"))
    const r = toolResult()
    expect(String(r.explanation)).not.toMatch(/\$0\.00/)
    expect(String(r.explanation)).toContain("get_edition_listings")
  })

  it("⛔ a Flow edition with no average sale and no floor says so — no fabricated $0.00 for either", async () => {
    install({
      editions: { data: [{ id: "ed-2", player_name: "Dame", set_name: "Base", tier: "RARE" }], error: null },
      fmv_snapshots: {
        data: [{ fmv_usd: 12, confidence: "LOW", wap_usd: 0, floor_price_usd: null, computed_at: new Date().toISOString(), sales_count_30d: 0, days_since_sale: 90, ask_proxy_fmv: null, algo_version: "1.7.0" }],
        error: null,
      },
    })
    script("explain_fmv", { editionKey: "3:45" })
    await POST(post("why is this priced like that"))
    const r = toolResult()
    expect(String(r.explanation)).not.toMatch(/\$0\.00/)
    expect(String(r.explanation)).toContain("no 30-day average sale price on record")
    expect(String(r.explanation)).toContain("no floor price")
  })

  it("CONTROL — a Top Shot edition's real 0 is still passed through as 0", async () => {
    install({
      editions: { data: [{ id: "ed-t", player_name: "Dame", set_name: "Base", tier: "RARE", collection_id: "95f28a17-224a-4025-96ad-adf8a4c63bfd" }], error: null },
      fmv_snapshots: { data: [{ fmv_usd: 5, confidence: "LOW", wap_usd: 5, floor_price_usd: 4, computed_at: new Date().toISOString(), sales_count_30d: 0, days_since_sale: 40 }], error: null },
    })
    script("explain_fmv", { editionKey: "3:47" })
    await POST(post("explain 3:47"))
    expect(toolResult().sales_count_30d).toBe(0)
  })

  // 2026-11-25: fmv_snapshots.floor_price_usd is the LOWEST SALE on a sales-priced row (only ASK_ONLY rows
  // carry an ask). "Floor price is $1.00" was said for Shaedon Sharpe 91:3100 while its cheapest listing
  // was $2.90 — a past $1 offer fill stated as a buy-now price.
  it("⛔ a sales-priced row's floor_price_usd is never called the floor — it is the lowest recent sale", async () => {
    install({
      editions: { data: [{ id: "ed-s", player_name: "Shaedon Sharpe", set_name: "Base", tier: "COMMON", collection_id: "95f28a17-224a-4025-96ad-adf8a4c63bfd" }], error: null },
      fmv_snapshots: { data: [{ fmv_usd: 2.9, confidence: "MEDIUM", wap_usd: 2.12, floor_price_usd: 1, computed_at: new Date().toISOString(), sales_count_30d: 21, days_since_sale: 2, ask_proxy_fmv: null, algo_version: "1.8.3" }], error: null },
    })
    script("explain_fmv", { editionKey: "91:3100" })
    await POST(post("why is this priced like that"))
    const r = toolResult()
    expect(String(r.explanation)).not.toMatch(/floor price is/i)
    expect(String(r.explanation)).toContain("lowest recent sale was $1.00")
    expect(r).not.toHaveProperty("floor_price_usd")
    expect(r.lowest_recent_sale_usd).toBe(1)
    expect(r).not.toHaveProperty("ask_when_priced_usd")
  })

  it("an ASK_ONLY row's floor_price_usd is the ask at pricing time, and says so", async () => {
    install({
      editions: { data: [{ id: "ed-a", player_name: "Dame", set_name: "Base", tier: "RARE", collection_id: "95f28a17-224a-4025-96ad-adf8a4c63bfd" }], error: null },
      fmv_snapshots: { data: [{ fmv_usd: 9, confidence: "ASK_ONLY", wap_usd: 9, floor_price_usd: 10, computed_at: new Date().toISOString(), sales_count_30d: 0, days_since_sale: 60, ask_proxy_fmv: 9, algo_version: "1.8.3" }], error: null },
    })
    script("explain_fmv", { editionKey: "3:48" })
    await POST(post("why is this priced like that"))
    const r = toolResult()
    expect(String(r.explanation)).toContain("cheapest listing when this was priced was $10.00")
    expect(String(r.explanation)).not.toContain("lowest recent sale")
    expect(r.ask_when_priced_usd).toBe(10)
    expect(r).not.toHaveProperty("lowest_recent_sale_usd")
  })

  it("returns not_found when the edition key resolves to nothing", async () => {
    install({ editions: { data: null, error: null } })
    script("explain_fmv", { editionKey: "9:99" })
    await POST(post("explain 9:99"))
    expect(toolResult()).toMatchObject({ status: "not_found" })
  })

  it("returns no_data when the edition exists but has no snapshot", async () => {
    install({
      editions: { data: [{ id: "ed-2", player_name: "Scoot" }], error: null },
      fmv_snapshots: { data: [], error: null },
    })
    script("explain_fmv", { editionKey: "3:46" })
    await POST(post("explain 3:46"))
    expect(toolResult()).toMatchObject({ status: "no_data" })
  })

  // An external_id is unique only within a collection (575 keys exist in both All
  // Day and Golazos). An unscoped read hit both rows, its error was dropped, and the
  // concierge told the user the edition did not exist.
  it("scopes the edition read to the active collection", async () => {
    const spy = install({
      editions: { data: [{ id: "ed-9", player_name: "Pedri" }], error: null },
      fmv_snapshots: { data: [{ fmv_usd: 3, computed_at: new Date().toISOString() }], error: null },
    })
    const eqCalls: unknown[][] = []
    const f = spy.fixture as { from: (t: string) => Record<string, unknown> }
    const baseFrom = f.from.bind(f)
    f.from = (t: string) => {
      const b = baseFrom(t)
      if (t === "editions") {
        const eq = b.eq as (...a: unknown[]) => unknown
        b.eq = (...a: unknown[]) => { eqCalls.push(a); return eq(...a) }
      }
      return b
    }
    script("explain_fmv", { editionKey: "10", collectionId: "laliga-golazos" })
    await POST(post("why is edition 10 priced like that"))
    expect(toolResult().status).toBe("ok")
    expect(eqCalls).toContainEqual(["collection_id", "06248cc4-b85f-47cd-af67-1855d14acd75"])
  })

  it("an unscoped key that matches two collections is ambiguous, never not_found", async () => {
    install({ editions: { data: [{ id: "a" }, { id: "b" }], error: null } })
    script("explain_fmv", { editionKey: "10" })
    await POST(post("explain edition 10"))
    expect(toolResult().status).toBe("ambiguous")
  })

  it("a failed edition read is an error, never not_found", async () => {
    install({ editions: { data: null, error: { message: "statement timeout" } } })
    script("explain_fmv", { editionKey: "3:45" })
    await POST(post("explain 3:45"))
    expect(toolResult().status).toBe("error")
  })

  it("a failed snapshot read is an error, never no_data", async () => {
    install({
      editions: { data: [{ id: "ed-3", player_name: "Dame" }], error: null },
      fmv_snapshots: { data: null, error: { message: "statement timeout" } },
    })
    script("explain_fmv", { editionKey: "3:45" })
    await POST(post("explain 3:45"))
    expect(toolResult().status).toBe("error")
  })
})

describe("concierge tools — get_special_serial_owners", () => {
  it("shapes the board rows with the edition URL and kind tag", async () => {
    install({
      "rpc:get_special_serial_owners_board": {
        data: [
          {
            player_name: "Dame",
            set_name: "Base",
            tier: "LEGENDARY",
            serial: 1,
            circulation_count: 99,
            tag: "#1",
            holder_address: WALLET,
            edition_fmv: 4200,
            edition_key: "3:45",
          },
        ],
        error: null,
      },
    })
    script("get_special_serial_owners", { playerName: "Dame", tag: "#1" })
    await POST(post("who owns the #1 Dame"))
    const r = toolResult()
    expect(r.status).toBe("ok")
    expect(r.total).toBe(1)
    const row = (r.rows as Array<Record<string, unknown>>)[0]
    expect(row).toMatchObject({ player: "Dame", serial: 1, kind: "#1", holder: WALLET, edition_fmv: 4200 })
    expect(String(row.edition_url)).toContain("/nba-top-shot/edition/3%3A45")
  })

  it("asks for input when no filter is provided (never dumps the whole board)", async () => {
    install({})
    script("get_special_serial_owners", {})
    await POST(post("special serials?"))
    expect(toolResult()).toMatchObject({ status: "need_input" })
  })
})

describe("concierge tools — search_serial_deals", () => {
  it("shapes the underpriced-serials board (tight estimates first, deepest discount)", async () => {
    install({
      topshot_underpriced_serials_board: {
        data: [
          {
            player_name: "Scoot", set_name: "Base", tier: "COMMON", serial_number: 7,
            circulation_count: 12000, ask_usd: 4, serial_fmv_usd: 6, edition_fmv_usd: 5,
            serial_multiplier: 1.2, discount_pct: 33, estimate_quality: "coarse",
            confidence: "MEDIUM", nft_id: "111", edition_key: "3:45", external_id: "3:45",
          },
          {
            player_name: "Dame", set_name: "Base", tier: "RARE", serial_number: 1,
            circulation_count: 499, ask_usd: 80, serial_fmv_usd: 200, edition_fmv_usd: 150,
            serial_multiplier: 2.0, discount_pct: 60, estimate_quality: "tight",
            confidence: "HIGH", nft_id: "222", edition_key: "3:46", external_id: "3:46",
          },
        ],
        error: null,
      },
    })
    script("search_serial_deals", { limit: 5 })
    await POST(post("underpriced special serials"))
    const r = toolResult()
    expect(r.status).toBe("ok")
    expect(r.source).toBe("underpriced_serials_board")
    const rows = r.rows as Array<Record<string, unknown>>
    // 'tight' estimate is sorted ahead of 'coarse' despite lower listing order.
    expect(rows[0]).toMatchObject({ player: "Dame", serial: 1, is_first_mint: true, estimate_quality: "tight" })
    expect(rows[0].buy_url).toBeTruthy()
  })

  it("listedOnly=true joins editions and computes discount vs serial-FMV", async () => {
    install({
      topshot_active_listings: {
        data: [
          {
            serial_number: 25, nft_id: "333", ask_usd: 50, serial_fmv_usd: 100, edition_key: "3:47", edition_id: "ed-3",
            editions: {
              player_name: "Ant", set_name: "Base", tier: "RARE", circulation_count: 25,
              collection_id: "95f28a17-224a-4025-96ad-adf8a4c63bfd", team_name: "Wolves", external_id: "3:47",
            },
          },
        ],
        error: null,
      },
    })
    script("search_serial_deals", { listedOnly: true, limit: 5 })
    await POST(post("all listed special serials"))
    const r = toolResult()
    expect(r.status).toBe("ok")
    expect(r.source).toBe("active_listings")
    const row = (r.rows as Array<Record<string, unknown>>)[0]
    // serial == circulation → perfect mint; discount = (100-50)/100 = 50%.
    expect(row).toMatchObject({ player: "Ant", is_perfect_mint: true, discount_pct: 50 })
  })
})

describe("concierge tools — search_live_deals", () => {
  it("routes a team query to the concierge_market_deals board", async () => {
    const spy = install({
      "rpc:concierge_market_deals": {
        data: { deals: [{ player: "Dame", ask: 5, fmv: 8, discount_pct: 37 }], count: 1 },
        error: null,
      },
    })
    script("search_live_deals", { team: "Trail Blazers", limit: 5 })
    await POST(post("best Blazers deal"))
    const r = toolResult()
    expect(r.source).toBe("deals_board")
    expect((r.deals as unknown[]).length).toBe(1)
    expect(spy.rpcCalls.some((c) => c.name === "concierge_market_deals")).toBe(true)
  })

  it("shapes sniper-feed rows for a non-team query", async () => {
    // ⚠ This fixture used `serialNumber`, which SniperDeal does not have — the
    // real field is `serial` (see the interface in app/api/sniper-feed/route.ts).
    // The handler read `d.serialNumber`, so every live deal the concierge ever
    // quoted carried `serial: undefined`, and the invented fixture made that
    // invisible: the test agreed with the bug because both used a shape
    // production never emits. Fixed on both sides 2026-08-15.
    stubFetch([
      jsonRoute("/api/sniper-feed", {
        deals: [
          {
            editionKey: "48:1652",
            playerName: "Dame",
            setName: "Archive Set",
            tier: "RARE",
            serial: 12,
            askPrice: 20,
            adjustedFmv: 35,
            discount: 43,
            source: "flowty",
            buyUrl: "https://x",
          },
        ],
      }),
    ])
    script("search_live_deals", { limit: 5, collectionId: "nba-top-shot" })
    await POST(post("any deals right now"))
    const r = toolResult()
    expect(r.status).toBe("ok")
    const row = (r.results as Array<Record<string, unknown>>)[0]
    expect(row).toMatchObject({ player: "Dame", price: 20, fmv: 35, discount_pct: 43, source: "flowty" })
    expect(row.serial).toBe(12)
    // The identifier + link that let a follow-up chain into get_edition_listings.
    expect(row.editionKey).toBe("48:1652")
    expect(row.set).toBe("Archive Set")
    expect(String(row.edition_url)).toContain("/nba-top-shot/edition/48%3A1652")
  })

  it("labels its own results as a discount board, not the full order book", async () => {
    // The conflation that produced the bad user-facing answer: an edition
    // absent from a DEAL board is not an unlisted edition.
    stubFetch([
      jsonRoute("/api/sniper-feed", {
        deals: [{ editionKey: "1:2", playerName: "Dame", tier: "RARE", serial: 1, askPrice: 20, adjustedFmv: 35, discount: 43, source: "flowty", buyUrl: "https://x" }],
      }),
    ])
    script("search_live_deals", { limit: 5 })
    await POST(post("any deals right now"))
    const r = toolResult()
    expect(String(r.note)).toMatch(/DISCOUNTED listings only/i)
    expect(String(r.note)).toMatch(/get_edition_listings/)
  })

  it("filters the feed by setName", async () => {
    stubFetch([
      jsonRoute("/api/sniper-feed", {
        deals: [
          { editionKey: "1:1", playerName: "Dame", setName: "Archive Set", tier: "RARE", serial: 1, askPrice: 20, adjustedFmv: 35, discount: 43, source: "flowty", buyUrl: "https://x" },
          { editionKey: "2:2", playerName: "Dame", setName: "Base Set", tier: "COMMON", serial: 2, askPrice: 5, adjustedFmv: 9, discount: 44, source: "flowty", buyUrl: "https://y" },
        ],
      }),
    ])
    script("search_live_deals", { limit: 5, setName: "archive" })
    await POST(post("archive set deals"))
    const rows = toolResult().results as Array<Record<string, unknown>>
    expect(rows).toHaveLength(1)
    expect(rows[0].set).toBe("Archive Set")
  })

  it("reports an ERROR when every deal source failed — an outage is not an empty market", async () => {
    // Both legs used to be swallowed into "No deals found matching those
    // criteria", so a feed outage or a Postgres timeout was reported to the
    // user as a fact about the market, on the most-used deal tool.
    stubFetch([jsonRoute("/api/sniper-feed", {}, { status: 500 })])
    install({
      cached_listings: { data: null, error: { message: "canceling statement due to statement timeout" } },
    })
    script("search_live_deals", { limit: 5, collectionId: "nba-top-shot" })
    await POST(post("any deals"))
    const r = toolResult()
    expect(r.status).toBe("error")
    expect(String(r.message)).toMatch(/do NOT say there are no deals/i)
    // The driver's own words must not reach the model verbatim.
    expect(JSON.stringify(r)).not.toMatch(/canceling statement/i)
  })

  it("will not claim 'no deals' off the thin fallback alone when the feed failed", async () => {
    // The asymmetry that a surviving mutation exposed: the sniper feed is
    // authoritative and cached_listings is a 301-row Flowty-only fallback.
    // Feed down + fallback empty is absence of evidence, not evidence of
    // absence — so it must NOT read as "there are no deals".
    stubFetch([jsonRoute("/api/sniper-feed", {}, { status: 503 })])
    install({ cached_listings: { data: [], error: null } })
    script("search_live_deals", { limit: 5, collectionId: "nba-top-shot" })
    await POST(post("any deals"))
    const r = toolResult()
    expect(r.status).toBe("error")
    expect(r.fallback_also_failed).toBe(false) // it answered; it was just empty
  })

  it("still reports no_results when the FEED succeeded and found nothing", async () => {
    // The other direction: a genuinely empty board is an honest answer and
    // must not be turned into an error, which would cry wolf on a working system.
    stubFetch([jsonRoute("/api/sniper-feed", { deals: [] })])
    install({ cached_listings: { data: null, error: { message: "boom" } } })
    script("search_live_deals", { limit: 5, collectionId: "nba-top-shot" })
    await POST(post("any deals"))
    // Feed answered -> real answer, even though the fallback errored. Erroring
    // here would cry wolf on a working system.
    expect(toolResult().status).toBe("no_results")
  })

  it("does not error when the feed failed but the catalog answered", async () => {
    // One working source is enough to make the answer real.
    stubFetch([jsonRoute("/api/sniper-feed", {}, { status: 503 })])
    install({
      cached_listings: {
        data: [{ player_name: "Scoot", set_name: "Base", tier: "COMMON", serial_number: 9, circulation_count: 12000, ask_price: 3, fmv: 5, discount: 40, badge_slugs: null, buy_url: "https://y", collection_id: null }],
        error: null,
      },
    })
    script("search_live_deals", { limit: 5, collectionId: "nba-top-shot" })
    await POST(post("any deals"))
    const r = toolResult()
    expect(r.status).toBe("ok")
    expect(r.source).toBe("catalog_fallback")
  })

  it("falls back to cached_listings when the sniper feed is empty", async () => {
    stubFetch([jsonRoute("/api/sniper-feed", { deals: [] })])
    install({
      cached_listings: {
        data: [
          { player_name: "Scoot", set_name: "Base", tier: "COMMON", serial_number: 900, circulation_count: 12000, ask_price: 3, fmv: 5, discount: 40, badge_slugs: null, buy_url: "https://y", collection_id: null },
        ],
        error: null,
      },
    })
    script("search_live_deals", { limit: 5 })
    await POST(post("deals fallback"))
    const r = toolResult()
    expect(r.status).toBe("ok")
    expect(r.source).toBe("catalog_fallback")
    expect((r.results as Array<Record<string, unknown>>)[0]).toMatchObject({ player: "Scoot", discount_pct: 40 })
  })
})

describe("concierge tools — compare_pack_value", () => {
  it("computes EV-vs-current-price economics and filters by maxPrice", async () => {
    install({
      pack_table_rows: {
        data: [
          {
            collection_slug: "nba-top-shot", collection_name: "NBA Top Shot", title: "Base Pack", tier: "COMMON",
            retail_price_usd: 9, primary_price: 9, secondary_ask: null, price_source: "primary",
            gross_ev: 18, pack_ev: 9, value_ratio: 2.0, ev_margin_pct: 100, is_positive_ev: true,
            primary_available: true, secondary_available: false, fmv_coverage_pct: 90,
          },
          {
            collection_slug: "nba-top-shot", collection_name: "NBA Top Shot", title: "Whale Pack", tier: "LEGENDARY",
            retail_price_usd: 999, primary_price: null, secondary_ask: 999, price_source: "secondary",
            gross_ev: 500, pack_ev: -499, value_ratio: 0.5, ev_margin_pct: -50, is_positive_ev: false,
            primary_available: false, secondary_available: true, fmv_coverage_pct: 80,
          },
        ],
        error: null,
      },
    })
    script("compare_pack_value", { maxPrice: 20, limit: 10 })
    await POST(post("best pack EV under $20"))
    const r = toolResult()
    expect(r.status).toBe("ok")
    const packs = r.packs as Array<Record<string, unknown>>
    // Only the $9 pack survives the maxPrice filter; the $999 one is dropped.
    expect(packs).toHaveLength(1)
    expect(packs[0]).toMatchObject({
      pack: "Base Pack",
      current_price: 9,
      ev_vs_current_price_ratio: 2,
      positive_ev_at_current_price: true,
    })
  })
})

describe("concierge tools — search_catalog_deals", () => {
  it("shapes cached_listings rows into deal cards", async () => {
    install({
      cached_listings: {
        data: [
          { player_name: "Dame", set_name: "Base", tier: "RARE", serial_number: 3, circulation_count: 499, ask_price: 40, fmv: 70, discount: 43, badge_slugs: ["rookie"], buy_url: "https://z", collection_id: null },
        ],
        error: null,
      },
    })
    script("search_catalog_deals", { player: "Dame", limit: 8 })
    await POST(post("Dame catalog deals"))
    const r = toolResult()
    expect(r.status).toBe("ok")
    expect(r.total).toBe(1)
    expect((r.results as Array<Record<string, unknown>>)[0]).toMatchObject({ player: "Dame", price: 40, fmv: 70, discount_pct: 43 })
  })
})

describe("concierge tools — get_edition_sweep", () => {
  it("resolves the edition then spreads the sweep-signal RPC result", async () => {
    install({
      editions: { data: { id: "ed-9" }, error: null },
      "rpc:get_edition_sweep_signal": {
        data: { quick_buy_sales: 20, swept_sales: 12, swept_share: 0.6 },
        error: null,
      },
    })
    script("get_edition_sweep", { editionKey: "258:8912", days: 14 })
    await POST(post("is 258:8912 being swept"))
    const r = toolResult()
    expect(r.status).toBe("ok")
    expect(r.editionKey).toBe("258:8912")
    expect(r.swept_share).toBe(0.6)
  })

  it("rejects a non setID:playID key without touching the DB", async () => {
    const spy = install({})
    script("get_edition_sweep", { editionKey: "not-a-key" })
    await POST(post("sweep for not-a-key"))
    expect(toolResult()).toMatchObject({ status: "error" })
    expect(spy.rpcCalls.some((c) => c.name === "get_edition_sweep_signal")).toBe(false)
  })

  it("returns not_found when the edition key has no Top Shot row", async () => {
    install({ editions: { data: null, error: null } })
    script("get_edition_sweep", { editionKey: "999:999" })
    await POST(post("sweep 999:999"))
    expect(toolResult()).toMatchObject({ status: "not_found" })
  })
})

describe("concierge tools — get_set_completion_cost", () => {
  it("resolves a single set and shapes the completion plan", async () => {
    install({
      sets: { data: [{ id: "set-1", name: "Base Set", series: 4, set_id_onchain: 258 }], error: null },
      "rpc:get_topshot_set_completion_plan": {
        data: {
          set_name: "Base Set", series: 4, total_plays: 50, owned_plays: 40, missing_plays: 10,
          missing_with_listing: 8, total_floor_cost: 300, total_fmv_missing: 420, cheapest_missing: 5,
          missing: [{ player_name: "Ant", tier: "COMMON", low_ask: 5, fmv_usd: 7 }],
        },
        error: null,
      },
    })
    script("get_set_completion_cost", { setName: "Base Set", walletAddress: WALLET })
    await POST(post("cost to finish Base Set"))
    const r = toolResult()
    expect(r.status).toBe("ok")
    expect(r.cost_to_complete_at_floor_usd).toBe(300)
    expect(r.missing_fmv_usd).toBe(420)
    expect((r.cheapest_first_missing as unknown[]).length).toBe(1)
  })

  it("returns ambiguous_set with candidates when the name matches multiple sets", async () => {
    install({
      sets: {
        data: [
          { id: "set-1", name: "Base Set", series: 3 },
          { id: "set-2", name: "Base Set", series: 4 },
        ],
        error: null,
      },
    })
    script("get_set_completion_cost", { setName: "Base Set", walletAddress: WALLET })
    await POST(post("finish Base Set"))
    const r = toolResult()
    expect(r.status).toBe("ambiguous_set")
    expect((r.candidates as unknown[]).length).toBe(2)
  })

  it("returns set_not_found when no set matches", async () => {
    install({ sets: { data: [], error: null } })
    script("get_set_completion_cost", { setName: "Nonexistent", walletAddress: WALLET })
    await POST(post("finish Nonexistent"))
    expect(toolResult()).toMatchObject({ status: "set_not_found" })
  })

  it("asks for the 0x address when the username cannot be resolved", async () => {
    install({
      sets: { data: [{ id: "set-1", name: "Base Set", series: 4 }], error: null },
      "rpc:resolve_topshot_username": { data: { found: false }, error: null },
    })
    script("get_set_completion_cost", { setName: "Base Set", walletAddress: "ghost-user" })
    await POST(post("finish Base Set for ghost-user"))
    expect(toolResult()).toMatchObject({ status: "username_not_resolved" })
  })
})

describe("concierge tools — check_wallet_squeeze", () => {
  it("returns the squeeze exposure summary for a wallet with cached moments", async () => {
    install({
      "rpc:get_wallet_squeeze_exposure": {
        data: { total_moments: 120, squeezed_moments: 30, buckets: [{ label: ">50% locked", count: 12 }] },
        error: null,
      },
    })
    script("check_wallet_squeeze", { walletAddress: WALLET })
    await POST(post("how squeezed is my wallet"))
    const r = toolResult()
    expect(r.status).toBe("ok")
    expect((r.summary as Record<string, unknown>).total_moments).toBe(120)
  })

  it("returns empty (not an error) when a scan found no moments for the wallet", async () => {
    // 2026-10-27: "empty" now needs a scan on record (wallet_backfill_state); a never-scanned wallet is not_indexed.
    install({
      "rpc:get_wallet_squeeze_exposure": { data: { total_moments: 0 }, error: null },
      wallet_backfill_state: { data: { last_scanned_at: "2026-10-27T17:00:00Z", last_found_count: 0 }, error: null },
    })
    script("check_wallet_squeeze", { walletAddress: WALLET })
    await POST(post("squeeze for an empty wallet"))
    expect(toolResult()).toMatchObject({ status: "empty" })
  })
})

describe("concierge tools — manage_deal_subscriptions", () => {
  // owner_key is the auth uid, resolved server-side. Sign the session in so
  // deriveIdentity() supplies ctx.userId (= the mocked user's id).
  function signIn() {
    A.authedEmail = "collector@example.com"
  }

  it("refuses without a linked account (web vs bot_dm messaging)", async () => {
    // No sign-in -> ctx.userId is null.
    script("manage_deal_subscriptions", { action: "list" })
    await POST(post("my deal alerts"))
    const web = toolResult()
    expect(web.status).toBe("not_linked")
    expect(String(web.message)).toContain("Sign in")

    A.createCalls.length = 0
    script("manage_deal_subscriptions", { action: "list" })
    await POST(post("my deal alerts", { pageContext: "bot_dm" }))
    expect(String(toolResult().message)).toContain("/link")
  })

  it("lists the account's subscriptions", async () => {
    signIn()
    install({
      alert_subscriptions: {
        data: [{ id: "s1", label: "Blazers deals", active: true, channels: ["email"], min_discount: 25 }],
        error: null,
      },
    })
    script("manage_deal_subscriptions", { action: "list" })
    await POST(post("list my alerts"))
    const r = toolResult()
    expect(r.status).toBe("ok")
    expect(r.total).toBe(1)
  })

  it("pauses a subscription and reports not_found for an unknown id", async () => {
    signIn()
    install({ alert_subscriptions: { data: [{ id: "s1", label: "x", active: false }], error: null } })
    script("manage_deal_subscriptions", { action: "pause", subscription_id: "s1" })
    await POST(post("pause s1"))
    expect(toolResult()).toMatchObject({ status: "ok" })

    A.createCalls.length = 0
    signIn()
    install({ alert_subscriptions: { data: [], error: null } })
    script("manage_deal_subscriptions", { action: "resume", subscription_id: "nope" })
    await POST(post("resume nope"))
    expect(toolResult()).toMatchObject({ status: "not_found" })
  })

  it("deletes a subscription", async () => {
    signIn()
    install({ alert_subscriptions: { data: [{ id: "s1" }], error: null } })
    script("manage_deal_subscriptions", { action: "delete", subscription_id: "s1" })
    await POST(post("delete s1"))
    expect(toolResult()).toMatchObject({ status: "ok" })
  })

  it("create requires an id-less action and rejects a bad action", async () => {
    signIn()
    install({})
    script("manage_deal_subscriptions", { action: "frobnicate" })
    await POST(post("do something weird"))
    expect(toolResult()).toMatchObject({ status: "error" })
  })

  it("create resolves partial team names, expands 'rookie', defaults channels, and returns the live preview count", async () => {
    signIn()
    const spy = install({
      // team resolution: 'Blazers' -> canonical name
      editions: { data: [{ team_name: "Portland Trail Blazers" }], error: null },
      // no explicit channels + not bot_dm -> read verified channels
      notification_channels: { data: [{ channel: "telegram" }], error: null },
      alert_subscriptions: { data: { id: "sub-9", label: "auto", channels: ["telegram"] }, error: null },
      "rpc:build_deal_alerts_for_subscription": { data: { deals_count: 3 }, error: null },
    })
    script("manage_deal_subscriptions", {
      action: "create",
      teams: ["Blazers"],
      badges: ["rookie"],
      min_discount: 30,
      special_serials_only: false,
    })
    await POST(post("alert me on Blazers rookie deals"))
    const r = toolResult()
    expect(r.status).toBe("ok")
    expect(r.matches_right_now).toBe(3)
    const insert = spy.writes.alert_subscriptions?.find((w) => w.method === "insert")
    expect(insert?.rows[0]).toMatchObject({
      owner_key: "user-1",
      team_names: ["Portland Trail Blazers"],
      channels: ["telegram"],
      min_discount: 30,
      serial_only: false,
    })
    // 'rookie' expanded into the Rookie-* badge family.
    expect(insert?.rows[0].badges).toEqual(expect.arrayContaining(["rookieyear"]))
  })

  it("create errors honestly on an unknown team", async () => {
    signIn()
    install({ editions: { data: [], error: null } }) // no team match
    script("manage_deal_subscriptions", { action: "create", teams: ["Narnia Unicorns"] })
    await POST(post("alert me on Narnia deals"))
    expect(toolResult()).toMatchObject({ status: "error" })
    expect(String(toolResult().message)).toContain("Unknown team")
  })
})

// 2026-11-02 — SUBSTITUTION: a conversation on another collection (Golazos, UFC, Panini, a bogus slug)
// fell through a binary Top-Shot-or-All-Day ternary and was answered with Top Shot's rows/bag.
describe("concierge tools — no Top Shot substitution for an uncovered collection", () => {
  const boardRow = {
    player_name: "Dame", set_name: "Base Set", tier: "RARE", serial: 1, circulation_count: 1000,
    tag: "#1", holder_address: "0xbd94cade097e50ac", edition_fmv: 250, edition_key: "1:2",
  }

  for (const col of ["laliga-golazos", "panini-blockchain", "not-a-collection"]) {
    it(`get_special_serial_owners refuses ${col} (no Top Shot owners, no Top Shot links)`, async () => {
      install({ "rpc:get_special_serial_owners_board": { data: [boardRow], error: null } })
      script("get_special_serial_owners", { tag: "#1", collectionId: col })
      await POST(post("who owns the #1s"))
      const r = toolResult()
      expect(r.status).toBe("unsupported_collection")
      expect(r.rows).toBeUndefined()
      expect(JSON.stringify(r)).not.toContain("/nba-top-shot/")
    })
  }

  // 2026-12-24: UFC Strike has its own arm (the Aptos census), so it answers, and only as UFC Strike.
  it("get_special_serial_owners answers UFC Strike as UFC Strike", async () => {
    install({ "rpc:get_special_serial_owners_board": { data: [{ ...boardRow, player_name: "Conor McGregor", edition_key: "MCG" }], error: null } })
    script("get_special_serial_owners", { tag: "#1", collectionId: "ufc" })
    await POST(post("who owns the #1s"))
    const r = toolResult()
    expect(r).toMatchObject({ status: "ok", collection: "ufc" })
    expect((r.rows as any[])[0].edition_url).toContain("/ufc/edition/MCG")
    expect(String(r.note)).toContain("on Aptos")
    expect(JSON.stringify(r)).not.toContain("/nba-top-shot/")
  })

  it("no-change controls: Top Shot and All Day still answer", async () => {
    for (const col of ["nba-top-shot", "nfl-all-day"]) {
      install({ "rpc:get_special_serial_owners_board": { data: [boardRow], error: null } })
      script("get_special_serial_owners", { tag: "#1", collectionId: col })
      await POST(post("who owns the #1s"))
      expect(toolResult().status).toBe("ok")
    }
  })

  it("check_wallet_squeeze refuses a Golazos conversation instead of returning the Top Shot bag", async () => {
    install({
      "rpc:get_wallet_squeeze_exposure": { data: { total_moments: 120, squeezed_moments: 30, buckets: [] }, error: null },
    })
    script("check_wallet_squeeze", { walletAddress: WALLET, collectionId: "laliga-golazos" })
    await POST(post("how squeezed is my wallet"))
    const r = toolResult()
    expect(r.status).toBe("unsupported_collection")
    expect(r.summary).toBeUndefined()
  })
})
