import { readdirSync, readFileSync, statSync } from "node:fs"
import { join, relative } from "node:path"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

// 2026-12-26. `boundedRead` hands a failed read back as `{ data: null, error }` and writes nothing. A route
// passes that error to `apiErrorResponse`, which logs it. A social-card route does not: it draws its generic
// card. A library reader that answers `null`, `[]` or an empty Map does not either. So a card that fell back,
// a wallet whose ask-capped flags went missing, or a challenge list that answered 503 left no record at all.
//
// Those files now import `loggedBoundedRead` (lib/api/logged-bounded-read.ts), which writes
//
//     [<label>] read failed (<code>): <first line of the message>
//
// Two kinds of test here: the readers that take their database client as an argument are run against a stub,
// failing and working; and the source is walked so that a card route, or one of the converted readers, cannot
// go back to the helper that logs nothing.

vi.mock("@/lib/supabase", () => ({ supabaseAdmin: {}, supabase: {} }))

import { RPC_READ_TIMEOUT_CODE } from "@/lib/api/bounded-read"
import { readCappedByEditionId } from "@/lib/fmv-capped"
import { readCollectionScanState, readWalletScanState } from "@/lib/insights/squeeze-check"
import { observedOpensAsOf } from "@/lib/pack-dist/observed-as-of"
import { linkedPaniniUsernames } from "@/lib/panini/linked-value"
import { readPoolExtras } from "@/lib/giveaways/pool-extras"
import { readHeldPackTotal } from "@/lib/packs/held-pack-total"
import { CANDY_LIVE_SOURCE, CANDY_STORED_SOURCE, candyMarketBoardSource } from "@/lib/candy/stored-market-board"
import { fetchPaniniChipFacts } from "@/lib/panini/edition-insight-chips"
import { readRecentSaleShare } from "@/lib/collection-stats/read"

let errorSpy: ReturnType<typeof vi.spyOn>
const lines = (): string[] => errorSpy.mock.calls.map((c: unknown[]) => String(c[0]))

beforeEach(() => {
  errorSpy = vi.spyOn(console, "error").mockImplementation(() => {})
})
afterEach(() => {
  errorSpy.mockRestore()
})

type Settled = { data: unknown; error: unknown }

/** A supabase-js stand-in: every builder method returns the chain, and awaiting it settles to `settled`. */
function stubDb(settled: Settled) {
  const chain: Record<string, unknown> = {}
  const self = () => chain
  for (const m of ["from", "select", "eq", "neq", "in", "is", "not", "gte", "gt", "order", "limit", "maybeSingle", "rpc", "upsert"]) chain[m] = self
  chain.then = (resolve: (v: Settled) => unknown, reject: (e: unknown) => unknown) => Promise.resolve(settled).then(resolve, reject)
  return chain
}

const TIMEOUT = { code: "57014", message: "canceling statement due to statement timeout" }

