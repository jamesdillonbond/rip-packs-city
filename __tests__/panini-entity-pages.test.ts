import { describe, it, expect, vi } from "vitest"
import { readFileSync, readdirSync } from "node:fs"
import { join } from "node:path"

/**
 * Panini entity pages (opened 2026-09-27). Panini has ZERO rows in `sales`,
 * `wallet_moments_cache`, `edition_offers` and `pack_distributions`, so every
 * shared section that reads one of those would answer "none" about a market that
 * exists. These pins hold the Panini arms that replace them, stated as the
 * ABSENCE of the false claim, each with a control.
 */

vi.mock("@/lib/supabase", () => ({ supabaseAdmin: {} }))

import {
  fetchPaniniEditionAsk,
  fetchPaniniEditionSerials,
  fetchPaniniEditionSales,
  serialOfSku,
  coverageOf,
  paniniEditionUrl,
  toSerialRow,
} from "@/lib/panini/edition-market"
import { paniniSubjectIsPlayer } from "@/lib/panini/subjects"
import { fetchPaniniPlayerSales } from "@/lib/panini/player-sales"

type Res = { data: unknown; error: unknown }
function fakeDb(byTable: Record<string, Res | Res[]>, rpcCalls: { fn: string; args: unknown }[] = []) {
  const calls: Record<string, number> = {}
  return {
    // Keyed by FUNCTION name, so a test can fail one list and not the other.
    rpc(fn: string, args: unknown) {
      rpcCalls.push({ fn, args })
      const res = byTable[fn]
      return Promise.resolve((Array.isArray(res) ? res[0] : res) ?? { data: [], error: null })
    },
    from(table: string) {
      const i = (calls[table] = (calls[table] ?? 0) + 1) - 1
      const entry = byTable[table]
      const res = Array.isArray(entry) ? entry[i] ?? entry[entry.length - 1] : entry
      const b: any = {
        select: () => b, eq: () => b, gt: () => b, gte: () => b, not: () => b, order: () => b, limit: () => b, in: () => b,
        then: (resolve: any) => resolve(res ?? { data: [], error: null }),
      }
      return b
    },
  }
}

const read = (rel: string) => readFileSync(join(process.cwd(), rel), "utf8")

describe("paniniSubjectIsPlayer — the bridge's own player rule", () => {
  it("dual-player cards and nation/poster sets have no player page", () => {
    expect(paniniSubjectIsPlayer("Lionel Messi | Angel Di Maria", "Color Blast Duals")).toBe(false)
    expect(paniniSubjectIsPlayer("Norway", "Team Badges")).toBe(false)
    expect(paniniSubjectIsPlayer("Norway", "Team Badges Prizms Gold")).toBe(false)
    expect(paniniSubjectIsPlayer("Dallas", "World Cup Posters Prizms Black")).toBe(false)
    expect(paniniSubjectIsPlayer(null, "Base Prizms Blue")).toBe(false)
    expect(paniniSubjectIsPlayer("  ", "Base Prizms Blue")).toBe(false)
  })
  it("control: a single named player in a base or insert set is a player", () => {
    expect(paniniSubjectIsPlayer("Lionel Messi", "Base Prizms Blue")).toBe(true)
    expect(paniniSubjectIsPlayer("Kylian Mbappe", "Color Blast")).toBe(true)
  })
})

describe("paniniEditionUrl", () => {
  it("builds the marketplace page for a psku, and nothing for anything else", () => {
    expect(paniniEditionUrl("packcard-2332_486953_12679075_10")).toBe(
      "https://nft.paniniamerica.net/marketplace-details/packcard-2332_486953_12679075_10.html",
    )
    for (const bad of [null, undefined, "", "lionel-messi", "packcard-x/../y", "https://evil.example"]) {
      expect(paniniEditionUrl(bad as string | null | undefined)).toBeNull()
    }
  })
})

describe("fetchPaniniEditionAsk — three states", () => {
  it("rows → the ask with its confirmation time", async () => {
    const db = fakeDb({ panini_market_board: { data: [{ low_ask_usd: "12.5", listed_count: 3, ask_confirmed_at: "2026-09-27T10:00:00Z" }], error: null } })
    expect(await fetchPaniniEditionAsk("packcard-1", db)).toEqual({
      ask: { lowAskUsd: 12.5, listedCount: 3, askConfirmedAt: "2026-09-27T10:00:00Z" },
      ok: true,
    })
  })
  it("no row → ok with no ask (the edition genuinely has no confirmed listing)", async () => {
    expect(await fetchPaniniEditionAsk("packcard-1", fakeDb({ panini_market_board: { data: [], error: null } }))).toEqual({ ask: null, ok: true })
  })
  it("a failed read is ok:false — never 'no ask'", async () => {
    expect(await fetchPaniniEditionAsk("packcard-1", fakeDb({ panini_market_board: { data: null, error: { message: "timeout" } } }))).toEqual({ ask: null, ok: false })
  })
})

