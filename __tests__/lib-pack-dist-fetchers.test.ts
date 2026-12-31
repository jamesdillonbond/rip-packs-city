import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"

// Tests for lib/pack-dist/fetchers.ts — the data-access layer extracted out of
// app/(collections)/[collection]/pack/dist/[distId]/page.tsx on 2026-08-13.
//
// The extraction existed to make two things testable that previously were not:
//
//  1. COVERAGE. That page is ~2,700 lines of `app/**/page.tsx`, a tree measured
//     by NEITHER coverage gate, and it held the largest single concentration of
//     unmeasured Supabase access in the repo (11 fetchers).
//
//  2. HONESTY. Most of those fetchers returned `[]` / `0` on a query ERROR, and
//     the page renders those as positive claims about the catalogue. The sharpest
//     one: an empty top-pulls list prints "Drop-pool contents aren't indexed for
//     this distribution yet" — so a statement timeout told a visitor our index was
//     missing data it in fact holds. Every `ok: false` assertion below is the
//     regression floor for that class.
//
// The distinction that carries the most weight here is the THIRD state. A section
// that does not APPLY to the collection (Top-Shot-only panels on an All Day pack)
// must be `ok: true`, not a failure — otherwise every All Day pack page carries a
// permanent "some data unavailable" banner, which is the cry-wolf outcome
// lib/insights/board-status.ts explicitly warns against. Those cases are asserted
// as loudly as the error cases.

import {
  fetchPackDetailBundle,
  fetchPackRow,
  fetchDistFallback,
  fetchPackLifecycle,
  hasCompleteOpenHistory,
  hasEvContributors,
  fetchPinnacleDistPins,
  fetchPackRealizedEv,
  fetchAllDayCorrectedEv,
  fetchPinnacleDropEv,
  fetchTopshotAtlasDistCounts,
  fetchPackMarket,
  fetchEvContributors,
  fetchTopPulls,
  fetchPackContents,
  fetchExhaustedCount,
  fetchPackSalesHistory,
} from "@/lib/pack-dist/fetchers"

type Payload = { data?: unknown; error?: unknown; count?: number | null }

/**
 * Minimal Supabase double.
 *
 * Deliberately NOT __tests__/helpers/route-harness.ts's makeSupabaseFixture: that
 * helper's `.rpc()` is an async function returning the payload directly, and three
 * fetchers here call `.rpc(...).maybeSingle()`, which needs the RPC result to be a
 * *thenable builder*. Modelling that faithfully matters — `.rpc().maybeSingle()`
 * vs bare `.rpc()` is a real behavioural difference in the code under test (the
 * bare form can return an array that must be unwrapped).
 */
function makeDb(fixtures: Record<string, Payload>) {
  const calls: string[] = []
  const get = (key: string): Payload => {
    calls.push(key)
    return fixtures[key] ?? { data: null, error: null }
  }
  const thenable = (key: string) => {
    const b: Record<string, unknown> = {}
    for (const m of ["select", "eq", "gt", "lte", "order", "limit", "in"]) {
      b[m] = () => b
    }
    b.maybeSingle = async () => get(key)
    b.single = async () => get(key)
    b.then = (onF?: (v: unknown) => unknown, onR?: (e: unknown) => unknown) =>
      Promise.resolve(get(key)).then(onF, onR)
    return b
  }
  return {
    db: {
      from: (table: string) => thenable(table),
      rpc: (name: string) => thenable(`rpc:${name}`),
    },
    calls,
  }
}

const DB_ERR = { message: "canceling statement due to statement timeout" }

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => {})
})
afterEach(() => {
  vi.restoreAllMocks()
})

// ── The shell bundle: the one deliberate exception to the contract ──────────

describe("fetchPackDetailBundle keeps the error rather than flattening it to ok", () => {
  it("returns the bundle and a null error on success", async () => {
    const { db } = makeDb({
      "rpc:get_pack_detail_bundle": {
        data: { pack_row: { dist_id: "1" }, dist_fallback: null, has_pool: true },
        error: null,
      },
    })
    const res = await fetchPackDetailBundle("c", "1", "nba-top-shot", db)
    expect(res.error).toBeNull()
    expect(res.bundle.pack_row).toMatchObject({ dist_id: "1" })
    expect(res.bundle.has_pool).toBe(true)
  })

  it("surfaces the error MESSAGE, because the caller puts it in the thrown error", async () => {
    // This is why the bundle does not use `{ ok }` like its siblings. The page's
    // gate is: no row AND no fallback AND an error → THROW (retryable boundary);
    // no row AND no fallback AND no error → notFound(). Flattening to a boolean
    // would still separate those two, but would discard the message — and that
    // message is what tells an operator whether a wave of pack 404s was a
    // statement timeout or a genuine catalogue gap.
    const { db } = makeDb({
      "rpc:get_pack_detail_bundle": { data: null, error: { message: "statement timeout" } },
    })
    const res = await fetchPackDetailBundle("c", "1", "nba-top-shot", db)
    expect(res.error).toEqual({ message: "statement timeout" })
    // An errored bundle must still be a safely-destructurable object, or the
    // page's `bundle.pack_row` read throws before it can reach its own gate.
    expect(res.bundle).toEqual({})
  })

  it("normalises a null payload to an empty object", async () => {
    const { db } = makeDb({ "rpc:get_pack_detail_bundle": { data: null, error: null } })
    const res = await fetchPackDetailBundle("c", "1", "nba-top-shot", db)
    expect(res.bundle).toEqual({})
    expect(res.error).toBeNull()
  })
})

