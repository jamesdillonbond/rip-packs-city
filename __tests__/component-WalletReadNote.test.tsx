// @vitest-environment jsdom
// 2027-01-01 (X, @JCRLA77 "Broken"): the shared "Still reading…" note. It has to speak while anything is unread, make the
// page re-read its numbers when more lands, and never speak about a wallet it could not ask about.
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest"
import { render, screen, cleanup, act } from "@testing-library/react"
import WalletReadNote, { WALLET_READ_EVENT } from "@/components/wallet/WalletReadNote"
import { askWalletRead } from "@/lib/wallet-search/ask-wallet-read"
import { ACCOUNT_COLLECTIONS, readUnfinished } from "@/lib/wallet-search/account-read"

const NOW = "2027-01-02T03:20:00.000Z"
const OLD = "2027-01-01T00:00:00Z"
const TS = { slug: "nba_top_shot", name: "NBA Top Shot", part: true }
const AD = { slug: "nfl_all_day", name: "NFL All Day", part: false }
let n = 0
const wallet = () => `0x${(++n).toString(16).padStart(16, "0")}`
let answers: unknown[] = []
let posts = 0

beforeEach(() => {
  vi.useFakeTimers()
  answers = []
  posts = 0
  vi.stubGlobal("fetch", vi.fn(async (_u: string, init?: RequestInit) => {
    if (init?.method === "POST") { posts += 1; return { ok: true, json: async () => ({ queued: true }) } }
    const a = answers.length > 1 ? answers.shift() : answers[0]
    return a === "down" ? { ok: false, json: async () => ({}) } : { ok: true, json: async () => a }
  }))
})
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals() })
const tick = (ms = 0) => act(async () => { await vi.advanceTimersByTimeAsync(ms) })
const note = () => screen.queryByTestId("wallet-read-note")
const checking = () => screen.queryByTestId("wallet-read-checking")

