import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { GET } from "@/app/api/public/ipfs-media/[cid]/route"
import {
  HEDGE_DELAY_MS,
  WINNER_MEMORY_MAX,
  forgetWinner,
  preferredGatewayIndex,
  rememberWinner,
  resetWinnerMemory,
  winnerMemorySize,
} from "@/lib/media/ipfs-gateway-memory"

// The image proxy asks the gateway that last served a CID first, alone (2026-12-26).
//
// Before: four outbound requests for every image, three of them stopped, on a route where
// 3,277 of about 3,495 images in 12 hours came from one gateway and a handful of folder CIDs
// carried nearly all of it. What these tests hold in place:
//   - a CID the instance has not seen is raced on every gateway, as before;
//   - a CID it has seen asks ONE gateway, and stops nothing;
//   - the others start the moment that gateway says no or cannot be reached, and after
//     HEDGE_DELAY_MS if it stays silent, never later;
//   - a gateway that was never asked is never fetched, even after the response is on its way;
//   - the memory is by CID (a folder's files share it), is bounded, and is dropped when
//     nothing served the CID.

const DAPPER = "ipfs.dapperlabs.com"
const PINATA = "gateway.pinata.cloud"
const IPFS_IO = "ipfs.io"
const FILEBASE = "ipfs.filebase.io"
const ALL = [DAPPER, PINATA, IPFS_IO, FILEBASE]

const CID_A = "Qm" + "A".repeat(44)
const CID_B = "Qm" + "B".repeat(44)

const ctx = (cid: string) => ({ params: Promise.resolve({ cid }) })
const reqWith = (f: string | null) =>
  ({ nextUrl: { searchParams: new URLSearchParams(f === null ? "" : `f=${encodeURIComponent(f)}`) } }) as never
const req = reqWith(null)

function streamOf(text: string): ReadableStream<Uint8Array> {
  return new ReadableStream<Uint8Array>({
    start(ctl) {
      ctl.enqueue(new TextEncoder().encode(text))
      ctl.close()
    },
  })
}

const headers = { get: (k: string) => (k.toLowerCase() === "content-type" ? "image/png" : null) }
const ok = (text: string) => async () => ({ ok: true, status: 200, body: streamOf(text), headers })
const says = (status: number) => async () => ({
  ok: false,
  status,
  body: { cancel: async () => {} },
  headers: { get: () => null },
})
const unreachable = () => async () => {
  throw new Error("connect ETIMEDOUT")
}
/** Never answers; rejects when its request is stopped, as a real fetch does. */
const silent = () => (signal: AbortSignal) =>
  new Promise<never>((_resolve, reject) => {
    if (signal.aborted) return reject(signal.reason)
    signal.addEventListener("abort", () => reject(signal.reason))
  })

type Handler = (signal: AbortSignal) => Promise<unknown>
type Call = { host: string; url: string; signal: AbortSignal }

function stubGateways(byHost: Record<string, Handler>): Call[] {
  const calls: Call[] = []
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init: { signal: AbortSignal }) => {
      const host = new URL(url).host
      calls.push({ host, url, signal: init.signal })
      const handler = byHost[host]
      if (!handler) throw new Error(`no stub for ${host}`)
      return handler(init.signal)
    }),
  )
  return calls
}

const hosts = (calls: Call[]) => calls.map((c) => c.host)

let logged: string[] = []
const okLines = () => logged.filter((l) => l.startsWith("[ipfs-media] ok "))
const lastOkLine = () => okLines().at(-1) ?? ""

beforeEach(() => {
  resetWinnerMemory()
  logged = []
  vi.spyOn(console, "log").mockImplementation((...args: unknown[]) => {
    logged.push(String(args[0]))
  })
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  resetWinnerMemory()
})

/** Serve CID once from `winner` with every other gateway saying 403, so the instance remembers it. */
async function teach(cid: string, winner: string, file: string | null = null) {
  stubGateways(Object.fromEntries(ALL.map((h) => [h, h === winner ? ok("first") : says(403)])))
  const res = await GET(reqWith(file), ctx(cid))
  expect(res.status).toBe(200)
  await res.text()
}

