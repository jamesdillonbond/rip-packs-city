// @vitest-environment jsdom
// UFC fighter page "UFC Fights" (2026-12-11): lib parse + helpers and the section's four states.
// A failed or malformed read says it couldn't load — never an empty record; an unmatched or ambiguous fighter
// renders NOTHING (never "0–0"); a matched fighter renders the record, the next bout and the last fights.
import { afterEach, describe, expect, it } from "vitest"
import { readFileSync } from "fs"
import { render, cleanup } from "@testing-library/react"
import { parseUfcFighterFights, ufcRecordLine, ufcFinishLine, ufcFightDate, ufcNextFightDate } from "@/lib/ufc-fighter-fights"
import UfcFighterFights from "@/components/ufc/UfcFighterFights"

afterEach(cleanup)

const fight = (o: Record<string, unknown> = {}) => ({
  event_name: "UFC 326: Holloway vs. Oliveira 2", event_date: "2026-03-07", opponent_name: "Max Holloway",
  weight_class: "Lightweight", result: "W", end_period: 5, end_clock: "5:00", ...o,
})
const raw = (o: Record<string, unknown> = {}) => ({
  status: "ok", athlete_name: "Charles Oliveira", fights: 37, wins: 25, losses: 11,
  next: { event_name: "UFC 335: Oliveira vs. Lopes", event_at: "2026-12-12T22:00:00+00:00", opponent_name: "Diego Lopes", weight_class: "Lightweight", rounds: 5 },
  recent: [fight(), fight({ event_name: "UFC 317: Topuria vs. Oliveira", event_date: "2025-06-28", opponent_name: "Ilia Topuria", result: "L", end_period: 1, end_clock: "2:27" })],
  ...o,
})

describe("parseUfcFighterFights", () => {
  it("parses a matched fighter", () => {
    const p = parseUfcFighterFights(raw())
    expect(p.ok && p.status === "ok" && p.data.wins).toBe(25)
    expect(p.ok && p.status === "ok" && p.data.next?.opponentName).toBe("Diego Lopes")
    expect(p.ok && p.status === "ok" && p.data.recent.map((f) => f.result)).toEqual(["W", "L"])
  })
  it("null (not a UFC fighter) is a successful read with nothing to show", () => {
    expect(parseUfcFighterFights(null)).toEqual({ ok: true, status: "none" })
  })
  it("keeps unmatched and ambiguous apart from a failure", () => {
    expect(parseUfcFighterFights({ status: "unmatched" })).toEqual({ ok: true, status: "unmatched" })
    expect(parseUfcFighterFights({ status: "ambiguous" })).toEqual({ ok: true, status: "ambiguous" })
  })
  it("treats a malformed payload as a failed read, never as zero fights", () => {
    expect(parseUfcFighterFights({ status: "ok" }).ok).toBe(false)
    expect(parseUfcFighterFights(raw({ recent: "x" })).ok).toBe(false)
    expect(parseUfcFighterFights(raw({ wins: 30, losses: 10 })).ok).toBe(false) // more results than fights
    expect(parseUfcFighterFights(raw({ recent: [fight({ result: "win" })] })).ok).toBe(false)
    expect(parseUfcFighterFights(raw({ next: { event_name: "UFC 335" } })).ok).toBe(false)
    expect(parseUfcFighterFights([raw()]).ok).toBe(false)
    expect(parseUfcFighterFights({ status: "weird" }).ok).toBe(false)
  })
})

describe("helpers", () => {
  it("record line shows a third number only for draws / no contests", () => {
    expect(ufcRecordLine({ fights: 37, wins: 25, losses: 11 })).toBe("25–11–1")
    expect(ufcRecordLine({ fights: 36, wins: 25, losses: 11 })).toBe("25–11")
  })
  it("finish line", () => {
    expect(ufcFinishLine({ endPeriod: 1, endClock: "2:27" })).toBe("R1 2:27")
    expect(ufcFinishLine({ endPeriod: 3, endClock: null })).toBe("R3")
    expect(ufcFinishLine({ endPeriod: null, endClock: "2:27" })).toBeNull()
  })
  it("dates are card dates, independent of the server's zone", () => {
    expect(ufcFightDate("2026-03-07")).toBe("Mar 7, 2026")
    // a 00:00Z start is the night before in US Eastern, as ESPN shows the card
    expect(ufcNextFightDate("2026-12-13T00:00:00Z")).toBe("Dec 12, 2026")
  })
})

