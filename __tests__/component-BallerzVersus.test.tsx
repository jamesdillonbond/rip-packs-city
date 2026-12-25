// Two Ballerz head to head (2026-12-24, components/item-collection/BallerzVersus.tsx).
import { beforeEach, describe, expect, it, vi } from "vitest"
import { renderToStaticMarkup } from "react-dom/server"

const m = vi.hoisted(() => ({ byNumber: vi.fn(), byTemplate: vi.fn(), sneakerNumber: vi.fn(), sneakerTemplate: vi.fn(), summary: vi.fn(), board: vi.fn(), nftTemplates: vi.fn(), sneakerNft: vi.fn() }))
vi.mock("next/cache", () => ({ unstable_cache: (fn: unknown) => fn }))
vi.mock("@/lib/supabase", () => ({ supabaseAdmin: {} }))
vi.mock("@/lib/flow-items/read", async (o) => ({ ...(await o<typeof import("@/lib/flow-items/read")>()), readBallerz: (q: unknown) => m.byNumber(q), readBallerzByTemplate: (ids: number[]) => m.byTemplate(ids), readBallerTemplatesForNfts: (ids: number[]) => m.nftTemplates(ids) }))
vi.mock("@/lib/flow-items/sneakerz-read", async (o) => ({ ...(await o<typeof import("@/lib/flow-items/sneakerz-read")>()), readSneakerz: (q: unknown) => m.sneakerNumber(q), readSneakerProfile: (id: number) => m.sneakerTemplate(id), readSneakerTemplateForNft: (id: number) => m.sneakerNft(id) }))
vi.mock("@/lib/flow-items/streetball", async (o) => ({ ...(await o<typeof import("@/lib/flow-items/streetball")>()), readStreetballSummary: () => m.summary() }))
vi.mock("@/lib/flow-items/ballerz-traits-read", () => ({ readBallerzTraitBoard: () => m.board(), readSimilarBallerz: vi.fn(), ballerzTeamFromSlug: vi.fn() }))
import { BallerzPickup } from "@/components/item-collection/BallerzPickup"
import { BallerzVersus, CompareWith } from "@/components/item-collection/BallerzVersus"

const row = (template_id: number, over = {}) => ({ template_id, set_id: 2, baller_number: 422, title: null, team: "Helena Pronghorns", role: "Player", body: "Human V", hair: "Afro", jersey: "Away", accessories: "None", jersey_number: "57", shooting: 92, playmaking: 67, defense: 76, dunks: 89, overall: 81, image_url: null, rarity_score: 1, rarity_rank: 6616, ...over })
const A = row(518), B = row(614, { baller_number: 518, team: "Portland Bats", shooting: 98, playmaking: 86, defense: 98, dunks: 94, overall: 94, rarity_rank: 629, body: "Zombie" })
const show = async (a?: string, b?: string, sa?: string, sb?: string) => renderToStaticMarkup(await BallerzVersus({ searchParams: { kind: "versus", a, b, sa, sb } }))
const BOLT = { template_id: 900, sneaker_number: 17806, title: null, rarity: "Iconic", design: "Hightop", style: "Portland Bats 1", enhancement: "Bullseye", accessory: null, background: null, team: "Portland Bats", dripfactor: 4, jump: 99, image_url: null }

beforeEach(() => {
  m.sneakerNumber.mockImplementation(async ({ number }: { number: number }) => ({ ok: true, value: { rows: number === 17806 ? [BOLT] : [], total: 1 } }))
  m.sneakerTemplate.mockImplementation(async (id: number) => ({ ok: true, value: id === 900 ? { sneaker: BOLT } : null }))
  m.summary.mockResolvedValue({ ok: true, value: { pickupSalaryCap: 21, pickupWaiting: [], readAt: "2026-12-24T16:00:00Z" } })
  m.nftTemplates.mockImplementation(async (ids: number[]) => ({ ok: true, value: new Map(ids.map((x) => [x, x - 100])) }))
  m.sneakerNft.mockImplementation(async (id: number) => ({ ok: true, value: id === 1000 ? 900 : null }))
  const mid = { p50: 80 }
  m.board.mockResolvedValue({ ok: true, value: { ratings: { dunks: mid, shooting: mid, playmaking: mid, defense: mid } } })
  m.byTemplate.mockImplementation(async ([id]: number[]) => ({ ok: true, value: new Map([A, B].filter((x) => x.template_id === id).map((x) => [id, x])) }))
  m.byNumber.mockImplementation(async ({ number }: { number: number }) => { const rows = [A, B].filter((x) => x.baller_number === number); return { ok: true, value: { rows, total: rows.length } } })
})

