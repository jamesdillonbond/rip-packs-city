// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach, beforeEach } from "vitest"
import { render, screen, fireEvent, waitFor, cleanup } from "@testing-library/react"
import { NextRequest } from "next/server"
import { disputeRow, newDisputeCode, readDispute } from "@/lib/physical/cert-dispute"
import { claimantMailto, holderMailto } from "@/lib/physical/cert-dispute-email"
import CertDispute from "@/components/physical/CertDispute"
import MyPhysicalCards from "@/components/physical/MyPhysicalCards"
import CertDisputesClient from "@/app/admin/cert-disputes/CertDisputesClient"
import { ADMIN_TOKEN_KEY } from "@/lib/admin/use-admin-resource"

// "This is my slab" (2026-12-24). A request never says whose profile the slab is on; a slab moves only from the holder
// the admin was looking at; a slab that moved is never reported as not moved; a failed list is never "nothing to settle".

type Res = { data: unknown; error: unknown }
const queue: Record<string, Res[]> = {}
const ops: Array<{ table: string; op: string; args: unknown[] }> = []
const bump = vi.fn()
const getUser = vi.fn()
vi.mock("@/lib/abuse/anon-rate", () => ({ bumpAnonRates: (...a: unknown[]) => bump(...a) }))
vi.mock("@/lib/supabase", () => ({
  supabaseAdmin: {
    auth: { admin: { getUserById: (id: string) => getUser(id) } },
    from: (table: string) => {
      const q: Record<string, unknown> = {}
      for (const op of ["select", "eq", "in", "order", "limit", "insert", "update"]) q[op] = (...args: unknown[]) => { ops.push({ table, op, args }); return q }
      q.then = (ok: (v: unknown) => unknown, no: (e: unknown) => unknown) => {
        const l = queue[table]
        if (!l?.length) return Promise.reject(new Error(`unexpected read of ${table}`)).then(ok, no)
        return Promise.resolve(l.length > 1 ? l.shift() : l[0]).then(ok, no)
      }
      return q
    },
  },
}))
vi.mock("@/lib/admin-token", async (orig) => ({ ...(await orig<typeof import("@/lib/admin-token")>()), toAdminSession: async (t: string) => t, upgradeStoredAdminToken: async () => {} }))
const ME = "15548e5c-6241-4d15-9e49-1eaed584f2a2"
const THEM = "33a80b32-393f-4c14-87eb-b89017e65c5e"
vi.mock("@/lib/auth/supabase-server", () => ({ requireUser: async () => ({ id: ME }) }))

const CERT = "84704893"
const row = (o: Record<string, unknown> = {}) => ({ id: 7, owner_key: ME, feedback_details: `Cert: ${CERT}\nCode: RPC-7F3KQ`, created_at: "2026-12-24T20:00:00Z", ...o })
const ok = (data: unknown): Res => ({ data, error: null })
const boom: Res = { data: null, error: { message: "boom", code: "XX000" } }
beforeEach(() => {
  process.env.PHYSICAL_SCAN = "users"; process.env.PHYSICAL_SCAN_USERS = ME; process.env.RPC_ADMIN_TOKEN = "tok"
  for (const k of Object.keys(queue)) delete queue[k]
  ops.length = 0
  bump.mockReset().mockResolvedValue({ allowed: true })
  getUser.mockReset().mockImplementation(async (id: string) => ({ data: { user: { email: `${id.slice(0, 3)}@x.test` } }, error: null }))
  localStorage.clear()
})
afterEach(() => { cleanup(); vi.unstubAllGlobals(); delete process.env.PHYSICAL_SCAN; delete process.env.PHYSICAL_SCAN_USERS; delete process.env.RPC_ADMIN_TOKEN })

