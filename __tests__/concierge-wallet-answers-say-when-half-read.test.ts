// 2027-01-01. check_wallet named what RPC had not finished reading; the concierge's other wallet tools gave a part-read
// wallet's squeeze, sets, challenges and "missing" list as the whole. One wrapper in executeTool covers them all, and
// this makes somebody list each new tool that takes a wallet.
import { describe, it, expect, vi, beforeEach } from "vitest"
import { readFileSync } from "node:fs"
import { join } from "node:path"

const look = vi.hoisted(() => ({ fn: vi.fn() }))
vi.mock("@/lib/wallet-search/account-read", async (orig) => ({ ...(await orig<object>()), readUnfinished: look.fn }))
const { withUnreadNote, WALLET_TOOLS, WALLET_TOOLS_WITH_THEIR_OWN } = await import("@/lib/concierge/wallet-read-note")
import { stripComments } from "../scripts/lib/strip-comments.mjs"

const W = "0xe6ceda4ff9e1fd11"
const OLD = "2026-12-30T00:00:00Z"
const TS = { slug: "nba_top_shot", name: "NBA Top Shot", part: true }
const AD = { slug: "nfl_all_day", name: "NFL All Day", part: false }
const reads = { nba_top_shot: { found: 9, at: OLD }, nfl_all_day: { found: 9, at: OLD } }
const ask = async (tool: string, input: Record<string, unknown>, payload: unknown, asked: string | null = null) =>
  JSON.parse(await withUnreadNote({}, tool, input, asked, async () => JSON.stringify(payload)))

beforeEach(() => { look.fn.mockReset(); look.fn.mockResolvedValue({ reads, unfinished: [TS] }) })

describe("a concierge answer about a part-read wallet says so", () => {
  it("names it ahead of the numbers, and keeps every field of the answer", async () => {
    const r = await ask("check_wallet_squeeze", { walletAddress: W }, { status: "ok", wallet: W, collection: "nba-top-shot", summary: { total: 200 } })
    expect(r).toMatchObject({ status: "ok", summary: { total: 200 }, not_fully_read: ["NBA Top Shot"] })
    expect(Object.keys(r).slice(0, 3)).toEqual(["status", "not_fully_read", "not_fully_read_note"])
    expect(r.not_fully_read_note).toContain(`https://www.rippackscity.com/share/${W}`)
  })

  it("is about the collection the answer covers", async () => {
    const note = async (...a: Parameters<typeof ask>) => (await ask(...a)).not_fully_read
    const ok = { status: "ok", wallet: W }
    expect(await note("check_wallet_squeeze", { walletAddress: W }, { ...ok, collection: "nfl-all-day" })).toBeUndefined()
    expect(await note("get_cheapest_sets_to_complete", { walletAddress: W }, ok, "nfl-all-day")).toBeUndefined()
    expect(await note("get_cheapest_sets_to_complete", { walletAddress: W }, ok, "laliga-golazos")).toEqual(["NBA Top Shot"]) // it answers Top Shot
    expect(await note("get_team_checklist", { wallet: W }, { ...ok, collectionId: "nfl-all-day" })).toBeUndefined()
    look.fn.mockResolvedValue({ reads, unfinished: [TS, AD] })
    expect(await note("get_collector_report", { walletAddress: W }, ok)).toEqual(["NBA Top Shot", "NFL All Day"])
    expect(await note("get_team_checklist", {}, { status: "ok", scored_wallet: W, collectionId: "nfl-all-day" })).toEqual(["NFL All Day"])
  })

  it("covers 'nothing found' too, which a half-read wallet also answers", async () => {
    expect((await ask("find_quirky_serials", { walletAddress: W }, { status: "no_results", wallet: W, collection: "nba-top-shot" })).not_fully_read).toEqual(["NBA Top Shot"])
  })

  it("a username is looked up under the wallet it resolved to; a read that ended during the answer still counts as unread", async () => {
    look.fn.mockResolvedValue({ reads: { ...reads, nba_top_shot: { found: 9, at: new Date(Date.now() + 1000).toISOString() } }, unfinished: [] })
    const r = await ask("get_set_completion_cost", { walletAddress: "rigged" }, { status: "ok", wallet: W })
    expect(look.fn).toHaveBeenCalledWith({}, W)
    expect(r.not_fully_read).toEqual(["NBA Top Shot"])
  })

  it("adds nothing when all is read, when it could not be told, or when the answer is no answer", async () => {
    const ok = { status: "ok", wallet: W, collection: "nba-top-shot" }
    look.fn.mockResolvedValue({ reads, unfinished: [] })
    expect(await ask("check_wallet_squeeze", { walletAddress: W }, ok)).toEqual(ok)
    look.fn.mockResolvedValue({ reads: null, unfinished: null })
    expect(await ask("check_wallet_squeeze", { walletAddress: W }, ok)).toEqual(ok)
    look.fn.mockRejectedValue(new Error("down"))
    expect(await ask("check_wallet_squeeze", { walletAddress: W }, ok)).toEqual(ok)
    look.fn.mockResolvedValue({ reads, unfinished: [TS] })
    for (const status of ["error", "not_indexed", "state_unknown", "username_not_resolved", "unsupported_collection"]) {
      expect(await ask("check_wallet_squeeze", { walletAddress: W }, { status, wallet: W })).toEqual({ status, wallet: W })
    }
    const candy = { status: "ok", wallet: "7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU" }
    expect(await ask("find_quirky_serials", { walletAddress: candy.wallet }, candy)).toEqual(candy)
    look.fn.mockClear()
    expect(await ask("get_rookies", {}, { status: "ok" })).toEqual({ status: "ok" })
    expect(look.fn).not.toHaveBeenCalled()
  })

  it("never holds the answer up: past its budget it says nothing", async () => {
    vi.useFakeTimers()
    look.fn.mockReturnValue(new Promise(() => {}))
    const p = ask("check_wallet_squeeze", { walletAddress: W }, { status: "ok", wallet: W })
    await vi.advanceTimersByTimeAsync(2_600)
    expect(await p).toEqual({ status: "ok", wallet: W })
    vi.useRealTimers()
  })
})

describe("the route", () => {
  const src = stripComments(readFileSync(join(__dirname, "../app/api/support-chat/route.ts"), "utf8"))
  it("runs every tool through it", () => {
    expect(src).toMatch(/const out = await withUnreadNote\([\s\S]{0,160}executeToolInner\(/)
    expect(src.match(/(?<!function )\bexecuteToolInner\(/g)).toHaveLength(1)
  })
  it("every tool that takes a wallet is listed, and none that is gone", () => {
    const blocks = [...src.matchAll(/\n {4}name: "(\w+)",([\s\S]*?)(?=\n {4}name: "|\n\];)/g)]
    expect(blocks.length).toBeGreaterThan(40)
    const takes = blocks.filter(([, , body]) => /\b(?:walletAddress|wallet): \{ type: "string"/.test(body)).map(([, n]) => n).sort()
    expect(takes.length).toBeGreaterThan(8)
    expect([...Object.keys(WALLET_TOOLS), ...Object.keys(WALLET_TOOLS_WITH_THEIR_OWN)].sort()).toEqual(takes)
  })
})
