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

  it("expands a collapsed lineup panel before reading it, and omits an unread lineup", async () => {
    Object.defineProperty(HTMLElement.prototype, "innerText", {
      configurable: true,
      get() { return (this as HTMLElement).textContent?.trim() ?? "" },
    })
    // 11-28 5:51 PM PT live: the panel is collapsed; its slots render only after "Expand lineup".
    document.body.innerHTML = `<main><button>Today</button><button aria-label="Expand lineup">^</button><div id="slots"></div></main>`
    document.querySelector('[aria-label="Expand lineup"]')!.addEventListener("click", () => {
      document.getElementById("slots")!.innerHTML = `<svg aria-label="Trae Young locked in - game started"></svg><svg aria-label="Shai Gilgeous-Alexander locked on the bench"></svg>`
    })
    vi.useFakeTimers({ now: new Date("2026-11-28T23:00:00Z") })
    let run: Promise<string> = new Function(`return ${TOPSHOT_READER_SOURCE}`)()
    await vi.runAllTimersAsync()
    let out = JSON.parse(await run)
    expect(out.lineup.map((l: { name: string }) => l.name)).toEqual(["Trae Young", "Shai Gilgeous-Alexander"])

    document.body.innerHTML = `<main><button>Today</button></main>`
    run = new Function(`return ${TOPSHOT_READER_SOURCE}`)()
    await vi.runAllTimersAsync()
    out = JSON.parse(await run)
    expect("lineup" in out).toBe(false)
  })

  it("opens a night's LINEUP REQUIREMENTS Details and reads the rule (Pro, 11-28)", async () => {
    Object.defineProperty(HTMLElement.prototype, "innerText", {
      configurable: true,
      get() { return (this as HTMLElement).textContent ?? "" },
    })
    // Collapsed, the panel shows only its header and the Details toggle (11-28 7:10 PM PT live).
    document.body.innerHTML = `<main><button>Today</button>
<div>Combine for 10 3-Pointers Made</div>
<div id="req">LINEUP REQUIREMENTS (1)
<button data-testid="fastbreak-requirement-details" aria-expanded="false">Details</button>
</div></main>`
    const btn = document.querySelector('[data-testid="fastbreak-requirement-details"]')!
    btn.addEventListener("click", () => {
      btn.setAttribute("aria-expanded", "true")
      btn.insertAdjacentHTML("afterend", `<div>
Only Moments with the Rookie Year badge can be fielded.
</div><div>0
ready to field</div>`)
    })
    vi.useFakeTimers({ now: new Date("2026-11-28T23:00:00Z") })
    const run: Promise<string> = new Function(`return ${TOPSHOT_READER_SOURCE}`)()
    await vi.runAllTimersAsync()
    const out = JSON.parse(await run)
    const tonight = out.nights.find((n: { date: string }) => n.date === "2026-11-28")
    expect(tonight.requirement_count).toBe(1)
    expect(tonight.requirement).toBe("Only Moments with the Rookie Year badge can be fielded.")
  })

  it("records 0 rules when the night shows none (Classic)", async () => {
    Object.defineProperty(HTMLElement.prototype, "innerText", {
      configurable: true,
      get() { return (this as HTMLElement).textContent ?? "" },
    })
    document.body.innerHTML = `<main><button>Today</button><div>Combine for 32 Assists</div></main>`
    vi.useFakeTimers({ now: new Date("2026-11-28T23:00:00Z") })
    const run: Promise<string> = new Function(`return ${TOPSHOT_READER_SOURCE}`)()
    await vi.runAllTimersAsync()
    const out = JSON.parse(await run)
    expect(out.nights[0]).toMatchObject({ date: "2026-11-28", requirement_count: 0, requirement: null })
  })
})