describe("readers that answer 'nothing' on a failed read now leave a line", () => {
  it("ask-capped flags: an empty Map AND a line", async () => {
    const rows = [{ key: "e1", fmv: 12, confidence: "ASK_ONLY" }]
    const out = await readCappedByEditionId(rows as never, stubDb({ data: null, error: TIMEOUT }))
    expect(out.size).toBe(0)
    expect(lines()).toEqual(["[fmv-capped/get_editions_latest_fmv_wide] read failed (57014): canceling statement due to statement timeout"])
  })

  it("ask-capped flags: a read that worked leaves no line", async () => {
    const rows = [{ key: "e1", fmv: 12, confidence: "ASK_ONLY" }]
    await readCappedByEditionId(rows as never, stubDb({ data: [], error: null }))
    expect(lines()).toEqual([])
  })

  it("linked Panini usernames: null AND a line", async () => {
    const out = await linkedPaniniUsernames(stubDb({ data: null, error: TIMEOUT }), "u1", "api/profile/panini")
    expect(out).toBeNull()
    expect(lines()).toEqual(["[api/profile/panini/saved_collector_identities] read failed (57014): canceling statement due to statement timeout"])
  })

  it("linked Panini usernames: a user with none linked is an answer and leaves no line", async () => {
    const out = await linkedPaniniUsernames(stubDb({ data: [], error: null }), "u1", "api/profile/panini")
    expect(out).toEqual([])
    expect(lines()).toEqual([])
  })

  it("opens observed as of a stamp: null AND a line", async () => {
    const out = await observedOpensAsOf(stubDb({ data: null, error: TIMEOUT }), "d1", "2026-12-01T00:00:00Z")
    expect(out).toBeNull()
    expect(lines()).toEqual(["[pack-dist/observed-as-of] read failed (57014): canceling statement due to statement timeout"])
  })

  it("opens observed as of a stamp: a number leaves no line, and no stamp makes no read", async () => {
    expect(await observedOpensAsOf(stubDb({ data: 41, error: null }), "d1", "2026-12-01T00:00:00Z")).toBe(41)
    expect(await observedOpensAsOf(stubDb({ data: null, error: TIMEOUT }), "d1", null)).toBeNull()
    expect(lines()).toEqual([])
  })

  it("one collection's scan state: 'unknown' AND a line", async () => {
    const out = await readCollectionScanState(stubDb({ data: null, error: TIMEOUT }), "0xabc", "c1", "api/x")
    expect(out).toEqual({ index_state: "unknown", last_scanned_at: null })
    expect(lines()).toEqual(["[api/x/wallet_backfill_state] read failed (57014): canceling statement due to statement timeout"])
  })

  it("one collection's scan state: a wallet never scanned is an answer and leaves no line", async () => {
    const out = await readCollectionScanState(stubDb({ data: null, error: null }), "0xabc", "c1", "api/x")
    expect(out.index_state).toBe("not_indexed")
    expect(lines()).toEqual([])
  })

  it("the wallet's scan state: 'unknown' AND a line", async () => {
    const out = await readWalletScanState(stubDb({ data: null, error: TIMEOUT }), "0xabc", false, "api/y")
    expect(out).toEqual({ index_state: "unknown", last_scanned_at: null })
    expect(lines()).toEqual(["[api/y/wallet_backfill_state] read failed (57014): canceling statement due to statement timeout"])
  })

  it("held-pack value: a failed cache read AND a failed live read each leave a line", async () => {
    await readHeldPackTotal(stubDb({ data: null, error: TIMEOUT }), ["0xabc"], "api/profile/held", Date.parse("2026-12-26T12:00:00Z"))
    expect(lines()).toEqual([
      "[api/profile/held/wallet_pack_value_cache] read failed (57014): canceling statement due to statement timeout",
      "[api/profile/held/wallet_held_pack_value] read failed (57014): canceling statement due to statement timeout",
    ])
  })

  it("giveaway extras: a failed editions read and a failed badge read each leave a line, and no badge is claimed", async () => {
    const pool = [{ moment_id: "m1", edition_key: "84:2892", set_name: "Base Set", serial_number: 7 }]
    const out = await readPoolExtras(stubDb({ data: null, error: TIMEOUT }) as never, "c1", pool)
    expect(out.get("m1")).toEqual({ set_label: null, badges: null, special_serial: null })
    expect(lines().sort()).toEqual([
      "[giveaways/pool-extras/badges] read failed: canceling statement due to statement timeout",
      "[giveaways/pool-extras/editions] read failed (57014): canceling statement due to statement timeout",
    ])
  })

  // ── Third batch, 2026-12-26 4:50 AM PT ──────────────────────────────────────

  it("Candy board stamp: a failed stamp read answers the live board AND leaves a line", async () => {
    const out = await candyMarketBoardSource(stubDb({ data: null, error: TIMEOUT }), Date.parse("2026-12-26T12:00:00Z"))
    expect(out).toBe(CANDY_LIVE_SOURCE)
    expect(lines()).toEqual(["[api/market/candy_board_stamp] read failed (57014): canceling statement due to statement timeout"])
  })

  it("Candy board stamp: a fresh stamp, an old stamp and no stamp row are answers and leave no line", async () => {
    const now = Date.parse("2026-12-26T12:00:00Z")
    expect(await candyMarketBoardSource(stubDb({ data: [{ refreshed_at: "2026-12-26T11:50:00Z" }], error: null }), now)).toBe(CANDY_STORED_SOURCE)
    expect(await candyMarketBoardSource(stubDb({ data: [{ refreshed_at: "2026-12-26T06:00:00Z" }], error: null }), now)).toBe(CANDY_LIVE_SOURCE)
    expect(await candyMarketBoardSource(stubDb({ data: [], error: null }), now)).toBe(CANDY_LIVE_SOURCE)
    expect(lines()).toEqual([])
  })

  it("Panini edition chips: four failed reads earn no chip fact AND leave four lines", async () => {
    const out = await fetchPaniniChipFacts("ext-1", stubDb({ data: null, error: TIMEOUT }))
    expect(out).toEqual({ dealPct: null, stillInPacks: null, floorChangePct: null, bidPctOfAsk: null })
    expect(lines().sort()).toEqual(
      ["deals", "movers", "spread", "squeeze"].map((k) => `[panini-chip/${k}] read failed (57014): canceling statement due to statement timeout`),
    )
  })

  it("Panini edition chips: an edition on no board is an answer and leaves no line", async () => {
    const out = await fetchPaniniChipFacts("ext-1", stubDb({ data: [], error: null }))
    expect(out).toEqual({ dealPct: null, stillInPacks: null, floorChangePct: null, bidPctOfAsk: null })
    expect(lines()).toEqual([])
  })

  it("recent-sale share: a failed read withholds the figure AND leaves a line", async () => {
    const out = await readRecentSaleShare(stubDb({ data: null, error: TIMEOUT }) as never, "nba_top_shot", "overview/page")
    expect(out).toEqual({ recent_sale_pct: null, recent_sale_count: null, recent_sale_editions: null, recent_sale_as_of: null, recent_sale_failed: true })
    expect(lines()).toEqual(["[overview/page/mv_collection_recent_sale_share] read failed (57014): canceling statement due to statement timeout"])
  })

  it("recent-sale share: a collection with no row, and a row too old to publish, leave no line", async () => {
    const now = Date.parse("2026-12-26T12:00:00Z")
    await readRecentSaleShare(stubDb({ data: [], error: null }) as never, "nba_top_shot", "overview/page", now)
    const old = [{ editions: 10, editions_sold_30d: 4, recent_sale_pct: 40, computed_at: "2026-12-26T02:00:00Z" }]
    const out = await readRecentSaleShare(stubDb({ data: old, error: null }) as never, "nba_top_shot", "overview/page", now)
    expect(out.recent_sale_failed).toBe(true)
    expect(out.recent_sale_pct).toBeNull()
    expect(lines()).toEqual([])
  })

  it("a read that never settles is logged under the timeout code", async () => {
    vi.stubEnv("API_DB_READ_TIMEOUT_MS", "15")
    try {
      const never: Record<string, unknown> = {}
      for (const m of ["rpc"]) never[m] = () => never
      never.then = () => new Promise(() => {})
      const out = await observedOpensAsOf(never, "d1", "2026-12-01T00:00:00Z")
      expect(out).toBeNull()
      expect(lines()).toEqual([`[pack-dist/observed-as-of] read failed (${RPC_READ_TIMEOUT_CODE}): [pack-dist/observed-as-of] read exceeded 15ms`])
    } finally {
      vi.unstubAllEnvs()
    }
  })
})

