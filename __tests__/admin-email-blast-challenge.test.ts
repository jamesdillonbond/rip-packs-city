import { describe, it, expect, vi, beforeEach } from "vitest"

// POST /api/admin/email-blast/challenge (2026-12-12): who gets the 3J launch email, that each
// recipient is claimed before the send, that a failed send releases its claim, and that nothing
// sends without the postal address.

const state: any = {}
const claims: { ownerKey: string; released: boolean; sent: boolean }[] = []

function q(table: string) {
  const chain: any = {}
  for (const m of ["select", "eq", "limit", "is"]) chain[m] = () => chain
  chain.maybeSingle = () => Promise.resolve(state.subscribers?.[state._email] ?? { data: null, error: null })
  chain.then = (res: any) => res(state.tables[table] ?? { data: [], error: null })
  // email_subscribers lookups carry the email in .eq("email", x)
  chain.eq = (col: string, v: any) => { if (col === "email") state._email = v; return chain }
  return chain
}

vi.mock("@/lib/supabase", () => ({
  supabase: {},
  supabaseAdmin: {
    auth: { admin: { listUsers: () => Promise.resolve(state.users) } },
    from: (t: string) => q(t),
    rpc: (name: string) => Promise.resolve(name === "get_trophy_challenge_entries" ? state.board : { data: null, error: null }),
  },
}))
vi.mock("@/lib/email/recipient-guards", () => ({
  ensureUnsubToken: async (email: string) => (state.unsub?.[email] ?? { token: "tok-" + email }),
  claimEmailDelivery: async (a: { ownerKey: string }) => {
    if (state.claimState?.[a.ownerKey]) return state.claimState[a.ownerKey]
    const c = { ownerKey: a.ownerKey, released: false, sent: false }
    claims.push(c)
    return { state: "claimed", markSent: async () => { c.sent = true }, release: async () => { c.released = true } }
  },
}))

const ADMIN = "a".repeat(40)
const req = (body: unknown, auth = true) =>
  new Request("https://x/api/admin/email-blast/challenge", {
    method: "POST",
    headers: auth ? { authorization: `Bearer ${ADMIN}` } : {},
    body: JSON.stringify(body),
  }) as any

const user = (id: string, email: string, confirmed = true) => ({ id, email, email_confirmed_at: confirmed ? "2026-01-01" : null })

beforeEach(() => {
  process.env.RPC_ADMIN_TOKEN = ADMIN
  process.env.RPC_SENDER_POSTAL_ADDRESS = "1 Test St, Portland OR"
  process.env.RESEND_API_KEY = "re_test"
  claims.length = 0
  Object.keys(state).forEach((k) => delete state[k])
  state.users = { data: { users: [user("u1", "One@x.com"), user("u2", "two@x.com"), user("int", "staff@x.com"), user("ent", "in@x.com"), user("nc", "nc@x.com", false)] }, error: null }
  state.board = { data: { challenge: { title: "3J", rules: {} }, entries: [] }, error: null }
  state.tables = {
    internal_accounts: { data: [{ user_id: "int" }], error: null },
    trophy_challenges: { data: [{ id: "ch1" }], error: null },
    trophy_cases: { data: [{ user_id: "ent" }], error: null },
    alert_deliveries: { data: [], error: null },
  }
  state.subscribers = {}
  global.fetch = vi.fn(async () => new Response(JSON.stringify({ id: "re_1" }), { status: 200 })) as any
})

describe("email blast route", () => {
  it("dry run: confirmed accounts minus internal and entrants, sends nothing", async () => {
    const { POST } = await import("@/app/api/admin/email-blast/challenge/route")
    state.subscribers["two@x.com"] = { data: { unsubscribed_at: "2026-02-01" }, error: null }
    const r = await POST(req({ slug: "blazers-legends-3j", mode: "dry_run" }))
    const j = await r.json()
    expect(j.confirmed_accounts).toBe(4)
    expect(j.excluded).toEqual({ internal: 1, already_entered: 1 })
    expect(j.audience).toBe(2)
    expect(j.unsubscribed).toBe(1)
    expect(j.would_send).toBe(1)
    expect(j.hero_image).toMatch(/\/api\/og\/trophy-challenge\/blazers-legends-3j\?s=/)
    expect(global.fetch).not.toHaveBeenCalled()
  })

  it("send: claims each recipient before sending, marks it sent, and logs", async () => {
    const { POST } = await import("@/app/api/admin/email-blast/challenge/route")
    const r = await POST(req({ slug: "blazers-legends-3j", mode: "send" }))
    const j = await r.json()
    expect(j.sent).toBe(2)
    expect(claims.map((c) => c.ownerKey).sort()).toEqual(["u1", "u2"])
    expect(claims.every((c) => c.sent)).toBe(true)
    const body = JSON.parse((global.fetch as any).mock.calls[0][1].body)
    expect(body.reply_to).toBeTruthy()
    expect(body.headers["List-Unsubscribe"]).toMatch(/token=tok-/)
    expect(body.html).toContain("1 Test St, Portland OR")
  }, 20000)

  it("send: a failed send releases its claim; a held claim or an unsubscribed address is skipped", async () => {
    const { POST } = await import("@/app/api/admin/email-blast/challenge/route")
    state.claimState = { u2: { state: "held" } }
    ;(global.fetch as any) = vi.fn(async () => new Response("nope", { status: 500 }))
    const r = await POST(req({ slug: "blazers-legends-3j", mode: "send" }))
    const j = await r.json()
    expect(j.sent).toBe(0)
    expect(j.skipped).toBe(2)
    expect(claims[0].released).toBe(true)
    expect(j.ok).toBe(false)
    state.claimState = {}
    state.unsub = { "one@x.com": { skip: true, reason: "unsubscribed" }, "two@x.com": { skip: true, reason: "error", error: "db" } }
    const j2 = await (await POST(req({ slug: "blazers-legends-3j", mode: "send" }))).json()
    expect(j2.sent).toBe(0)
    expect(j2.errors.join(" ")).toMatch(/unsub/)
  }, 20000)

  it("test: one copy to the given address, marked [TEST]", async () => {
    const { POST } = await import("@/app/api/admin/email-blast/challenge/route")
    const j = await (await POST(req({ slug: "blazers-legends-3j", mode: "test", test_to: "me@x.com" }))).json()
    expect(j.sent_to).toBe("me@x.com")
    const body = JSON.parse((global.fetch as any).mock.calls[0][1].body)
    expect(body.subject).toMatch(/^\[TEST\]/)
    expect((await POST(req({ slug: "blazers-legends-3j", mode: "test", test_to: "nope" }))).status).toBe(400)
  })

  it("refuses to send without a postal address, and fails on unreadable audience data", async () => {
    const { POST } = await import("@/app/api/admin/email-blast/challenge/route")
    delete process.env.RPC_SENDER_POSTAL_ADDRESS
    expect((await POST(req({ slug: "blazers-legends-3j", mode: "send" }))).status).toBe(409)
    process.env.RPC_SENDER_POSTAL_ADDRESS = "1 Test St"
    state.tables.internal_accounts = { data: null, error: { message: "boom" } }
    expect((await POST(req({ slug: "blazers-legends-3j", mode: "send" }))).status).toBe(502)
    state.users = { data: null, error: { message: "auth down" } }
    expect((await POST(req({ slug: "blazers-legends-3j", mode: "dry_run" }))).status).toBe(502)
    state.board = { data: null, error: { message: "x" } }
    expect((await POST(req({ slug: "blazers-legends-3j", mode: "dry_run" }))).status).toBe(502)
  })
})