// ── The core contract, asserted uniformly ───────────────────────────────────

describe("every fetcher separates a failed read from an empty one", () => {
  it("fetchPackRow: error → ok:false, absent → ok:true, present → the row", async () => {
    const err = makeDb({ pack_table_rows: { data: null, error: DB_ERR } })
    expect(await fetchPackRow("c", "1", err.db)).toEqual({ data: null, ok: false })

    const absent = makeDb({ pack_table_rows: { data: null, error: null } })
    expect(await fetchPackRow("c", "1", absent.db)).toEqual({ data: null, ok: true })

    const present = makeDb({ pack_table_rows: { data: { dist_id: "1" }, error: null } })
    const res = await fetchPackRow("c", "1", present.db)
    expect(res.ok).toBe(true)
    expect(res.data).toEqual({ dist_id: "1" })
  })

  it("fetchDistFallback: error → ok:false, absent → ok:true", async () => {
    const err = makeDb({ pack_distributions: { data: null, error: DB_ERR } })
    expect(await fetchDistFallback("c", "1", err.db)).toEqual({ data: null, ok: false })

    const absent = makeDb({ pack_distributions: { data: null, error: null } })
    expect(await fetchDistFallback("c", "1", absent.db)).toEqual({ data: null, ok: true })
  })

  it("fetchPackContents: error → ok:false; a non-array payload degrades to []", async () => {
    const err = makeDb({ "rpc:get_pack_contents": { data: null, error: DB_ERR } })
    expect(await fetchPackContents("c", "1", 24, 0, err.db)).toEqual({ rows: [], ok: false })

    const weird = makeDb({ "rpc:get_pack_contents": { data: { not: "an array" }, error: null } })
    expect(await fetchPackContents("c", "1", 24, 0, weird.db)).toEqual({ rows: [], ok: true })
  })

  it("fetchPackSalesHistory: error → ok:false, rows → ok:true", async () => {
    const err = makeDb({ "rpc:get_pack_sales_history": { data: null, error: DB_ERR } })
    expect(await fetchPackSalesHistory("c", "1", 10, err.db)).toEqual({ rows: [], ok: false })

    const ok = makeDb({ "rpc:get_pack_sales_history": { data: [{ kind: "top" }], error: null } })
    const res = await fetchPackSalesHistory("c", "1", 10, ok.db)
    expect(res.ok).toBe(true)
    expect(res.rows).toHaveLength(1)
  })
})

// ── The zero that was being manufactured from a failure ─────────────────────

describe("fetchExhaustedCount does not publish a failure as a measured zero", () => {
  it("reports ok:false when the count query errors", async () => {
    // The count still reads 0 because the caller needs a number to render, but
    // `ok:false` is what stops the page presenting that 0 as a fact. Before the
    // extraction this returned a bare `0` and the section header printed it.
    const { db } = makeDb({ pack_drop_pool: { count: null, error: DB_ERR } })
    expect(await fetchExhaustedCount("c", "1", db)).toEqual({ count: 0, ok: false })
  })

  it("a genuine zero is ok:true", async () => {
    const { db } = makeDb({ pack_drop_pool: { count: 0, error: null } })
    expect(await fetchExhaustedCount("c", "1", db)).toEqual({ count: 0, ok: true })
  })

  it("passes a real count through", async () => {
    const { db } = makeDb({ pack_drop_pool: { count: 37, error: null } })
    expect(await fetchExhaustedCount("c", "1", db)).toEqual({ count: 37, ok: true })
  })
})

// ── The headline defect ─────────────────────────────────────────────────────

