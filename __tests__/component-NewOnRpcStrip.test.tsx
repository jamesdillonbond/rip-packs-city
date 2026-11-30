// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { render, screen, fireEvent, cleanup, waitFor } from "@testing-library/react"

// 2026-11-30 activity review: new pages had zero external views; the weekly email brought ~4
// clicks a week. The dashboard strip shows the same expiring list (weekly-digest-news.ts).
vi.mock("next/link", () => ({
  default: ({ children, href, onClick }: { children?: React.ReactNode; href?: string; onClick?: () => void }) => (
    <a href={href} onClick={(e) => { e.preventDefault(); onClick?.() }}>{children}</a>
  ),
}))
const track = vi.fn()
vi.mock("@/lib/telemetry/track", () => ({ track: (...a: unknown[]) => track(...a) }))

import NewOnRpcStrip from "@/components/dashboard/NewOnRpcStrip"
import { currentNewItems } from "@/lib/emails/weekly-digest-news"

let store: Record<string, string> = {}
beforeEach(() => {
  store = {}
  track.mockClear()
  Object.defineProperty(window, "localStorage", {
    configurable: true,
    value: { getItem: (k: string) => store[k] ?? null, setItem: (k: string, v: string) => { store[k] = v }, removeItem: () => {}, clear: () => {} },
  })
  vi.useFakeTimers({ toFake: ["Date"] })
  vi.setSystemTime(new Date("2026-11-30T18:00:00Z"))
})
afterEach(() => { cleanup(); vi.useRealTimers() })

describe("NewOnRpcStrip", () => {
  it("lists every current item, linking to it", async () => {
    render(<NewOnRpcStrip />)
    await screen.findByTestId("new-on-rpc")
    for (const i of currentNewItems(new Date())) expect(screen.getByText(i.title).getAttribute("href")).toBe(i.path)
    expect(track).toHaveBeenCalledWith("new-on-rpc-shown", expect.anything())
  })

  it("Hide removes it and it stays hidden on this device until something newer ships", async () => {
    const { unmount } = render(<NewOnRpcStrip />)
    fireEvent.click(await screen.findByText("Hide"))
    await waitFor(() => expect(screen.queryByTestId("new-on-rpc")).toBeNull())
    unmount()
    render(<NewOnRpcStrip />)
    await new Promise((r) => setTimeout(r, 0))
    expect(screen.queryByTestId("new-on-rpc")).toBeNull()
    // an older dismissal does not hide a newer item
    store["rpc_new_on_rpc_dismissed"] = "2026-11-01"
    cleanup()
    render(<NewOnRpcStrip />)
    await screen.findByTestId("new-on-rpc")
  })

  it("renders nothing when no item is current (nothing stale reads as new)", async () => {
    vi.setSystemTime(new Date("2027-03-01T00:00:00Z"))
    render(<NewOnRpcStrip />)
    await new Promise((r) => setTimeout(r, 0))
    expect(screen.queryByTestId("new-on-rpc")).toBeNull()
  })
})