describe("the memory of which gateway served a CID", () => {
  it("knows nothing about a CID it has not served", () => {
    expect(preferredGatewayIndex(CID_A, 4)).toBeUndefined()
    expect(winnerMemorySize()).toBe(0)
  })

  it("answers the index it was given, per CID", () => {
    rememberWinner(CID_A, 3)
    rememberWinner(CID_B, 0)
    expect(preferredGatewayIndex(CID_A, 4)).toBe(3)
    expect(preferredGatewayIndex(CID_B, 4)).toBe(0)
  })

  it("the newest answer replaces the older one", () => {
    rememberWinner(CID_A, 3)
    rememberWinner(CID_A, 1)
    expect(preferredGatewayIndex(CID_A, 4)).toBe(1)
    expect(winnerMemorySize()).toBe(1)
  })

  it("an index outside the gateway list is no preference at all", () => {
    rememberWinner(CID_A, 3)
    expect(preferredGatewayIndex(CID_A, 3)).toBeUndefined()
    rememberWinner(CID_B, -1)
    expect(preferredGatewayIndex(CID_B, 4)).toBeUndefined()
  })

  it("forgets one CID and leaves the others", () => {
    rememberWinner(CID_A, 3)
    rememberWinner(CID_B, 2)
    forgetWinner(CID_A)
    expect(preferredGatewayIndex(CID_A, 4)).toBeUndefined()
    expect(preferredGatewayIndex(CID_B, 4)).toBe(2)
  })

  it("is bounded: past the limit the entry untouched for longest goes, not the newest", () => {
    for (let i = 0; i < WINNER_MEMORY_MAX; i += 1) rememberWinner(`cid-${i}`, i % 4)
    expect(winnerMemorySize()).toBe(WINNER_MEMORY_MAX)
    // Touch the oldest, so the second oldest is now the one untouched for longest.
    rememberWinner("cid-0", 2)
    rememberWinner("cid-new", 1)
    expect(winnerMemorySize()).toBe(WINNER_MEMORY_MAX)
    expect(preferredGatewayIndex("cid-new", 4)).toBe(1)
    expect(preferredGatewayIndex("cid-0", 4)).toBe(2)
    expect(preferredGatewayIndex("cid-1", 4)).toBeUndefined()
    expect(preferredGatewayIndex("cid-2", 4)).toBe(2)
  })
})

