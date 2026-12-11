// Which unhydrated Candy cards a walk may mark as seen without fetching their metadata (2026-12-11,
// lib/candy/seen-unchanged.ts). The module never writes an edition, a label or an owner, so the property
// pinned here is NARROWNESS: every case it is not sure of must go to the fetch, and a read error must
// reuse nothing.
import { describe, it, expect, vi } from "vitest"

vi.mock("@/lib/chains/solana/normalize", () => ({
  CANDY_MLB_UUID: "209ade70-32c5-4470-bc7c-4793d660f713",
  isBurnt: (a: { burnt?: boolean }) => a.burnt === true,
}))
vi.mock("@/lib/chains/solana/hydrate", () => ({
  isUnhydrated: (a: { content?: unknown }) => a.content === undefined,
}))
vi.mock("@/lib/chains/solana/candy-split-editions", () => ({
  isSplitEditionKey: (k: string) => k.startsWith("split:"),
}))

import { findSeenUnchanged, pickSeenUnchanged, touchSeenUnchanged, type StoredEdition, type StoredHolding } from "@/lib/candy/seen-unchanged"

const ID = "AbCdEfGhIjKlMnOpQrSt"
const OWNER = "FbLiBAhw9ZNCFxmCPCm5CqjJPCNSV8pNACYiroeAJkEm"
const asset = (over: Record<string, unknown> = {}) => ({ id: ID, ownership: { owner: OWNER }, ...over }) as never
const rowsOf = (list: StoredHolding[]) => new Map([[ID, list]])
const edsOf = (key: string, ed: Partial<StoredEdition> = {}) => new Map([[key, { circulation_count: 250, thumbnail_url: "https://img/x.png", ...ed }]])
const KEY = "ball24:2024-reds-baseball-core"

describe("pickSeenUnchanged", () => {
  it("names a card whose stored row has its current owner and a complete edition", () => {
    expect(pickSeenUnchanged([asset()], rowsOf([{ wallet: OWNER, edition_key: KEY }]), edsOf(KEY), new Set()))
      .toEqual([{ id: ID, wallet: OWNER, edition_key: KEY }])
  })
  it.each([
    ["no stored row at all", new Map(), edsOf(KEY), new Set<string>(), asset()],
    ["a row under ANOTHER wallet only (a transfer, or a card in escrow)", rowsOf([{ wallet: "SomeOtherWallet11111111111111111111111111111", edition_key: KEY }]), edsOf(KEY), new Set<string>(), asset()],
    ["the owner differing only by letter case (Solana is case-sensitive)", rowsOf([{ wallet: OWNER.toLowerCase(), edition_key: KEY }]), edsOf(KEY), new Set<string>(), asset()],
    ["an edition with no thumbnail", rowsOf([{ wallet: OWNER, edition_key: KEY }]), edsOf(KEY, { thumbnail_url: null }), new Set<string>(), asset()],
    ["an edition row that is missing", rowsOf([{ wallet: OWNER, edition_key: KEY }]), new Map(), new Set<string>(), asset()],
    ["a split key", rowsOf([{ wallet: OWNER, edition_key: "split:x" }]), edsOf("split:x"), new Set<string>(), asset()],
    ["an alias key", rowsOf([{ wallet: OWNER, edition_key: KEY }]), edsOf(KEY), new Set([KEY]), asset()],
    ["a 1-of-1 edition not keyed by this card's own id", rowsOf([{ wallet: OWNER, edition_key: "c:bat-cowl:legendary" }]), edsOf("c:bat-cowl:legendary", { circulation_count: 1 }), new Set<string>(), asset()],
    ["a burnt card", rowsOf([{ wallet: OWNER, edition_key: KEY }]), edsOf(KEY), new Set<string>(), asset({ burnt: true })],
    ["a card that arrived WITH its metadata", rowsOf([{ wallet: OWNER, edition_key: KEY }]), edsOf(KEY), new Set<string>(), asset({ content: {} })],
    ["a card with no owner", rowsOf([{ wallet: OWNER, edition_key: KEY }]), edsOf(KEY), new Set<string>(), asset({ ownership: {} })],
  ])("does not name: %s", (_n, rows, eds, aliases, a) => {
    expect(pickSeenUnchanged([a as never], rows as never, eds as never, aliases)).toEqual([])
  })
  it("a 1-of-1 keyed by the card's own id IS reusable", () => {
    const own = `c:bat-cowl:legendary-${ID.slice(0, 12)}`
    expect(pickSeenUnchanged([asset()], rowsOf([{ wallet: OWNER, edition_key: own }]), edsOf(own, { circulation_count: 1 }), new Set()))
      .toHaveLength(1)
  })
})