describe("fetchPaniniEditionSales — history + measured coverage", () => {
  it("parses serial/cap/flags from the sku and reads coverage as all / since / unread", async () => {
    expect(serialOfSku("packcard-1__1_10")).toEqual({ serial: 1, mintCap: 10 })
    expect(serialOfSku("odd")).toEqual({ serial: null, mintCap: null })
    expect(coverageOf({ complete_since: "-infinity", last_recent_read_at: "t" })).toEqual({ kind: "all", lastReadAt: "t" })
    expect(coverageOf({ complete_since: "2026-09-01T00:00:00+00:00", last_recent_read_at: null })).toEqual({ kind: "since", since: "2026-09-01T00:00:00+00:00", lastReadAt: null })
    expect(coverageOf(undefined)).toEqual({ kind: "unread" })
  })
  it("rows map newest-first with #1 / perfect flags; a failed coverage read is null, never 'complete'", async () => {
    const db = fakeDb({
      panini_sales: { data: [{ sku: "p__10_10", sold_at: "2026-09-28T00:00:00Z", amount_usd: "50" }, { sku: "p__1_10", sold_at: "2026-09-27T00:00:00Z", amount_usd: 900 }], error: null, count: 231 } as never,
      panini_sales_reads: { data: null, error: { message: "boom" } },
      panini_card_serials: { data: [{ sku: "p__1_10" }], error: null },
    })
    const out = await fetchPaniniEditionSales("p", db)
    expect(out.sales?.map((x) => [x.serial, x.amountUsd, x.flags])).toEqual([[10, 50, ["last_mint"]], [1, 900, ["#1", "jersey"]]])
    expect(out.coverage).toBeNull()
    // The total comes with the rows, in one request: the sales on record, not the rows read.
    expect(out.totalOnRecord).toBe(231)
  })
  it("a failed sales read is null — never 'no sales'", async () => {
    const out = await fetchPaniniEditionSales("p", fakeDb({ panini_sales: { data: null, error: { message: "x" } }, panini_sales_reads: { data: [], error: null } }))
    expect(out.sales).toBeNull()
    expect(out.totalOnRecord).toBeNull()
    expect(out.coverage).toEqual({ kind: "unread" })
  })
  it("rows without a count leave the total unknown, never 0", async () => {
    const out = await fetchPaniniEditionSales("p", fakeDb({ panini_sales: { data: [], error: null }, panini_sales_reads: { data: [], error: null } }))
    expect(out).toMatchObject({ sales: [], totalOnRecord: null })
  })
})