describe("UfcFighterFights", () => {
  it("failed read → couldn't load, and no record", () => {
    const { container } = render(<UfcFighterFights parsed={{ ok: false }} fighterName="Charles Oliveira" />)
    expect(container.textContent).toContain("UFC Fights")
    expect(container.querySelector("[data-testid=ufc-fights-record]")).toBeNull()
    expect(container.textContent).not.toMatch(/0–0/)
  })
  it("unmatched / ambiguous / none render nothing at all", () => {
    for (const status of ["unmatched", "ambiguous", "none"] as const) {
      const { container } = render(<UfcFighterFights parsed={{ ok: true, status }} fighterName="Bruno Silva" />)
      expect(container.innerHTML).toBe("")
      cleanup()
    }
  })
  it("matched with no fights and no next bout renders nothing (never 0–0)", () => {
    const p = parseUfcFighterFights(raw({ fights: 0, wins: 0, losses: 0, next: null, recent: [] }))
    const { container } = render(<UfcFighterFights parsed={p} fighterName="New Fighter" />)
    expect(container.innerHTML).toBe("")
  })
  it("renders record, next bout and last fights", () => {
    const { getByTestId } = render(<UfcFighterFights parsed={parseUfcFighterFights(raw())} fighterName="Charles Oliveira" />)
    expect(getByTestId("ufc-fights-record").textContent).toContain("25–11–1")
    expect(getByTestId("ufc-fights-next").textContent).toContain("Diego Lopes")
    expect(getByTestId("ufc-fights-next").textContent).toContain("Dec 12, 2026")
    const rows = getByTestId("ufc-fights-recent").querySelectorAll("li")
    expect(rows).toHaveLength(2)
    expect(rows[1].textContent).toContain("Ilia Topuria")
    expect(rows[1].textContent).toContain("R1 2:27")
    expect(getByTestId("ufc-fights-source").textContent).toBe("ESPN")
  })
  it("says when ESPN lists the fighter under another name", () => {
    const { getByTestId } = render(<UfcFighterFights parsed={parseUfcFighterFights(raw({ athlete_name: "Mauricio Rua" }))} fighterName="Shogun Rua" />)
    expect(getByTestId("ufc-fights-source").textContent).toContain("listed as Mauricio Rua")
  })
  it("a next bout alone still renders (a debut)", () => {
    const p = parseUfcFighterFights(raw({ fights: 0, wins: 0, losses: 0, recent: [] }))
    const { container, getByTestId } = render(<UfcFighterFights parsed={p} fighterName="Debut Fighter" />)
    expect(getByTestId("ufc-fights-next")).toBeTruthy()
    expect(container.querySelector("[data-testid=ufc-fights-record]")).toBeNull()
  })
})

describe("fighter page wiring", () => {
  const src = readFileSync("app/(collections)/[collection]/player/[slug]/page.tsx", "utf8")
  it("reads get_ufc_fighter_fights only for UFC and passes a failed read as a failure", () => {
    expect(src).toMatch(/collectionSlug !== "ufc_strike"\) return null/)
    expect(src).toMatch(/"get_ufc_fighter_fights"/)
    expect(src).toMatch(/ok \? parseUfcFighterFights\(row\) : \(\{ ok: false \} as const\)/)
  })
})

describe("v2: Moments from his fights (20261212034722)", () => {
  const mf = (o: Record<string, unknown> = {}) => ({
    event_name: "UFC 289: Nunes vs. Aldana", event_date: "2023-06-10", opponent_name: "Beneil Dariush", result: "W",
    moment_edition_key: "CHARLES-OLIVEIRA-UFC-289-KO-TKO-338", moment_set_name: "UFC 289 KO TKO", moments: 1, ...o,
  })
  it("a v1 payload (no moment_fights) parses with none", () => {
    const p = parseUfcFighterFights(raw())
    expect(p.ok && p.status === "ok" && p.data.momentFights).toEqual([])
  })
  it("a malformed moment fight is a failed read", () => {
    expect(parseUfcFighterFights(raw({ moment_fights: [mf({ moment_edition_key: null })] })).ok).toBe(false)
    expect(parseUfcFighterFights(raw({ moment_fights: "x" })).ok).toBe(false)
  })
  it("lists fights with a Moment, linked to the edition, and links a recent fight to its Moment", () => {
    const p = parseUfcFighterFights(raw({
      moment_fights: [mf(), mf({ event_date: "2021-12-11", opponent_name: "Dustin Poirier", moment_edition_key: "K2", moments: 2 })],
      recent: [fight({ moment_edition_key: "CHARLES-OLIVEIRA-UFC-326-X", moment_set_name: "UFC 326" }), fight({ opponent_name: "Ilia Topuria", result: "L" })],
    }))
    const { getByTestId, getAllByTestId } = render(<UfcFighterFights parsed={p} fighterName="Charles Oliveira" />)
    const box = getByTestId("ufc-fights-moment-fights")
    expect(box.textContent).toContain("Fights with a UFC Strike Moment · 2 of 37")
    expect(box.textContent).toContain("2 Moments")
    expect(box.querySelector("a")?.getAttribute("href")).toBe("/ufc/edition/CHARLES-OLIVEIRA-UFC-289-KO-TKO-338")
    const links = getAllByTestId("ufc-fights-moment-link")
    expect(links).toHaveLength(1) // only the recent fight that has a Moment
    expect(links[0].getAttribute("href")).toBe("/ufc/edition/CHARLES-OLIVEIRA-UFC-326-X")
  })
  it("no Moment fights → no Moment block", () => {
    const { container } = render(<UfcFighterFights parsed={parseUfcFighterFights(raw())} fighterName="Charles Oliveira" />)
    expect(container.querySelector("[data-testid=ufc-fights-moment-fights]")).toBeNull()
  })
})

