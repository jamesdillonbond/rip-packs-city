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

  it("reads a finished night's result — Classic (one stat, a bench sub) and Pro (two stats, bench not needed) — from the live text", async () => {
    Object.defineProperty(HTMLElement.prototype, "innerText", {
      configurable: true,
      get() { return (this as HTMLElement).textContent ?? "" },
    })
    // Verbatim main.innerText from Top Shot, 11-29 8:45 AM PT (Trevor's account).
    // The chip strip above the result reads WON / LOST too (verbatim prefix of the Pro page).
    const chipStrip = "Classic\nPro\nNBA\nWON\nMon, Nov 16\n+5\nLOST\nTue, Nov 17\n+4\nWON\nSat, Nov 28\nOPEN\nToday\nYesterday's Games\n"
    const classic28 = chipStrip + "Combine for 32 Assists\nYour Lineup\nStandings\nPrizes\nStats\n\nYour Rank: 580th\n\n31pts\n\nLOST\nBetter luck next slate\nAssists\n31\n\nShai\n\nGilgeous-Alexander\n\n8\n\nCame in for Josh Giddey\n\nTrae\n\nYoung\n\n7\n\nAndrew\n\nNembhard\n\n9\n\nAlperen\n\nŞengün\n\n4\n\nFred\n\nVanVleet\n\n3"
    const pro28 = chipStrip + "Combine for 10 3-Pointers Made + 20 3-Pointers Attempted\nYour Lineup\nStandings\nPrizes\nStats\n\nYour Rank: 369th\n\n46pts\n\nWON\nYour lineup came through\n3-Pointers Made\n11\n3-Pointers Attempted\n35\n\nDesmond\n\nBane\n\n3PM\n1\n3PA\n7\n\nTristan\n\nda Silva\n\n3PM\n6\n3PA\n11\n\nBrandon\n\nMiller\n\n3PM\n0\n3PA\n7\n\nMichael\n\nPorter Jr.\n\n3PM\n4\n3PA\n7\n\nKyshawn\n\nGeorge\n\n3PM\n0\n3PA\n3\n\nBENCH\n\nFred\n\nVanVleet\n\nNot needed"
    for (const [run, text, want] of [
      ["classic", classic28, {
        date: "2026-11-28", status: "lost", rank: 580, points: 31, totals: { Assists: 31 },
        players: [
          { name: "Shai Gilgeous-Alexander", bench: false, stats: { value: 8 }, sub_for: "Josh Giddey", not_needed: false },
          { name: "Trae Young", bench: false, stats: { value: 7 }, sub_for: null, not_needed: false },
          { name: "Andrew Nembhard", bench: false, stats: { value: 9 }, sub_for: null, not_needed: false },
          { name: "Alperen Şengün", bench: false, stats: { value: 4 }, sub_for: null, not_needed: false },
          { name: "Fred VanVleet", bench: false, stats: { value: 3 }, sub_for: null, not_needed: false },
        ],
      }],
      ["pro", pro28, {
        date: "2026-11-28", status: "won", rank: 369, points: 46, totals: { "3-Pointers Made": 11, "3-Pointers Attempted": 35 },
        players: [
          { name: "Desmond Bane", bench: false, stats: { "3PM": 1, "3PA": 7 }, sub_for: null, not_needed: false },
          { name: "Tristan da Silva", bench: false, stats: { "3PM": 6, "3PA": 11 }, sub_for: null, not_needed: false },
          { name: "Brandon Miller", bench: false, stats: { "3PM": 0, "3PA": 7 }, sub_for: null, not_needed: false },
          { name: "Michael Porter Jr.", bench: false, stats: { "3PM": 4, "3PA": 7 }, sub_for: null, not_needed: false },
          { name: "Kyshawn George", bench: false, stats: { "3PM": 0, "3PA": 3 }, sub_for: null, not_needed: false },
          { name: "Fred VanVleet", bench: true, stats: {}, sub_for: null, not_needed: true },
        ],
      }],
    ] as const) {
      history.replaceState(null, "", `?mode=${run}&contest=contest-run-nba-${run}-2026-11-16-2026-11-29`)
      document.body.innerHTML = `<main><button id="c28">${want.status.toUpperCase()} Sat, Nov 28</button><div id="v"></div></main>`
      document.getElementById("c28")!.addEventListener("click", () => {
        history.replaceState(null, "", `?mode=${run}&contest=contest-run-nba-${run}-2026-11-16-2026-11-28`)
        document.getElementById("v")!.textContent = text
      })
      vi.useFakeTimers({ now: new Date("2026-11-29T16:45:00Z") })
      const go: Promise<string> = new Function(`return ${TOPSHOT_READER_SOURCE}`)()
      await vi.runAllTimersAsync()
      const out = JSON.parse(await go)
      expect(out.results).toEqual([want])
      vi.useRealTimers()
    }
  })
})
