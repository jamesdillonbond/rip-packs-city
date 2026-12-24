import { describe, it, expect, beforeEach, vi } from "vitest"

// Pins lib/marketplace-status.ts — the per-collection marketplace-status read.
// Mocks supabaseAdmin to stub the v_collection_marketplace_status row. Covers:
// hyphen->underscore slug normalization (SLUG_TO_DB_SLUG + generic hyphen
// replace), the DB-row status mapping / boolean coercion, the empty-slug +
// missing-row unknown fallbacks, and that NOTHING is kept between two reads.
//
// The status used to sit in next/cache `unstable_cache`, which hands a kept
// value back however old it is (2026-12-24). The fake below does exactly that:
// it keeps the first answer for good. So if the status is ever put back behind
// `unstable_cache`, "a status that flipped is seen by the very next read" fails.
// (A pass-through fake, which this file had, could not tell the two apart.)

const keptForGood = vi.hoisted(() => ({ store: new Map<string, unknown>(), calls: 0 }))

vi.mock("next/cache", () => ({
  unstable_cache:
    (fn: (...a: unknown[]) => Promise<unknown>, keyParts: string[]) =>
    async (...args: unknown[]) => {
      keptForGood.calls += 1
      const k = JSON.stringify([keyParts, args])
      if (!keptForGood.store.has(k)) keptForGood.store.set(k, await fn(...args))
      return keptForGood.store.get(k)
    },
}))

const state: { single: { data: any; error: any }; eqArg: any } = {
  single: { data: null, error: null },
  eqArg: null,
}

vi.mock("@/lib/supabase", () => {
  const build = () => {
    const b: any = {
      select: () => b,
      eq: (_col: string, val: any) => {
        state.eqArg = val
        return b
      },
      maybeSingle: async () => state.single,
    }
    return b
  }
  const client: any = { from: () => build() }
  return { supabase: client, supabaseAdmin: client }
})

import { getMarketplaceStatus } from "@/lib/marketplace-status"

const ROW = {
  collection_id: "c1",
  slug: "ufc_strike",
  status: "shutdown",
  buy_ctas_enabled: false,
  primary_venue: "Dapper",
  primary_contract: "0xedf",
  secondary_venue: "Flowty",
  secondary_status: "dormant",
  pack_secondary_venue: null,
  last_verified_at: "2026-07-01T00:00:00Z",
  notes: "migrating to Aptos",
}

beforeEach(() => {
  state.single = { data: null, error: null }
  state.eqArg = null
  keptForGood.store.clear()
  keptForGood.calls = 0
})

describe("getMarketplaceStatus — nothing is kept between reads", () => {
  it("a status that flipped is seen by the very next read", async () => {
    state.single = { data: { ...ROW, slug: "nba_top_shot", status: "healthy", buy_ctas_enabled: true }, error: null }
    const before = await getMarketplaceStatus("nba-top-shot")
    expect(before.status).toBe("healthy")
    expect(before.buyCtasEnabled).toBe(true)

    // The marketplace goes down for maintenance.
    state.single = {
      data: { ...ROW, slug: "nba_top_shot", status: "degraded", buy_ctas_enabled: false, notes: "Dapper maintenance" },
      error: null,
    }
    const after = await getMarketplaceStatus("nba-top-shot")
    expect(after.status).toBe("degraded")
    expect(after.buyCtasEnabled).toBe(false)
    expect(after.notes).toBe("Dapper maintenance")
  })

  it("a read that failed is followed by a real read, not by the failure", async () => {
    state.single = { data: null, error: { message: "boom" } }
    expect((await getMarketplaceStatus("ufc")).readFailed).toBe(true)
    state.single = { data: ROW, error: null }
    const s = await getMarketplaceStatus("ufc")
    expect(s.readFailed).toBeUndefined()
    expect(s.status).toBe("shutdown")
  })

  it("does not go through unstable_cache at all", async () => {
    state.single = { data: ROW, error: null }
    await getMarketplaceStatus("ufc")
    await getMarketplaceStatus("ufc")
    expect(keptForGood.calls).toBe(0)
  })
})

