import { describe, it, expect, vi, beforeEach } from "vitest"

/**
 * POST /api/cron/panini-ingest, the `challenges` payload (2026-12-24). Held: a whole card list replaces the old one
 * and is stamped as read; a partial one changes no card and gets no stamp; a rejected write, or a list that opened
 * and gave nothing, is a FAILED run.
 */
const st = vi.hoisted(() => ({ ops: [] as { table: string; op: string; arg: any }[], runs: [] as any[], fail: null as string | null }))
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
        eq: () => b, select: () => b,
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
  beforeEach(() => { st.ops = []; st.runs = []; st.fail = null })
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