describe("fetchTopPulls — a failed pool read must not read as an unindexed pool", () => {
  it("propagates the pool error as ok:false", async () => {
    // This is the assertion that matters most in the file. The caller renders
    // "Drop-pool contents aren't indexed for this distribution yet" on an empty
    // list; if this ever returns ok:true again, that sentence starts being
    // printed for outages on packs whose pool is fully indexed.
    const { db } = makeDb({ pack_drop_pool: { data: null, error: DB_ERR } })
    const res = await fetchTopPulls("c", "1", 5, db)
    expect(res.ok).toBe(false)
    expect(res.rows).toEqual([])
    expect(res.partial).toBe(false)
  })

  it("a genuinely empty pool is ok:true (that sentence is TRUE here)", async () => {
    const { db } = makeDb({ pack_drop_pool: { data: [], error: null } })
    const res = await fetchTopPulls("c", "1", 5, db)
    expect(res).toEqual({ rows: [], ok: true, partial: false })
  })

  it("short-circuits before the follow-up reads when the pool is empty", async () => {
    // Guards against a refactor that fires three more queries per empty pack.
    const { db, calls } = makeDb({ pack_drop_pool: { data: [], error: null } })
    await fetchTopPulls("c", "1", 5, db)
    expect(calls).toEqual(["pack_drop_pool"])
  })

  it("computes rows on the happy path", async () => {
    const { db } = makeDb({
      pack_drop_pool: { data: [{ edition_id: "e1", drop_weight: 10 }], error: null },
      editions: {
        data: [
          { id: "e1", name: "A — B", tier: "RARE", external_id: "1:2", player_name: "A", set_name: "B" },
        ],
        error: null,
      },
      "rpc:get_fmv_for_editions": { data: [{ edition_id: "e1", fmv_usd: 100 }], error: null },
      "rpc:query_sql": { data: [{ total_weight: 40 }], error: null },
    })
    const res = await fetchTopPulls("c", "1", 5, db)
    expect(res.ok).toBe(true)
    expect(res.partial).toBe(false)
    expect(res.rows).toHaveLength(1)
    expect(res.rows[0].editionId).toBe("e1")
    expect(res.rows[0].fmvUsd).toBe(100)
  })

  it("a follow-up read failing is PARTIAL, not failed — the rows still render honestly", async () => {
    // computeTopPulls degrades per-field (blank player / null EV / null
    // probability, all rendered as em-dashes), so the section is genuinely
    // usable. Marking it ok:false would blank a panel that is telling the truth;
    // marking it fully ok would hide that the percentages are missing.
    const { db } = makeDb({
      pack_drop_pool: { data: [{ edition_id: "e1", drop_weight: 10 }], error: null },
      editions: { data: null, error: DB_ERR },
      "rpc:get_fmv_for_editions": { data: [{ edition_id: "e1", fmv_usd: 100 }], error: null },
      "rpc:query_sql": { data: [{ total_weight: 40 }], error: null },
    })
    const res = await fetchTopPulls("c", "1", 5, db)
    expect(res.ok).toBe(true)
    expect(res.partial).toBe(true)
    expect(res.rows).toHaveLength(1)
  })

  it("flags partial when the pool-weight denominator read fails", async () => {
    // Audit B2: without the full-pool weight the probability column must go
    // null rather than fall back to summing the top-50 (which inflates it).
    const { db } = makeDb({
      pack_drop_pool: { data: [{ edition_id: "e1", drop_weight: 10 }], error: null },
      editions: { data: [], error: null },
      "rpc:get_fmv_for_editions": { data: [], error: null },
      "rpc:query_sql": { data: null, error: DB_ERR },
    })
    const res = await fetchTopPulls("c", "1", 5, db)
    expect(res.partial).toBe(true)
    expect(res.rows[0]?.probabilityPct).toBeNull()
  })
})

// ── "Not applicable" is not a failure ───────────────────────────────────────

describe("a section that does not apply to the collection reports ok:true", () => {
  it.each([
    // Re-pinned 2026-10-19 from laliga-golazos, which gained v_golazos_pack_lifecycle;
    // UFC still has no pack data at all.
    ["fetchPackLifecycle", () => fetchPackLifecycle("ufc", "1", makeDb({}).db)],
    ["fetchPackRealizedEv", () => fetchPackRealizedEv("ufc", "1", makeDb({}).db)],
    ["fetchAllDayCorrectedEv", () => fetchAllDayCorrectedEv("nba-top-shot", "1", makeDb({}).db)],
    ["fetchPackMarket", () => fetchPackMarket("laliga-golazos", "1", makeDb({}).db)],
  ])("%s", async (_name, run) => {
    const res = await run()
    expect(res).toEqual({ data: null, ok: true })
  })

  // Re-pinned 2026-10-19 from nfl-all-day, which gained the panel; Pinnacle has
  // no pack_drop_pool rows (its EV is per drop, #157).
  it("fetchEvContributors on a collection with no drop pool", async () => {
    expect(await fetchEvContributors("disney-pinnacle", "1", makeDb({}).db)).toEqual({ rows: [], ok: true })
  })

  it("issues no query at all for an inapplicable collection", async () => {
    const { db, calls } = makeDb({})
    await fetchPackMarket("laliga-golazos", "1", db)
    await fetchPackLifecycle("ufc", "1", db)
    await fetchPackRealizedEv("ufc", "1", db)
    await fetchEvContributors("disney-pinnacle", "1", db)
    await fetchAllDayCorrectedEv("nba-top-shot", "1", db)
    expect(calls).toEqual([])
  })
})

// ── Per-collection branches ─────────────────────────────────────────────────

