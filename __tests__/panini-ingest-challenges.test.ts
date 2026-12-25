import { describe, it, expect, vi, beforeEach } from "vitest"

/**
 * POST /api/cron/panini-ingest, the `challenges` payload (2026-12-24). Held: a whole card list replaces the old one
 * and is stamped as read; a partial one changes no card and gets no stamp; a rejected write, or a list that opened
 * and gave nothing, is a FAILED run.
 */
const st = vi.hoisted(() => ({ ops: [] as { table: string; op: string; arg: any }[], runs: [] as any[], fail: null as string | null, before: [] as any[] }))
vi.mock("next/server", async (orig) => ({ ...(await orig<typeof import("next/server")>()), after: () => {} }))
vi.mock("@/lib/supabase", () => ({
  supabaseAdmin: {
    rpc: async (_n: string, args: any) => { st.runs.push(args); return { data: null, error: null } },
    from(table: string) {
      let key = "", rows: any[] = []
      const done = () => (st.fail === key ? { data: null, error: { message: "permission denied" } } : { data: rows, error: null })
      const b: any = {
        upsert: (r: any[]) => { key = `${table}:upsert`; rows = r; st.ops.push({ table, op: "upsert", arg: r }); return b },
        update: (p: any) => { key = `${table}:update`; st.ops.push({ table, op: "update", arg: p }); return b },
        delete: () => { key = `${table}:delete`; return b },
        eq: () => b, select: () => { if (!key) { key = `${table}:select`; rows = st.before } return b }, order: () => b, limit: () => b,
        not: (_c: string, _o: string, v: string) => { st.ops.push({ table, op: "delete-except", arg: v }); return b },
        then: (r: any) => r(done()),
      }
      return b
    },
  },
}))
process.env.INGEST_SECRET_TOKEN = "ingest"
import { POST } from "@/app/api/cron/panini-ingest/route"

const psku = (i: number) => `packcard-2420_538247_1285570${i}_2${i}`
const row = (id: number, n: number | null, required = 3) => ({ id, title: "2026 Panini NFT Prizm WNBA - Rainbow - Lime Green - Jaquez", step: 1, steps: 4, cards_required: required, ends_at: "2026-12-28T15:00:00.000Z", reward_media_url: null, cards: n === null ? null : Array.from({ length: n }, (_, i) => psku(i)) })
const send = (challenges: unknown) => POST(new Request("https://t/api/cron/panini-ingest", { method: "POST", headers: { authorization: "Bearer ingest", "content-type": "application/json" }, body: JSON.stringify({ challenges }) }) as never)
const run = () => st.runs.find((r) => r.p_extra?.challenges)

describe("panini-ingest — challenges", () => {
  beforeEach(() => { st.ops = []; st.runs = []; st.fail = null; st.before = [] })
  it("stores a whole list, drops cards no longer asked for, and stamps it read", async () => {
    expect((await send({ listed: 1, complete: true, unread: 0, rows: [row(1, 3)] })).status).toBe(202)
    expect(st.ops.map((o) => `${o.table}:${o.op}`)).toEqual(["panini_challenges:upsert", "panini_challenge_cards:upsert", "panini_challenge_cards:delete-except", "panini_challenges:update"])
    expect(st.ops[1].arg[0]).toEqual({ challenge_id: 1, psku: psku(0), position: 1 })
    expect(st.ops[2].arg).toBe(`(${[0, 1, 2].map(psku).join(",")})`)
    expect(st.ops[3].arg).toHaveProperty("cards_read_at")
    expect(run()).toMatchObject({ p_pipeline: "panini-ingest-enum", p_ok: true, p_rows_written: 1 })
  })
  it("an unread or short card list touches no card and gets no read stamp", async () => {
    await send({ listed: 2, unread: 2, complete: false, rows: [row(1, null), row(2, 2)] })
    expect(st.ops.map((o) => `${o.table}:${o.op}`)).toEqual(["panini_challenges:upsert"])
    expect(run().p_extra.challenges).toMatchObject({ without_cards: 2, unread: 2, complete: false })
  })
  it("a rejected write stops before the delete and fails the run", async () => {
    st.fail = "panini_challenge_cards:upsert"
    await send({ listed: 1, rows: [row(1, 3)] })
    expect(st.ops.some((o) => o.op === "delete-except" || o.op === "update")).toBe(false)
    expect(run().p_ok).toBe(false)
    expect(run().p_error).toContain("permission denied")
  })
  it("a list that opened and gave nothing is a failed read; an empty list is not", async () => {
    await send({ listed: 5, unread: 5, rows: [] })
    expect(run()).toMatchObject({ p_ok: false, p_error: "listed but none read" })
    st.runs = []
    await send({ listed: 0, rows: [], complete: true })
    expect(run()).toMatchObject({ p_ok: true })
  })
})

describe("panini-ingest — crafting", () => {
  beforeEach(() => { st.ops = []; st.runs = []; st.fail = null; st.before = [] })
  const ev = (burned: number, points: number | null) => ({ cid: 4225, craft_type: "craft_block_points", name: "2021 Panini Blockchain NBA Packs Entertainment", rarity: "Common", lifetime_supply: 539700, burn_count: burned, remaining: 100, burnable_total: 269700, ends_at: "2027-01-31T19:22:44.000Z", points_paid: points })
  const post = (crafting: unknown) => POST(new Request("https://t/api/cron/panini-ingest", { method: "POST", headers: { authorization: "Bearer ingest", "content-type": "application/json" }, body: JSON.stringify({ crafting }) }) as never)
  const saved = () => st.ops.find((o) => o.op === "upsert")?.arg[0]
  const logged = () => st.runs.find((r) => r.p_extra?.crafting)
  it("measures the points a card pays from the read before", async () => {
    st.before = [{ cid: 4225, craft_type: "craft_block_points", burn_count: 151264, points_paid: 1311910, points_per_card: null, points_measured_at: null }]
    expect((await post({ seen: 1, with_points: 1, rows: [ev(151330, 1312570)] })).status).toBe(202)
    expect(saved()).toMatchObject({ points_per_card: 10 })
    expect(saved().points_measured_at).toBeTruthy()
    expect(logged()).toMatchObject({ p_ok: true, p_extra: { crafting: { offered: 1, written: 1, measured: 1 } } })
  })
  it("a read that measures nothing keeps the last rate and its date", async () => {
    st.before = [{ cid: 4225, craft_type: "craft_block_points", burn_count: 151330, points_paid: 1312570, points_per_card: 10, points_measured_at: "2026-12-24T00:00:00Z" }]
    await post({ seen: 1, rows: [ev(151330, null)] })
    expect(saved()).toMatchObject({ points_per_card: 10, points_measured_at: "2026-12-24T00:00:00Z" })
  })
  it("if the read before fails nothing is written, so a known rate is never erased", async () => {
    st.fail = "panini_crafting_events:select"
    await post({ seen: 1, rows: [ev(1, 1)] })
    expect(st.ops).toEqual([])
    expect(logged()).toMatchObject({ p_ok: false })
  })
  it("no event read is a failed run, never an empty page", async () => {
    await post({ seen: 0, rows: [] })
    expect(logged()).toMatchObject({ p_ok: false, p_error: "no crafting event read" })
  })
})
