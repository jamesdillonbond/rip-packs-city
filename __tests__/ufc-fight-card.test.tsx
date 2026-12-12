// @vitest-environment jsdom
// UFC Strike Fight Card (2026-12-11): lib parse + helpers, GET /api/ufc/fight-card, the overview panel.
// Three states end to end: a card renders; no card (a quiet week) renders NOTHING; a failed or malformed read
// says it couldn't load — never "no fights", never an empty card.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { readFileSync } from "fs"
import { render, cleanup, waitFor, fireEvent } from "@testing-library/react"

const db = { data: null as unknown, error: null as unknown }
vi.mock("@/lib/supabase", () => ({
  supabaseAdmin: { rpc: () => Promise.resolve(db.error ? { data: null, error: db.error } : { data: db.data, error: null }) },
}))

const { parseUfcFightCard, boutWinner, fightersWithMoments, fightCardWhen } = await import("@/lib/ufc-fight-card")
const { GET } = await import("@/app/api/ufc/fight-card/route")
const { default: UfcFightCardPanel, fighterLine, FIRST_BOUTS } = await import("@/components/ufc/UfcFightCard")

const side = (o: Record<string, unknown> = {}) => ({
  name: "Charles Oliveira", winner: false, rpc_name: "Charles Oliveira", editions: 5, editions_listed: 3,
  min_ask_usd: 0.34, cheapest_edition_key: "CHARLES-OLIVEIRA-X", cheapest_set_name: "UFC 289 KO TKO",
  top_fmv_usd: 26.31, top_fmv_edition_key: "CHARLES-OLIVEIRA-Y", top_fmv_set_name: "UFC 289 KO TKO", ...o,
})
const none = (name: string) => side({ name, rpc_name: null, editions: 0, editions_listed: 0, min_ask_usd: null, cheapest_edition_key: null, cheapest_set_name: null, top_fmv_usd: null, top_fmv_edition_key: null, top_fmv_set_name: null })
const bout = (id: string, a = side(), b = none("Diego Lopes"), o: Record<string, unknown> = {}) => ({
  competition_id: id, rounds: 5, weight_class: "Lightweight", completed: false, end_period: 0, end_clock: "-", fighters: [a, b], ...o,
})
const rawCard = (bouts: unknown[] = [bout("1")]) => ({
  event_id: "600061401", event_name: "UFC 335: Oliveira vs. Lopes", event_at: "2026-12-12T22:00:00+00:00", card_read_at: "2026-12-11T09:16:00+00:00", bouts,
})

afterEach(cleanup)
beforeEach(() => { db.data = null; db.error = null })

describe("parseUfcFightCard", () => {
  it("null is a successful read of no card; a card parses with numbers as numbers", () => {
    expect(parseUfcFightCard(null)).toEqual({ ok: true, card: null })
    const p = parseUfcFightCard(rawCard())
    expect(p.ok).toBe(true)
    if (!p.ok || !p.card) throw new Error("no card")
    expect(p.card.bouts[0].fighters[0].minAskUsd).toBe(0.34)
    expect(p.card.bouts[0].fighters[1].editions).toBe(0)
    expect(fightersWithMoments(p.card)).toBe(1)
  })
  it("a malformed card is a FAILED read, never an empty card", () => {
    expect(parseUfcFightCard({ event_id: "x" }).ok).toBe(false)
    expect(parseUfcFightCard("nope").ok).toBe(false)
    expect(parseUfcFightCard(rawCard([{ ...bout("1"), fighters: [side()] }])).ok).toBe(false)
    expect(parseUfcFightCard(rawCard([bout("1", side({ editions: null }))])).ok).toBe(false)
  })
  it("a winner exists only on a finished bout with exactly one side marked", () => {
    const p = parseUfcFightCard(rawCard([bout("1", side({ winner: true }), none("Diego Lopes"))]))
    if (!p.ok || !p.card) throw new Error("no card")
    expect(boutWinner(p.card.bouts[0])).toBeNull()
    const q = parseUfcFightCard(rawCard([bout("1", side({ winner: true }), none("Diego Lopes"), { completed: true })]))
    if (!q.ok || !q.card) throw new Error("no card")
    expect(boutWinner(q.card.bouts[0])?.name).toBe("Charles Oliveira")
  })
  it("the card time is shown in the zone given, with its abbreviation", () => {
    expect(fightCardWhen("2026-12-12T22:00:00+00:00", "America/Los_Angeles")).toBe("Sat, Dec 12 · 2:00 PM PST")
    expect(fightCardWhen("garbage")).toBeNull()
  })
})