describe("GET /api/public/ipfs-media/[cid] with a remembered gateway", () => {
  it("a CID this instance has not served is asked of every gateway, and the line says so", async () => {
    const calls = stubGateways(Object.fromEntries(ALL.map((h) => [h, h === FILEBASE ? ok("png") : says(403)])))
    const res = await GET(req, ctx(CID_A))
    expect(res.status).toBe(200)
    expect(hosts(calls).sort()).toEqual([...ALL].sort())
    expect(lastOkLine()).toMatch(/ asked=4 first=all from=none$/)
  })

  it("the second request for that CID asks the gateway that served it, alone, and stops nothing", async () => {
    await teach(CID_A, FILEBASE)
    const calls = stubGateways(Object.fromEntries(ALL.map((h) => [h, ok(`from-${h}`)])))
    const res = await GET(req, ctx(CID_A))
    expect(res.status).toBe(200)
    expect(await res.text()).toBe(`from-${FILEBASE}`)
    expect(hosts(calls)).toEqual([FILEBASE])
    expect(calls[0].signal.aborted).toBe(false)
    const line = lastOkLine()
    expect(line).toContain(` gateway=${FILEBASE} `)
    expect(line).toContain(" aborted=0 cancelled=0 ")
    expect(line.endsWith(` asked=1 first=${FILEBASE} from=memory`)).toBe(true)
  })

  it("a gateway that was never asked is not fetched later either, once the answer is on its way", async () => {
    vi.useFakeTimers()
    await teach(CID_A, FILEBASE)
    const calls = stubGateways(Object.fromEntries(ALL.map((h) => [h, ok("png")])))
    const res = await GET(req, ctx(CID_A))
    await res.text()
    // Well past the hedge delay and the route's own deadlines.
    await vi.advanceTimersByTimeAsync(60_000)
    expect(hosts(calls)).toEqual([FILEBASE])
  })

  it("another CID is still asked of every gateway", async () => {
    await teach(CID_A, FILEBASE)
    const calls = stubGateways(Object.fromEntries(ALL.map((h) => [h, h === DAPPER ? ok("png") : says(403)])))
    const res = await GET(req, ctx(CID_B))
    expect(res.status).toBe(200)
    expect(hosts(calls).sort()).toEqual([...ALL].sort())
  })

  it("the memory is by CID, and beats the folder rule: another file of a folder asks the gateway that served the first", async () => {
    // Pinata, so that neither the folder rule (filebase) nor a per-file memory could pass this.
    await teach(CID_A, PINATA, "1.png")
    const calls = stubGateways(Object.fromEntries(ALL.map((h) => [h, ok("png")])))
    const res = await GET(reqWith("2.png"), ctx(CID_A))
    expect(res.status).toBe(200)
    expect(hosts(calls)).toEqual([PINATA])
    expect(calls[0].url).toBe(`https://${PINATA}/ipfs/${CID_A}/2.png`)
    expect(lastOkLine().endsWith(` asked=1 first=${PINATA} from=memory`)).toBe(true)
  })

  it("the remembered gateway says no: the others are asked at once, with no wait", async () => {
    vi.useFakeTimers()
    await teach(CID_A, FILEBASE)
    const calls = stubGateways({
      [FILEBASE]: says(429),
      [DAPPER]: says(403),
      [PINATA]: ok("from-pinata"),
      [IPFS_IO]: says(403),
    })
    const pending = GET(req, ctx(CID_A))
    // No timer has run: the hedge delay has not passed.
    await vi.advanceTimersByTimeAsync(0)
    expect(hosts(calls)[0]).toBe(FILEBASE)
    expect(hosts(calls).sort()).toEqual([...ALL].sort())
    const res = await pending
    expect(res.status).toBe(200)
    expect(await res.text()).toBe("from-pinata")
    expect(lastOkLine()).toContain(" asked=4 ")
  })

  it("and the gateway that then served it is the one remembered", async () => {
    await teach(CID_A, FILEBASE)
    stubGateways({ [FILEBASE]: says(429), [DAPPER]: says(403), [PINATA]: ok("p"), [IPFS_IO]: says(403) })
    await (await GET(req, ctx(CID_A))).text()
    const calls = stubGateways(Object.fromEntries(ALL.map((h) => [h, ok("png")])))
    await (await GET(req, ctx(CID_A))).text()
    expect(hosts(calls)).toEqual([PINATA])
  })

  it("the remembered gateway cannot be reached: the others are asked at once, with no wait", async () => {
    vi.useFakeTimers()
    await teach(CID_A, FILEBASE)
    const calls = stubGateways({
      [FILEBASE]: unreachable(),
      [DAPPER]: ok("from-dapper"),
      [PINATA]: says(403),
      [IPFS_IO]: says(403),
    })
    const pending = GET(req, ctx(CID_A))
    await vi.advanceTimersByTimeAsync(0)
    expect(hosts(calls).sort()).toEqual([...ALL].sort())
    const res = await pending
    expect(await res.text()).toBe("from-dapper")
  })

  it("the remembered gateway stays silent: the others start at the hedge delay, not before", async () => {
    vi.useFakeTimers()
    await teach(CID_A, FILEBASE)
    const calls = stubGateways({
      [FILEBASE]: silent(),
      [DAPPER]: says(403),
      [PINATA]: ok("from-pinata"),
      [IPFS_IO]: silent(),
    })
    const pending = GET(req, ctx(CID_A))
    await vi.advanceTimersByTimeAsync(HEDGE_DELAY_MS - 1)
    expect(hosts(calls)).toEqual([FILEBASE])
    await vi.advanceTimersByTimeAsync(1)
    expect(hosts(calls).sort()).toEqual([...ALL].sort())
    const res = await pending
    expect(res.status).toBe(200)
    expect(await res.text()).toBe("from-pinata")
    // Every loser's request is stopped, as it always was (the count includes one that had
    // already been refused), and the remembered gateway, still in flight, is among them.
    const line = lastOkLine()
    expect(line).toContain(" asked=4 ")
    expect(line).toContain(" aborted=3 ")
    expect(calls.find((c) => c.host === FILEBASE)?.signal.aborted).toBe(true)
  })

  it("the whole request still ends at the headers deadline when no gateway answers", async () => {
    vi.useFakeTimers()
    await teach(CID_A, FILEBASE)
    const calls = stubGateways(Object.fromEntries(ALL.map((h) => [h, silent()])))
    const pending = GET(req, ctx(CID_A))
    await vi.advanceTimersByTimeAsync(7_999)
    let settled = false
    void pending.then(() => {
      settled = true
    })
    await vi.advanceTimersByTimeAsync(0)
    expect(settled).toBe(false)
    await vi.advanceTimersByTimeAsync(1)
    const res = await pending
    expect(res.status).toBe(502)
    expect(hosts(calls).sort()).toEqual([...ALL].sort())
  })

  it("when nothing serves a remembered CID the failure names every gateway and the memory is dropped", async () => {
    await teach(CID_A, FILEBASE)
    stubGateways(Object.fromEntries(ALL.map((h) => [h, says(404)])))
    const res = await GET(req, ctx(CID_A))
    expect(res.status).toBe(404)
    const failed = logged.filter((l) => l.includes("every gateway failed"))
    expect(failed).toHaveLength(1)
    for (const h of ALL) expect(failed[0]).toContain(`${h}=not_ok:404`)
    expect(failed[0]).not.toContain("not_asked")
    expect(preferredGatewayIndex(CID_A, 4)).toBeUndefined()

    // So the next request is a first request again.
    const calls = stubGateways(Object.fromEntries(ALL.map((h) => [h, h === DAPPER ? ok("png") : says(403)])))
    await (await GET(req, ctx(CID_A))).text()
    expect(hosts(calls).sort()).toEqual([...ALL].sort())
  })
})