describe("fetchPackLifecycle", () => {
  it("maps the All Day view into the shared shape, deriving sealed = minted − opened", async () => {
    const { db } = makeDb({
      v_allday_pack_lifecycle: {
        data: {
          packs_opened: 40,
          minted: 100,
          moments_pulled: 200,
          realized_pull_value_usd: 500,
          avg_realized_value_per_pack: 12.5,
          opened_pct_of_minted: 40,
        },
        error: null,
      },
    })
    const res = await fetchPackLifecycle("nfl-all-day", "1", db)
    expect(res.ok).toBe(true)
    expect(res.data).toMatchObject({
      packs_opened: 40,
      packs_opened_confirmed: 40, // every All Day open is on-chain confirmed
      packs_opened_inferred: 0,
      packs_sealed_observed: 60,
      observed_depletion_pct: 40,
    })
  })

  it("leaves sealed null rather than going negative when opened exceeds minted", async () => {
    const { db } = makeDb({
      v_allday_pack_lifecycle: { data: { packs_opened: 120, minted: 100 }, error: null },
    })
    const res = await fetchPackLifecycle("nfl-all-day", "1", db)
    expect(res.data?.packs_sealed_observed).toBeNull()
  })

  it("leaves sealed null when minted is unknown", async () => {
    const { db } = makeDb({
      v_allday_pack_lifecycle: { data: { packs_opened: 40, minted: null }, error: null },
    })
    expect((await fetchPackLifecycle("nfl-all-day", "1", db)).data?.packs_sealed_observed).toBeNull()
  })

  it("All Day: error → ok:false, absent row → ok:true", async () => {
    const err = makeDb({ v_allday_pack_lifecycle: { data: null, error: DB_ERR } })
    expect(await fetchPackLifecycle("nfl-all-day", "1", err.db)).toEqual({ data: null, ok: false })

    const absent = makeDb({ v_allday_pack_lifecycle: { data: null, error: null } })
    expect(await fetchPackLifecycle("nfl-all-day", "1", absent.db)).toEqual({ data: null, ok: true })
  })

  it("Top Shot: reads the per-dist RPC and separates error from absence", async () => {
    const err = makeDb({ "rpc:get_pack_lifecycle_page": { data: null, error: DB_ERR } })
    expect(await fetchPackLifecycle("nba-top-shot", "1", err.db)).toEqual({ data: null, ok: false })

    const ok = makeDb({ "rpc:get_pack_lifecycle_page": { data: { packs_opened: 7, stored_at: "2026-12-31T17:01:00Z" }, error: null } })
    const res = await fetchPackLifecycle("nba-top-shot", "1", ok.db)
    expect(res.ok).toBe(true)
    // The page dates a stored answer, so the stamp has to survive the fetcher.
    expect(res.data).toMatchObject({ packs_opened: 7, stored_at: "2026-12-31T17:01:00Z" })
  })
})

describe("fetchPackRealizedEv", () => {
  it("maps the All Day view, nulling the columns that view does not carry", async () => {
    const { db } = makeDb({
      v_allday_pack_realized_ev: {
        data: {
          modeled_gross_ev: 30,
          n_opens: 25,
          n_valued: 25,
          realized_mean: 21,
          realized_median: 18,
          realized_to_modeled_ratio: 0.7,
        },
        error: null,
      },
    })
    const res = await fetchPackRealizedEv("nfl-all-day", "1", db)
    expect(res.ok).toBe(true)
    // p90 and calibrated_ev do not exist on the All Day view — they must be
    // null, never silently borrowed from another field.
    expect(res.data).toMatchObject({ realized_p90: null, calibrated_ev: null, n_opens: 25 })
  })

  // 2026-11-26: the mean/median/ratio are over the VALUED opens, so the count the page gates on and
  // prints must be those. Live: dist 413 had 2,407 opens, 2 valued, and read "2,407 attributed opens ·
  // Model tracks actual pulls" from two priced packs.
  it("⛔ All Day: the open count is the PRICED opens the mean is over, never every open", async () => {
    const { db } = makeDb({
      v_allday_pack_realized_ev: {
        data: { modeled_gross_ev: 4.41, n_opens: 2407, n_valued: 2, realized_mean: 5.59, realized_median: 5.59, realized_to_modeled_ratio: 1.268 },
        error: null,
      },
    })
    const res = await fetchPackRealizedEv("nfl-all-day", "413", db)
    expect(res.data?.n_opens).toBe(2)
    expect(res.data?.n_opens).not.toBe(2407)
  })

  it("All Day: error → ok:false; absent → ok:true", async () => {
    const err = makeDb({ v_allday_pack_realized_ev: { data: null, error: DB_ERR } })
    expect(await fetchPackRealizedEv("nfl-all-day", "1", err.db)).toEqual({ data: null, ok: false })

    const absent = makeDb({ v_allday_pack_realized_ev: { data: null, error: null } })
    expect(await fetchPackRealizedEv("nfl-all-day", "1", absent.db)).toEqual({ data: null, ok: true })
  })

  it("Top Shot: RPC error → ok:false", async () => {
    const { db } = makeDb({ "rpc:get_pack_realized_ev_row": { data: null, error: DB_ERR } })
    expect(await fetchPackRealizedEv("nba-top-shot", "1", db)).toEqual({ data: null, ok: false })
  })
})