describe("fetchPaniniPlayerSales — a player's sales across editions", () => {
  it("maps top + recent sales to their edition's parallel, and counts fully-covered editions", async () => {
    const rpcCalls: { fn: string; args: unknown }[] = []
    const db = fakeDb({
      editions: { data: [{ external_id: "e1", set_name: "Base Prizms Gold" }, { external_id: "e2", set_name: "Base" }], error: null },
      panini_top_sales_for_editions: { data: [{ sku: "e1__1_10", edition_external_id: "e1", sold_at: "2026-09-20T00:00:00Z", amount_usd: 900 }], error: null },
      panini_recent_sales_for_editions: { data: [{ sku: "e2__7_99", edition_external_id: "e2", sold_at: "2026-09-28T00:00:00Z", amount_usd: "12" }], error: null },
      panini_sales_reads: { data: null, error: null, count: 1 } as never,
    }, rpcCalls)
    const out = await fetchPaniniPlayerSales("p1", db)
    // 2026-12-23: each list is read per edition key through its own function, with EVERY key
    // of the player. The `.in(keys).order().limit()` read it replaces walked the whole sales
    // table for a player with many editions and "Most recent" failed on every load.
    expect(rpcCalls).toEqual([
      { fn: "panini_top_sales_for_editions", args: { p_edition_keys: ["e1", "e2"], p_limit: 10 } },
      { fn: "panini_recent_sales_for_editions", args: { p_edition_keys: ["e1", "e2"], p_limit: 10 } },
    ])
    expect(out.top).toEqual([{ editionKey: "e1", setName: "Base Prizms Gold", serial: 1, mintCap: 10, amountUsd: 900, soldAt: "2026-09-20T00:00:00Z" }])
    expect(out.recent?.[0]).toMatchObject({ editionKey: "e2", amountUsd: 12, serial: 7 })
    expect(out).toMatchObject({ editions: 2, editionsRead: 1 })
  })
  it("the coverage count is read in slices of 100 keys and summed; one failed slice makes it unknown", async () => {
    const eds = Array.from({ length: 250 }, (_, i) => ({ external_id: `e${String(i).padStart(3, "0")}`, set_name: null }))
    const ok = await fetchPaniniPlayerSales("p1", fakeDb({
      editions: { data: eds, error: null },
      panini_sales_reads: [{ data: null, error: null, count: 90 }, { data: null, error: null, count: 80 }, { data: null, error: null, count: 7 }] as never,
    }))
    expect(ok).toMatchObject({ editions: 250, editionsRead: 177 })
    const partial = await fetchPaniniPlayerSales("p1", fakeDb({
      editions: { data: eds, error: null },
      panini_sales_reads: [{ data: null, error: null, count: 90 }, { data: null, error: { message: "boom" } }, { data: null, error: null, count: 7 }] as never,
    }))
    // Not 97: a partial sum would publish a count that is short as if it were the count.
    expect(partial.editionsRead).toBeNull()
    expect(partial.editions).toBe(250)
  })
  it("a failed editions read fails everything to null — never 'no sales'", async () => {
    const out = await fetchPaniniPlayerSales("p1", fakeDb({ editions: { data: null, error: { message: "x" } } }))
    expect(out).toEqual({ top: null, recent: null, editions: null, editionsRead: null })
  })
  it("a failed sales read is null for that list only", async () => {
    const db = fakeDb({
      editions: { data: [{ external_id: "e1", set_name: null }], error: null },
      panini_top_sales_for_editions: { data: null, error: { message: "boom" } },
      panini_recent_sales_for_editions: { data: [], error: null },
      panini_sales_reads: { data: null, error: { message: "boom" } },
    })
    const out = await fetchPaniniPlayerSales("p1", db)
    expect(out.top).toBeNull()
    expect(out.recent).toEqual([])
    expect(out.editionsRead).toBeNull()
  })
})

describe("fetchPaniniEditionSerials — a failed list is null, an empty list is []", () => {
  it("a failed read is null, an empty one is [], and each is ONE request", async () => {
    const asked: string[] = []
    const counting = (res: Res) => { const db = fakeDb({ panini_card_serials: res }); return { ...db, from: (t: string) => { asked.push(t); return db.from(t) } } }
    expect(await fetchPaniniEditionSerials("packcard-1", counting({ data: null, error: { message: "boom" } }))).toEqual({ listed: null })
    expect(await fetchPaniniEditionSerials("packcard-1", counting({ data: [], error: null }))).toEqual({ listed: [] })
    // 2027-01-01: a second read here (each serial's last sale) ran on every render and nothing used it.
    expect(asked).toEqual(["panini_card_serials", "panini_card_serials"])
  })
  it("control: rows map, flags named in the shared vocabulary", async () => {
    const row = { serial_number: 1, mint_cap: 10, price_usd: "99", captured_at: "2026-09-27T00:00:00Z", last_sale_usd: null, last_sale_at: null, is_number_one: true, is_jersey_mint: false, is_perfect_mint: true }
    const db = fakeDb({ panini_card_serials: { data: [row], error: null } })
    const out = await fetchPaniniEditionSerials("packcard-1", db)
    expect(out.listed?.[0]).toMatchObject({ serial: 1, mintCap: 10, askUsd: 99, flags: ["#1", "last_mint"] })
  })
  it("a missing number is null, never 0", () => {
    expect(toSerialRow({ serial_number: null, price_usd: "", last_sale_usd: undefined })).toMatchObject({ serial: null, askUsd: null, lastSaleUsd: null })
  })
})