describe("the stored request", () => {
  it("round-trips, is keyed to the account so deleting it erases the request, and copies no email", () => {
    const r = disputeRow(ME, CERT, "RPC-7F3KQ")
    expect(readDispute({ id: 7, created_at: "x", ...r })).toEqual({ id: 7, cert: CERT, code: "RPC-7F3KQ", claimant_id: ME, asked_at: "x" })
    expect(r.owner_key).toBe(ME)
    expect(r).not.toHaveProperty("user_email")
    for (const bad of [null, row({ owner_key: null }), row({ owner_key: "trev" }), row({ feedback_details: "hello" }), row({ id: 0 })]) expect(readDispute(bad)).toBeNull()
  })
  it("a code reads back, varies, and has no letters that look alike on paper", () => {
    const codes = Array.from({ length: 200 }, newDisputeCode)
    expect(new Set(codes).size).toBeGreaterThan(190)
    for (const c of codes) expect(c).toMatch(/^RPC-[3-9AC-HJKMNP-RT-Y]{5}$/)
    expect(codes.join("").replace(/RPC-/g, "")).not.toMatch(/[01258BILOSZ]/)
  })
})

const ask = async (b: unknown) => { const r = await (await import("@/app/api/physical/cert-dispute/route")).POST(new NextRequest("https://x.test/a", { method: "POST", body: JSON.stringify(b) })); return { status: r.status, json: await r.json() } }

describe("asking", () => {
  it("stores one request and answers with its code, never with who has the slab", async () => {
    queue.physical_card_claims = [ok([{ user_id: THEM }])]
    queue.support_conversations = [ok([]), ok([row()])]
    const r = await ask({ certNumber: "PSA 84704893" })
    expect(r).toEqual({ status: 201, json: { code: "RPC-7F3KQ" } })
    expect(ops.find((o) => o.op === "insert")!.args[0]).toMatchObject({ owner_key: ME, category: "cert_dispute", feedback_status: "new" })
  })
  it("asking again returns the same code and stores nothing", async () => {
    queue.physical_card_claims = [ok([{ user_id: THEM }])]
    queue.support_conversations = [ok([row()])]
    expect((await ask({ certNumber: CERT })).json).toEqual({ code: "RPC-7F3KQ" })
    expect(ops.some((o) => o.op === "insert")).toBe(false)
    expect(bump).not.toHaveBeenCalled()
  })
  it("refuses a bad number, a free slab and your own slab", async () => {
    expect((await ask({ certNumber: "12" })).status).toBe(400)
    queue.physical_card_claims = [ok([])]
    expect((await ask({ certNumber: CERT })).status).toBe(404)
    queue.physical_card_claims = [ok([{ user_id: ME }])]
    expect((await ask({ certNumber: CERT })).status).toBe(409)
  })
  it("a failed read or save gives no code", async () => {
    const cases: Array<[Res[], Res[]]> = [[[boom], []], [[ok([{ user_id: THEM }])], [boom]], [[ok([{ user_id: THEM }])], [ok([]), boom]], [[ok([{ user_id: THEM }])], [ok([]), ok([])]]]
    for (const [c, s] of cases) {
      queue.physical_card_claims = c
      queue.support_conversations = s
      const r = await ask({ certNumber: CERT })
      expect(r.status).toBeGreaterThanOrEqual(500)
      expect(JSON.stringify(r.json)).not.toContain("RPC-")
    }
  })
})

const admin = async (method: "GET" | "POST", b?: unknown, token = "tok") => {
  const m = await import("@/app/api/admin/cert-disputes/route")
  const r = await m[method](new NextRequest("https://x.test/a", { method, headers: { authorization: `Bearer ${token}` }, ...(b ? { body: JSON.stringify(b) } : {}) }))
  return { status: r.status, json: await r.json() }
}
const claim = { user_id: THEM, cert_number: CERT, grade: "GEM MT 10", verified_subject: "LILLARD", verified_year: "2012", verified_set: "PRIZM", created_at: "2026-12-20T00:00:00Z" }

