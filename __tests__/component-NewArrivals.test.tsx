// @vitest-environment jsdom
// "New in this binder": what a collector sees a minute after opening a pack.
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { render, screen, cleanup, fireEvent, act } from "@testing-library/react"

const h = vi.hoisted(() => ({ signedIn: true as boolean | null }))
vi.mock("@/lib/auth/signed-in-client", () => ({ signedInOnce: async () => h.signedIn }))
import NewArrivals, { MAX_RETRIES, POLL_MS, RECHECK_AFTER_MS, RETRY_MS } from "@/components/collection/NewArrivals"

const W = "0x10c3e0e964452821"
const item = (id: string, o = {}) => ({ moment_id: id, edition_key: "1:2", render_id: null, serial_number: 667, name: "Herbert Jones", set_name: "Base Set", image_url: null, fmv_usd: 1.5, paid_usd: null, method: null, ...o })
const ans = (o = {}) => ({ checked: "no_change", new_count: 0, count: 0, total_fmv_usd: null, unpriced: 0, settling: 0, items: [], ...o })
let answers: Array<unknown>
let calls: string[]
const flush = async (ms = 0) => { await act(async () => { await vi.advanceTimersByTimeAsync(ms) }) }

beforeEach(() => {
  vi.useFakeTimers()
  h.signedIn = true
  calls = []; answers = []
  vi.stubGlobal("fetch", vi.fn(async (url: string) => {
    calls.push(url)
    const a = answers.length > 1 ? answers.shift() : answers[0]
    return typeof a === "number" ? { ok: false, status: a, json: async () => ({}) } : { ok: true, status: 200, json: async () => a }
  }))
})
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals() })

const mount = (o: { wallet?: string; slug?: string; onUpdated?: () => void } = {}) =>
  render(<NewArrivals wallet={o.wallet ?? W} collectionSlug={o.slug ?? "nba-top-shot"} onUpdated={o.onUpdated ?? (() => {})} />)

describe("NewArrivals", () => {
  it("a pack just opened: found, read, then listed with its value, and the binder reloads once", async () => {
    const onUpdated = vi.fn()
    answers = [ans({ checked: "pending", new_count: 3 }), ans({ count: 3, total_fmv_usd: 4.25, unpriced: 1, items: [item("1", { method: "pack_pull" }), item("2", { fmv_usd: 2.75, paid_usd: 2 }), item("3", { fmv_usd: null })] })]
    mount({ onUpdated })
    await flush()
    expect(screen.getByRole("status").textContent).toContain("Found 3 new Moments. Reading them now")
    expect(onUpdated).not.toHaveBeenCalled()
    await flush(RETRY_MS)
    expect(screen.getByRole("heading").textContent).toBe("3 new Moments")
    const text = screen.getByTestId("new-arrivals").textContent!
    expect(text).toContain("$4.25")
    expect(text).toContain("1 not priced yet")
    expect(text).toContain("From a pack")
    expect(text).toContain("Paid $2.00")
    expect(text).toContain("No price yet")
    expect(text).not.toContain("$0.00")
    expect(onUpdated).toHaveBeenCalledTimes(1)
  })

  it("nothing new says up to date, and does not reload the binder", async () => {
    const onUpdated = vi.fn()
    answers = [ans()]
    mount({ onUpdated })
    await flush()
    expect(screen.getByRole("status").textContent).toBe("Up to date with the blockchain")
    expect(onUpdated).not.toHaveBeenCalled()
  })

  it("a check that failed or did not run never says up to date", async () => {
    answers = [ans({ checked: "failed" })]
    mount(); await flush()
    expect(screen.getByRole("status").textContent).toContain("Couldn't check for new Moments")
    cleanup()
    answers = [503]
    mount(); await flush()
    expect(screen.getByRole("status").textContent).toContain("Couldn't check")
    answers = [ans()]
    fireEvent.click(screen.getByRole("button", { name: "Try again" }))
    await flush()
    expect(screen.getByRole("status").textContent).toContain("Up to date")
    cleanup()
    answers = [ans({ checked: "skipped", new_count: null })]
    mount(); await flush()
    expect(screen.queryByText(/up to date/i)).toBeNull()
  })

  it("stops asking after a bounded number of tries and says some are still being read", async () => {
    answers = [ans({ checked: "pending", new_count: 1 })]
    mount()
    await flush(RETRY_MS * MAX_RETRIES + 1_000)
    expect(calls.length).toBe(MAX_RETRIES + 1)
    expect(screen.getByRole("status").textContent).toContain("still being read")
  })

  it("asks again on coming back to the page or its window, not on every glance", async () => {
    answers = [ans()]
    mount(); await flush()
    window.dispatchEvent(new Event("focus"))
    await flush()
    expect(calls.length).toBe(1)
    await flush(RECHECK_AFTER_MS + 1)
    window.dispatchEvent(new Event("focus"))
    await flush()
    expect(calls.length).toBe(2)
    await flush(RECHECK_AFTER_MS + 1)
    document.dispatchEvent(new Event("visibilitychange"))
    await flush()
    expect(calls.length).toBe(3)
  })

  it("while it is on screen it asks every minute without a flicker, and lists what a pack brought", async () => {
    const onUpdated = vi.fn()
    answers = [ans(), ans({ checked: "failed" }), 503, ans({ checked: "updated", new_count: 1, count: 1, total_fmv_usd: 1.5, items: [item("1")] })]
    mount({ onUpdated }); await flush()
    // a later check that fails leaves the last good answer up
    for (let i = 0; i < 2; i++) {
      await flush(POLL_MS)
      expect(screen.getByRole("status").textContent).toBe("Up to date with the blockchain")
    }
    expect(onUpdated).not.toHaveBeenCalled()
    await flush(POLL_MS)
    expect(screen.getByRole("heading").textContent).toBe("1 new Moment")
    expect(onUpdated).toHaveBeenCalledTimes(1)
  })

  it("asks nothing while the page is hidden", async () => {
    answers = [ans()]
    mount(); await flush()
    const vis = vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden")
    await flush(POLL_MS * 3)
    expect(calls.length).toBe(1)
    vis.mockRestore()
  })

  it("a long list collapses to three", async () => {
    answers = [ans({ count: 9, total_fmv_usd: 13.5, items: Array.from({ length: 9 }, (_, i) => item(String(i))) })]
    mount(); await flush()
    expect(screen.getAllByRole("listitem").length).toBe(3)
    fireEvent.click(screen.getByRole("button", { name: "Show all 9" }))
    expect(screen.getAllByRole("listitem").length).toBe(9)
  })

  it("signed out, a username, or a collection with no live check: nothing is drawn or asked", async () => {
    answers = [ans()]
    h.signedIn = false
    expect(mount().container.innerHTML).toBe(""); await flush()
    h.signedIn = true
    mount({ wallet: "rigged" }); mount({ slug: "panini-blockchain" }); await flush()
    expect(calls).toEqual([])
    expect(screen.queryByTestId("new-arrivals")).toBeNull()
  })

  it("Pinnacle says Pins", async () => {
    answers = [ans({ count: 1, total_fmv_usd: 1.5, items: [item("1", { edition_key: null, render_id: "r1" })] })]
    mount({ slug: "disney-pinnacle" }); await flush()
    expect(screen.getByRole("heading").textContent).toBe("1 new Pin")
  })
})
