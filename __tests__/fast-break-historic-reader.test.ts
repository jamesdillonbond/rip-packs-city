// @vitest-environment jsdom
// @vitest-environment-options {"url": "https://nbatopshot.com/fastbreak?league=simulation&contest=run-fb-historic-2026-11-16-v2-d12"}
import { describe, it, expect, vi, afterEach } from "vitest"
import { TOPSHOT_READER_SOURCE } from "@/lib/fast-break/topshot-sync"

// The Historic branch of the Sync-from-Top-Shot reader, run against a page shaped like
// nbatopshot.com/fastbreak?league=simulation on 2026-11-28: legend cards in the list, and the
// collector's five saved-lineup legends ONLY in slot rows ("Remove <name> from Slot N"), which
// the 11-28 reader missed (it parsed panel text that main.innerText omits at some widths).

function card(name: string, rp: number, base: number, pct: number, started = false) {
  return `<div><span class="sr-only">${rp} Roster Points, down from ${base} with a ${pct}% Collector discount</span>
    <div>${name}</div><div>21.8</div><div>PTS</div><div>11.1</div><div>REB</div><div>2.5</div><div>AST</div>
    <div>1.7</div><div>STL</div><div>3.1</div><div>BLK</div><div>52.3</div><div>AVG</div>${started ? "<div>Game started</div>" : "<div>Upgrade</div>"}</div>`
}
function slot(first: string, last: string, rp: number, n: number, locked = false) {
  // Before his game: a Remove button. After it starts (11-28 5:01 PM PT): no Remove button, an
  // <svg aria-label="<name> locked in - game started"> instead.
  const ctl = locked
    ? `<svg aria-label="${first} ${last} locked in - game started"></svg>`
    : `<button aria-label="Remove ${first} ${last} from Slot ${n}">x</button>`
  return `<div><div>${first}</div><div>${last}</div><div>${rp} RP</div><div>PTS</div><div>26.7</div><div>REB</div><div>3.7</div><div>AST</div><div>6.2</div>${ctl}</div>`
}

afterEach(() => { vi.useRealTimers(); document.body.innerHTML = "" })