describe("WalletReadNote", () => {
  it("speaks while a collection is unread, queues the read once, re-reads as each lands, then goes away", async () => {
    answers = [
      { now: NOW, reads: {}, unfinished: [TS, AD] },
      { now: NOW, reads: {}, unfinished: [TS, AD] },
      { now: NOW, reads: { nfl_all_day: { at: NOW } }, unfinished: [TS] },
      { now: NOW, reads: { nfl_all_day: { at: NOW }, nba_top_shot: { at: NOW } }, unfinished: [] },
    ]
    const onChange = vi.fn(), onUnread = vi.fn(), heard = vi.fn()
    window.addEventListener(WALLET_READ_EVENT, heard)
    render(<WalletReadNote wallet={wallet()} onChange={onChange} onUnread={onUnread} />)
    await tick()
    expect(note()?.textContent).toBe("Still reading NBA Top Shot and NFL All Day for this wallet, so the numbers below are only what we have so far. They update by themselves.")
    expect(onChange).not.toHaveBeenCalled()
    await tick(5000)
    expect(onChange).not.toHaveBeenCalled() // nothing new landed
    await tick(5000)
    expect(note()?.textContent).toContain("Still reading NBA Top Shot for this wallet")
    expect(onChange).toHaveBeenCalledTimes(1)
    await tick(5000)
    expect(note()).toBeNull()
    expect(onChange).toHaveBeenCalledTimes(2)
    expect(heard).toHaveBeenCalledTimes(2)
    expect(onUnread.mock.calls.at(-1)).toEqual([[]])
    expect(posts).toBe(1)
    const calls = (fetch as unknown as { mock: { calls: unknown[] } }).mock.calls.length
    await tick(60_000)
    expect((fetch as unknown as { mock: { calls: unknown[] } }).mock.calls.length).toBe(calls) // and stops asking
    window.removeEventListener(WALLET_READ_EVENT, heard)
  })

  it("asked as the page starts fetching, it is there on the first paint, and that answer is used once", async () => {
    answers = [{ now: NOW, reads: {}, unfinished: [TS, AD] }, { now: NOW, reads: { nba_top_shot: { at: NOW } }, unfinished: [] }]
    const onChange = vi.fn(), w = wallet()
    askWalletRead(w)
    await tick(2000) // the page's own numbers take this long
    render(<WalletReadNote wallet={w} collections={["nba_top_shot"]} onChange={onChange} />)
    expect(note()?.textContent).toContain("Still reading NBA Top Shot for this wallet") // no tick: the first paint
    await tick()
    expect(fetch).toHaveBeenCalledTimes(2) // the early look and the one POST, not a second look
    await tick(5000)
    expect(note()).toBeNull()
    expect(onChange).toHaveBeenCalledTimes(1)
  })

  it("numbers that beat the answer never stand alone: it says it is checking until it knows, and not to a crawler", async () => {
    answers = [{ now: NOW, reads: { nba_top_shot: { at: OLD } }, unfinished: [] }]
    const w = wallet()
    askWalletRead(w)
    render(<WalletReadNote wallet={w} />) // the page's numbers came back first
    expect(checking()?.textContent).toBe("Checking that we have read all of this wallet…")
    await tick()
    expect(checking()).toBeNull()
    cleanup()
    answers = [{ now: NOW, reads: {}, unfinished: [TS] }]
    render(<WalletReadNote wallet={wallet()} />)
    expect(checking()).not.toBeNull()
    await tick()
    expect(checking()).toBeNull()
    expect(note()?.textContent).toContain("Still reading NBA Top Shot")
    cleanup()
    answers = ["down"]
    render(<WalletReadNote wallet={wallet()} />)
    await tick(5000)
    expect(checking()).not.toBeNull() // one failed look is not an answer
    await tick(10_000)
    expect(checking()).toBeNull() // and it does not say so for ever
    cleanup()
    render(<WalletReadNote wallet={wallet()} sayChecking={false} />)
    expect(checking()).toBeNull()
    cleanup()
    const ua = vi.spyOn(navigator, "userAgent", "get").mockReturnValue("Mozilla/5.0 (compatible; Googlebot/2.1)")
    render(<WalletReadNote wallet={wallet()} />)
    await tick()
    expect(checking()).toBeNull()
    ua.mockRestore()
  })

  it("a username's early answer is there under the address it turns out to be; one RPC does not know adds nothing", async () => {
    const w = wallet()
    answers = [{ wallet: w, now: NOW, reads: {}, unfinished: [TS] }]
    askWalletRead("@Rigged")
    await tick()
    expect(vi.mocked(fetch).mock.calls[0][0]).toBe("/api/public/queue-wallet?wallet=%40Rigged")
    render(<WalletReadNote wallet={w} />)
    expect(note()?.textContent).toContain("Still reading NBA Top Shot")
    cleanup()
    answers = [{ wallet: null, now: NOW, reads: null, unfinished: null }]
    askWalletRead("nobody")
    await tick()
    render(<WalletReadNote wallet={wallet()} />)
    await tick(20_000)
    expect(note()).toBeNull()
  })

  it("an early answer is never another wallet's, never used once old, and is not asked for a Candy key", async () => {
    answers = [{ now: NOW, reads: {}, unfinished: [TS] }]
    const w = wallet()
    askWalletRead(w)
    await tick()
    render(<WalletReadNote wallet={wallet()} />)
    expect(note()).toBeNull()
    cleanup()
    await tick(31_000)
    render(<WalletReadNote wallet={w} />)
    expect(note()).toBeNull() // it asks for itself
    await tick()
    expect(note()).not.toBeNull()
    cleanup()
    vi.mocked(fetch).mockClear()
    for (const v of ["7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU", "", null]) askWalletRead(v)
    expect(fetch).not.toHaveBeenCalled()
  })

  it("is silent for a wallet read whole long ago, and asks once", async () => {
    answers = [{ now: NOW, reads: { nba_top_shot: { at: OLD } }, unfinished: [] }]
    const onChange = vi.fn()
    render(<WalletReadNote wallet={wallet()} onChange={onChange} />)
    await tick(30_000)
    expect(note()).toBeNull()
    expect(onChange).not.toHaveBeenCalled()
    expect(posts).toBe(0)
    expect(fetch).toHaveBeenCalledTimes(1)
  })

  it("a read that ended while the page was fetching makes it fetch again, once, even if the page remounts the note", async () => {
    answers = [{ now: NOW, reads: { nba_top_shot: { at: "2027-01-02T03:19:50Z" } }, unfinished: [] }]
    const onChange = vi.fn(), w = wallet()
    for (let i = 0; i < 3; i++) {
      render(<WalletReadNote wallet={w} onChange={onChange} />)
      await tick()
      cleanup()
    }
    expect(onChange).toHaveBeenCalledTimes(1)
  })

  it("names only the collections the page shows", async () => {
    answers = [{ now: NOW, reads: {}, unfinished: [AD] }]
    render(<WalletReadNote wallet={wallet()} collections={["nba_top_shot"]} />)
    await tick()
    expect(note()).toBeNull()
    expect(posts).toBe(0)
  })

  it("could not tell is never 'unread': a failed look, a null record, a wallet of another chain, a username", async () => {
    for (const a of ["down", { now: NOW, reads: null, unfinished: null }]) {
      answers = [a]
      render(<WalletReadNote wallet={wallet()} />)
      await tick(60_000)
      expect(note()).toBeNull()
      cleanup()
    }
    expect(posts).toBe(0)
    vi.mocked(fetch).mockClear()
    render(<><WalletReadNote wallet="7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU" /><WalletReadNote wallet="rigged" /><WalletReadNote wallet={null} /></>)
    await tick()
    expect(fetch).not.toHaveBeenCalled()
  })

  it("keeps waiting as long as the biggest wallets take, then says so; with queue={false} never starts a read", async () => {
    answers = [{ now: NOW, reads: {}, unfinished: [TS] }]
    const onChange = vi.fn()
    render(<WalletReadNote wallet={wallet()} queue={false} onChange={onChange} />)
    await tick(2 * 60_000)
    expect(onChange).not.toHaveBeenCalled()
    await tick(10 * 60_000)
    expect(note()?.textContent).toContain("A big collection can take 10 minutes.")
    expect(onChange).toHaveBeenCalledTimes(4) // the numbers catch up every 2.5 minutes, though nothing has finished
    await tick(23 * 60_000) // 35 minutes: a 30,699-Moment wallet took 34.6, and this said it had given up at 12.5
    expect(note()?.textContent).toContain("Still reading NBA Top Shot for this wallet")
    expect(note()?.textContent).toContain("The biggest collections can take 45 minutes.")
    expect(note()?.textContent).not.toContain("couldn’t finish")
    expect(onChange).toHaveBeenCalledTimes(4 + 5) // then every 5
    await tick(13 * 60_000)
    expect(note()?.textContent).toContain("We couldn’t finish reading NBA Top Shot for this wallet just now, so the numbers below may be missing some.")
    expect(posts).toBe(0)
  })
})