describe("fighterLine", () => {
  it("names what a collector can do: an ask, no ask, or no Moments — never a $0", () => {
    const p = parseUfcFightCard(rawCard([bout("1", side(), side({ name: "X", min_ask_usd: null, editions: 1 }))]))
    if (!p.ok || !p.card) throw new Error("no card")
    expect(fighterLine(p.card.bouts[0].fighters[0])).toBe("5 editions · from $0.34 on Aptos")
    expect(fighterLine(p.card.bouts[0].fighters[1])).toBe("1 edition · none listed on Aptos")
    const n = parseUfcFightCard(rawCard([bout("1", none("A"), none("B"))]))
    if (!n.ok || !n.card) throw new Error("no card")
    expect(fighterLine(n.card.bouts[0].fighters[0])).toBe("No UFC Strike Moments")
  })
})

describe("GET /api/ufc/fight-card", () => {
  it("a card → 200 with the card", async () => {
    db.data = rawCard()
    const r = await GET()
    expect(r.status).toBe(200)
    const body = await r.json()
    expect(body.card.event_name).toBe("UFC 335: Oliveira vs. Lopes")
    // the contract the panel relies on: what the route sends, the panel's parser reads as a card
    const back = parseUfcFightCard(body.card)
    expect(back.ok && back.card?.bouts.length).toBe(1)
  })
  it("no card → 200 { card: null }", async () => {
    db.data = null
    const r = await GET()
    expect(r.status).toBe(200)
    expect((await r.json()).card).toBeNull()
  })
  it("a failed or malformed read → 5xx, never { card: null }", async () => {
    db.error = { message: "boom" }
    expect((await GET()).status).toBeGreaterThanOrEqual(500)
    db.error = null
    db.data = { event_id: "x" }
    const r = await GET()
    expect(r.status).toBeGreaterThanOrEqual(500)
    expect(JSON.stringify(await r.json())).not.toContain('"card":null')
  })
  it("is listed in proxy.ts's anonymous reads (/ufc/overview is anon-public)", () => {
    const comp = readFileSync("components/ufc/UfcFightCard.tsx", "utf8")
    const paths = [...comp.matchAll(/fetch\(\s*"(\/api\/ufc\/[^"?]+)/g)].map((m) => m[1])
    expect(paths).toEqual(["/api/ufc/fight-card"])
    expect(readFileSync("proxy.ts", "utf8")).toContain('"/api/ufc/fight-card"')
  })
})