describe("the admin route", () => {
  it("needs the admin token", async () => {
    expect((await admin("GET", undefined, "nope")).status).toBe(401)
    expect((await admin("POST", { id: 7, action: "leave" }, "nope")).status).toBe(401)
    expect(ops).toEqual([])
  })
  it("lists both sides, and an email that couldn't load says so", async () => {
    queue.support_conversations = [ok([row(), row({ id: 8, feedback_details: "?" })])]
    queue.physical_card_claims = [ok([claim])]
    queue.profile_bio = [ok([{ user_id: ME, username: "trev" }])]
    getUser.mockImplementation(async (id: string) => (id === THEM ? { data: null, error: { message: "down" } } : { data: { user: { email: "me@x.test" } }, error: null }))
    const { json } = await admin("GET")
    expect(json.unreadable).toBe(1)
    expect(json.disputes[0]).toMatchObject({ cert: CERT, claimant: { username: "trev", email: "me@x.test", email_error: false }, holder: { id: THEM, username: null, email: null, email_error: true } })
  })
  it("a failed read is an error, never an empty list", async () => {
    queue.support_conversations = [boom]
    expect((await admin("GET")).status).toBeGreaterThanOrEqual(500)
    queue.support_conversations = [ok([row()])]
    queue.physical_card_claims = [boom]
    expect((await admin("GET")).status).toBeGreaterThanOrEqual(500)
  })
  it("moves the slab only from the holder on screen", async () => {
    queue.support_conversations = [ok([row()]), ok([{ id: 7 }])]
    queue.physical_card_claims = [ok([{ id: "c" }])]
    expect((await admin("POST", { id: 7, action: "move", holder_id: THEM })).json).toEqual({ moved: true, closed: true })
    const eqs = ops.filter((o) => o.table === "physical_card_claims" && o.op === "eq").map((o) => o.args)
    expect(eqs).toContainEqual(["user_id", THEM])
    expect(eqs).toContainEqual(["cert_number", CERT])
    expect(ops.find((o) => o.table === "physical_card_claims" && o.op === "update")!.args[0]).toMatchObject({ user_id: ME })

    ops.length = 0
    queue.support_conversations = [ok([row()])]
    queue.physical_card_claims = [ok([])]
    expect((await admin("POST", { id: 7, action: "move", holder_id: THEM })).status).toBe(409)
    expect(ops.some((o) => o.table === "support_conversations" && o.op === "update")).toBe(false)
  })
  it("a slab that moved is reported as moved even when the request did not close", async () => {
    queue.support_conversations = [ok([row()]), boom]
    queue.physical_card_claims = [ok([{ id: "c" }])]
    expect(await admin("POST", { id: 7, action: "move", holder_id: THEM })).toEqual({ status: 200, json: { moved: true, closed: false } })
  })
  it("leaving it touches no slab; a settled request or a bad one changes nothing", async () => {
    queue.support_conversations = [ok([row()]), ok([{ id: 7 }])]
    expect((await admin("POST", { id: 7, action: "leave" })).json).toEqual({ moved: false, closed: true })
    expect(ops.some((o) => o.table === "physical_card_claims")).toBe(false)
    queue.support_conversations = [ok([])]
    expect((await admin("POST", { id: 7, action: "leave" })).status).toBe(404)
    for (const b of [{ id: 7, action: "move" }, { id: "7", action: "leave" }, { id: 7, action: "delete" }]) expect((await admin("POST", b)).status).toBe(400)
  })
})

describe("the drafts", () => {
  const s = { cert: CERT, subject: "LILLARD", grade: "GEM MT 10" }
  it("asks the holder for the same photo by a date, and never says who asked", () => {
    const m = decodeURIComponent(holderMailto("h@x.test", "holder", s, "RPC-7F3KQ", new Date("2026-12-24T20:00:00Z")))
    expect(m).toContain("RPC-7F3KQ")
    expect(m).toContain("by December 31")
    expect(m).toContain("Another collector says")
    expect(m).not.toContain("trev")
    expect(decodeURIComponent(claimantMailto("c@x.test", null, s, "RPC-7F3KQ"))).toContain("Hi,")
  })
})

const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status })