describe("readUnfinished", () => {
  const W = "0xe6ceda4ff9e1fd11"
  const db = (scans: Array<[string, number]>, held: number | null, fail = false) => ({
    from: (t: string) => {
      const res = t === "wallet_backfill_state"
        ? { data: fail ? null : scans.map(([slug, found]) => ({ collection_id: ACCOUNT_COLLECTIONS.find((c) => c.slug === slug)!.id, last_found_count: found, last_scanned_at: OLD })), error: fail ? { message: "x" } : null }
        : t === "wallet_moments_cache" ? { data: [{ id: 1 }], error: held === null ? { message: "x" } : null, count: held }
        : { data: [], error: null, count: 0 }
      const q: Record<string, unknown> = {}
      for (const k of ["select", "eq", "gte", "lte", "order"]) q[k] = () => q
      q.limit = async () => res
      return q
    },
  })
  const all = ACCOUNT_COLLECTIONS.map((c) => [c.slug, c.slug === "nba_top_shot" ? 2176 : 0] as [string, number])
  const names = async (...a: Parameters<typeof readUnfinished>) => (await readUnfinished(...a)).unfinished?.map((u) => u.slug)

  it("whole, never read, part-stored, and narrowed to one collection", async () => {
    expect(await names(db(all, 2176), W)).toEqual([])
    expect(await names(db(all.slice(0, 1), 2176), W)).toEqual(["nfl_all_day", "disney_pinnacle", "laliga_golazos", "ufc_strike"])
    expect(await names(db(all.slice(0, 1), 2176), W, ["nba_top_shot"])).toEqual([])
    expect(await names(db(all, 200), W)).toEqual(["nba_top_shot"])
  })
  it("a failed count leaves the record standing; a failed record, or no Flow address, is null", async () => {
    expect(await names(db(all, null), W)).toEqual([])
    expect((await readUnfinished(db(all, 2176, true), W)).unfinished).toBeNull()
    expect((await readUnfinished(db(all, 2176), "rigged")).unfinished).toBeNull()
  })
})