describe("Disney Pinnacle reads v_pinnacle_pack_lifecycle (2026-10-19)", () => {
  const ROW = {
    packs_opened: 414, moments_pulled: 414, n_valued: 410,
    realized_pull_value_usd: 24702, avg_realized_value_per_pack: 59.67, realized_median: 30,
  }

  it("lifecycle: complete-history opens, every one confirmed; sealed and depletion stay UNKNOWN", async () => {
    const { db, calls } = makeDb({ v_pinnacle_pack_lifecycle: { data: ROW, error: null } })
    const res = await fetchPackLifecycle("disney-pinnacle", "8891", db)
    expect(calls).toEqual(["v_pinnacle_pack_lifecycle"])
    expect(res).toEqual({
      ok: true,
      data: {
        packs_opened: 414, packs_opened_confirmed: 414, packs_opened_inferred: 0,
        // A placeholder 0/0 supply counter must never become "0 sealed" or "100% opened".
        packs_sealed_observed: null, observed_depletion_pct: null,
        moments_pulled: 414, realized_pull_value_usd: 24702, avg_realized_value_per_pack: 59.67,
      },
    })
  })

  it("realized: priced opens and their mean/median, with NO modeled side and no ratio", async () => {
    const { db } = makeDb({ v_pinnacle_pack_lifecycle: { data: ROW, error: null } })
    const res = await fetchPackRealizedEv("disney-pinnacle", "8891", db)
    expect(res).toEqual({
      ok: true,
      data: {
        modeled_gross_ev: null, n_opens: 410, realized_mean: 59.67, realized_median: 30,
        realized_p90: null, realized_to_modeled_ratio: null, calibrated_ev: null,
      },
    })
  })

  it("an unpriced dist passes its NULL value through — never a fabricated $0", async () => {
    const { db } = makeDb({
      v_pinnacle_pack_lifecycle: {
        data: { ...ROW, n_valued: 0, realized_pull_value_usd: null, avg_realized_value_per_pack: null, realized_median: null },
        error: null,
      },
    })
    expect((await fetchPackLifecycle("disney-pinnacle", "1", db)).data).toMatchObject({ realized_pull_value_usd: null, avg_realized_value_per_pack: null })
    expect((await fetchPackRealizedEv("disney-pinnacle", "1", db)).data).toMatchObject({ realized_mean: null, n_opens: 0 })
  })

  it("error → ok:false and absent → ok:true, for both panels", async () => {
    for (const fetcher of [fetchPackLifecycle, fetchPackRealizedEv]) {
      const err = makeDb({ v_pinnacle_pack_lifecycle: { data: null, error: DB_ERR } })
      expect(await fetcher("disney-pinnacle", "1", err.db)).toEqual({ data: null, ok: false })
      const absent = makeDb({ v_pinnacle_pack_lifecycle: { data: null, error: null } })
      expect(await fetcher("disney-pinnacle", "1", absent.db)).toEqual({ data: null, ok: true })
    }
  })
})

describe("fetchAllDayCorrectedEv", () => {
  it("reads the lean detail view and returns the row", async () => {
    const { db, calls } = makeDb({
      v_allday_pack_detail_ev: { data: { corrected_gross_ev: 12 }, error: null },
    })
    const res = await fetchAllDayCorrectedEv("nfl-all-day", "1", db)
    expect(res.ok).toBe(true)
    expect(res.data).toMatchObject({ corrected_gross_ev: 12 })
    // Must stay on v_allday_pack_detail_ev, not v_allday_pack_info: the latter's
    // dist_id predicate cannot push below its DISTINCT ON, scanning 119k rows
    // per request for a column no caller reads (per-dist cost 1,195,280 → 7.54).
    expect(calls).toEqual(["v_allday_pack_detail_ev"])
  })

  it("error → ok:false", async () => {
    const { db } = makeDb({ v_allday_pack_detail_ev: { data: null, error: DB_ERR } })
    expect(await fetchAllDayCorrectedEv("nfl-all-day", "1", db)).toEqual({ data: null, ok: false })
  })
})

describe("fetchPackMarket", () => {
  it("unwraps the first row when the RPC returns an array", async () => {
    const { db } = makeDb({ "rpc:get_pack_market_row": { data: [{ n_sales: 4 }], error: null } })
    const res = await fetchPackMarket("nba-top-shot", "1", db)
    expect(res.ok).toBe(true)
    expect(res.data).toMatchObject({ n_sales: 4 })
  })

  it("accepts a bare object too", async () => {
    const { db } = makeDb({ "rpc:get_pack_market_row": { data: { n_sales: 9 }, error: null } })
    expect((await fetchPackMarket("nfl-all-day", "1", db)).data).toMatchObject({ n_sales: 9 })
  })

  it("an empty array is an absence, not a failure", async () => {
    const { db } = makeDb({ "rpc:get_pack_market_row": { data: [], error: null } })
    expect(await fetchPackMarket("nba-top-shot", "1", db)).toEqual({ data: null, ok: true })
  })

  it("error → ok:false", async () => {
    const { db } = makeDb({ "rpc:get_pack_market_row": { data: null, error: DB_ERR } })
    expect(await fetchPackMarket("nba-top-shot", "1", db)).toEqual({ data: null, ok: false })
  })
})