describe("a file inside a folder CID starts at filebase, with no memory at all", () => {
  it("a fresh instance asks filebase alone and stops nothing", async () => {
    const calls = stubGateways(Object.fromEntries(ALL.map((h) => [h, ok(`from-${h}`)])))
    const res = await GET(reqWith("8333.png"), ctx(CID_A))
    expect(res.status).toBe(200)
    expect(await res.text()).toBe(`from-${FILEBASE}`)
    expect(calls.map((c) => c.url)).toEqual([`https://${FILEBASE}/ipfs/${CID_A}/8333.png`])
    expect(calls[0].signal.aborted).toBe(false)
    expect(lastOkLine()).toContain(" aborted=0 cancelled=0 ")
    expect(lastOkLine().endsWith(` asked=1 first=${FILEBASE} from=folder`)).toBe(true)
  })

  it("the burst that printed the Error lines: nine first requests at once make nine requests, not thirty-six", async () => {
    const calls = stubGateways(Object.fromEntries(ALL.map((h) => [h, ok("png")])))
    const responses = await Promise.all(
      Array.from({ length: 9 }, (_, n) => GET(reqWith(`${n}.png`), ctx(n % 2 === 0 ? CID_A : CID_B))),
    )
    for (const res of responses) expect(res.status).toBe(200)
    expect(calls).toHaveLength(9)
    expect(new Set(hosts(calls))).toEqual(new Set([FILEBASE]))
    expect(calls.filter((c) => c.signal.aborted)).toHaveLength(0)
    expect(okLines()).toHaveLength(9)
    for (const line of okLines()) expect(line).toContain(" aborted=0 cancelled=0 asked=1 ")
  })

  it("the rule is for folder files only: the bare CID of that folder is still asked of every gateway", async () => {
    const calls = stubGateways(Object.fromEntries(ALL.map((h) => [h, h === DAPPER ? ok("png") : says(403)])))
    const res = await GET(req, ctx(CID_A))
    expect(res.status).toBe(200)
    expect(hosts(calls).sort()).toEqual([...ALL].sort())
  })

  it("filebase says no: the others are asked at once, with the same file path", async () => {
    vi.useFakeTimers()
    const calls = stubGateways({
      [FILEBASE]: says(404),
      [DAPPER]: says(403),
      [PINATA]: ok("from-pinata"),
      [IPFS_IO]: says(429),
    })
    const pending = GET(reqWith("8333.png"), ctx(CID_A))
    await vi.advanceTimersByTimeAsync(0)
    expect(hosts(calls)[0]).toBe(FILEBASE)
    expect(hosts(calls).sort()).toEqual([...ALL].sort())
    for (const c of calls) expect(c.url.endsWith(`/ipfs/${CID_A}/8333.png`)).toBe(true)
    const res = await pending
    expect(await res.text()).toBe("from-pinata")
    expect(lastOkLine().endsWith(` asked=4 first=${FILEBASE} from=folder`)).toBe(true)
  })

  it("filebase stays silent: the others start at the hedge delay, not before", async () => {
    vi.useFakeTimers()
    const calls = stubGateways({
      [FILEBASE]: silent(),
      [DAPPER]: says(403),
      [PINATA]: ok("from-pinata"),
      [IPFS_IO]: says(429),
    })
    const pending = GET(reqWith("8333.png"), ctx(CID_A))
    await vi.advanceTimersByTimeAsync(HEDGE_DELAY_MS - 1)
    expect(hosts(calls)).toEqual([FILEBASE])
    await vi.advanceTimersByTimeAsync(1)
    expect(hosts(calls).sort()).toEqual([...ALL].sort())
    expect((await pending).status).toBe(200)
  })
})
