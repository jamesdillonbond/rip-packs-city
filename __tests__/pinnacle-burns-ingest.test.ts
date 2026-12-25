import { describe, it, expect, vi } from "vitest"
import { readFileSync } from "node:fs"

// 2026-12-24: pins destroyed on chain (the week The Forge was announced). The lane must never move its cursor past
// blocks it did not read, never start from the tip when its cursor is missing, and never log a failed write as ok.
vi.mock("@/lib/pipeline/heartbeat", () => ({ writeInvocationHeartbeat: vi.fn(async () => {}) }))
import { BURN_EVENT, eventFields, readBurns, runPinnacleBurns, runPinnacleBurnsTick } from "@/lib/pinnacle/burns-ingest"

const b64 = (fields: Record<string, unknown>) =>
  Buffer.from(JSON.stringify({ value: { fields: Object.entries(fields).map(([name, value]) => ({ name, value })) } })).toString("base64")
const burnPayload = b64({ id: { type: "UInt64", value: "277076932281122" }, editionID: { type: "Int", value: "1828" }, serialNumber: { type: "Optional", value: null } })
const wdPayload = b64({ id: { type: "UInt64", value: "277076932281122" }, from: { type: "Optional", value: { type: "Address", value: "0xAB2092d281a9248b" } } })
const flow = (over: (type: string, from: number) => Response | null = () => null) =>
  vi.fn(async (url: string | URL | Request) => {
    const u = new URL(String(url))
    const type = u.searchParams.get("type")!
    const from = Number(u.searchParams.get("start_height"))
    const o = over(type, from)
    if (o) return o
    const hit = from === 1
    return Response.json([{ block_height: "7", block_timestamp: "2026-12-23T21:54:12.972Z", events: hit ? [{ transaction_id: "tx1", payload: type === BURN_EVENT ? burnPayload : wdPayload }] : [] }])
  }) as unknown as typeof fetch
const makeDb = (cursor: number | null, write: { data?: unknown; error?: { message: string } | null } = { data: 1 }, purge: { data?: unknown; error?: { message: string } } = { data: { refused: false, rows: 2, deleted: 2, wallets: 1 } }) => {
  const calls: [string, Record<string, unknown>][] = []
  return {
    calls,
    from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: cursor == null ? null : { last_processed_height: cursor }, error: null }) }) }) }),
    rpc: async (fn: string, args: Record<string, unknown> = {}) => {
      calls.push([fn, args])
      if (fn === "ingest_pinnacle_burns") return { data: write.data ?? null, error: write.error ?? null }
      if (fn === "purge_burned_pinnacle_wmc") return { data: purge.data ?? null, error: purge.error ?? null }
      return { data: 3, error: null }
    },
  }
}

describe("readBurns", () => {
  it("names the pin's edition and the wallet that burned it", async () => {
    expect(await readBurns(1, 500, flow())).toEqual([{
      nft_id: "277076932281122", edition_id: "1828", serial_number: null, burned_by: "0xab2092d281a9248b", tx_hash: "tx1", block_height: 7, burned_at: "2026-12-23T21:54:12.972Z",
    }])
  })
  it("a chunk that cannot be read throws: a partial range is never returned", async () => {
    vi.useFakeTimers()
    const p = expect(readBurns(1, 500, flow((_, from) => (from === 251 ? new Response("x", { status: 500 }) : null)))).rejects.toThrow(/251-500: HTTP 500/)
    await vi.runAllTimersAsync()
    await p
    vi.useRealTimers()
  })
  it("a burn with no edition throws instead of being stored nameless", async () => {
    const bad = b64({ id: { type: "UInt64", value: "1" } })
    await expect(readBurns(1, 250, flow((t) => (t === BURN_EVENT ? Response.json([{ block_height: "1", block_timestamp: "x", events: [{ transaction_id: "t", payload: bad }] }]) : null)))).rejects.toThrow(/without id or editionID/)
  })
  it("opens a filled Optional", () => {
    expect(eventFields(b64({ serialNumber: { type: "Optional", value: { type: "UInt64", value: "162" } } }))).toEqual({ serialNumber: "162" })
  })
})

describe("runPinnacleBurns", () => {
  it("writes each window with its bounds, then names sales and clears burned pins from the wallet cache", async () => {
    const db = makeDb(0)
    const r = await runPinnacleBurns(db, 500, flow())
    expect(r).toMatchObject({ ok: true, found: 1, written: 1, cursorBefore: 0, cursorAfter: 500, extra: { blocks_behind: 0, sales_named: 3, cache_rows_removed: 2 } })
    expect(db.calls.map(([f]) => f)).toEqual(["ingest_pinnacle_burns", "pinnacle_sales_fill_render_from_burns", "purge_burned_pinnacle_wmc"])
    expect(db.calls[0][1]).toMatchObject({ p_from: 1, p_to: 500 })
  })
  it("a purge that errors, refuses or returns no count fails the run; the cursor keeps what was written", async () => {
    for (const [purge, error] of [
      [{ error: { message: "timeout" } }, /purge wallet cache: timeout/],
      [{ data: { refused: true, rows: 30000, deleted: 0 } }, /refused, 30000 rows/],
      [{ data: null }, /no count/],
    ] as const) {
      const r = await runPinnacleBurns(makeDb(0, { data: 1 }, purge), 500, flow())
      expect(r).toMatchObject({ ok: false, error: expect.stringMatching(error), cursorAfter: 500 })
    }
  })
  it("a missing cursor is a failure, never a start from the tip", async () => {
    const db = makeDb(null)
    expect(await runPinnacleBurns(db, 500, flow())).toMatchObject({ ok: false, error: expect.stringMatching(/no cursor row/), cursorAfter: null })
    expect(db.calls).toEqual([])
  })
  it("a failed or countless write fails the run and reports the cursor where it is", async () => {
    expect(await runPinnacleBurns(makeDb(0, { error: { message: "deadlock" } }), 500, flow())).toMatchObject({ ok: false, error: "write: deadlock", cursorAfter: 0 })
    expect(await runPinnacleBurns(makeDb(0, { data: null }), 500, flow())).toMatchObject({ ok: false, cursorAfter: 0 })
  })
})

describe("runPinnacleBurnsTick", () => {
  it("logs its own pipeline, and an unread chain height as a failure", async () => {
    const good = makeDb(0)
    await runPinnacleBurnsTick(good, async () => 500, flow())
    expect(good.calls.at(-1)).toMatchObject(["log_pipeline_run", { p_pipeline: "pinnacle-burns", p_ok: true, p_cursor_after: "500" }])
    const bad = makeDb(0)
    await runPinnacleBurnsTick(bad, async () => { throw new Error("node down") })
    expect(bad.calls.at(-1)).toMatchObject(["log_pipeline_run", { p_ok: false, p_error: "sealed height: node down" }])
  })
  it("the events route starts it in its own after()", () => {
    expect(readFileSync("app/api/cron/pinnacle-events-ingest/route.ts", "utf8")).toContain("after(() => runPinnacleBurnsTick(supabaseAdmin, getLatestSealedHeight))")
  })
})
