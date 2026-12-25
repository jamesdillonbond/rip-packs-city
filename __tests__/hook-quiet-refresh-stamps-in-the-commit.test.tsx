// @vitest-environment jsdom
//
// __tests__/hook-quiet-refresh-stamps-in-the-commit.test.tsx
//
// THE QUIET REFRESH STAMPS "LAST READ" IN THE COMMIT THAT SHOWS THE LIST (2026-12-25).
//
// lib/hooks/use-quiet-refresh.ts re-checks a list when the collector returns to the tab, unless the
// list was read in the last 30 seconds. "When it was read" was stamped in a passive useEffect, which
// React flushes some time after the rows are on screen. A stamp that landed late read as "checked
// just now", and the next return to the tab skipped its check.
//
// component-WalletPacksView "reads nothing while the tab is hidden, and re-reads on return" failed
// on CI for that reason on 12-25 (1 of 40 runs on Node 24; the log showed the stamp written six
// minutes late, 20 ms before the return). That test cannot pin it: it only fails when the scheduler
// happens to delay the effect.
//
// This one has no race. React runs a component's layout effects in the order they are declared, all
// of them before any passive effect of the same commit. The harness declares a layout effect AFTER
// the hook and moves the clock in it. A stamp taken in the commit is therefore always older than the
// move, and a stamp taken in a passive effect is always newer.

import { describe, it, expect, vi, afterEach } from "vitest"
import { act, cleanup, render } from "@testing-library/react"
import { useLayoutEffect, useRef } from "react"
import { QUIET_RETURN_REFRESH_MS, useQuietRefresh } from "@/lib/hooks/use-quiet-refresh"

type Rows = { n: number }

function Harness({ shown, inCommit }: { shown: Rows | null; inCommit: () => void }) {
  const seq = useRef(0)
  useQuietRefresh<Rows>({ url: "/api/list?wallet=0xabc", shown, loading: false, seq, onRead: () => {} })
  // After the hook, so after the hook's own layout effects and before every passive effect.
  useLayoutEffect(() => { if (shown) inCommit() }, [shown, inCommit])
  return <p>{shown ? "rows" : "nothing yet"}</p>
}

function stubFetch() {
  const calls = { probes: 0, lists: 0 }
  const answer = (body: unknown) => Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve(body) } as Response)
  vi.stubGlobal("fetch", vi.fn((url: string) => {
    // The wallet's stamp moves on every probe, so a check that runs always goes on to read the list.
    if (url.includes("probe=1")) return answer({ stamp: String(++calls.probes) })
    calls.lists++
    return answer({ n: 2 })
  }))
  return calls
}

const comeBack = () => act(async () => { document.dispatchEvent(new Event("visibilitychange")) })
const moveClock = (ms: number) => vi.setSystemTime(new Date(Date.now() + ms))

describe("quiet refresh: when the list was last read", () => {
  afterEach(() => {
    cleanup()
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it("a return to the tab re-reads a list shown six minutes ago, however late the passive effects ran", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval", "Date"] })
    const calls = stubFetch()
    const noop = () => {}
    const view = render(<Harness shown={null} inCommit={noop} />)
    // The rows arrive, and six minutes pass before React flushes that commit's passive effects.
    const sixMinutes = () => moveClock(6 * 60 * 1000)
    await act(async () => { view.rerender(<Harness shown={{ n: 1 }} inCommit={sixMinutes} />) })
    expect(calls.lists).toBe(0)

    await comeBack()

    expect(calls.lists, "the list was shown six minutes ago: coming back must check it").toBe(1)
  })

  it("control: a return inside 30 seconds of the read does not check again", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval", "Date"] })
    const calls = stubFetch()
    const noop = () => {}
    const view = render(<Harness shown={null} inCommit={noop} />)
    await act(async () => { view.rerender(<Harness shown={{ n: 1 }} inCommit={noop} />) })
    const probesAtMount = calls.probes
    moveClock(QUIET_RETURN_REFRESH_MS - 1000)

    await comeBack()

    expect(calls.lists).toBe(0)
    expect(calls.probes).toBe(probesAtMount)
  })

  it("control: the same return 30 seconds after the read does check", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval", "Date"] })
    const calls = stubFetch()
    const noop = () => {}
    const view = render(<Harness shown={null} inCommit={noop} />)
    await act(async () => { view.rerender(<Harness shown={{ n: 1 }} inCommit={noop} />) })
    moveClock(QUIET_RETURN_REFRESH_MS)

    await comeBack()

    expect(calls.lists).toBe(1)
  })
})
