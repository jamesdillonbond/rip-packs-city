// /api/cron/wallet-changes: authorised only, and its run row says what happened.
import { describe, it, expect, vi, beforeEach } from "vitest"
import { NextRequest } from "next/server"

const h = vi.hoisted(() => ({ watch: vi.fn(), logs: [] as Array<Record<string, unknown>>, beats: 0 }))
vi.mock("@/lib/supabase", () => ({ supabaseAdmin: { rpc: async (_n: string, a: Record<string, unknown>) => (h.logs.push(a), { error: null }) } }))
vi.mock("@/lib/pipeline/heartbeat", () => ({ writeInvocationHeartbeat: async () => (h.beats++, true) }))
vi.mock("@/lib/chains/flow/wallet-change-watch", () => ({ watchWalletChanges: h.watch }))
import { GET } from "@/app/api/cron/wallet-changes/route"

const call = (auth?: string) => GET(new NextRequest("https://x.vercel.app/api/cron/wallet-changes", auth ? { headers: { authorization: auth } } : undefined))
beforeEach(() => { process.env.CRON_SECRET = "c"; process.env.INGEST_SECRET_TOKEN = "i"; h.logs = []; h.beats = 0; h.watch.mockReset() })

describe("GET /api/cron/wallet-changes", () => {
  it("refuses a caller without a secret", async () => {
    for (const a of [undefined, "Bearer nope", "Bearer undefined"]) expect((await call(a)).status).toBe(401)
    expect(h.watch).not.toHaveBeenCalled()
  })
  it("logs a clean run, and dispatches to the canonical site, not the request's own address", async () => {
    h.watch.mockResolvedValue({ ok: true, errors: [], events: 12, walked: 2, claimed: 2 })
    expect((await call("Bearer c")).status).toBe(200)
    expect(h.watch.mock.calls[0][1]).toBe("https://www.rippackscity.com")
    expect(h.beats).toBe(1)
    expect(h.logs).toEqual([expect.objectContaining({ p_pipeline: "wallet-changes", p_ok: true, p_error: null, p_rows_found: 12, p_rows_written: 2 })])
  })
  it("a failure is logged as one, returned or thrown", async () => {
    h.watch.mockResolvedValueOnce({ ok: false, errors: ["read: HTTP 503"], events: 0, walked: 0 }).mockRejectedValueOnce(new Error("boom"))
    expect((await call("Bearer i")).status).toBe(500)
    expect((await call("Bearer i")).status).toBe(500)
    expect(h.logs.map((l) => [l.p_ok, l.p_error])).toEqual([[false, "read: HTTP 503"], [false, "boom"]])
  })
})