describe("Historic reader", () => {
  it("reads every card AND the saved-lineup legends from their slot rows", async () => {
    // jsdom has no layout, so innerText falls back to textContent per block: give it real lines.
    Object.defineProperty(HTMLElement.prototype, "innerText", {
      configurable: true,
      get() { return (this as HTMLElement).textContent?.replace(/\s*\n\s*/g, "\n").replace(/></g, "") ?? "" },
    })
    document.body.innerHTML = `<main>
      ${[slot("Allen", "Iverson", 84, 1), slot("Artis", "Gilmore", 68, 2, true), slot("Moses", "Malone", 70, 3), slot("Maurice", "Cheeks", 58, 4), slot("Gary", "Payton", 68, 5)].join("")}
      ${card("Hakeem Olajuwon", 89, 99, 10)}${card("Elvin Hayes", 76, 84, 10, true)}
    </main>`
    // Lines per element: make each <div>'s text its own line.
    document.querySelectorAll("main div").forEach(d => { if (!d.children.length) d.textContent = `\n${d.textContent}\n` })
    vi.useFakeTimers()
    const run: Promise<string> = new Function(`return ${TOPSHOT_READER_SOURCE}`)()
    await vi.runAllTimersAsync()
    const out = JSON.parse(await run)
    expect(out.kind).toBe("historic")
    const byName = Object.fromEntries(out.pool.map((p: any[]) => [p[0], p]))
    expect(Object.keys(byName).sort()).toEqual(["Allen Iverson", "Artis Gilmore", "Elvin Hayes", "Gary Payton", "Hakeem Olajuwon", "Maurice Cheeks", "Moses Malone"])
    // A card: discounted RP, base RP, rate, and its started flag.
    expect(byName["Hakeem Olajuwon"].slice(0, 2)).toEqual(["Hakeem Olajuwon", 89])
    expect(byName["Hakeem Olajuwon"].slice(7)).toEqual([0, 99, 10, 0])
    expect(byName["Elvin Hayes"][10]).toBe(1)
    // A slot row: in the lineup, its RP and PTS/REB/AST, no STL/BLK.
    expect(byName["Allen Iverson"]).toEqual(["Allen Iverson", 84, 26.7, 3.7, 6.2, null, null, 1, null, null, 0])
    // A lineup legend whose game has started has no Remove button — still in the lineup, now locked.
    expect(byName["Artis Gilmore"]).toEqual(["Artis Gilmore", 68, 26.7, 3.7, 6.2, null, null, 1, null, null, 1])
  })

  it("reads each FINAL night's result and the Stats totals, and still sends them when tonight's cards are gone", async () => {
    Object.defineProperty(HTMLElement.prototype, "innerText", {
      configurable: true,
      get() { return (this as HTMLElement).textContent ?? "" },
    })
    // 11-28 ~8:55 PM PT live: the night is FINAL, its legend cards are gone, and the view shows the
    // collector's result; the Stats tab shows the winning and best-possible totals.
    const result = `
Score the most Fast Break Points
You finished 310th
Fast Break Points
197.5
Artis
Gilmore
51
Moses
Malone
45
Maurice
Cheeks
37
Allen
Iverson
32.5
Gary
Payton
32
`
    const stats = `
Top Lineup
Total Points: 266
Best Possible Lineup
Total Points: 269.5
Top Performers
Top 5
Jason
Kidd
PTS
69
Derrick
Coleman
PTS
52.5
`
    document.body.innerHTML = `<main><button id="chip">FINAL Today</button><button id="lineup">Your Lineup</button><button id="stats">Stats</button><div id="view"></div></main>`
    const view = document.getElementById("view")!
    document.getElementById("chip")!.addEventListener("click", () => {
      history.replaceState(null, "", "?league=simulation&contest=run-fb-historic-2026-11-16-v2-d12")
      view.textContent = result
    })
    document.getElementById("stats")!.addEventListener("click", () => { view.textContent = stats })
    document.getElementById("lineup")!.addEventListener("click", () => { view.textContent = result })
    history.replaceState(null, "", "?league=simulation")
    // 12:13 AM ET 11-29: the clock has rolled, Top Shot still calls the 11-28 night "Today" — a
    // FINISHED "Today" in the ET morning is the night before the clock date.
    vi.useFakeTimers({ now: new Date("2026-11-29T05:13:00Z") })
    const run: Promise<string> = new Function(`return ${TOPSHOT_READER_SOURCE}`)()
    await vi.runAllTimersAsync()
    const out = JSON.parse(await run)
    expect(out.kind).toBe("historic")
    expect(out.pool).toEqual([])
    expect(out.results).toEqual([{
      contest_id: "run-fb-historic-2026-11-16-v2-d12", date: "2026-11-28", rank: 310, points: 197.5,
      winner_points: 266, best_possible: 269.5,
      legends: [
        { name: "Artis Gilmore", points: 51 }, { name: "Moses Malone", points: 45 }, { name: "Maurice Cheeks", points: 37 },
        { name: "Allen Iverson", points: 32.5 }, { name: "Gary Payton", points: 32 },
      ],
      top_performers: [{ name: "Jason Kidd", points: 69 }, { name: "Derrick Coleman", points: 52.5 }],
    }])
  })

  it("waits for the five legends when the rank and total render first (Dec 6, 2026-12-07 live)", async () => {
    Object.defineProperty(HTMLElement.prototype, "innerText", {
      configurable: true,
      get() { return (this as HTMLElement).textContent ?? "" },
    })
    // As Top Shot showed it: a "Fast Break Points" tab label above the result, the score first,
    // the legend lines ~3.5 s after the click. The old fixed 1.8 s read filed legends: [].
    const head = `\nFast Break Points\nYour Lineup\nStandings\nPrizes\nStats\nYour Rank: 396th\n200pts\nFINAL\nYou finished 396th\nFast Break Points\n200\n`
    const legends = `Walt\nFrazier\n35\nConnie\nHawkins\n39\nStephon\nMarbury\n24\nBrad\nDaugherty\n53\nJohn\nWall\n49\n`
    document.body.innerHTML = `<main><button id="chip">FINAL Sun, Dec 6</button><button id="today">OPEN Today</button><div id="view"></div></main>`
    const view = document.getElementById("view")!
    document.getElementById("chip")!.addEventListener("click", () => {
      history.replaceState(null, "", "?league=simulation&contest=run-fb-historic-2026-11-30-v2-d5")
      view.textContent = head
      setTimeout(() => { view.textContent = head + legends }, 3500)
    })
    history.replaceState(null, "", "?league=simulation")
    vi.useFakeTimers({ now: new Date("2026-12-07T19:50:00Z") })
    const run: Promise<string> = new Function(`return ${TOPSHOT_READER_SOURCE}`)()
    await vi.runAllTimersAsync()
    const out = JSON.parse(await run)
    expect(out.results).toHaveLength(1)
    expect(out.results[0]).toMatchObject({ contest_id: "run-fb-historic-2026-11-30-v2-d5", date: "2026-12-06", rank: 396, points: 200 })
    expect(out.results[0].legends).toEqual([
      { name: "Walt Frazier", points: 35 }, { name: "Connie Hawkins", points: 39 }, { name: "Stephon Marbury", points: 24 },
      { name: "Brad Daugherty", points: 53 }, { name: "John Wall", points: 49 },
    ])
  })

  it("waits for the Stats totals when Top Performers render first (Dec 12, 2026-12-13 live)", async () => {
    Object.defineProperty(HTMLElement.prototype, "innerText", {
      configurable: true,
      get() { return (this as HTMLElement).textContent ?? "" },
    })
    // 2026-12-13 3:59 PM PT: Dec 12 filed top_performers (5) but winner_points / best_possible
    // NULL — the Stats panel's "Top Lineup / Total Points" block arrived after the fixed 2.2 s
    // read while "Top Performers" was already there. The totals ARE on the page (249.5 / 270).
    const result = `\nYour Rank: 662nd\nYou finished 662nd\nFast Break Points\n156\nElvin\nHayes\n21\nNate\nThurmond\n40\nKevin\nGarnett\n26\nMoses\nMalone\n36\nConnie\nHawkins\n33\n`
    const perf = `\nTop Performers\nTop 5\nTerrell\nBrandon\nPTS\n61.5\nDeron\nWilliams\nPTS\n55\n`
    const totals = `\nTop Lineup\nTotal Points: 249.5\nK. Walker\nBest Possible Lineup\nTotal Points: 270\n`
    document.body.innerHTML = `<main><button id="chip">FINAL Sat, Dec 12</button><button id="today">OPEN Today</button><button id="lineup">Your Lineup</button><button id="stats">Stats</button><div id="view"></div></main>`
    const view = document.getElementById("view")!
    document.getElementById("chip")!.addEventListener("click", () => {
      history.replaceState(null, "", "?league=simulation&contest=run-fb-historic-2026-11-30-v2-d8")
      view.textContent = result
    })
    document.getElementById("stats")!.addEventListener("click", () => {
      view.textContent = perf
      setTimeout(() => { view.textContent = totals + perf }, 3500)
    })
    document.getElementById("lineup")!.addEventListener("click", () => { view.textContent = result })
    history.replaceState(null, "", "?league=simulation")
    vi.useFakeTimers({ now: new Date("2026-12-13T23:57:00Z") })
    const run: Promise<string> = new Function(`return ${TOPSHOT_READER_SOURCE}`)()
    await vi.runAllTimersAsync()
    const out = JSON.parse(await run)
    expect(out.results).toHaveLength(1)
    expect(out.results[0]).toMatchObject({ date: "2026-12-12", rank: 662, points: 156, winner_points: 249.5, best_possible: 270 })
    expect(out.results[0].top_performers.slice(0, 2)).toEqual([{ name: "Terrell Brandon", points: 61.5 }, { name: "Deron Williams", points: 55 }])
  })

  it("dates Run 4's first result by its chip, not start + day index (d1 of 11-30 IS 11-30)", async () => {
    // 2026-11-30 9:44 PM PT live: "FINAL Today" (run-fb-historic-2026-11-30-v2-d1) beside
    // "OPEN Tue, Dec 1". Run 3 counted days from 0 and Run 4 from 1, so start + d filed this as Dec 1.
    Object.defineProperty(HTMLElement.prototype, "innerText", {
      configurable: true,
      get() { return (this as HTMLElement).textContent ?? "" },
    })
    const result = `
Score the most Fast Break Points
You finished 334th
Fast Break Points
235
Hakeem
Olajuwon
63
`
    document.body.innerHTML = `<main><button id="chip">FINAL Today</button><button id="next">OPEN Tue, Dec 1</button><div id="view"></div></main>`
    document.getElementById("chip")!.addEventListener("click", () => {
      history.replaceState(null, "", "?league=simulation&contest=run-fb-historic-2026-11-30-v2-d1")
      document.getElementById("view")!.textContent = result
    })
    history.replaceState(null, "", "?league=simulation")
    vi.useFakeTimers({ now: new Date("2026-12-01T05:44:00Z") })
    const run: Promise<string> = new Function(`return ${TOPSHOT_READER_SOURCE}`)()
    await vi.runAllTimersAsync()
    const out = JSON.parse(await run)
    expect(out.today).toBe("2026-11-30")
    expect(out.results.map((r: { contest_id: string; date: string; points: number }) => [r.contest_id, r.date, r.points])).toEqual([
      ["run-fb-historic-2026-11-30-v2-d1", "2026-11-30", 235],
    ])
  })

  it("sends Top Shot's date strip, so RPC can tell a night with no Historic slate from an unsynced one", async () => {
    // 2026-12-05 3:55 PM PT live: "FINAL Thu, Dec 3" then "OPEN Sun, Dec 6" — no chip for tonight.
    Object.defineProperty(HTMLElement.prototype, "innerText", {
      configurable: true,
      get() { return (this as HTMLElement).textContent ?? "" },
    })
    const result = `
Score the most Fast Break Points
You finished 141st
Fast Break Points
223
Artis
Gilmore
69
`
    document.body.innerHTML = `<main><button id="chip">FINAL Thu, Dec 3</button><button>OPEN Sun, Dec 6</button><button>OPEN Mon, Dec 7</button><div id="view"></div></main>`
    document.getElementById("chip")!.addEventListener("click", () => {
      history.replaceState(null, "", "?league=simulation&contest=run-fb-historic-2026-11-30-v2-d4")
      document.getElementById("view")!.textContent = result
    })
    history.replaceState(null, "", "?league=simulation")
    vi.useFakeTimers({ now: new Date("2026-12-05T23:55:00Z") })
    const run: Promise<string> = new Function(`return ${TOPSHOT_READER_SOURCE}`)()
    await vi.runAllTimersAsync()
    const out = JSON.parse(await run)
    expect(out.today).toBe("2026-12-05")
    expect(out.schedule).toEqual([["2026-12-03", "FINAL"], ["2026-12-06", "OPEN"], ["2026-12-07", "OPEN"]])
    expect(out.results.map((r: { date: string }) => r.date)).toEqual(["2026-12-03"])
  })
})
