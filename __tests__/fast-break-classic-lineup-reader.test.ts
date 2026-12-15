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

  it("reads the rule when a '+N' badge sits between the header and Details (Pro Run 4, 11-30)", async () => {
    Object.defineProperty(HTMLElement.prototype, "innerText", {
      configurable: true,
      get() { return (this as HTMLElement).textContent ?? "" },
    })
    // Verbatim shape of main.innerText, 11-30 12:55 PM PT: "LINEUP REQUIREMENTS (6)\n\n+2\nDetails\n\n<rule>\n\n28\nready to field".
    document.body.innerHTML = `<main><button>Today</button>
<div>Combine for 30 Rebounds</div>
<div>LINEUP REQUIREMENTS (6)

+2
<button data-testid="fastbreak-requirement-details" aria-expanded="true">Details</button>

Only Origins, Run It Back: Origins, Run It Back: Origins 2014-19, Equinox, Mojo, or Deck the Hoops Moments can be fielded.

28
ready to field
19
need a qualifying Moment</div></main>`
    history.replaceState(null, "", "?mode=pro&contest=contest-run-nba-pro-2026-11-30-2026-11-30")
    vi.useFakeTimers({ now: new Date("2026-11-30T20:55:00Z") })
    const run: Promise<string> = new Function(`return ${TOPSHOT_READER_SOURCE}`)()
    await vi.runAllTimersAsync()
    const out = JSON.parse(await run)
    history.replaceState(null, "", "?contest=contest-run-nba-classic-2026-11-16-2026-11-28")
    expect(out.nights[0]).toMatchObject({
      date: "2026-11-30",
      requirement_count: 6,
      requirement: "Only Origins, Run It Back: Origins, Run It Back: Origins 2014-19, Equinox, Mojo, or Deck the Hoops Moments can be fielded.",
    })
  })

  it("waits for a late Pro rule panel, and reads a rule with no 'ready to field' line (Pro Run 4, 11-30)", async () => {
    Object.defineProperty(HTMLElement.prototype, "innerText", {
      configurable: true,
      get() { return (this as HTMLElement).textContent ?? "" },
    })
    // Dec 8, 11-30 1:10 PM PT live: "LINEUP REQUIREMENTS (1)\n\nDetails\n\n<rule>\n\nEmpty\nEmpty…"; and on
    // another night the panel rendered after the objective, so an immediate read said "no rule".
    history.replaceState(null, "", "?mode=pro&contest=contest-run-nba-pro-2026-11-30-2026-11-30")
    document.body.innerHTML = `<main><button>Today</button><div>Combine for 55 Points</div><div id="p"></div></main>`
    vi.useFakeTimers({ now: new Date("2026-11-30T21:10:00Z") })
    setTimeout(() => {
      document.getElementById("p")!.innerHTML = `LINEUP REQUIREMENTS (1)

<button data-testid="fastbreak-requirement-details" aria-expanded="true">Details</button>

Only Moments with the Top Shot Debut badge can be fielded.

Empty
Empty`
    }, 3500)
    const run: Promise<string> = new Function(`return ${TOPSHOT_READER_SOURCE}`)()
    await vi.runAllTimersAsync()
    const out = JSON.parse(await run)
    history.replaceState(null, "", "?contest=contest-run-nba-classic-2026-11-16-2026-11-28")
    expect(out.nights[0]).toMatchObject({
      date: "2026-11-30",
      requirement_count: 1,
      requirement: "Only Moments with the Top Shot Debut badge can be fielded.",
    })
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

  // 12-12 live (Classic Dec 11, Trevor's account): Top Shot relabelled "Your Rank: 273rd" as
  // "Your place: 273rd". A reader keyed on "Your Rank:" returned NO result for every finished night,
  // in both modes, from 12-11 evening on — and the sync still landed, so nothing reported it.
  it("reads a finished night labelled 'Your place:' (Top Shot's 12-12 wording), not only 'Your Rank:'", async () => {
    Object.defineProperty(HTMLElement.prototype, "innerText", {
      configurable: true,
      get() { return (this as HTMLElement).textContent ?? "" },
    })
    // Verbatim main.innerText from the result panel, 12-12 12:15 PM PT.
    const text = "Yesterday's Games\nFinal\nSAS\n84\nBOS\n94\nCombine for 30 Rebounds\nYour Lineup\nStandings\nPrizes\nStats\n\nYour place: 273rd\n\n48pts\n\nWON\nYour lineup came through\nRebounds\n48\n\nVictor\n\nWembanyama\n\n14\n\nJayson\n\nTatum\n\n18\n\nNeemias\n\nQueta\n\n5\n\nMitchell\n\nRobinson\n\n6\n\nStephon\n\nCastle\n\n5\n\nBENCH\n\nDylan\n\nHarper\n\nNot needed"
    history.replaceState(null, "", `?mode=classic&contest=contest-run-nba-classic-2026-11-30-2026-12-12`)
    document.body.innerHTML = `<main><button id="c11">WON Fri, Dec 11</button><div id="v"></div></main>`
    document.getElementById("c11")!.addEventListener("click", () => {
      history.replaceState(null, "", `?mode=classic&contest=contest-run-nba-classic-2026-11-30-2026-12-11`)
      document.getElementById("v")!.textContent = text
    })
    vi.useFakeTimers({ now: new Date("2026-12-12T20:15:00Z") })
    const go: Promise<string> = new Function(`return ${TOPSHOT_READER_SOURCE}`)()
    await vi.runAllTimersAsync()
    const out = JSON.parse(await go)
    expect(out.results).toEqual([{
      date: "2026-12-11", status: "won", rank: 273, points: 48, totals: { Rebounds: 48 },
      players: [
        { name: "Victor Wembanyama", bench: false, stats: { value: 14 }, sub_for: null, not_needed: false },
        { name: "Jayson Tatum", bench: false, stats: { value: 18 }, sub_for: null, not_needed: false },
        { name: "Neemias Queta", bench: false, stats: { value: 5 }, sub_for: null, not_needed: false },
        { name: "Mitchell Robinson", bench: false, stats: { value: 6 }, sub_for: null, not_needed: false },
        { name: "Stephon Castle", bench: false, stats: { value: 5 }, sub_for: null, not_needed: false },
        { name: "Dylan Harper", bench: true, stats: {}, sub_for: null, not_needed: true },
      ],
    }])
    vi.useRealTimers()
  })

  // 12-14 9:55 PM PT live (Pro Dec 14, Trevor's account): "OG" — OG Anunoby's first name line —
  // matched the stat-code test, the player loop stopped before its first player, and the whole LOST
  // night never reached RPC. A code is a stat only when a value follows it. Verbatim innerText; it
  // also carries Top Shot's new "Season reward" lines between the tagline and the totals.
  it("reads a player whose first name looks like a stat code (OG Anunoby, Pro 12-14), with the season-reward lines", async () => {
    Object.defineProperty(HTMLElement.prototype, "innerText", {
      configurable: true,
      get() { return (this as HTMLElement).textContent ?? "" },
    })
    const text = "Combine for 29 Rebounds\nYour Lineup\nStandings\nPrizes\nStats\n\nYour place: 234th\n\n23pts\n\nLOST\nBetter luck next slate\nSeason reward\n+50 points\n50 points earned\nRebounds\n23\n\nOG\n\nAnunoby\n\n5\n\nMorez\n\nJohnson Jr.\n\n8\n\nBrandon\n\nMiller\n\n4\n\nDarryn\n\nPeterson\n\n1\n\nImmanuel\n\nQuickley\n\n5\n\nBENCH\n\nNickeil\n\nAlexander-Walker\n\nNot needed"
    history.replaceState(null, "", `?mode=pro&contest=contest-run-nba-pro-2026-12-14-2026-12-15`)
    document.body.innerHTML = `<main><button id="c14">LOST Mon, Dec 14</button><div id="v"></div></main>`
    document.getElementById("c14")!.addEventListener("click", () => {
      history.replaceState(null, "", `?mode=pro&contest=contest-run-nba-pro-2026-12-14-2026-12-14`)
      document.getElementById("v")!.textContent = text
    })
    vi.useFakeTimers({ now: new Date("2026-12-15T05:55:00Z") })
    const go: Promise<string> = new Function(`return ${TOPSHOT_READER_SOURCE}`)()
    await vi.runAllTimersAsync()
    const out = JSON.parse(await go)
    expect(out.results).toEqual([{
      date: "2026-12-14", status: "lost", rank: 234, points: 23, totals: { Rebounds: 23 },
      players: [
        { name: "OG Anunoby", bench: false, stats: { value: 5 }, sub_for: null, not_needed: false },
        { name: "Morez Johnson Jr.", bench: false, stats: { value: 8 }, sub_for: null, not_needed: false },
        { name: "Brandon Miller", bench: false, stats: { value: 4 }, sub_for: null, not_needed: false },
        { name: "Darryn Peterson", bench: false, stats: { value: 1 }, sub_for: null, not_needed: false },
        { name: "Immanuel Quickley", bench: false, stats: { value: 5 }, sub_for: null, not_needed: false },
        { name: "Nickeil Alexander-Walker", bench: true, stats: {}, sub_for: null, not_needed: true },
      ],
    }])
    vi.useRealTimers()
  })

  // 12-08 sync: Classic Dec 6 (Trevor 1st, $100 Top Shot Credit) filed "Your prize $100 Top Shot
  // Credit" and "Rebounds" as players with totals {} — the prize lines sit before the totals.
  // Exact live line order not captured; reconstructed from the misparsed row.
  it("reads a PRIZE night's totals and lineup, never the prize lines as players (Classic 12-06)", async () => {
    Object.defineProperty(HTMLElement.prototype, "innerText", {
      configurable: true,
      get() { return (this as HTMLElement).textContent ?? "" },
    })
    const text = "Classic\nPro\nNBA\nWON\nSun, Dec 6\nCombine for 45 Rebounds\nYour Lineup\nStandings\nPrizes\nStats\n\nYour Rank: 1st\n\n68pts\n\nWON\nYour lineup came through\nYour prize\n$100 Top Shot Credit\nRebounds\n68\n\nDomantas\n\nSabonis\n\n13\n\nAnthony\n\nDavis\n\n16\n\nBENCH\n\nWalker\n\nKessler\n\nNot needed"
    history.replaceState(null, "", `?mode=classic&contest=contest-run-nba-classic-2026-11-30-2026-12-07`)
    document.body.innerHTML = `<main><button id="c6">WON Sun, Dec 6</button><div id="v"></div></main>`
    document.getElementById("c6")!.addEventListener("click", () => {
      history.replaceState(null, "", `?mode=classic&contest=contest-run-nba-classic-2026-11-30-2026-12-06`)
      document.getElementById("v")!.textContent = text
    })
    vi.useFakeTimers({ now: new Date("2026-12-07T16:45:00Z") })
    const go: Promise<string> = new Function(`return ${TOPSHOT_READER_SOURCE}`)()
    await vi.runAllTimersAsync()
    const out = JSON.parse(await go)
    expect(out.results).toEqual([{
      date: "2026-12-06", status: "won", rank: 1, points: 68, totals: { Rebounds: 68 },
      players: [
        { name: "Domantas Sabonis", bench: false, stats: { value: 13 }, sub_for: null, not_needed: false },
        { name: "Anthony Davis", bench: false, stats: { value: 16 }, sub_for: null, not_needed: false },
        { name: "Walker Kessler", bench: true, stats: {}, sub_for: null, not_needed: true },
      ],
    }])
    expect(JSON.stringify(out.results)).not.toMatch(/prize/i)
  })

  // 11-29 11:24 AM PT live: a two-stat night first renders every stat as "—" (~1 s, measured in
  // Trevor's Chrome) and the reader read it at 0.7 s — 4 of 6 finished nights landed with ONE
  // player and no stats. The reader must wait for the box scores, and a placeholder it still sees
  // must not end the player list.
  it("waits for a finished night's box scores, and never truncates the lineup on a '—' placeholder", async () => {
    Object.defineProperty(HTMLElement.prototype, "innerText", {
      configurable: true,
      get() { return (this as HTMLElement).textContent ?? "" },
    })
    const head = "Combine for 30 Field Goals Made + 45 Field Goals Attempted\nYour Lineup\nStandings\n\nYour Rank: 120th\n\n169pts\n\nWON\nYour lineup came through\nField Goals Made\n57\nField Goals Attempted\n112\n\n"
    const names = ["Shai\n\nGilgeous-Alexander", "Victor\n\nWembanyama", "Donovan\n\nMitchell", "Nikola\n\nJokić", "Jalen\n\nBrunson"]
    const loaded = [[13, 26], [17, 30], [9, 20], [10, 18], [8, 18]]
    const placeholder = head + names.map((n) => `${n}\n\nFGM\n—\nFGA\n—`).join("\n\n") + "\n\nBENCH\n\nPascal\n\nSiakam\n\n—"
    const real = head + names.map((n, k) => `${n}\n\nFGM\n${loaded[k][0]}\nFGA\n${loaded[k][1]}`).join("\n\n") + "\n\nBENCH\n\nPascal\n\nSiakam\n\nNot needed"
    for (const resolves of [true, false]) {
      history.replaceState(null, "", "?mode=pro&contest=contest-run-nba-pro-2026-11-16-2026-11-29")
      document.body.innerHTML = `<main><button id="c25">WON Wed, Nov 25</button><div id="v"></div></main>`
      document.getElementById("c25")!.addEventListener("click", () => {
        history.replaceState(null, "", "?mode=pro&contest=contest-run-nba-pro-2026-11-16-2026-11-25")
        document.getElementById("v")!.textContent = placeholder
        if (resolves) setTimeout(() => { document.getElementById("v")!.textContent = real }, 1500)
      })
      vi.useFakeTimers({ now: new Date("2026-11-29T19:24:00Z") })
      const go: Promise<string> = new Function(`return ${TOPSHOT_READER_SOURCE}`)()
      await vi.runAllTimersAsync()
      const out = JSON.parse(await go)
      const players = out.results[0].players
      // Absence of the false claim: never a one-player lineup on a five-player night.
      expect(players.map((p: { name: string }) => p.name)).toEqual(["Shai Gilgeous-Alexander", "Victor Wembanyama", "Donovan Mitchell", "Nikola Jokić", "Jalen Brunson", "Pascal Siakam"])
      if (resolves) {
        expect(players[0].stats).toEqual({ FGM: 13, FGA: 26 })
        expect(players[5]).toMatchObject({ bench: true, not_needed: true })
      } else {
        // Still loading after the wait: names kept, values UNKNOWN (absent), never a fabricated 0.
        expect(players.every((p: { stats: object }) => Object.keys(p.stats).length === 0)).toBe(true)
      }
      vi.useRealTimers()
    }
  })

  it("sends each card's Top Shot eligibility (Pro 11-29: 20 of 215 ELIGIBLE under the Debut-badge rule)", async () => {
    Object.defineProperty(HTMLElement.prototype, "innerText", {
      configurable: true,
      get() { return (this as HTMLElement).textContent ?? "" },
    })
    const card = (name: string, elig: string, title: string) =>
      `<div data-eligibility="${elig}">
<div>${name}</div>
<div>next game estimate</div>
<span title="${title}">p</span>
</div>`
    history.replaceState(null, "", "?mode=pro&contest=contest-run-nba-pro-2026-11-16-2026-11-29")
    document.body.innerHTML = `<main><button>Today</button><div>Combine for 25 Assists + 4 Steals</div>
${card("Domantas Sabonis", "ELIGIBLE", "2 of 3 plays left")}
${card("Cade Cunningham", "PLAYER_OUT", "1 of 2 plays left")}
${card("Franz Wagner", "REQUIREMENT_NOT_MET", "0 of 2 plays left")}
${card("Jakob Poeltl", "ELIGIBLE", "1 of 1 play left")}
</main>`
    vi.useFakeTimers({ now: new Date("2026-11-29T19:30:00Z") })
    const run: Promise<string> = new Function(`return ${TOPSHOT_READER_SOURCE}`)()
    await vi.runAllTimersAsync()
    const out = JSON.parse(await run)
    expect(out.players).toEqual([
      ["Domantas Sabonis", 2, 3, "ELIGIBLE"],
      ["Cade Cunningham", 1, 2, "PLAYER_OUT"],
      ["Franz Wagner", 0, 2, "REQUIREMENT_NOT_MET"],
      // 12-02 live: a one-play Moment's title is singular — 57 ELIGIBLE cards were dropped.
      ["Jakob Poeltl", 1, 1, "ELIGIBLE"],
    ])
  })

  // 12-06 live Pro: Fred VanVleet's card has no season line ("—" PTS, no "GP"), so the name lookup
  // climbed out of his card into the grid and took the grid's first name. A rule-failing card
  // carries no "plays left" title and is never read on its own — so his ELIGIBLE verdict was
  // filed under THAT player's name, a fieldable claim about a player Top Shot refuses.
  it("names each verdict from its own card, never a neighbour's (a card with no season line)", async () => {
    Object.defineProperty(HTMLElement.prototype, "innerText", {
      configurable: true,
      get() { return (this as HTMLElement).textContent ?? "" },
    })
    history.replaceState(null, "", "?mode=pro&contest=contest-run-nba-pro-2026-11-30-2026-12-06")
    // The live card's shape (12-06): a header (images, an injury badge whose CSS upper-cases
    // "Day To Day") and a body (name, the "plays left" title, the season line, the footer).
    const card = (elig: string, num: string, name: string, opts: { badge?: string; title?: string; season?: boolean }) =>
      `<div data-eligibility="${elig}">
<div><div>img</div>${opts.badge ? `<span title="injury note">\n<span>${opts.badge}</span>\n</span>` : ""}<div><span>${num}</span></div></div>
<div><div><p>${name}</p></div>
${opts.title ? `<span title="${opts.title}">p</span>` : ""}
<div><div><span>${opts.season ? "16.7" : "—"}</span><span>PTS</span></div>${opts.season ? "<div><span>58</span>\n<span>GP</span></div>" : ""}</div>
<div><button>Upgrade</button>\n<span>Lineup full</span></div></div>
</div>`
    document.body.innerHTML = `<main><button>Today</button><div>Combine for 80 Points</div>
<div class="grid">
${card("REQUIREMENT_NOT_MET", "#1651", "Kevin Porter Jr.", { season: true })}
${card("ELIGIBLE", "#168", "Fred VanVleet", { title: "2 of 2 plays left" })}
${card("ELIGIBLE", "#104", "OG Anunoby", { badge: "DAY TO DAY", title: "2 of 2 plays left", season: true })}
${card("ELIGIBLE", "#69", "Jarrett Allen", { badge: "DAY TO DAY", title: "1 of 2 plays left", season: true })}
${card("ELIGIBLE", "#7", "Kris Dunn", { badge: "DAY TO DAY", title: "3 of 3 plays left" })}
</div></main>`
    vi.useFakeTimers({ now: new Date("2026-12-06T19:30:00Z") })
    const run: Promise<string> = new Function(`return ${TOPSHOT_READER_SOURCE}`)()
    await vi.runAllTimersAsync()
    const out = JSON.parse(await run)
    expect(out.players).toEqual([
      ["Fred VanVleet", 2, 2, "ELIGIBLE"],
      ["OG Anunoby", 2, 2, "ELIGIBLE"],
      ["Jarrett Allen", 1, 2, "ELIGIBLE"],
      // No season line AND a badge: the climb reaches the card's top, the badge is still refused.
      ["Kris Dunn", 3, 3, "ELIGIBLE"],
    ])
    expect(out.players.some((p: unknown[]) => p[0] === "Kevin Porter Jr." || p[0] === "DAY TO DAY")).toBe(false)
  })

  // 11-30 11:25 AM PT live (Run 4): ?contest= became an opaque "contest-<uuid>" named on each chip's
  // data-testid; the run id survives only in the page's embedded atlas.v1.Run objects. The reader
  // returned no_contest_id and the new run never reached RPC.
  it("reads a Run-4 page whose night contests are UUIDs: run prefix from the live atlas.v1.Run of this mode", async () => {
    Object.defineProperty(HTMLElement.prototype, "innerText", {
      configurable: true,
      get() { return (this as HTMLElement).textContent ?? "" },
    })
    const runs = (s: string) => `<script>self.__next_f.push([1,"${s}"])</script>`
    const embed = runs(String.raw`{\"$typeName\":\"atlas.v1.Run\",\"id\":\"run-nba-pro-2026-11-16\",\"product\":2,\"name\":\"PRO - RUN 3\",\"status\":3,\"leaderboardId\":\"run:run-nba-pro-2026-11-16\",\"mode\":2,\"startsAt\":{}},{\"$typeName\":\"atlas.v1.Run\",\"id\":\"run-nba-classic-2026-11-30\",\"product\":2,\"name\":\"CLASSIC - RUN 4\",\"status\":2,\"leaderboardId\":\"run:run-nba-classic-2026-11-30\",\"mode\":1,\"startsAt\":{}},{\"$typeName\":\"atlas.v1.Run\",\"id\":\"run-nba-pro-2026-11-30\",\"product\":2,\"name\":\"PRO - RUN 4\",\"status\":2,\"leaderboardId\":\"run:run-nba-pro-2026-11-30\",\"mode\":2,\"startsAt\":{}}`)
    for (const mode of ["classic", "pro"] as const) {
      history.replaceState(null, "", `?mode=${mode}`)
      document.head.innerHTML = embed
      document.body.innerHTML = `<main>
<button role="tab" data-testid="fastbreak-day-contest-402aa1da-7cad-422d-93e1-a7a4d8ac12d2">OPEN Today</button>
<button role="tab" data-testid="fastbreak-day-contest-3854afbc-c660-4c7c-9a92-452e38f6ffcb">UPCOMING Tue, Dec 1</button>
<div id="obj"></div></main>`
      const objs: Record<string, string> = { "402aa1da-7cad-422d-93e1-a7a4d8ac12d2": "Combine for 125 Points", "3854afbc-c660-4c7c-9a92-452e38f6ffcb": "Combine for 35 Assists + 6 Steals" }
      for (const b of document.querySelectorAll("main button")) b.addEventListener("click", () => {
        const id = b.getAttribute("data-testid")!.replace("fastbreak-day-", "")
        history.replaceState(null, "", `?mode=${mode}&contest=${id}`)
        document.getElementById("obj")!.textContent = objs[id.replace("contest-", "")]
      })
      vi.useFakeTimers({ now: new Date("2026-11-30T19:30:00Z") })
      const run: Promise<string> = new Function(`return ${TOPSHOT_READER_SOURCE}`)()
      await vi.runAllTimersAsync()
      const out = JSON.parse(await run)
      expect(out.contest_id).toBe(`contest-run-nba-${mode}-2026-11-30`)
      expect(out.nights.map((n: { date: string; objective: string }) => [n.date, n.objective])).toEqual([
        ["2026-11-30", "Combine for 125 Points"],
        ["2026-12-01", "Combine for 35 Assists + 6 Steals"],
      ])
      expect(out.next_night).toMatchObject({ date: "2026-12-01" })
      vi.useRealTimers()
      document.head.innerHTML = ""
    }
  })

  // 2026-11-30, live: the scheduled sync ran at 9:44 PM PT = 12:44 AM ET Dec 1. Top Shot still called
  // the Nov 30 slate "Today" (it did until at least 2:11 AM ET), next to "UPCOMING Tue, Dec 1". Dated
  // by the ET clock, Nov 30's "125 Points" overwrote Dec 1's objective, the look-ahead skipped Dec 1
  // for Dec 2, and tonight's cards and lineup were filed under Dec 1.
  describe("which night 'Today' is after midnight ET", () => {
    const embed = `<script>self.__next_f.push([1,"${String.raw`{\"$typeName\":\"atlas.v1.Run\",\"id\":\"run-nba-classic-2026-11-30\",\"product\":2,\"name\":\"CLASSIC - RUN 4\",\"status\":2,\"leaderboardId\":\"run:run-nba-classic-2026-11-30\",\"mode\":1,\"startsAt\":{}}`}"])</script>`
    async function sync(now: string, chips: Array<[string, string, string]>) {
      Object.defineProperty(HTMLElement.prototype, "innerText", {
        configurable: true,
        get() { return (this as HTMLElement).textContent ?? "" },
      })
      history.replaceState(null, "", "?mode=classic")
      document.head.innerHTML = embed
      document.body.innerHTML = `<main>${chips.map(([label, id]) => `<button role="tab" data-testid="fastbreak-day-contest-${id}">${label}</button>`).join("")}<div id="obj"></div></main>`
      for (const b of document.querySelectorAll("main button")) b.addEventListener("click", () => {
        const id = b.getAttribute("data-testid")!.replace("fastbreak-day-", "")
        history.replaceState(null, "", `?mode=classic&contest=${id}`)
        document.getElementById("obj")!.textContent = chips.find(c => "contest-" + c[1] === id)![2]
      })
      vi.useFakeTimers({ now: new Date(now) })
      const run: Promise<string> = new Function(`return ${TOPSHOT_READER_SOURCE}`)()
      await vi.runAllTimersAsync()
      const out = JSON.parse(await run)
      vi.useRealTimers()
      document.head.innerHTML = ""
      return out as { today: string; nights: Array<{ date: string; objective: string }>; next_night: { date: string } | null }
    }
    const nov30 = "402aa1da-7cad-422d-93e1-a7a4d8ac12d2", dec1 = "3854afbc-c660-4c7c-9a92-452e38f6ffcb", dec10 = "beb1e08e-1e2e-4046-874b-cf7410634c1e"

    it("dates 'Today' the night before the clock when another chip already carries the clock date", async () => {
      const out = await sync("2026-12-01T05:44:00Z", [
        ["LIVE Today", nov30, "Combine for 125 Points"],
        ["UPCOMING Tue, Dec 1", dec1, "Combine for 35 Assists + 6 Steals"],
      ])
      expect(out.today).toBe("2026-11-30")
      expect(out.nights.map(n => [n.date, n.objective])).toEqual([
        ["2026-11-30", "Combine for 125 Points"],
        ["2026-12-01", "Combine for 35 Assists + 6 Steals"],
      ])
      expect(out.next_night).toMatchObject({ date: "2026-12-01" })
    })

    it("dates a finished 'Today' the night before in the ET morning even when no slate falls on the clock date", async () => {
      // Dec 9 has no Classic night: after midnight ET Dec 8's slate is still "Today", Dec 10 is next.
      const out = await sync("2026-12-09T07:00:00Z", [
        ["LOST Today", nov30, "Combine for 22 Assists"],
        ["UPCOMING Thu, Dec 10", dec10, "Combine for 50 Rebounds + 18 Assists"],
      ])
      expect(out.today).toBe("2026-12-08")
      expect(out.nights.map(n => n.date)).toEqual(["2026-12-08", "2026-12-10"])
    })

    it("keeps the clock date for 'Today' in the evening ET, live or not", async () => {
      // 10 PM ET Nov 30 (already Dec 1 in UTC): the slate is live and really is Nov 30.
      const out = await sync("2026-12-01T03:00:00Z", [
        ["LIVE Today", nov30, "Combine for 125 Points"],
        ["UPCOMING Tue, Dec 1", dec1, "Combine for 35 Assists + 6 Steals"],
      ])
      expect(out.today).toBe("2026-11-30")
      // ...and an UPCOMING "Today" early in the ET morning is the new day, not yesterday.
      const am = await sync("2026-12-01T13:00:00Z", [
        ["UPCOMING Today", dec1, "Combine for 35 Assists + 6 Steals"],
        ["UPCOMING Thu, Dec 10", dec10, "Combine for 50 Rebounds + 18 Assists"],
      ])
      expect(am.today).toBe("2026-12-01")
    })
  })
})

// 2026-12-13 9:47 PM PT, live: once a run's last slate goes final Top Shot marks the run status 3 and
// shows "No live NBA Classic run right now. Latest results from CLASSIC - RUN 4 - …" above the run's
// own chips. The reader took only a status-2 run, returned no_contest_id, and the LAST night of every
// run (Classic and Pro Dec 13, both won) never reached RPC.
describe("an ENDED run's last night", () => {
  const endsAt = 1797224340 // 2026-12-13 23:59 ET, from the live atlas.v1.Run
  const run = (id: string, name: string, status: number, mode: number) =>
    String.raw`{\"$typeName\":\"atlas.v1.Run\",\"id\":\"${id}\",\"product\":2,\"league\":\"nba\",\"name\":\"${name}\",\"status\":${status},\"leaderboardId\":\"run:${id}\",\"mode\":${mode},\"startsAt\":{\"$typeName\":\"google.protobuf.Timestamp\",\"seconds\":\"$n1796040000\",\"nanos\":0},\"endsAt\":{\"$typeName\":\"google.protobuf.Timestamp\",\"seconds\":\"$n${endsAt}\",\"nanos\":0}}`
  const embed = `<script>self.__next_f.push([1,"${[
    run("run-nba-pro-2026-11-30", "PRO - RUN 4 - NBA 2026-27 SEASON", 3, 2),
    run("run-nba-classic-2026-11-30", "CLASSIC - RUN 4 - NBA 2026-27 SEASON", 3, 1),
    run("run-nba-classic-2026-11-16", "CLASSIC - RUN 3 - NBA 2026-27 SEASON", 3, 1),
  ].join(",")}"])</script>`
  async function sync(now: string, mode: "classic" | "pro", offseason: string | null) {
    Object.defineProperty(HTMLElement.prototype, "innerText", {
      configurable: true,
      get() { return (this as HTMLElement).textContent ?? "" },
    })
    history.replaceState(null, "", `?league=nba&mode=${mode}`)
    document.head.innerHTML = embed
    const chips: Array<[string, string, string]> = [
      ["LOST Sat, Dec 12", "548b9878-a924-4d66-b36f-4677e1a62d9d", "Combine for 42 Field Goals Made + 75 Field Goals Attempted"],
      ["WON Today", "38b7c5fb-5bd5-45cc-b908-40a1450542a3", "Combine for 120 Points"],
    ]
    document.body.innerHTML = `<main>${offseason ? `<p data-testid="fastbreak-offseason"><span>${offseason.split(".")[0]}</span>.${offseason.slice(offseason.indexOf(".") + 1)}</p>` : ""}${chips.map(([l, id]) => `<button role="tab" data-testid="fastbreak-day-contest-${id}">${l}</button>`).join("")}<div id="obj"></div></main>`
    for (const b of document.querySelectorAll("main button")) b.addEventListener("click", () => {
      const id = b.getAttribute("data-testid")!.replace("fastbreak-day-", "")
      history.replaceState(null, "", `?league=nba&mode=${mode}&contest=${id}`)
      document.getElementById("obj")!.textContent = chips.find(c => "contest-" + c[1] === id)![2]
    })
    vi.useFakeTimers({ now: new Date(now) })
    const p: Promise<string> = new Function(`return ${TOPSHOT_READER_SOURCE}`)()
    await vi.runAllTimersAsync()
    const out = JSON.parse(await p)
    vi.useRealTimers()
    document.head.innerHTML = ""
    return out
  }
  const classicNote = "No live NBA Classic run right now. Latest results from CLASSIC - RUN 4 - NBA 2026-27 SEASON."

  it("reads the run the offseason line names, dated by its chips (12:47 AM ET)", async () => {
    const out = await sync("2026-12-14T05:47:00Z", "classic", classicNote)
    expect(out.contest_id).toBe("contest-run-nba-classic-2026-11-30")
    expect(out.today).toBe("2026-12-13")
    expect(out.nights.map((n: { date: string; status: string }) => [n.date, n.status])).toEqual([["2026-12-12", "lost"], ["2026-12-13", "won"]])
  })

  it("never dates an ended run's 'Today' after the run's end, even past noon ET", async () => {
    const out = await sync("2026-12-14T20:00:00Z", "classic", classicNote)
    expect(out.today).toBe("2026-12-13")
    expect(out.nights.some((n: { date: string }) => n.date === "2026-12-14")).toBe(false)
  })

  it("takes the Pro run on the Pro page, never the Classic one", async () => {
    const out = await sync("2026-12-14T05:47:00Z", "pro", "No live NBA Pro run right now. Latest results from PRO - RUN 4 - NBA 2026-27 SEASON.")
    expect(out.contest_id).toBe("contest-run-nba-pro-2026-11-30")
  })

  it("without the offseason line an ended run is still not taken as live", async () => {
    const out = await sync("2026-12-14T05:47:00Z", "classic", null)
    expect(out).toEqual({ error: "no_contest_id" })
  })
})
