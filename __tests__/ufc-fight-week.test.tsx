// @vitest-environment jsdom
// UFC fight week (2026-12-11): the Fight Card's per-fighter record line (get_ufc_fight_card v2) and the edition
// page's "Fights … at UFC 335 vs …" note. A record we cannot read is NOT shown (never 0–0); a fighter not on the
// card gets no note; a failed card read renders nothing on the edition page (decorative).
import { afterEach, describe, expect, it, vi } from "vitest"
import { readFileSync } from "fs"
import { render, cleanup, waitFor } from "@testing-library/react"
import { fighterRecordLine, parseUfcFightCard } from "@/lib/ufc-fight-card"
import UfcFightWeekNote, { ufcFightWeekLine } from "@/components/ufc/UfcFightWeekNote"

afterEach(() => { cleanup(); vi.unstubAllGlobals() })

const side = (o: Record<string, unknown> = {}) => ({
  name: "Charles Oliveira", winner: false, rpc_name: "Charles Oliveira", editions: 5, editions_listed: 3, min_ask_usd: 0.34,
  cheapest_edition_key: "X", cheapest_set_name: "S", top_fmv_usd: 1, top_fmv_edition_key: "Y", top_fmv_set_name: "S",
  ufc_fights: 37, ufc_wins: 25, ufc_losses: 11, ...o,
})
const opp = side({ name: "Diego Lopes", rpc_name: null, editions: 0, editions_listed: 0, min_ask_usd: null, cheapest_edition_key: null, cheapest_set_name: null, top_fmv_usd: null, top_fmv_edition_key: null, top_fmv_set_name: null, ufc_fights: 10, ufc_wins: 7, ufc_losses: 3 })
const raw = (completed = false, a = side(), b = opp) => ({
  event_id: "1", event_name: "UFC 335: Oliveira vs. Lopes", event_at: "2026-12-12T22:00:00+00:00", card_read_at: "2026-12-11T09:16:00+00:00",
  bouts: [{ competition_id: "1", rounds: 5, weight_class: "Lightweight", completed, end_period: 0, end_clock: "-", fighters: [a, b] }],
})
const card = (r: unknown) => { const p = parseUfcFightCard(r); if (!p.ok || !p.card) throw new Error("parse"); return p.card }

describe("fighterRecordLine", () => {
  it("formats a record, a draw / NC count and a debut", () => {
    expect(fighterRecordLine({ ufcFights: 37, ufcWins: 25, ufcLosses: 11 })).toBe("UFC 25–11–1")
    expect(fighterRecordLine({ ufcFights: 10, ufcWins: 7, ufcLosses: 3 })).toBe("UFC 7–3")
    expect(fighterRecordLine({ ufcFights: 0, ufcWins: 0, ufcLosses: 0 })).toBe("UFC debut")
  })
  it("shows nothing for a missing or impossible record (never 0–0)", () => {
    expect(fighterRecordLine({ ufcFights: null, ufcWins: null, ufcLosses: null })).toBeNull()
    expect(fighterRecordLine({ ufcFights: 3, ufcWins: 3, ufcLosses: 2 })).toBeNull()
  })
  it("a v1 payload without the fields parses with a null record", () => {
    const { ufc_fights, ufc_wins, ufc_losses, ...v1 } = side()
    void ufc_fights; void ufc_wins; void ufc_losses
    const f = card(raw(false, v1 as never)).bouts[0].fighters.find((x) => x.name === "Charles Oliveira")!
    expect(fighterRecordLine(f)).toBeNull()
  })
})

describe("ufcFightWeekLine", () => {
  it("before the fight: date, event and opponent", () => {
    expect(ufcFightWeekLine(card(raw()), "Charles Oliveira")).toEqual({ text: "Fights Dec 12, 2026 at UFC 335 vs Diego Lopes", tone: "next" })
  })
  it("after: won / lost / no winner", () => {
    expect(ufcFightWeekLine(card(raw(true, side({ winner: true }))), "Charles Oliveira")?.tone).toBe("won")
    expect(ufcFightWeekLine(card(raw(true, side(), { ...opp, winner: true })), "Charles Oliveira")?.text).toBe("Lost at UFC 335 vs Diego Lopes")
    expect(ufcFightWeekLine(card(raw(true)), "Charles Oliveira")?.tone).toBe("done")
  })
  it("matches on the RPC name key, and only fighters the card joined to editions", () => {
    expect(ufcFightWeekLine(card(raw()), "charles  oliveira")).not.toBeNull()
    expect(ufcFightWeekLine(card(raw()), "Diego Lopes")).toBeNull() // no UFC Strike editions joined
    expect(ufcFightWeekLine(card(raw()), "Max Holloway")).toBeNull()
    expect(ufcFightWeekLine(null, "Charles Oliveira")).toBeNull()
  })
})

describe("UfcFightWeekNote", () => {
  it("renders the line, linked to the fighter page", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, json: async () => ({ card: raw() }) })))
    const { findByTestId, container } = render(<UfcFightWeekNote fighterName="Charles Oliveira" fighterHref="/ufc/player/charles-oliveira" />)
    expect((await findByTestId("ufc-fight-week-note")).textContent).toContain("vs Diego Lopes")
    expect(container.querySelector("a")?.getAttribute("href")).toBe("/ufc/player/charles-oliveira")
  })
  it("a failed card read renders nothing", async () => {
    const f = vi.fn(async () => ({ ok: false, json: async () => ({}) }))
    vi.stubGlobal("fetch", f)
    const { container } = render(<UfcFightWeekNote fighterName="Charles Oliveira" fighterHref={null} />)
    await waitFor(() => expect(f).toHaveBeenCalled())
    expect(container.innerHTML).toBe("")
  })
  it("the edition page renders it for UFC only", () => {
    const src = readFileSync("app/(collections)/[collection]/edition/[slug]/page.tsx", "utf8")
    expect(src).toMatch(/\{isUfc && \(detail\.player_page_name \|\| detail\.player_name\) && \(\s*<UfcFightWeekNote/)
  })
})