function fakeDb(answers: Record<string, { data: unknown; error: { message: string } | null }>, calls: string[] = []) {
  return {
    from(table: string) {
      calls.push(table)
      const q: Record<string, unknown> = {}
      for (const m of ["select", "eq", "in", "order"]) q[m] = () => q
      q.then = (ok: (v: unknown) => unknown, bad?: (e: unknown) => unknown) => Promise.resolve(answers[table] ?? { data: [], error: null }).then(ok, bad)
      return q
    },
    rpc: async (name: string, args: { p_wallets: string[]; p_moments: string[] }) => {
      calls.push(`rpc:${name}:${args.p_moments.length}`)
      return answers[`rpc:${name}`] ?? { data: args.p_moments.length, error: null }
    },
  }
}
const stored = {
  wallet_moments_cache: { data: [{ moment_id: ID, wallet_address: OWNER, edition_key: KEY }], error: null },
  editions: { data: [{ external_id: KEY, circulation_count: 250, thumbnail_url: "https://img/x.png" }], error: null },
  candy_edition_key_aliases: { data: [], error: null },
}

describe("findSeenUnchanged", () => {
  it("reads holdings, editions and aliases, and names the unchanged card", async () => {
    const calls: string[] = []
    const r = await findSeenUnchanged(fakeDb(stored, calls), [asset()])
    expect(r).toEqual({ seen: [{ id: ID, wallet: OWNER, edition_key: KEY }], error: null })
    expect(calls).toEqual(["wallet_moments_cache", "editions", "candy_edition_key_aliases"])
  })
  it("reads nothing when no card on the page is unhydrated", async () => {
    const calls: string[] = []
    expect(await findSeenUnchanged(fakeDb(stored, calls), [asset({ content: {} })])).toEqual({ seen: [], error: null })
    expect(calls).toEqual([])
  })
  it.each(["wallet_moments_cache", "editions", "candy_edition_key_aliases"])("a failed %s read reuses nothing and says so", async (table) => {
    const r = await findSeenUnchanged(fakeDb({ ...stored, [table]: { data: null, error: { message: "timeout" } } }), [asset()])
    expect(r.seen).toEqual([])
    expect(r.error).toMatch(/timeout/)
  })
  it("a read that throws reuses nothing and never throws itself", async () => {
    const db = { from() { throw new Error("boom") } }
    expect(await findSeenUnchanged(db, [asset()])).toEqual({ seen: [], error: "boom" })
  })
  it("an alias row for the stored key sends the card to the fetch", async () => {
    const r = await findSeenUnchanged(fakeDb({ ...stored, candy_edition_key_aliases: { data: [{ alias_key: KEY }], error: null } }), [asset()])
    expect(r).toEqual({ seen: [], error: null })
  })
})

describe("touchSeenUnchanged", () => {
  it("passes wallets and card ids pairwise and returns the database's count", async () => {
    const calls: string[] = []
    const r = await touchSeenUnchanged(fakeDb({}, calls), [{ id: ID, wallet: OWNER, edition_key: KEY }])
    expect(r).toEqual({ touched: 1, errors: 0 })
    expect(calls).toEqual(["rpc:candy_touch_wmc_seen:1"])
  })
  it("a failed touch is counted, not thrown", async () => {
    const r = await touchSeenUnchanged(fakeDb({ "rpc:candy_touch_wmc_seen": { data: null, error: { message: "x" } } }), [{ id: ID, wallet: OWNER, edition_key: KEY }])
    expect(r).toEqual({ touched: 0, errors: 1 })
  })
})
