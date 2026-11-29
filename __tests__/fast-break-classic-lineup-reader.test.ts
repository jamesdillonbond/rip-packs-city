// @vitest-environment jsdom
// @vitest-environment-options {"url": "https://nbatopshot.com/fastbreak?contest=contest-run-nba-classic-2026-11-16-2026-11-28"}
import { describe, it, expect, vi, afterEach } from "vitest"
import { TOPSHOT_READER_SOURCE } from "@/lib/fast-break/topshot-sync"

// The Classic/Pro branch of the Sync-from-Top-Shot reader must carry the collector's SAVED lineup
// (2026-11-28 live page): an open slot has "Remove <name> from Slot N", a starter whose game has
// begun "<name> locked in - game started", a tipped bench "<name> locked on the bench". Before
// this, the reader sent cards only and RPC re-recommended over players Top Shot had locked.

afterEach(() => { vi.useRealTimers(); document.body.innerHTML = "" })

describe("Classic reader — saved lineup", () => {
  it("reads open, locked and bench slots from their aria-labels", async () => {
    Object.defineProperty(HTMLElement.prototype, "innerText", {
      configurable: true,
      get() { return (this as HTMLElement).textContent?.trim() ?? "" },
    })
    document.body.innerHTML = `<main>
      <button>Today</button>
      <button aria-label="Remove Josh Giddey from Slot 1">x</button>
      <svg aria-label="Trae Young locked in - game started"></svg>
      <svg aria-label="Andrew Nembhard locked in - game started"></svg>
      <button aria-label="Remove Alperen Şengün from Slot 4">x</button>
      <button aria-label="Remove Fred VanVleet from Slot 5">x</button>
      <svg aria-label="Shai Gilgeous-Alexander locked on the bench"></svg>
      <svg aria-label="Bench locked - the slate has tipped"></svg>
    </main>`
    vi.useFakeTimers({ now: new Date("2026-11-28T23:00:00Z") })
    const run: Promise<string> = new Function(`return ${TOPSHOT_READER_SOURCE}`)()
    await vi.runAllTimersAsync()
    const out = JSON.parse(await run)
    expect(out.contest_id).toBe("contest-run-nba-classic-2026-11-16")
    expect(out.lineup).toEqual([
      { name: "Josh Giddey", slot: 1, bench: false, locked: false },
      { name: "Trae Young", slot: null, bench: false, locked: true },
      { name: "Andrew Nembhard", slot: null, bench: false, locked: true },
      { name: "Alperen Şengün", slot: 4, bench: false, locked: false },
      { name: "Fred VanVleet", slot: 5, bench: false, locked: false },
      { name: "Shai Gilgeous-Alexander", slot: null, bench: true, locked: true },
    ])
  })
})