describe("UfcFightCardPanel", () => {
  const stubFetch = (res: { ok: boolean; status?: number; body?: unknown }) =>
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: res.ok, status: res.status ?? 200, json: async () => res.body }))

  it("renders the card: fighters with Moments link to their page, the ask links to the cheapest edition", async () => {
        stubFetch({ ok: true, body: { card: rawCard(), served_at: "2026-12-11T15:16:00+00:00" } })
    const { findByTestId, container } = render(<UfcFightCardPanel accent="#f00" />)
    const el = await findByTestId("ufc-fight-card")
    expect(el.textContent).toContain("UFC 335: Oliveira vs. Lopes")
    expect(el.textContent).toContain("1 of 2 fighters on this card have UFC Strike Moments")
    expect(el.textContent).toContain("No UFC Strike Moments")
    expect(el.textContent).toContain("Card and results from ESPN, read 6h ago")
    const hrefs = Array.from(container.querySelectorAll("a")).map((a) => a.getAttribute("href"))
    expect(hrefs).toEqual(["/ufc/player/charles-oliveira", "/ufc/edition/CHARLES-OLIVEIRA-X", "/ufc/sniper?card=1"])
  })

  it("a quiet week (card: null) renders nothing at all", async () => {
    const f = vi.fn().mockResolvedValue({ ok: true, status: 200, json: async () => ({ card: null }) })
    vi.stubGlobal("fetch", f)
    const { container } = render(<UfcFightCardPanel accent="#f00" />)
    await waitFor(() => expect(f).toHaveBeenCalled())
    await new Promise((r) => setTimeout(r, 0))
    expect(container.textContent).toBe("")
  })

  it("a failed read says it couldn't load — not an empty card", async () => {
    stubFetch({ ok: false, status: 503, body: { error: "x" } })
    const { findByTestId, queryByTestId } = render(<UfcFightCardPanel accent="#f00" />)
    expect((await findByTestId("ufc-fight-card-unavailable")).textContent).toContain("Couldn’t load")
    expect(queryByTestId("ufc-fight-card")).toBeNull()
  })

  it(`folds bouts past ${FIRST_BOUTS} behind one button`, async () => {
    const bouts = Array.from({ length: FIRST_BOUTS + 3 }, (_, i) => bout(String(i), none(`A${i}`), none(`B${i}`), { rounds: 3 }))
        stubFetch({ ok: true, body: { card: rawCard(bouts), served_at: "2026-12-11T15:16:00+00:00" } })
    const { findAllByTestId, getByRole } = render(<UfcFightCardPanel accent="#f00" />)
    expect((await findAllByTestId("ufc-fight-card-bout")).length).toBe(FIRST_BOUTS)
    fireEvent.click(getByRole("button", { name: `Show all ${FIRST_BOUTS + 3} bouts` }))
    expect((await findAllByTestId("ufc-fight-card-bout")).length).toBe(FIRST_BOUTS + 3)
  })

  it("a finished bout shows its winner", async () => {
        stubFetch({ ok: true, body: { card: rawCard([bout("1", side({ winner: true }), none("Diego Lopes"), { completed: true, end_period: 2, end_clock: "3:12" })]), served_at: "2026-12-11T15:16:00+00:00" } })
    const { findByTestId } = render(<UfcFightCardPanel accent="#f00" />)
    const el = await findByTestId("ufc-fight-card")
    expect(el.textContent).toContain("Fight Card · Results")
    expect(el.textContent).toContain("Won by Charles Oliveira · R2 3:12")
    expect(el.querySelectorAll('[data-testid="ufc-fight-card-win"]').length).toBe(1)
  })
})

describe("ufcNameKey / cardFighterKeys (sniper 'on this card' filter, 2026-12-11)", () => {
  it("matches public.ufc_name_key on the live catalogue's awkward spellings", async () => {
    const { ufcNameKey } = await import("@/lib/ufc-fight-card")
    expect(ufcNameKey("Sean O'Malley")).toBe("sean omalley")
    expect(ufcNameKey("Da'Mon Blackshear")).toBe("damon blackshear")
    expect(ufcNameKey("Benoit Saint-Denis")).toBe("benoit saint denis")
    expect(ufcNameKey("Khalil Rountree Jr.")).toBe("khalil rountree jr")
    expect(ufcNameKey("José Aldo")).toBe("jose aldo")
    expect(ufcNameKey("Roque Conceição")).toBe("roque conceicao")
  })
  it("keys only fighters with UFC Strike editions, by their catalogue name", async () => {
    const { cardFighterKeys, fightCardShortName } = await import("@/lib/ufc-fight-card")
    const p = parseUfcFightCard(rawCard())
    if (!p.ok || !p.card) throw new Error("no card")
    expect([...cardFighterKeys(p.card)]).toEqual(["charles oliveira"])
    expect(fightCardShortName("UFC 335: Oliveira vs. Lopes")).toBe("UFC 335")
    expect(fightCardShortName("Noche UFC")).toBe("Noche UFC")
  })
  it("the sniper filter keeps only the card's fighters, and no option is a no-op", async () => {
    const { filterSniperDeals } = await import("@/lib/sniper/helpers")
    const row = (playerName: string) => ({ playerName, setName: "", teamName: "", discount: 0, source: "ufc_aptos" }) as never
    const rows = [row("Charles Oliveira"), row("Conor McGregor")]
    expect(filterSniperDeals(rows, { fighterKeys: new Set(["charles oliveira"]) }).length).toBe(1)
    expect(filterSniperDeals(rows, {}).length).toBe(2)
  })
})

