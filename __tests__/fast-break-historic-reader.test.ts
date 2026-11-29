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
function slot(first: string, last: string, rp: number, n: number) {
  return `<div><div>${first}</div><div>${last}</div><div>${rp} RP</div><div>PTS</div><div>26.7</div><div>REB</div><div>3.7</div><div>AST</div><div>6.2</div>
    <button aria-label="Remove ${first} ${last} from Slot ${n}">x</button></div>`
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
      ${[slot("Allen", "Iverson", 84, 1), slot("Artis", "Gilmore", 68, 2), slot("Moses", "Malone", 70, 3), slot("Maurice", "Cheeks", 58, 4), slot("Gary", "Payton", 68, 5)].join("")}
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
    expect(byName["Allen Iverson"]).toEqual(["Allen Iverson", 84, 26.7, 3.7, 6.2, null, null, 1, null, null, null])
  })
})