describe("fetchEvContributors", () => {
  it("Top Shot: rows through on success", async () => {
    const { db } = makeDb({
      "rpc:get_pack_ev_contributors": { data: [{ edition_id: "e1" }, { edition_id: "e2" }], error: null },
    })
    const res = await fetchEvContributors("nba-top-shot", "1", db)
    expect(res.ok).toBe(true)
    expect(res.rows).toHaveLength(2)
  })

  it("Top Shot: error → ok:false", async () => {
    const { db } = makeDb({ "rpc:get_pack_ev_contributors": { data: null, error: DB_ERR } })
    expect(await fetchEvContributors("nba-top-shot", "1", db)).toEqual({ rows: [], ok: false })
  })

  it("a non-array payload degrades to [] without claiming failure", async () => {
    const { db } = makeDb({ "rpc:get_pack_ev_contributors": { data: { oops: true }, error: null } })
    expect(await fetchEvContributors("nba-top-shot", "1", db)).toEqual({ rows: [], ok: true })
  })

  // ⛔ SUBSTITUTION (2026-10-19): the RPC hardcoded Top Shot's collection id. Each
  // collection must pass ITS OWN id, or an All Day pack lists Top Shot editions.
  it.each([
    ["nba-top-shot", "95f28a17-224a-4025-96ad-adf8a4c63bfd"],
    ["nfl-all-day", "dee28451-5d62-409e-a1ad-a83f763ac070"],
    ["laliga-golazos", "06248cc4-b85f-47cd-af67-1855d14acd75"],
  ])("%s passes its own collection id to the RPC", async (slug, uuid) => {
    const args: unknown[] = []
    const b: Record<string, unknown> = {}
    b.then = (onF?: (v: unknown) => unknown) => Promise.resolve({ data: [{ edition_id: "e1" }], error: null }).then(onF)
    const db = { rpc: (name: string, a: unknown) => { args.push([name, a]); return b } }
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const res = await fetchEvContributors(slug, "7", db as any)
    expect(res).toEqual({ rows: [{ edition_id: "e1" }], ok: true })
    expect(args).toEqual([["get_pack_ev_contributors", { p_dist_id: "7", p_limit: 12, p_collection_id: uuid }]])
    expect(hasEvContributors(slug)).toBe(true)
  })

  it("no read and no panel where there is no drop pool", () => {
    for (const slug of ["disney-pinnacle", "ufc", "panini-blockchain", "candy-mlb"]) {
      expect(hasEvContributors(slug)).toBe(false)
    }
  })
})

// ─────────────────────────────────────────────────────────────────────────────
// BOUNDS — a read that HANGS must reach the same `ok: false` these fetchers
// already return for an error.
//
// 🚨 THIS PAGE IS THE TOP USER-IMPACTING ERROR IN PRODUCTION. Vercel's 24h window
// on 2026-08-23: `[pack-detail] pack_realized_ev … statement timeout` at **124
// users**, `pack_lifecycle` at 86, `ev_contributors` at 26, `pack_table_rows` at
// 22. Those are the reads that ANSWERED with an error, and every `ok: false`
// assertion above is the floor for them. The ones that merely HANG answer nothing
// — supabase-js resolves `{ data, error }` only when the query finishes — so the
// page waits on a streaming shell Vercel logs as a 200.
//
// ⚠ ONE read here was already bounded (`get_pack_detail_bundle`, via
// `rpcWithRetry`) and THIRTEEN were not. That asymmetry is why
// `scripts/check-unbounded-server-reads.mjs` deliberately does NOT recognise
// `rpcWithRetry` as a budget primitive: doing so would have cleared this whole
// page on the strength of the one bounded read.
//
// ⚠ The bound RESOLVES rather than rejecting, because every call site is a bare
// `await` followed by `if (error)` with no try/catch to reject into. A rejection
// would escape and render an error boundary instead of a page. These assertions
// therefore check the fetcher's own contract, not that a throw was caught.
// ─────────────────────────────────────────────────────────────────────────────

/** A double whose every terminal call never settles. */
function hangingDb() {
  const b: Record<string, unknown> = {}
  for (const m of ["select", "eq", "gt", "order", "limit", "in"]) b[m] = () => b
  b.maybeSingle = () => new Promise(() => {})
  b.single = () => new Promise(() => {})
  b.then = () => new Promise(() => {})
  return { from: () => b, rpc: () => b }
}

