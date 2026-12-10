import { describe, it, expect, vi, afterEach } from "vitest"
import { HARDCOURT_PICKER_SOURCE } from "@/lib/hardcourt/lineup-picker"

// 2026-12-10, live: hardcourt.io/lineup listed 1,065 Moments ("1065 moments · sorted by name a–z")
// and APPENDED a batch only once the page reached its bottom. The picker stepped 600 px and stopped
// after 8 steps that added no buttons — ~40 steps above the bottom — so it scored 175 Moments (A–C
// names) and started Anthony Davis instead of Jokić / Giannis / Barnes / Avdija / SGA.
//
// This drives the REAL page script against a fake page with that shape: tall cards, 40 rendered at
// first, 40 more appended ~1.2 s after the page bottom is reached, and the five best players at the
// END of the alphabet. A picker that stops before the bottom never sees them.

type Btn = { aria: string; innerText: string; getAttribute: (k: string) => string | null; click: () => void }

function fakePage(total: number, best: string[], filled = 0) {
  const CARD = 140, HEAD = 1200, BATCH = 40
  const names: string[] = []
  // Letters only: the scorer's name key drops digits, so "Filler0001" and "Filler0002" would be one player.
  const word = (i: number) => [0, 1, 2].map(k => String.fromCharCode(97 + (Math.floor(i / 26 ** (2 - k)) % 26))).join("")
  for (let i = 0; i < total - best.length; i++) names.push(`Aaron Fill${word(i)}`)
  names.push(...best)
  const all: Btn[] = names.map((n, i) => {
    const aria = `Add ${n}, Common Points, serial ${100 + i}`
    return { aria, innerText: `${n}\nBeat 10.0 PTS · 7:00 PM`, getAttribute: (k: string) => (k === "aria-label" ? aria : null), click: () => { clicked.push(n) } }
  })
  const clicked: string[] = []
  let rendered = Math.min(BATCH, total)
  let pending = false
  const save = { aria: "", innerText: "SAVE LINEUP", getAttribute: () => null, click: () => { saved = true } }
  let saved = false
  let scrolls = 0
  const win: Record<string, unknown> & { scrollY: number; innerHeight: number } = {
    scrollY: 0, innerHeight: 900,
    scrollTo: (_x: number, y: number) => { if (y > 0) scrolls++; win.scrollY = Math.max(0, Math.min(y, height() - win.innerHeight)); tick() },
    scrollBy: (_x: number, dy: number) => { scrolls++; win.scrollY = Math.max(0, Math.min(win.scrollY + dy, height() - win.innerHeight)); tick() },
  }
  const height = () => HEAD + rendered * CARD
  const tick = () => {
    if (pending || rendered >= total) return
    if (win.scrollY + win.innerHeight >= height() - 80) {
      pending = true
      setTimeout(() => { rendered = Math.min(total, rendered + BATCH); pending = false }, 1200)
    }
  }
  const visible = () => all.slice(0, rendered)
  const main = {
    get innerText() {
      return `YOUR LINEUP\n${filled} / 5 starters\nPROJECTED\n${total} moments · sorted by name a–z\n` + (rendered < total ? "Loading more moments…" : "")
    },
    querySelectorAll: (sel: string) => {
      if (sel.startsWith('button[aria-label^="Add "]')) return visible()
      if (sel === "button") return [...visible(), save]
      return []
    },
    querySelector: (sel: string) => {
      const m = sel.match(/^button\[aria-label="(.+)"\]$/)
      return m ? visible().find(b => b.aria === m[1].replace(/\\"/g, '"')) ?? null : null
    },
  }
  const doc = { querySelector: (s: string) => (s === "main" ? main : null), documentElement: { get scrollHeight() { return height() } } }
  const proj = names.map(n => (best.includes(n) ? `${n}~ACTIVE~30~10~8~1.5~1~2~3` : `${n}~ACTIVE~5~2~1~0.3~0.1~0.5~0.5`)).join(";")
  win.__rpcProj = proj
  return { win, doc, clicked, isSaved: () => saved, scrolls: () => scrolls }
}

async function run(page: ReturnType<typeof fakePage>) {
  const fn = new Function("window", "document", "location", "getComputedStyle", `return ${HARDCOURT_PICKER_SOURCE}`)
  const p: Promise<string> = fn(page.win, page.doc, { hostname: "hardcourt.io", pathname: "/lineup" }, () => ({ overflowY: "visible" }))
  let out: string | undefined
  p.then(v => { out = v })
  for (let i = 0; i < 4000 && out === undefined; i++) await vi.advanceTimersByTimeAsync(500)
  return JSON.parse(out ?? '{"error":"timed_out"}')
}

describe("Hardcourt picker loads the WHOLE Moment list before scoring (12-10: 175 of 1,065)", () => {
  afterEach(() => { vi.useRealTimers() })

  it("reaches Moments that only load after the page bottom is reached, and starts the best five", async () => {
    vi.useFakeTimers()
    const best = ["Zed Besta", "Zed Bestb", "Zed Bestc", "Zed Bestd", "Zed Beste", "Zed Bestf"]
    const page = fakePage(1000, best)
    const r = await run(page)
    expect(r, JSON.stringify(r).slice(0, 300)).toHaveProperty("pool", 1000)
    expect(r.saved).toBe(true)
    expect(r.starters.map((s: string) => s.split(" (")[0]).sort()).toEqual(best.slice(0, 5).sort())
    expect(r.bench).toBe("Zed Bestf")
    expect(page.clicked).toHaveLength(6)
  }, 60_000)

  it("leaves a lineup that is already set alone, before loading anything", async () => {
    vi.useFakeTimers()
    const page = fakePage(400, ["Zed Besta", "Zed Bestb", "Zed Bestc", "Zed Bestd", "Zed Beste"], 1)
    const r = await run(page)
    expect(r.skipped).toBe("lineup_already_set")
    expect(page.clicked).toHaveLength(0)
    expect(page.isSaved()).toBe(false)
    // …and returns before the multi-minute load: not one scroll down the list.
    expect(page.scrolls()).toBe(0)
  }, 60_000)
})