// ── The source walk ─────────────────────────────────────────────────────────────────────────────────────────

const ROOT = process.cwd()
const read = (rel: string) => readFileSync(join(ROOT, rel), "utf8")

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name)
    if (statSync(full).isDirectory()) walk(full, out)
    else if (/\.(ts|tsx)$/.test(name) && !/\.test\.tsx?$/.test(name)) out.push(relative(ROOT, full).split("\\").join("/"))
  }
  return out
}

const SILENT_IMPORT = /\bboundedRead\b[^}]*\}\s*from\s+["']@\/lib\/api\/bounded-read["']/
const LOGGED_ALIAS = /loggedBoundedRead\s+as\s+boundedRead\s*\}\s*from\s+["']@\/lib\/api\/logged-bounded-read["']/
const CALLS = /\bboundedRead\s*\(/

describe("social-card routes: none reads through the helper that logs nothing", () => {
  const files = [...walk(join(ROOT, "app/api/og")), ...walk(join(ROOT, "lib/og"))]
  const readers = files.filter((f) => CALLS.test(read(f)))

  // The one card that logs its own failed read, in its own words, at warn level. Named here so that taking
  // its own line away reds this file. Any other card goes through the logged helper.
  const LOGS_ITS_OWN = new Map([["app/api/og/trophy-case/[username]/route.tsx", "[og/trophy-case] jersey lookup failed"]])

  it("the walk sees the card routes", () => {
    // 2026-12-26: 60-odd files under the two roots, 16 of them with a bounded read. A walk that finds none is broken.
    expect(files.length).toBeGreaterThan(30)
    expect(readers.length).toBeGreaterThanOrEqual(15)
    expect(readers).toContain("app/api/og/edition/route.tsx")
  })

  it("every card that makes a bounded read imports the logged one", () => {
    const silent = readers.filter((f) => !LOGS_ITS_OWN.has(f) && (SILENT_IMPORT.test(read(f)) || !LOGGED_ALIAS.test(read(f))))
    expect(silent, `import { loggedBoundedRead as boundedRead } from "@/lib/api/logged-bounded-read" in: ${silent.join(", ")}`).toEqual([])
  })

  it("the card that is exempt still logs its own failed read", () => {
    for (const [file, itsLine] of LOGS_ITS_OWN) {
      expect(readers, `${file} no longer makes a bounded read: drop it from LOGS_ITS_OWN`).toContain(file)
      expect(read(file), `${file} lost its own log line; switch it to the logged helper`).toContain(itsLine)
      expect(read(file)).toMatch(/console\.warn\(/)
    }
  })
})

describe("library readers that answer 'nothing': none goes back to the silent helper", () => {
  // Each of these turns a failed read into null, [], an empty Map, a 503 with no log call, or "unknown",
  // and none of its callers logs. A curated list: these are the files converted on 2026-12-26.
  const WHOLE_FILE = [
    "lib/fmv-capped.ts",
    "lib/pinnacle/edition-types.ts",
    "lib/panini/linked-value.ts",
    "lib/pack-dist/observed-as-of.ts",
    "lib/giveaways/drop-meta.ts",
    "lib/insights/rookie-cohort-stats.ts",
    "app/api/public/trophy-challenges/live/route.ts",
    // Third batch, 4:50 AM PT the same day.
    "lib/panini/edition-insight-chips.ts",
    "lib/candy/stored-market-board.ts",
  ]

  it("each still makes a bounded read, through the logged helper only", () => {
    for (const f of WHOLE_FILE) {
      const src = read(f)
      expect(CALLS.test(src), `${f} makes no bounded read any more: drop it from this list`).toBe(true)
      expect(SILENT_IMPORT.test(src), `${f} imports the helper that logs nothing`).toBe(false)
      expect(src, `${f} does not import the logged helper`).toMatch(LOGGED_ALIAS)
    }
  })

  it("squeeze-check: both scan-state reads are logged; the summary read hands its error to the route", () => {
    const src = read("lib/insights/squeeze-check.ts")
    const scanReads = src.split("\n").filter((l) => /const st = await /.test(l))
    expect(scanReads.length).toBe(2)
    for (const l of scanReads) expect(l).toContain("await loggedBoundedRead(")
    // The summary read returns `{ rpc, error, … }`; its callers pass that error to apiErrorResponse.
    expect(src).toMatch(/const \{ data, error \} = await boundedRead\(db\.rpc\(rpc, \{ p_wallet: wallet \}\)/)
    expect(src).toContain("if (error) return { rpc, error, summary: null")
  })
})


describe("routes with one logged main read: the side reads that drop a failure are logged, and nothing is logged twice", () => {
  // In these files the main read goes to apiErrorResponse, which logs it. The side reads answer null, no chips,
  // no link or "couldn't load" on a failed read, and nothing recorded that. Each row names a read by its label:
  // true = it goes through the logged helper; false = it must NOT (its caller already logs it, and a second
  // line would double every count in the error list).
  const SITES: Array<[file: string, label: string, logged: boolean]> = [
    ["app/api/pinnacle-wallet/route.ts", "api/pinnacle-wallet/get_wallet_moments_with_fmv", false],
    ["app/api/pinnacle-wallet/route.ts", "api/pinnacle-wallet/get_pinnacle_wallet_total_fmv", true],
    ["app/api/pinnacle-wallet/route.ts", "api/pinnacle-wallet/get_pinnacle_variant_breakdown", true],
    ["app/api/pinnacle-wallet/route.ts", "api/pinnacle-wallet/get_pinnacle_franchise_breakdown", true],
    ["app/api/pinnacle-wallet/route.ts", "api/pinnacle-wallet/get_pinnacle_wallet_best_offer_total", true],
    ["app/api/pinnacle-wallet/route.ts", "api/pinnacle-wallet/pinnacle_serial_fmv_multipliers", true],
    ["app/api/ufc/aptos-holdings/route.ts", "api/ufc/aptos-holdings/editions", false],
    ["app/api/ufc/aptos-holdings/route.ts", "api/ufc/aptos-holdings/get_editions_latest_fmv_wide", false],
    ["app/api/ufc/aptos-holdings/route.ts", "api/ufc/aptos-holdings/ufc_aptos_collections", true],
    ["app/api/ufc/aptos-holdings/route.ts", "api/ufc/aptos-holdings/v_ufc_aptos_edition_floor", true],
    ["app/api/collection-moments/route.ts", "api/collection-moments/pinnacle_serial_fmv_multipliers", true],
    ["app/api/search/route.ts", "api/search/edition_description_coverage", true],
    ["app/api/search/route.ts", "api/search/rpc_search_catalog_accented", true],
    ["app/api/alerts/pack-chase/route.ts", "api/alerts/pack-chase/atlas", true],
    ["app/api/alerts/pack-chase/route.ts", "api/alerts/pack-chase/meta", true],
    ["app/api/alerts/pack-chase/route.ts", "api/alerts/pack-chase/dist", false],
    ["app/api/alerts/pack-chase/route.ts", "api/alerts/pack-chase/count", false],
    ["app/api/candy-pack-market/route.ts", "candy-pack-market/market", false],
    ["app/api/candy-pack-market/route.ts", "candy-pack-market/image", true],
    ["app/api/candy-pack-market/route.ts", "candy-pack-market/other-products-pending", true],
    // Third batch, 4:50 AM PT the same day.
    ["lib/collection-stats/read.ts", "/get_collection_stats", false],
    ["lib/collection-stats/read.ts", "/mv_collection_recent_sale_share", true],
    ["app/api/ufc/moment-chain/route.ts", "api/ufc/moment-chain/get_ufc_moment_chain", true],
    ["app/api/ufc/moment-chain/route.ts", "api/ufc/moment-chain/ufc_aptos_collections", false],
    ["app/api/recent-sales/route.ts", "api/recent-sales/edition_lookup", false],
    ["app/api/recent-sales/route.ts", "api/recent-sales/fmv_current", true],
    ["app/api/physical/claims/route.ts", "api/physical/claims/list", false],
    ["app/api/physical/claims/route.ts", "api/physical/claims/prices", true],
    ["app/api/badges/route.ts", "api/badges/autographs", false],
    ["app/api/badges/route.ts", "api/badges/badge_editions", true],
    ["app/api/public/mfl/api-sync/route.ts", "mfl-api-sync/run", true],
  ]

  /** Which helper makes the read carrying this label: the nearest call before the label string. */
  function helperFor(file: string, label: string): "logged" | "silent" | "label not found" {
    const src = read(file)
    const at = src.indexOf(`"${label}"`)
    if (at < 0) return "label not found"
    const calls = [...src.slice(0, at).matchAll(/\b(loggedBoundedRead|boundedRead)\s*\(/g)]
    const last = calls[calls.length - 1]
    if (!last) return "label not found"
    return last[1] === "loggedBoundedRead" ? "logged" : "silent"
  }

  it.each(SITES)("%s: %s", (file, label, logged) => {
    expect(helperFor(file, label)).toBe(logged ? "logged" : "silent")
  })

  it("the files whose every read dropped a failure are switched whole", () => {
    for (const f of ["lib/packs/held-pack-total.ts", "lib/giveaways/pool-extras.ts"]) {
      const src = read(f)
      expect(CALLS.test(src), `${f} makes no bounded read any more: drop it from this list`).toBe(true)
      expect(SILENT_IMPORT.test(src), `${f} imports the helper that logs nothing`).toBe(false)
      expect(src, `${f} does not import the logged helper`).toMatch(LOGGED_ALIAS)
    }
  })
})