describe("bounds — a hung read is not an unindexed pack", () => {
  it("fetchPackRealizedEv reports ok:false rather than hanging", async () => {
    const res = await fetchPackRealizedEv("nba-top-shot", "d1", hangingDb())

    expect(res.ok, "an overrun read must report FAILURE").toBe(false)
    // ⚠ The absence of the false claim, not just the presence of a flag.
    expect(res.data === null && res.ok === true).toBe(false)
  }, 20_000)

  it("fetchPackLifecycle reports ok:false rather than hanging", async () => {
    const res = await fetchPackLifecycle("nba-top-shot", "d1", hangingDb())

    expect(res.ok).toBe(false)
    expect(res.data === null && res.ok === true).toBe(false)
  }, 20_000)

  it("fetchEvContributors reports ok:false rather than hanging — in the ROWS shape", async () => {
    const res = await fetchEvContributors("nba-top-shot", "d1", hangingDb())

    expect(res.ok).toBe(false)
    expect(res.rows).toEqual([])
    expect(res.rows.length === 0 && res.ok === true).toBe(false)
  }, 20_000)

  it("fetchExhaustedCount reports ok:false rather than hanging — in the COUNT shape", async () => {
    // ⚠ The one caller that destructures `count`, not `data`. The shared bound
    // supplies all three fields, and this is what proves that envelope reaches
    // the count-shaped site too rather than leaving `count` undefined.
    const res = await fetchExhaustedCount("c1", "d1", hangingDb())

    expect(res.ok).toBe(false)
  }, 20_000)

  it("CONTROL — a read inside the budget still resolves normally", async () => {
    // Without this, a bound that failed unconditionally would satisfy every
    // assertion above while the module had stopped working entirely.
    const { db } = makeDb({ "rpc:get_pack_ev_contributors": { data: [{ edition_id: "e1" }] } })
    const res = await fetchEvContributors("nba-top-shot", "d1", db)

    expect(res.ok).toBe(true)
    expect(res.rows).toHaveLength(1)
  })

  it("CONTROL — a section that does not APPLY is still ok:true, not a failure", async () => {
    // The third state this file's header calls the one carrying the most weight:
    // a drop-pool-only panel on a Pinnacle pack must not read as an outage, or
    // every Pinnacle pack page carries a permanent "unavailable" banner.
    // (Re-pinned 2026-10-19 from nfl-all-day, which gained the panel.)
    const res = await fetchEvContributors("disney-pinnacle", "d1", hangingDb())

    expect(res).toEqual({ rows: [], ok: true })
  })
})

// 2026-09-28 (#157): the Pinnacle pack page reads the DROP-grain EV.
describe("fetchPinnacleDropEv", () => {
  it("reads v_pinnacle_pack_drop_ev for disney-pinnacle", async () => {
    const { db, calls } = makeDb({
      v_pinnacle_pack_drop_ev: { data: { gross_ev: 36.07, drop_title: "Summer Splash - Standard", drop_pools: 6 }, error: null },
    })
    const res = await fetchPinnacleDropEv("disney-pinnacle", "8537", db)
    expect(res.ok).toBe(true)
    expect(res.data).toMatchObject({ gross_ev: 36.07, drop_pools: 6 })
    expect(calls).toEqual(["v_pinnacle_pack_drop_ev"])
  })

  it("reports a failed read as ok:false, never as 'no EV'", async () => {
    const { db } = makeDb({ v_pinnacle_pack_drop_ev: { data: null, error: DB_ERR } })
    expect(await fetchPinnacleDropEv("disney-pinnacle", "8537", db)).toEqual({ data: null, ok: false })
  })

  it("issues no query for another collection", async () => {
    const { db, calls } = makeDb({})
    expect(await fetchPinnacleDropEv("nba-top-shot", "1", db)).toEqual({ data: null, ok: true })
    expect(calls).toEqual([])
  })
})

describe("fetchTopshotAtlasDistCounts", () => {
  it("Top Shot: reads topshot_atlas_dists and returns the row", async () => {
    const row = { summary_fetched_at: "2026-10-14T09:54:00Z", unopened_count: 134, total_pack_count: 22068, remaining_by_tier: { rare: "43" }, original_by_tier: { rare: "5275" } }
    // 2026-11-02: plus the opens observed up to the row's OWN stamp — the floor the
    // page judges the payload by (an all-time count refuted every pack still opening).
    const { db, calls } = makeDb({ topshot_atlas_dists: { data: row, error: null }, "rpc:topshot_confirmed_opens_as_of": { data: 21934, error: null } })
    const res = await fetchTopshotAtlasDistCounts("nba-top-shot", "5048", db)
    expect(res).toEqual({ data: { ...row, observed_as_of: 21934 }, ok: true })
    expect(calls).toEqual(["topshot_atlas_dists", "rpc:topshot_confirmed_opens_as_of"])
  })

  it("a failed as-of count leaves observed_as_of null (the page falls back to the all-time floor)", async () => {
    const row = { summary_fetched_at: "2026-10-14T09:54:00Z", unopened_count: 134, total_pack_count: 22068, remaining_by_tier: {}, original_by_tier: {} }
    const { db } = makeDb({ topshot_atlas_dists: { data: row, error: null }, "rpc:topshot_confirmed_opens_as_of": { data: null, error: DB_ERR } })
    expect(await fetchTopshotAtlasDistCounts("nba-top-shot", "5048", db)).toEqual({ data: { ...row, observed_as_of: null }, ok: true })
  })

  it("does not apply to other collections: ok:true, null, no read", async () => {
    const { db, calls } = makeDb({})
    expect(await fetchTopshotAtlasDistCounts("nfl-all-day", "1", db)).toEqual({ data: null, ok: true })
    expect(calls).toEqual([])
  })

  it("error → ok:false (the page then keeps the older payload and its own stamp)", async () => {
    const { db } = makeDb({ topshot_atlas_dists: { data: null, error: DB_ERR } })
    expect(await fetchTopshotAtlasDistCounts("nba-top-shot", "5048", db)).toEqual({ data: null, ok: false })
  })
})