describe("the edition page's Panini arms (source facts)", () => {
  const src = read("app/(collections)/[collection]/edition/[slug]/page.tsx")
  it("never renders a 30-day sale count for Panini", () => {
    expect(src).toMatch(/\{!isPanini && \(\s*<StatCell\s+label="30d Sales"/)
  })
  it("reads Panini's ask from its own board, not the shared ask tables", () => {
    expect(src).toContain("fetchPaniniEditionAsk(detail.external_id)")
    expect(src).toContain("? (paniniAsk?.lowAskUsd ?? null)")
  })
  it("replaces Activity (\"No sales yet.\") and Special Serials with the Panini market section", () => {
    expect(src).toContain("<PaniniEditionMarketSection")
    expect(src).toContain("{!isPinnacle && !isPanini && (")
    // …and the Panini section never says "No sales yet."
    const section = src.slice(src.indexOf("function PaniniEditionMarketSection"), src.indexOf("function EditionUnavailable"))
    expect(section).not.toContain("No sales yet")
    // 2026-09-28: the section reads panini_sales and states its MEASURED completeness — all,
    // since a date, or not yet read — instead of a blanket "not a complete history".
    expect(section).toContain("Every sale of this edition is on record")
    expect(section).toContain("anything earlier shown here is partial")
    expect(section).toContain("fills in when the walk next reads it")
    // an empty list only says "no recorded sale" when the whole history was read
    expect(section).toMatch(/coverage\?\.kind === "all"\s*\?\s*"This edition has no recorded sale/)
  })
  // Re-pinned 2026-10-19 (premise changed, not inverted): the Watch control was hidden on
  // Panini because the dispatcher's ask arm could not see a Panini ask. The property held is
  // "offer an alert only where the dispatcher can fire it" — so the control is now offered,
  // AND this asserts the premise that makes it honest: both ask resolvers read Panini's board.
  it("offers the FMV/ask alert on Panini only because the dispatcher can now see Panini asks", () => {
    expect(src).toContain("{!isPinnacle && detail.external_id && (")
    expect(src).not.toContain("{!isPinnacle && !isPanini && detail.external_id && (")
    const ts = readFileSync(join(process.cwd(), "lib", "asks", "edition-live-ask.ts"), "utf8")
    // re-pinned 2026-11-10: the resolver reads the board's ask through its keyed RPC (same rule)
    expect(ts).toContain('rpc("panini_confirmed_low_asks"')
    const migs = readdirSync(join(process.cwd(), "supabase", "migrations"))
      .filter((f) => f.endsWith(".sql"))
      .sort()
      .filter((f) => readFileSync(join(process.cwd(), "supabase", "migrations", f), "utf8").includes("FUNCTION public.edition_live_ask"))
    const newest = readFileSync(join(process.cwd(), "supabase", "migrations", migs[migs.length - 1]), "utf8")
    expect(newest).toContain("FROM public.panini_market_board m")
  })
  it("hides the sale-print chart ranges on Panini", () => {
    expect(src).toContain("salesTracked={!isPanini}")
  })
})

describe("the player and set pages' Panini arms (source facts)", () => {
  const player = read("app/(collections)/[collection]/player/[slug]/page.tsx")
  const set = read("app/(collections)/[collection]/set/[slug]/page.tsx")
  it("player: no 'No recorded sales yet' and no FMV-restated Recent-Low on Panini", () => {
    expect(player).toContain("{!isPanini && <StatCell label={RECENT_LOW_TOTAL_LABEL}")
    expect(player).toMatch(/\{isPanini \? \(\s*<Section title="Sales">/)
  })
  it("player: the rookie cut lines (a Top Shot read keyed by NAME alone) render on Top Shot only", () => {
    expect(player).toContain('{collection === "nba-top-shot" && (\n        <Suspense fallback={null}>\n          <RookieCutLinesSection')
  })
  it("player: no walked-wallet collector ranking — the Top Collector Leaderboard is the only one (2026-11-27)", () => {
    for (const rpc of ["get_topshot_rookie_collectors", "get_candy_player_top_collectors", "get_pinnacle_character_top_collectors"]) {
      expect(player).not.toContain(rpc)
    }
    expect(player).not.toContain('<Section title="Top Collectors">')
  })
  it("set: no sales read and no FMV-restated Recent-Low on Panini", () => {
    expect(set).toContain("const wantsActivity = !isPinnacleUrlSlug(collection) && !isPanini")
    expect(set).toContain("{!isPanini && <StatCell label={RECENT_LOW_TOTAL_LABEL}")
  })
})

// 2026-10-21 (#204): a Panini set name spans PRODUCTS (Base Prizms Blue: the 2026 World Cup
// catalog 499, 2022-23 Basketball 97, 2022 World Cup 6), and the set page mixed them with no
// banner — LeBron James in a World Cup set. get_set_detail now returns `underlying_sets` for
// Panini; the page must name the products whenever more than one is behind the name.
describe("the set page names the products behind a shared Panini set name (source facts)", () => {
  const src = read("app/(collections)/[collection]/set/[slug]/page.tsx")
  it("renders a products banner from underlying_sets when there is more than one", () => {
    expect(src).toMatch(/Array\.isArray\(detail\.underlying_sets\) && detail\.underlying_sets\.length > 1/)
    expect(src).toContain('data-testid="set-products-banner"')
    expect(src).toContain("products share this set name")
  })
  it("keeps the generic sets banner for every other collection", () => {
    expect(src).toMatch(/: detail\.underlying_set_count != null && detail\.underlying_set_count > 1 \?/)
  })
})
