// 2026-12-29: a saved wallet's binder follows the chain. What the minute read keeps, when its cursor may move, and that a
// failed read is never a quiet minute.
import { describe, it, expect, beforeEach } from "vitest"
import { existsSync, readFileSync } from "node:fs"
import { CURSOR_ID, MAX_BLOCKS, PACK_INGEST_URL, SALES_INGEST, SOURCES, WALKS_PER_TICK, groupChanges, watchWalletChanges } from "@/lib/chains/flow/wallet-change-watch"
import { TRADE_WALK_PATH } from "@/lib/chains/flow/saved-wallet-trade-walks"

const ORIGIN = "https://www.rippackscity.com"
const W = "0x10c3e0e964452821"
const X = "0xaaaaaaaaaaaaaaaa"
const AT = "2026-12-29T18:00:00Z"
const event = (dir: "to" | "from", wallet: string | null, tx = "t1", id = "5") => ({
  transaction_id: tx,
  payload: Buffer.from(JSON.stringify({ value: { fields: [{ name: "id", value: { value: id, type: "UInt64" } }, { name: dir, value: { type: "Optional", value: wallet ? { type: "Address", value: wallet } : null } }] } })).toString("base64"),
})

/** The chain (events by type), our own routes, and the database, in one place. */
function world(o: { head?: number; events?: Record<string, unknown[]>; cursors?: Record<string, number>; due?: unknown[]; status?: (url: string) => number; short?: boolean; rpcError?: string; queued?: unknown; cursorWriteError?: boolean; watched?: string[]; watchedError?: boolean; addErrors?: string[] } = {}) {
  const head = o.head ?? 10_000
  const posts: Array<{ url: string; body: unknown; auth: string | null }> = []
  const reads: string[] = []
  const rpcs: Array<{ name: string; args: Record<string, unknown> }> = []
  const written: unknown[] = []
  const added: Array<[string, string[]]> = []
  const fetchImpl = (async (url: string, init?: RequestInit) => {
    const status = o.status?.(url) ?? 200
    const reply = (j: unknown) => ({ ok: status < 400, status, json: async () => j })
    if (init?.method === "POST") {
      posts.push({ url, body: init.body ? JSON.parse(String(init.body)) : null, auth: new Headers(init.headers).get("authorization") })
      return reply({})
    }
    if (url.includes("/blocks?")) return reply([{ header: { height: String(head) } }])
    const u = new URL(url)
    const lo = Number(u.searchParams.get("start_height")), hi = Number(u.searchParams.get("end_height"))
    reads.push(`${u.searchParams.get("type")} ${lo}-${hi}`)
    const blocks: Array<Record<string, unknown>> = Array.from({ length: hi - lo + 1 - (o.short ? 1 : 0) }, (_, i) => ({ block_height: String(lo + i), block_timestamp: AT }))
    blocks[0].events = o.events?.[u.searchParams.get("type")!] ?? []
    return reply(blocks)
  }) as unknown as typeof fetch
  const db = {
    from: (table: string) => table === "wallet_change_queue" ? { select: () => ({ eq: () => ({ in: async (_c: string, ws: string[]) => (o.watchedError
      ? { data: null, error: { message: "down" } }
      : { data: ws.filter((w) => (o.watched ?? []).includes(w)).map((wallet) => ({ wallet })), error: null }) }) }) } : ({
      select: () => ({ in: async (_c: string, ids: string[]) => ({ data: ids.filter((i) => o.cursors?.[i] != null).map((id) => ({ id, last_processed_block: String(o.cursors![id]) })), error: null }) }),
      upsert: async (row: unknown) => (o.cursorWriteError ? { error: { message: "nope" } } : (written.push(row), { error: null })),
    }),
    rpc: async (name: string, args: Record<string, unknown>) => {
      rpcs.push({ name, args })
      if (o.rpcError === name) return { data: null, error: { message: "down" } }
      if (name === "queue_wallet_changes") return { data: o.queued ?? { wallets: 0, moments: [], packs: [] }, error: null }
      if (name === "claim_wallet_change_walks") return { data: o.due ?? [], error: null }
      return { data: { groups: 1, asked: 1, filled: 2 }, error: null }
    },
  }
  const addNew = async (_db: unknown, w: string, ids: string[]) => { added.push([w, ids]); return { added: ids.length, gone: 0, busy: false, errors: o.addErrors ?? [] } }
  return { db, posts, reads, rpcs, written, added, run: () => watchWalletChanges(db, ORIGIN, { fetchImpl, sleep: async () => {}, addNew }) }
}
const cursorAt = (n: number) => ({ [CURSOR_ID]: n })

beforeEach(() => { process.env.INGEST_SECRET_TOKEN = "tok" })

