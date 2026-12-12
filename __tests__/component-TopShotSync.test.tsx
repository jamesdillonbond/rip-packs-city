// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest"
import { render, cleanup, waitFor, screen } from "@testing-library/react"

// "Sync from Top Shot": the receiver posts a #topshot-sync= fragment once, clears it, and
// reports a FAILED post as a failure (never "Synced"); the card offers the reader bookmarklet.
const refresh = vi.fn()
const replace = vi.fn()
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh, replace }) }))

import { TopShotSyncCard, TopShotSyncReceiver } from "@/components/fast-break/TopShotSync"
import { SYNC_HASH_PREFIX } from "@/lib/fast-break/topshot-sync"

const payload = { contest_id: "contest-run-nba-classic-2026-11-16", today: "2026-11-28", nights: [], players: [] }

function setHash(h: string) {
  window.history.replaceState(null, "", "/nba-top-shot/fast-break" + h)
}

beforeEach(() => {
  refresh.mockReset()
  setHash("")
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe("TopShotSyncReceiver", () => {
  it("renders nothing and posts nothing without a sync fragment", () => {
    const fetchMock = vi.fn()
    vi.stubGlobal("fetch", fetchMock)
    const { container } = render(<TopShotSyncReceiver />)
    expect(container.textContent).toBe("")
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it("posts the fragment, clears it, reports the sync and refreshes the page", async () => {
    const fetchMock = vi.fn(async () => ({
      ok: true, status: 200,
      json: async () => ({ ok: true, walletPinned: true, result: { run: "Classic Run — Nov 16–29", nights_upserted: 13, cards: 116 } }),
    }))
    vi.stubGlobal("fetch", fetchMock)
    setHash(SYNC_HASH_PREFIX + encodeURIComponent(JSON.stringify(payload)))
    render(<TopShotSyncReceiver />)
    await waitFor(() => expect(screen.getByRole("status").textContent).toContain("Synced Classic Run — Nov 16–29"))
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(JSON.parse((fetchMock.mock.calls[0] as any)[1].body)).toEqual(payload)
    expect(window.location.hash).toBe("")
    expect(refresh).toHaveBeenCalled()
    // The router's own URL loses the fragment too, so its refresh cannot put it back.
    expect(replace).toHaveBeenCalledWith("/nba-top-shot/fast-break", { scroll: false })
  })

  it("reports a Historic sync as the legend pool, and the next night's cards on a run sync", async () => {
    const fetchMock = vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ ok: true, kind: "historic", result: { legends: 45 } }) }))
    vi.stubGlobal("fetch", fetchMock)
    setHash(SYNC_HASH_PREFIX + encodeURIComponent(JSON.stringify({ kind: "historic" })))
    render(<TopShotSyncReceiver />)
    await waitFor(() => expect(screen.getByRole("status").textContent).toContain("Historic pool: 45 legends"))
    cleanup()
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ ok: true, walletPinned: true, result: { run: "Pro Run", nights_upserted: 13, cards: 79, next_night_cards: 40 } }) })))
    setHash(SYNC_HASH_PREFIX + encodeURIComponent(JSON.stringify(payload)))
    render(<TopShotSyncReceiver />)
    await waitFor(() => expect(screen.getByRole("status").textContent).toContain("40 for the next night"))
  })

  it("never reads a run sync as complete when finished nights' results did not land", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ ok: true, walletPinned: true, resultsWritten: null, resultsUnread: 3, result: { run: "Classic Run", nights_upserted: 13, cards: 229 } }) })))
    setHash(SYNC_HASH_PREFIX + encodeURIComponent(JSON.stringify(payload)))
    render(<TopShotSyncReceiver />)
    await waitFor(() => expect(screen.getByRole("status").textContent).toContain("Synced Classic Run"))
    expect(screen.getByRole("status").textContent).toContain("3 finished nights whose result RPC couldn't read")
    cleanup()
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ ok: true, walletPinned: true, resultsFailed: true, resultsIncomplete: 1, resultsUnread: 0, result: { run: "Pro Run", nights_upserted: 13, cards: 42 } }) })))
    setHash(SYNC_HASH_PREFIX + encodeURIComponent(JSON.stringify(payload)))
    render(<TopShotSyncReceiver />)
    await waitFor(() => expect(screen.getByRole("status").textContent).toContain("results couldn't be saved"))
    expect(screen.getByRole("status").textContent).toContain("1 finished night read only part of the lineup and wasn't saved")
    expect(screen.getByRole("status").textContent).not.toMatch(/couldn't read/)
    cleanup()
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ ok: true, walletPinned: true, resultsWritten: 3, resultsUnread: 0, result: { run: "Pro Run", nights_upserted: 13, cards: 42 } }) })))
    setHash(SYNC_HASH_PREFIX + encodeURIComponent(JSON.stringify(payload)))
    render(<TopShotSyncReceiver />)
    await waitFor(() => expect(screen.getByRole("status").textContent).toContain("Saved 3 finished nights' results."))
  })

  it("reports a failed post as a failure and does not claim a sync", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: false, status: 500, json: async () => ({ error: "ingest_failed" }) })))
    setHash(SYNC_HASH_PREFIX + encodeURIComponent(JSON.stringify(payload)))
    render(<TopShotSyncReceiver />)
    await waitFor(() => expect(screen.getByRole("status").textContent).toContain("Sync failed (ingest failed)"))
    expect(screen.getByRole("status").textContent).not.toContain("Synced")
    expect(refresh).not.toHaveBeenCalled()
  })

  it("says an unreadable fragment is unreadable instead of posting it", async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal("fetch", fetchMock)
    setHash(SYNC_HASH_PREFIX + "%7Bnot-json")
    render(<TopShotSyncReceiver />)
    await waitFor(() => expect(screen.getByRole("status").textContent).toContain("unreadable"))
    expect(fetchMock).not.toHaveBeenCalled()
  })
})

describe("TopShotSyncCard", () => {
  it("offers the reader as a javascript: bookmarklet", () => {
    render(<TopShotSyncCard />)
    const link = screen.getAllByText("Sync from Top Shot").find(el => el.tagName === "A")!
    expect(link.getAttribute("href")?.startsWith("javascript:")).toBe(true)
  })
})