describe("UFC sniper 'on this card' chip (2026-12-11)", () => {
  const stub = (res: { ok: boolean; status?: number; body?: unknown }) =>
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: res.ok, status: res.status ?? 200, json: async () => res.body }))
  const Harness = ({ enabled = true, initialOn = false }: { enabled?: boolean; initialOn?: boolean }) => {
    const f = useUfcCardFilter(enabled, initialOn)
    return (<div><UfcCardFilterChip f={f} accent="#f00" /><span data-testid="keys">{f.fighterKeys ? [...f.fighterKeys].join(",") : "none"}</span></div>)
  }
  let useUfcCardFilter: typeof import("@/components/ufc/UfcCardFilterChip").useUfcCardFilter
  let UfcCardFilterChip: typeof import("@/components/ufc/UfcCardFilterChip").default
  beforeEach(async () => { ({ useUfcCardFilter, default: UfcCardFilterChip } = await import("@/components/ufc/UfcCardFilterChip")) })

  it("offers the card and filters to its fighters only when switched on", async () => {
    stub({ ok: true, body: { card: rawCard() } })
    const { findByTestId, getByTestId } = render(<Harness />)
    const chip = await findByTestId("ufc-card-chip")
    expect(chip.textContent).toBe("On the UFC 335 card · 1 fighter")
    expect(getByTestId("keys").textContent).toBe("none")
    fireEvent.click(chip)
    expect(getByTestId("keys").textContent).toBe("charles oliveira")
    expect(chip.getAttribute("aria-pressed")).toBe("true")
  })
  it("a ?card=1 link whose card read fails says every ask is shown — never a silently unfiltered 'filtered' board", async () => {
    stub({ ok: false, status: 503, body: {} })
    const { findByTestId, getByTestId, queryByTestId } = render(<Harness initialOn />)
    expect((await findByTestId("ufc-card-chip-failed")).textContent).toContain("every ask is shown")
    expect(queryByTestId("ufc-card-chip")).toBeNull()
    expect(getByTestId("keys").textContent).toBe("none")
  })
  it("no card this week, or another collection: no chip, no filter, no fetch", async () => {
    stub({ ok: true, body: { card: null } })
    const a = render(<Harness initialOn />)
    await waitFor(() => expect(a.queryByTestId("ufc-card-chip-loading")).toBeNull())
    expect(a.queryByTestId("ufc-card-chip")).toBeNull()
    expect(a.getByTestId("keys").textContent).toBe("none")
    a.unmount()
    const f = vi.fn(); vi.stubGlobal("fetch", f)
    const b = render(<Harness enabled={false} initialOn />)
    expect(b.getByTestId("keys").textContent).toBe("none")
    expect(f).not.toHaveBeenCalled()
  })
  it("the overview card links to the filtered sniper before the fight, not after", async () => {
    stub({ ok: true, body: { card: rawCard(), served_at: "2026-12-11T15:16:00+00:00" } })
    const before = render(<UfcFightCardPanel accent="#f00" />)
    expect((await before.findByTestId("ufc-fight-card-sniper-link")).getAttribute("href")).toBe("/ufc/sniper?card=1")
    before.unmount()
    stub({ ok: true, body: { card: rawCard([bout("1", side({ winner: true }), none("Diego Lopes"), { completed: true })]), served_at: "2026-12-13T15:16:00+00:00" } })
    const after = render(<UfcFightCardPanel accent="#f00" />)
    await after.findByTestId("ufc-fight-card")
    expect(after.queryByTestId("ufc-fight-card-sniper-link")).toBeNull()
  })
})