describe("LaLiga Golazos reads v_golazos_pack_lifecycle (2026-10-19)", () => {
  const ROW = {
    packs_opened: 10071, moments_pulled: 30213, n_valued: 10070,
    realized_pull_value_usd: 51234.5, avg_realized_value_per_pack: 5.09, realized_median: 3.1,
  }

  it("lifecycle: reads the Golazos view (not Pinnacle's), complete history, sealed/depletion UNKNOWN", async () => {
    const { db, calls } = makeDb({ v_golazos_pack_lifecycle: { data: ROW, error: null } })
    const res = await fetchPackLifecycle("laliga-golazos", "100", db)
    expect(calls).toEqual(["v_golazos_pack_lifecycle"])
    expect(res).toEqual({
      ok: true,
      data: {
        packs_opened: 10071, packs_opened_confirmed: 10071, packs_opened_inferred: 0,
        packs_sealed_observed: null, observed_depletion_pct: null,
        moments_pulled: 30213, realized_pull_value_usd: 51234.5, avg_realized_value_per_pack: 5.09,
      },
    })
  })

  it("realized: the pull distribution alone — no modeled side, no ratio", async () => {
    const { db } = makeDb({ v_golazos_pack_lifecycle: { data: ROW, error: null } })
    const res = await fetchPackRealizedEv("laliga-golazos", "100", db)
    expect(res.data?.modeled_gross_ev).toBeNull()
    expect(res.data?.realized_to_modeled_ratio).toBeNull()
    expect(res.data).toMatchObject({ n_opens: 10070, realized_mean: 5.09, realized_median: 3.1 })
  })

  it("error → ok:false and absent → ok:true, for both panels", async () => {
    for (const fetcher of [fetchPackLifecycle, fetchPackRealizedEv]) {
      const err = makeDb({ v_golazos_pack_lifecycle: { data: null, error: DB_ERR } })
      expect(await fetcher("laliga-golazos", "1", err.db)).toEqual({ data: null, ok: false })
      const absent = makeDb({ v_golazos_pack_lifecycle: { data: null, error: null } })
      expect(await fetcher("laliga-golazos", "1", absent.db)).toEqual({ data: null, ok: true })
    }
  })

  it("labels the count complete open history for AD, Pinnacle and Golazos only", () => {
    expect(hasCompleteOpenHistory("laliga-golazos")).toBe(true)
    expect(hasCompleteOpenHistory("disney-pinnacle")).toBe(true)
    expect(hasCompleteOpenHistory("nfl-all-day")).toBe(true)
    expect(hasCompleteOpenHistory("nba-top-shot")).toBe(false)
    expect(hasCompleteOpenHistory("ufc")).toBe(false)
  })
})

describe("fetchPinnacleDistPins (2026-10-19)", () => {
  const PIN = { render_id: "R1", pin_name: "Prince Eric", set_name: "S", edition_type: "Open Edition", total_minted: 61, thumbnail_url: null, fmv_usd: 135, pulls_observed: 23, pulls_named_total: 1500 }
  it("reads get_pinnacle_dist_contents for Pinnacle", async () => {
    const { db, calls } = makeDb({ "rpc:get_pinnacle_dist_contents": { data: [PIN], error: null } })
    expect(await fetchPinnacleDistPins("disney-pinnacle", "8874", db)).toEqual({ rows: [PIN], ok: true })
    expect(calls).toEqual(["rpc:get_pinnacle_dist_contents"])
  })
  it("an error is ok:false — never an empty drop", async () => {
    const { db } = makeDb({ "rpc:get_pinnacle_dist_contents": { data: null, error: DB_ERR } })
    expect(await fetchPinnacleDistPins("disney-pinnacle", "8874", db)).toEqual({ rows: [], ok: false })
  })
  it("other collections issue no read", async () => {
    const { db, calls } = makeDb({})
    expect(await fetchPinnacleDistPins("nba-top-shot", "1", db)).toEqual({ rows: [], ok: true })
    expect(calls).toEqual([])
  })
})
