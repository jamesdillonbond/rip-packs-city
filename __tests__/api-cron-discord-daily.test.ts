import { describe, it, expect, beforeEach, afterEach, vi } from "vitest"
import { NextRequest } from "next/server"

const s: { prior: { data: unknown; error: unknown }; slate: { games: unknown[]; ok: boolean }; sales: unknown[] | Error; logs: any[] } =
  { prior: { data: [], error: null }, slate: { games: [], ok: true }, sales: [], logs: [] }

vi.mock("@/lib/supabase", () => {
  const b: any = { select: () => b, eq: () => b, gte: () => b, limit: () => b, then: (r: any, j: any) => Promise.resolve(s.prior).then(r, j) }
  return { supabaseAdmin: { from: () => b, rpc: async (_: string, a: unknown) => { s.logs.push(a); return { error: null } } } }
})
vi.mock("@/lib/fast-break/page-data", () => ({ fetchSlate: async () => s.slate }))
vi.mock("@/lib/insights/top-sales", () => ({ fetchTopSales: async () => { if (s.sales instanceof Error) throw s.sales; return { rows: s.sales } } }))
import { GET } from "@/app/api/cron/discord-daily/route"

const HOOK = "https://discord.com/api/webhooks/123/secret-token"
const GAME = { gameId: "1", awayTeam: "POR", homeTeam: "DET", tipoffAt: "2099-01-01T00:00:00Z", status: "scheduled" }
const post = vi.fn()
const call = (q = "", auth = "Bearer cron-secret") => GET(new NextRequest(`http://x/api/cron/discord-daily${q}`, { headers: { authorization: auth } }))

beforeEach(() => {
  Object.assign(s, { prior: { data: [], error: null }, slate: { games: [GAME], ok: true }, sales: [], logs: [] })
  vi.stubEnv("CRON_SECRET", "cron-secret")
  vi.stubEnv("DISCORD_DAILY_WEBHOOK_URL", HOOK)
  post.mockReset().mockResolvedValue({ status: 204 })
  vi.stubGlobal("fetch", post)
})
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals() })

describe("GET /api/cron/discord-daily", () => {
  it("needs the cron secret", async () => {
    expect((await call("", "Bearer nope")).status).toBe(401)
    expect(post).not.toHaveBeenCalled()
  })
  it("is off without a webhook, and refuses an address that is not Discord's", async () => {
    vi.stubEnv("DISCORD_DAILY_WEBHOOK_URL", "")
    expect(await (await call()).json()).toMatchObject({ ok: true, posted: false, skipped: "disabled" })
    vi.stubEnv("DISCORD_DAILY_WEBHOOK_URL", "https://evil.io/hook")
    expect((await call()).status).toBe(502)
    expect(post).not.toHaveBeenCalled()
  })
  it("posts once: a day that already has a post, or one it cannot check, is not posted to", async () => {
    expect(await (await call()).json()).toMatchObject({ ok: true, posted: true })
    expect(post).toHaveBeenCalledTimes(1)
    s.prior = { data: [{ started_at: new Date().toISOString() }], error: null }
    expect(await (await call()).json()).toMatchObject({ posted: false, skipped: "already_posted_today" })
    s.prior = { data: null, error: { message: "boom" } }
    expect((await call()).status).toBe(502)
    expect(post).toHaveBeenCalledTimes(1)
  })
  it("dry shows the message and posts nothing, even with no webhook", async () => {
    vi.stubEnv("DISCORD_DAILY_WEBHOOK_URL", "")
    const b = await (await call("?dry=1")).json()
    expect(b).toMatchObject({ dry: true, enabled: false })
    expect(b.payload.embeds[0].description).toContain("POR @ DET")
    expect(post).not.toHaveBeenCalled()
  })
  it("one failed read still posts the other part, and the run says so", async () => {
    s.sales = new Error("timeout")
    const r = await call()
    expect(await r.json()).toMatchObject({ ok: false, posted: true, error: "sales: timeout" })
  })
  it("a refused or failed post is a failed run, and the webhook address is never written down", async () => {
    post.mockResolvedValueOnce({ status: 404 })
    const refused = await (await call()).text()
    post.mockRejectedValueOnce(new TypeError(`fetch failed for ${HOOK}`))
    const threw = await (await call()).text()
    expect(refused).toContain("discord answered 404")
    expect(JSON.parse(threw)).toMatchObject({ ok: false, posted: false })
    expect(refused + threw + JSON.stringify(s.logs)).not.toContain("secret-token")
  })
})