describe("watchWalletChanges", () => {
  it("reads every way in and out of the four collections and their packs, from the block after the cursor", async () => {
    const w = world({ cursors: cursorAt(9_925) })
    const r = await w.run()
    expect(r).toMatchObject({ ok: true, from: 9_926, to: 10_000, skippedBlocks: 0, events: 0, claimed: 0, ingests: [] })
    expect(w.reads.length).toBe(20)
    for (const s of SOURCES) for (const e of ["Deposit", "Withdraw"]) expect(w.reads).toContain(`${s.contract}.${e} 9926-10000`)
    expect(w.reads.filter((x) => x.includes(".PackNFT.Opened")).length).toBe(4)
    expect(w.written).toEqual([expect.objectContaining({ id: CURSOR_ID, last_processed_block: 10_000 })])
    expect(w.posts).toEqual([])
  })

  it("hands over who received and who gave, and sends the walks that are due", async () => {
    const w = world({
      cursors: cursorAt(9_990),
      events: { "A.0b2a3299cc857e29.TopShot.Deposit": [event("to", W)], "A.0b2a3299cc857e29.TopShot.Withdraw": [event("from", X), event("from", null)] },
      queued: { wallets: 1, moments: [], packs: [] },
      due: [{ wallet: W, collection_slug: "nba_top_shot" }, { wallet: X, collection_slug: "disney_pinnacle" }],
    })
    const r = await w.run()
    expect(w.rpcs[0]).toEqual({ name: "queue_wallet_changes", args: { p_events: [
      { w: W, slug: "nba_top_shot", kind: "moment", in: 1, out: 0, at: AT },
      { w: X, slug: "nba_top_shot", kind: "moment", in: 0, out: 1, at: AT },
    ] } })
    expect(w.rpcs[1]).toEqual({ name: "claim_wallet_change_walks", args: { p_limit: WALKS_PER_TICK } })
    expect(w.posts).toEqual([
      { url: `${ORIGIN}/api/wallet-backfill`, body: { wallet: W, skip_cached: true }, auth: "Bearer tok" },
      { url: `${ORIGIN}/api/wallet-backfill-pinnacle`, body: { wallet: X, skip_cached: true }, auth: "Bearer tok" },
    ])
    expect(r).toMatchObject({ ok: true, wallets: 1, claimed: 2, walked: 2, filled: 2 })
    // the origins are filled in after the walks, never before
    expect(w.rpcs.at(-1)!.name).toBe("fill_recent_arrivals")
  })

  it("a Top Shot wallet whose walk is not due has only its new Moments read; one being walked, or nobody's, does not", async () => {
    const Y = "0xbbbbbbbbbbbbbbbb"
    const events = {
      "A.0b2a3299cc857e29.TopShot.Deposit": [event("to", W, "a", "11"), event("to", W, "b", "12"), event("to", X, "c", "13"), event("to", Y, "d", "14")],
      "A.0b2a3299cc857e29.TopShot.Withdraw": [event("from", W, "e", "15")],
      "A.e4cf4bdc1751c65d.AllDay.Deposit": [event("to", W, "f", "16")],
    }
    const queued = { wallets: 2, moments: [], packs: [] }
    const w = world({ cursors: cursorAt(9_990), events, queued, watched: [W, X], due: [{ wallet: X, collection_slug: "nba_top_shot" }] })
    expect(await w.run()).toMatchObject({ ok: true, claimed: 1, walked: 1, added: 2, addedWallets: 1 })
    expect(w.added).toEqual([[W, ["11", "12"]]])
    expect(w.rpcs.at(-1)!.name).toBe("fill_recent_arrivals")
    // nobody watched moved: no lookup, no read
    const quiet = world({ cursors: cursorAt(9_990), events, watched: [W] })
    await quiet.run()
    expect(quiet.added).toEqual([])
    // a failure is named and costs nothing else
    const bad = world({ cursors: cursorAt(9_990), events, queued, watchedError: true })
    expect(await bad.run()).toMatchObject({ ok: false, errors: ["new moments: down"], to: 10_000 })
    const lost = world({ cursors: cursorAt(9_990), events, queued, watched: [W], addErrors: ["11: HTTP 503"] })
    expect(await lost.run()).toMatchObject({ ok: false, errors: ["new moments: 11: HTTP 503"] })
  })

  it("runs the sale and pack records behind what moved, unless they have already read that far", async () => {
    const queued = { wallets: 1, moments: ["nba_top_shot", "laliga_golazos"], packs: ["nba_top_shot"] }
    const w = world({ cursors: { ...cursorAt(9_990), topshot_sales: 9_000, golazos_sales: 10_000, topshot_pack_opens: 9_000 }, queued })
    const r = await w.run()
    expect(w.posts.map((p) => p.url).sort()).toEqual([PACK_INGEST_URL, `${ORIGIN}/api/sales-indexer`].sort())
    expect(r.ingests.sort()).toEqual(["nba_top_shot sales", "packs"])
    const done = world({ cursors: { ...cursorAt(9_990), topshot_sales: 10_000, golazos_sales: 10_000, topshot_pack_opens: 10_000 }, queued })
    await done.run()
    expect(done.posts).toEqual([])
  })

  it("a read that failed, or came back short, moves no cursor and is not a quiet minute; owed walks still go", async () => {
    const due = [{ wallet: W, collection_slug: "nba_top_shot" }]
    for (const w of [
      world({ cursors: cursorAt(9_990), due, status: (u) => (u.includes("AllDay.Deposit") ? 503 : 200) }),
      world({ cursors: cursorAt(9_990), due, short: true }),
      world({ cursors: cursorAt(9_990), due, rpcError: "queue_wallet_changes" }),
      world({ cursors: cursorAt(9_990), due, cursorWriteError: true }),
    ]) {
      const r = await w.run()
      expect(r.ok).toBe(false)
      expect(r.errors[0]).toMatch(/^read: /)
      expect(r.to).toBeNull()
      expect(w.written).toEqual([])
      expect(r.walked).toBe(1)
    }
  })

  it("after an outage it reads the recent part and says how much it skipped", async () => {
    const w = world({ cursors: cursorAt(5_000) })
    const r = await w.run()
    expect(r).toMatchObject({ ok: true, from: 10_000 - MAX_BLOCKS + 1, to: 10_000, skippedBlocks: 5_000 - MAX_BLOCKS })
    expect(w.reads.length).toBe(20 * 4)
  })

  it("nothing new on the chain, or a first run", async () => {
    const same = world({ cursors: cursorAt(10_000) })
    expect(await same.run()).toMatchObject({ ok: true, from: null, to: null })
    expect(same.reads).toEqual([])
    expect(await world().run()).toMatchObject({ ok: true, from: 9_926, to: 10_000, skippedBlocks: 0 })
  })

  it("names a refused walk, a failed claim and a failed fill", async () => {
    const w = world({ cursors: cursorAt(10_000), due: [{ wallet: W, collection_slug: "nba_top_shot" }], status: (u) => (u.includes("/api/") ? 500 : 200) })
    expect(await w.run()).toMatchObject({ ok: false, walked: 0, errors: ["walk nba_top_shot: HTTP 500"] })
    expect(await world({ cursors: cursorAt(10_000), rpcError: "claim_wallet_change_walks" }).run()).toMatchObject({ ok: false, errors: ["claim: down"] })
    expect(await world({ cursors: cursorAt(10_000), rpcError: "fill_recent_arrivals" }).run()).toMatchObject({ ok: false, errors: ["fill: down"] })
  })

  it("without the token it claims nothing", async () => {
    delete process.env.INGEST_SECRET_TOKEN
    const w = world()
    expect((await w.run()).ok).toBe(false)
    expect(w.rpcs).toEqual([])
  })
})

