// GET /api/public/queue-wallet: what a page asks as it starts fetching a wallet's numbers (lib/wallet-search/ask-wallet-read.ts).
// 2027-01-01: it takes a username too, so those pages have the "still reading" note on the first paint as well.
import { describe, it, expect, beforeEach, vi } from "vitest"
import { NextRequest } from "next/server"

const A = vi.hoisted(() => ({ rpc: vi.fn(), read: vi.fn() }))
vi.mock("@/lib/supabase", () => ({ supabaseAdmin: { rpc: A.rpc } }))
vi.mock("@/lib/wallet-search/account-read", () => ({ readUnfinished: A.read }))
const { GET } = await import("@/app/api/public/queue-wallet/route")

const W = "0xe6ceda4ff9e1fd11"
const TS = { slug: "nba_top_shot", name: "NBA Top Shot", part: true }
const ask = async (v: string) => {
  const r = await GET(new NextRequest(`https://t/api/public/queue-wallet?wallet=${encodeURIComponent(v)}`))
  return { status: r.status, cache: r.headers.get("cache-control"), body: await r.json() }
}
beforeEach(() => {
  A.rpc.mockReset().mockResolvedValue({ data: { found: true, wallet_address: W.toUpperCase().replace("0X", "0x") }, error: null })
  A.read.mockReset().mockResolvedValue({ reads: {}, unfinished: [TS] })
})

describe("GET /api/public/queue-wallet", () => {
  it("an address is asked about as it is, with no username look-up", async () => {
    expect((await ask(W)).body).toMatchObject({ wallet: W, unfinished: [TS] })
    expect(A.rpc).not.toHaveBeenCalled()
  })
  it("a username on file answers under its wallet's address, never stored", async () => {
    const r = await ask("@StacksRuleEverything")
    expect(r).toMatchObject({ status: 200, cache: "no-store", body: { wallet: W, unfinished: [TS] } })
    expect(A.rpc).toHaveBeenCalledWith("resolve_topshot_username", { p_username: "StacksRuleEverything" })
    expect(A.read.mock.calls[0][1]).toBe(W)
  })
  it("one RPC does not have, or a failed look-up, is 'could not tell' and asks Top Shot nothing", async () => {
    const outside = vi.spyOn(globalThis, "fetch")
    for (const res of [{ data: { found: false }, error: null }, { data: null, error: { message: "x" } }]) {
      A.rpc.mockResolvedValue(res)
      expect((await ask("nobody")).body).toMatchObject({ wallet: null, reads: null, unfinished: null })
    }
    expect(A.read).not.toHaveBeenCalled()
    expect(outside).not.toHaveBeenCalled()
  })
  it("refuses what is neither: a short address, a Solana key, a sentence", async () => {
    for (const v of ["0xabc", "7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU", "two words", ""]) expect((await ask(v)).status, v).toBe(400)
    expect(A.rpc).not.toHaveBeenCalled()
  })
})