describe("on the collector's page", () => {
  it("offers it only when the slab is on someone else's profile", async () => {
    for (const [body, offered] of [[{ error: "That slab is already on another collector's profile.", disputable: true }, true], [{ error: "That slab is already in your profile." }, false]] as const) {
      vi.stubGlobal("fetch", vi.fn(async (_u: string, i?: RequestInit) => (i?.method === "POST" ? reply(body, 409) : reply({ claims: [], complete: true, total: 0 }))))
      render(<MyPhysicalCards />)
      fireEvent.change(await screen.findByLabelText("Cert number"), { target: { value: CERT } })
      fireEvent.submit(screen.getByLabelText("Cert number").closest("form")!)
      expect((await screen.findByTestId("slab-error")).textContent).toBe(body.error)
      expect(screen.queryByRole("button", { name: "This is my slab" }) != null).toBe(offered)
      cleanup()
    }
  })
  it("shows the code and where to send the photo; a failure shows no code", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => reply({ code: "RPC-7F3KQ" }, 201)))
    render(<CertDispute cert={CERT} />)
    fireEvent.click(screen.getByRole("button", { name: "This is my slab" }))
    expect((await screen.findByTestId("cert-dispute-done")).textContent).toContain("RPC-7F3KQ")
    expect(screen.getByRole("link").getAttribute("href")).toMatch(/^mailto:rippackscity@gmail\.com\?subject=.*RPC-7F3KQ/)
    cleanup()
    for (const f of [async () => reply({}, 500), async () => reply({}, 200), async () => { throw new TypeError("offline") }]) {
      vi.stubGlobal("fetch", vi.fn(f))
      render(<CertDispute cert={CERT} />)
      fireEvent.click(screen.getByRole("button", { name: "This is my slab" }))
      await screen.findByTestId("cert-dispute-error")
      expect(screen.queryByTestId("cert-dispute-done")).toBeNull()
      cleanup()
    }
  })
})

describe("the admin page", () => {
  const p = (id: string, username: string) => ({ id, username, email: `${username}@x.test`, email_error: false })
  const d = { id: 7, cert: CERT, code: "RPC-7F3KQ", claimant_id: ME, asked_at: "2026-12-24T20:00:00Z", slab: { subject: "LILLARD", year: "2012", set_name: "PRIZM", grade: "GEM MT 10", added_at: "2026-12-20T20:00:00Z" }, claimant: p(ME, "asker"), holder: p(THEM, "holder") }
  it("asks twice before moving, and says when the slab moved but the request stayed open", async () => {
    localStorage.setItem(ADMIN_TOKEN_KEY, "tok")
    const f = vi.fn(async (_u: string, i?: RequestInit) => (i?.method === "POST" ? reply({ moved: true, closed: false }) : reply({ disputes: [d], unreadable: 0 })))
    vi.stubGlobal("fetch", f)
    render(<CertDisputesClient />)
    fireEvent.click(await screen.findByRole("button", { name: "Move to @asker" }))
    expect(f.mock.calls.some((c) => c[1]?.method === "POST")).toBe(false)
    fireEvent.click(screen.getByRole("button", { name: "Yes, move it to @asker" }))
    expect((await screen.findByTestId("dispute-said")).textContent).toMatch(/now on @asker's profile\..*The slab did move/)
    expect(JSON.parse(String(f.mock.calls.find((c) => c[1]?.method === "POST")![1]!.body))).toEqual({ id: 7, action: "move", holder_id: THEM })
  })
  it("a failed list is an error, never nothing to settle", async () => {
    localStorage.setItem(ADMIN_TOKEN_KEY, "tok")
    vi.stubGlobal("fetch", vi.fn(async () => reply({ error: "x" }, 500)))
    render(<CertDisputesClient />)
    await screen.findByTestId("dispute-error")
    expect(screen.queryByTestId("dispute-none")).toBeNull()
    cleanup()
    vi.stubGlobal("fetch", vi.fn(async () => reply({ disputes: [], unreadable: 0 })))
    render(<CertDisputesClient />)
    await waitFor(() => expect(screen.getByTestId("dispute-none")).toBeTruthy())
  })
})