describe("BallerzVersus", () => {
  it("puts two Ballerz side by side, marks the better side, and gives the odds without a price", async () => {
    const out = await show("t518", "518")
    expect(out).toContain('data-ballerz-versus="518-614"')
    expect(out).toContain("Baller #518 wins")
    expect(out).toMatch(/data-better="true">94\.0 ✓/)
    // Rarity rank 1 is the rarest, so the LOWER rank is the better one.
    expect(out).toMatch(/data-better="true">#629 ✓/)
    expect(out).not.toMatch(/data-better="true">#6,616/)
    expect(out).toContain("Hair (same)")
    expect(out).not.toMatch(/\$\d/)
  })
  it("a shared number opens the main-set Baller and links the others", async () => {
    m.byNumber.mockResolvedValue({ ok: true, value: { rows: [row(68, { set_id: 1, team: "Oregon Wagons" }), A], total: 2 } })
    const out = await show("422", "t614")
    expect(out).toContain('data-ballerz-versus="518-614"')
    expect(out).toContain("belongs to more than one Baller")
    expect(out).toContain("a=t68&amp;b=t614")
  })
  it("a failed read, an unknown number and a word each say what they are, and no odds are shown", async () => {
    m.byNumber.mockResolvedValue({ ok: false, error: "x" })
    const failed = await show("422", "t614")
    expect(failed).toContain('data-state="read-failed"')
    expect(failed).not.toContain("nothing minted")
    m.byNumber.mockResolvedValue({ ok: true, value: { rows: [], total: 0 } })
    expect(await show("999999", "t614")).toContain("The first Baller: nothing minted has the number 999999")
    expect(await show("bats", "t614")).toContain('data-state="bad-number"')
    for (const out of [failed, await show("t518", "t518"), await show()]) expect(out).not.toContain("If they played")
    expect(await show("t518", "t518")).toContain("the same Baller twice")
  })
  it("two Ballerz with one number are told apart by team", async () => {
    m.byTemplate.mockImplementation(async ([id]: number[]) => ({ ok: true, value: new Map([[id, id === 518 ? A : row(68, { team: "Oregon Wagons" })]]) }))
    const out = await show("t518", "t68")
    expect(out).toContain("Baller #422 (Helena Pronghorns)")
    expect(out).toContain("Baller #422 (Oregon Wagons)")
  })
  it("the form on a Baller's page carries that Baller as side A", () => {
    expect(renderToStaticMarkup(<CompareWith templateId={518} />)).toContain('name="a" value="t518"')
  })
})

describe("BallerzVersus with Sneakerz", () => {
  const horse = (out: string) => Number(/data-horse="([\d.]+)"/.exec(out)![1])
  it("a Sneaker lifts its Baller's odds, says what it adds, and leaves its own ratings and salary alone", async () => {
    const bare = await show("t518", "t614"), laced = await show("t518", "t614", undefined, "17806")
    expect(horse(laced)).toBeLessThan(horse(bare))
    expect(laced).toContain("Baller #518 laces")
    expect(laced).toContain("team colors included")
    expect(laced).toContain("with the Sneakerz above laced up")
    // B's shooting stays 98 in the ratings table.
    expect(laced).toMatch(/data-better="true">98 ✓/)
  })
  it("one Sneaker on both, or a Sneaker that could not be read, shows no odds rather than barefoot ones", async () => {
    const both = await show("t518", "t614", "t900", "17806")
    expect(both).toContain("cannot lace the same Sneaker")
    expect(both).not.toContain("If they played")
    m.sneakerNumber.mockResolvedValue({ ok: false, error: "x" })
    const failed = await show("t518", "t614", "17806")
    expect(failed).toContain('data-state="read-failed"')
    expect(failed).not.toContain("If they played")
    expect(failed).toContain("Side by side")
  })
})

describe("BallerzPickup", () => {
  const cheap = (id: number, over = {}) => row(id, { baller_number: id, shooting: 78, playmaking: 78, defense: 78, dunks: 78, overall: 78, team: `Team ${id}`, ...over })
  const pool = [1, 2, 3, 4, 5, 6].map((i) => cheap(i))
  const pickup = async (sp: Record<string, string>) => renderToStaticMarkup(await BallerzPickup({ searchParams: { kind: "pickup", ...sp } }))
  const sixOf = { a1: "t1", a2: "t2", a3: "t3", b1: "t4", b2: "t5", b3: "t6" }
  beforeEach(() => { m.byTemplate.mockImplementation(async ([id]: number[]) => ({ ok: true, value: new Map([...pool, A, B].filter((x) => x.template_id === id).map((x) => [id, x])) })) })
  const chance = (out: string) => Number(/data-ballerz-pickup="([\d.]+)"/.exec(out)?.[1])

  it("two equal squads are even; a Sneaker tips it; nothing is priced", async () => {
    expect(chance(await pickup(sixOf))).toBeCloseTo(0.5, 3)
    const laced = await pickup({ ...sixOf, sa1: "17806" })
    expect(chance(laced)).toBeGreaterThan(0.5)
    expect(laced).toContain("salary 12 of 21")
    expect(laced).not.toMatch(/\$\d/)
  })
  it("one squad alone plays three average Ballerz, and says so when the averages cannot be read", async () => {
    const out = await pickup({ a1: "t1", a2: "t2", a3: "t3" })
    expect(out).toContain("Three average Ballerz win ")
    m.board.mockResolvedValue({ ok: false, error: "x" })
    const failed = await pickup({ a1: "t1", a2: "t2", a3: "t3" })
    expect(failed).toContain("read the average ratings right now")
    expect(failed).toContain('data-ballerz-pickup="open"')
  })
  it("a payroll over the cap is said beside the odds; a Baller on both squads or twice gets none", async () => {
    const over = await pickup({ ...sixOf, a1: "t614", a2: "t518" })
    expect(over).toMatch(/over the salary cap of 21/)
    expect(over).toContain("data-pickup-odds")
    for (const sp of [{ ...sixOf, b1: "t1" }, { ...sixOf, a2: "t1" }, { ...sixOf, sa1: "17806", sa2: "t900" }]) {
      const out = await pickup(sp)
      expect(out).toContain('data-state="not-allowed"')
      expect(out).not.toContain("data-pickup-odds")
    }
  })
  describe("against the squad on the court (?b=court)", () => {
    const waiting = (sneakerId: number | null = null) => [104, 105, 106].map((ballerId, i) => ({ player: "0x1", ballerId, ballerNumber: ballerId, team: "T", sneakerId: i === 0 ? sneakerId : null }))
    const court = (v: unknown[]) => m.summary.mockResolvedValue({ ok: true, value: { pickupSalaryCap: 21, pickupWaiting: v, readAt: "2026-12-24T16:00:00Z" } })
    const three = { a1: "t1", a2: "t2", a3: "t3" }
    beforeEach(() => { m.byTemplate.mockImplementation(async (ids: number[]) => ({ ok: true, value: new Map(pool.filter((x) => ids.includes(x.template_id)).map((x) => [x.template_id, x])) })) })
    it("fills Squad 2 with the waiting Ballerz and their Sneakerz", async () => {
      court(waiting())
      const even = await pickup({ ...three, b: "court" })
      expect(even).toContain('data-court="1"')
      expect(chance(even)).toBeCloseTo(0.5, 3)
      court(waiting(1000))
      const laced = await pickup({ ...three, b: "court" })
      expect(chance(laced)).toBeLessThan(0.5)
      expect(laced).toContain('value="17806"')
    })
    it("nobody waiting and an unread Sneaker are two different answers, and neither plays average Ballerz as them", async () => {
      court([])
      const empty = await pickup({ ...three, b: "court" })
      expect(empty).toContain('data-state="court-empty"')
      court(waiting(77))
      const unread = await pickup({ ...three, b: "court" })
      expect(unread).toContain("read the squad on the court right now")
      expect(unread).not.toContain('data-state="court-empty"')
      for (const out of [empty, unread]) expect(out).not.toContain('data-court="1"')
    })
    it("offers the matchup only while three are waiting", async () => {
      court(waiting())
      expect(await pickup(three)).toContain('href="/ballerz/market?kind=pickup&amp;b=court"')
      court([])
      expect(await pickup(three)).not.toContain("b=court")
    })
  })
  it("a short squad, an unknown number and a failed read are three different answers, none with odds", async () => {
    expect(await pickup({ a1: "t1" })).toContain("Squad 1 needs three Ballerz")
    expect(await pickup({ ...sixOf, b3: "t999" })).toContain("Squad 2, Baller 3: nothing minted has that id")
    m.byTemplate.mockResolvedValue({ ok: false, error: "x" })
    const failed = await pickup(sixOf)
    expect(failed).toContain('data-state="read-failed"')
    expect(failed).not.toContain("needs three Ballerz")
    expect(failed).not.toContain("data-pickup-odds")
  })
})