describe("groupChanges", () => {
  const e = (dir: "in" | "out" | "opened", wallet: string | null, tx: string, kind: "moment" | "pack" = "moment", at = AT) => ({ slug: "nba_top_shot", kind, dir, wallet, tx, at })
  it("a wallet that received items in the transaction that opened a pack opened it, once per pack", () => {
    expect(groupChanges([e("opened", null, "p", "pack"), e("in", W, "p"), e("in", W, "p"), e("in", X, "other")])).toEqual([
      { w: W, slug: "nba_top_shot", kind: "moment", in: 2, out: 0, at: AT },
      { w: W, slug: "nba_top_shot", kind: "pack", in: 0, out: 1, at: AT },
      { w: X, slug: "nba_top_shot", kind: "moment", in: 1, out: 0, at: AT },
    ])
  })
  it("keeps the latest time", () => {
    expect(groupChanges([e("in", W, "a", "moment", "2026-12-29T18:00:09Z"), e("out", W, "b", "moment", AT)])[0]).toMatchObject({ in: 1, out: 1, at: "2026-12-29T18:00:09Z" })
  })
})

describe("the lists agree", () => {
  it("every collection watched has a walk and a sales reader that exist, and the cron is on", () => {
    for (const slug of new Set(SOURCES.map((s) => s.slug))) {
      expect(existsSync(`app${TRADE_WALK_PATH[slug]}/route.ts`)).toBe(true)
      expect(existsSync(`app${SALES_INGEST[slug].path}/route.ts`)).toBe(true)
    }
    const crons = JSON.parse(readFileSync("vercel.json", "utf8")).crons as Array<{ path: string; schedule: string }>
    expect(crons.filter((c) => c.path === "/api/cron/wallet-changes")).toEqual([{ path: "/api/cron/wallet-changes", schedule: "* * * * *" }])
  })
})