describe("getMarketplaceStatus — slug normalization", () => {
  it("maps a frontend hyphen-slug through SLUG_TO_DB_SLUG (ufc -> ufc_strike)", async () => {
    state.single = { data: ROW, error: null }
    await getMarketplaceStatus("ufc")
    expect(state.eqArg).toBe("ufc_strike")
  })

  it("maps nba-top-shot -> nba_top_shot", async () => {
    state.single = { data: { ...ROW, slug: "nba_top_shot" }, error: null }
    await getMarketplaceStatus("nba-top-shot")
    expect(state.eqArg).toBe("nba_top_shot")
  })

  it("accepts an already-underscore DB slug as-is", async () => {
    state.single = { data: ROW, error: null }
    await getMarketplaceStatus("nba_top_shot")
    expect(state.eqArg).toBe("nba_top_shot")
  })

  it("falls back to a generic hyphen->underscore replace for unknown slugs", async () => {
    state.single = { data: null, error: null }
    await getMarketplaceStatus("some-new-chain")
    expect(state.eqArg).toBe("some_new_chain")
  })
})

describe("getMarketplaceStatus — mapping & fallbacks", () => {
  it("maps a present row into the camelCase MarketplaceStatus shape", async () => {
    state.single = { data: { ...ROW, buy_ctas_enabled: true }, error: null }
    const s = await getMarketplaceStatus("ufc")
    expect(s).toMatchObject({
      collectionId: "c1",
      slug: "ufc_strike",
      status: "shutdown",
      buyCtasEnabled: true,
      primaryVenue: "Dapper",
      primaryContract: "0xedf",
      secondaryVenue: "Flowty",
      secondaryStatus: "dormant",
      packSecondaryVenue: null,
      lastVerifiedAt: "2026-07-01T00:00:00Z",
      notes: "migrating to Aptos",
    })
  })

  it("coerces a truthy/falsy buy_ctas_enabled to a boolean", async () => {
    state.single = { data: { ...ROW, buy_ctas_enabled: null }, error: null }
    expect((await getMarketplaceStatus("ufc")).buyCtasEnabled).toBe(false)
  })

  it("returns the unknown fallback (slug set) when the row is missing", async () => {
    state.single = { data: null, error: null }
    const s = await getMarketplaceStatus("ufc")
    expect(s.status).toBe("unknown")
    expect(s.buyCtasEnabled).toBe(false)
    expect(s.slug).toBe("ufc_strike")
    expect(s.collectionId).toBe("")
  })

  it("returns the unknown fallback on a DB error — FLAGGED readFailed, so no caller renders it as a verdict", async () => {
    state.single = { data: ROW, error: { message: "boom" } }
    const s = await getMarketplaceStatus("ufc")
    expect(s.status).toBe("unknown")
    expect(s.readFailed).toBe(true)
  })

  it("a genuinely missing row is a real answer, not a failed read", async () => {
    state.single = { data: null, error: null }
    expect((await getMarketplaceStatus("ufc")).readFailed).toBeUndefined()
  })

  it("returns a bare unknown fallback (no DB read) for an empty slug", async () => {
    const spyRow = { data: ROW, error: null }
    state.single = spyRow
    const s = await getMarketplaceStatus("")
    expect(s.status).toBe("unknown")
    expect(s.slug).toBe("")
    expect(state.eqArg).toBeNull() // never reached the query
  })

  it("defaults an absent status to 'unknown' even when the row exists", async () => {
    state.single = { data: { ...ROW, status: null }, error: null }
    expect((await getMarketplaceStatus("ufc")).status).toBe("unknown")
  })

  it("applies each field-level fallback when a present row has null columns", async () => {
    // A row that EXISTS but whose nullable columns are all null — exercises the
    // right-hand side of every `?? null` / `?? ""` / `?? dbSlug` fallback in the
    // mapper (the fully-populated ROW above never reaches them).
    state.single = {
      data: {
        collection_id: null,
        slug: null,
        status: null,
        buy_ctas_enabled: null,
        primary_venue: null,
        primary_contract: null,
        secondary_venue: null,
        secondary_status: null,
        pack_secondary_venue: null,
        last_verified_at: null,
        notes: null,
      },
      error: null,
    }
    const s = await getMarketplaceStatus("ufc")
    expect(s).toEqual({
      collectionId: "", // collection_id ?? ""
      slug: "ufc_strike", // slug ?? dbSlug
      status: "unknown", // status ?? "unknown"
      buyCtasEnabled: false,
      primaryVenue: null,
      primaryContract: null,
      secondaryVenue: null,
      secondaryStatus: null,
      packSecondaryVenue: null,
      lastVerifiedAt: null,
      notes: null,
    })
  })
})
