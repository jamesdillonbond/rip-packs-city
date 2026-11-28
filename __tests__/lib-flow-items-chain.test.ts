import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { cdc, cdcEvent } from "./helpers/flow-cdc-fixture"
import {
  fetchEventRange,
  fetchTxEvents,
  getSealedHeight,
  readFromHolders,
  runScript,
  unwrapCdc,
} from "@/lib/flow-items/chain"

// The Flow access-node reads behind the MFL / BALLERZ lane (2026-11-28). Each one has a
// stated failure contract — "THROWS on any failure, never returns [] for an error", "null
// when the read failed (distinct from an empty list)" — and these tests hold those
// contracts, because the caller's cursor and its "holds nothing" answers depend on them.

const b64 = (v: unknown) => Buffer.from(JSON.stringify(v)).toString("base64")
const okJson = (body: unknown) => ({ ok: true, status: 200, json: async () => body, text: async () => JSON.stringify(body) })
const httpErr = (status: number, text = "boom") => ({ ok: false, status, json: async () => ({}), text: async () => text })

let fetchMock: ReturnType<typeof vi.fn>
beforeEach(() => {
  fetchMock = vi.fn()
  vi.stubGlobal("fetch", fetchMock)
})
afterEach(() => vi.unstubAllGlobals())

describe("unwrapCdc", () => {
  it("unwraps optionals, arrays, dictionaries, structs and types", () => {
    const v = unwrapCdc({
      type: "Dictionary",
      value: [
        { key: cdc.string("a"), value: { type: "Array", value: [cdc.uint64(1), { type: "Optional", value: null }] } },
        { key: cdc.string("s"), value: cdcEvent("A.x.E", { n: cdc.uint64(7) }) },
        { key: cdc.string("t"), value: cdc.nftType("A.1.MFLPlayer.NFT") },
      ],
    })
    expect(v).toEqual({ a: ["1", null], s: { n: "7" }, t: { staticType: { kind: "Resource", typeID: "A.1.MFLPlayer.NFT" } } })
  })

  it("passes plain values through unchanged", () => {
    expect(unwrapCdc(null)).toBeNull()
    expect(unwrapCdc("x")).toBe("x")
    expect(unwrapCdc({ other: 1 })).toEqual({ other: 1 })
  })
})

describe("fetchEventRange — an error is never an empty window", () => {
  it("returns the blocks on success", async () => {
    fetchMock.mockResolvedValueOnce(okJson([{ block_id: "b", block_height: "10", block_timestamp: "t", events: [] }]))
    await expect(fetchEventRange("A.x.E", 1, 250)).resolves.toHaveLength(1)
  })

  it("THROWS on an HTTP error rather than returning []", async () => {
    fetchMock.mockResolvedValueOnce(httpErr(429))
    await expect(fetchEventRange("A.x.E", 1, 250)).rejects.toThrow(/HTTP 429/)
  })

  it("THROWS on a non-array body", async () => {
    fetchMock.mockResolvedValueOnce(okJson({ message: "nope" }))
    await expect(fetchEventRange("A.x.E", 1, 250)).rejects.toThrow(/not an array/)
  })
})

describe("getSealedHeight", () => {
  it("reads the sealed height", async () => {
    fetchMock.mockResolvedValueOnce(okJson([{ header: { height: "123456" } }]))
    await expect(getSealedHeight()).resolves.toBe(123456)
  })

  it("throws on an HTTP error and on an unreadable height, never a default 0", async () => {
    fetchMock.mockResolvedValueOnce(httpErr(503))
    await expect(getSealedHeight()).rejects.toThrow(/HTTP 503/)
    fetchMock.mockResolvedValueOnce(okJson([{ header: {} }]))
    await expect(getSealedHeight()).rejects.toThrow(/unreadable/)
  })
})

describe("fetchTxEvents — null (failed) is distinct from [] (no events)", () => {
  it("maps events and coerces event_index", async () => {
    fetchMock.mockResolvedValueOnce(okJson({ events: [{ type: "T", payload: "p", event_index: "3" }] }))
    await expect(fetchTxEvents("0xabc")).resolves.toEqual([{ type: "T", payload: "p", event_index: 3 }])
    expect(String(fetchMock.mock.calls[0][0])).toMatch(/transaction_results\/abc$/)
  })

  it("a tx with no events is [], not null", async () => {
    fetchMock.mockResolvedValueOnce(okJson({}))
    await expect(fetchTxEvents("abc")).resolves.toEqual([])
  })

  it("an HTTP error or a thrown fetch is null, not []", async () => {
    fetchMock.mockResolvedValueOnce(httpErr(500))
    await expect(fetchTxEvents("abc")).resolves.toBeNull()
    fetchMock.mockRejectedValueOnce(new Error("socket hang up"))
    await expect(fetchTxEvents("abc")).resolves.toBeNull()
  })
})

describe("runScript", () => {
  it("base64-encodes the script and arguments and unwraps the result", async () => {
    fetchMock.mockResolvedValueOnce(okJson(b64({ type: "Array", value: [cdc.uint64(5)] })))
    await expect(runScript("main()", [{ type: "String", value: "x" }])).resolves.toEqual(["5"])
    const body = JSON.parse(fetchMock.mock.calls[0][1].body)
    expect(Buffer.from(body.script, "base64").toString()).toBe("main()")
    expect(JSON.parse(Buffer.from(body.arguments[0], "base64").toString())).toEqual({ type: "String", value: "x" })
  })

  it("throws with the access node's error text", async () => {
    fetchMock.mockResolvedValueOnce(httpErr(400, "Invalid Flow argument"))
    await expect(runScript("main()", [])).rejects.toThrow(/HTTP 400 Invalid Flow argument/)
  })
})

describe("readFromHolders — a failed script is not 'not held'", () => {
  it("returns [] without a network call for no items", async () => {
    await expect(readFromHolders([])).resolves.toEqual([])
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it("returns one read per item, in order", async () => {
    fetchMock.mockResolvedValueOnce(
      okJson(b64({ type: "Array", value: [cdcEvent("S", { id: cdc.uint64(1), found: cdc.bool(true) }), cdcEvent("S", { id: cdc.uint64(2), found: cdc.bool(false) })] })),
    )
    const r = await readFromHolders([
      { holder: "0x1", kind: "player", id: "1" },
      { holder: "0x2", kind: "baller", id: "2" },
    ])
    expect(r.map((x) => x.found)).toEqual([true, false])
    const args = JSON.parse(fetchMock.mock.calls[0][1].body).arguments.map((a: string) => JSON.parse(Buffer.from(a, "base64").toString()))
    expect(args[1].value.map((v: { value: string }) => v.value)).toEqual(["MFLPlayer", "Gaia"])
  })

  it("THROWS on a length mismatch, so the caller cannot mis-assign reads", async () => {
    fetchMock.mockResolvedValueOnce(okJson(b64({ type: "Array", value: [] })))
    await expect(readFromHolders([{ holder: "0x1", kind: "club", id: "1" }])).rejects.toThrow(/length mismatch/)
  })
})
