import { readdirSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

// 2026-12-26. The MFL, Ballerz and Sneakerz readers (`lib/flow-items/`) hand a failed
// read back as `{ ok: false }`; their pages show "couldn't load" and, until this change,
// nothing was logged anywhere: 79 bounded reads in seven files with no log call in any of
// them. `loggedBoundedRead` writes one line for a failed read and none for an answer.
//
// Three parts: the helper by itself; two real readers end to end (the database stood in
// for, `boundedRead` real); and a walk of `lib/flow-items/` that fails a reader which
// goes back to the silent helper.

type Result = { data?: unknown; error?: unknown; count?: number | null }
const db = vi.hoisted(() => ({ queue: [] as Array<Result | Error> }))

function builder() {
  const b: Record<string, unknown> = {}
  for (const m of ["from", "select", "eq", "gt", "gte", "lte", "in", "ilike", "not", "or", "order", "range", "limit", "maybeSingle", "single", "rpc"]) {
    b[m] = () => b
  }
  b.then = (res: (v: Result) => unknown, rej: (e: unknown) => unknown) => {
    const next = db.queue.shift() ?? { data: null, error: null }
    return next instanceof Error ? Promise.reject(next).then(res, rej) : Promise.resolve(next).then(res, rej)
  }
  return b
}

vi.mock("@/lib/supabase", () => ({ supabaseAdmin: new Proxy({}, { get: (_t, k) => (builder() as Record<string, unknown>)[k as string] }) }))

import { loggedBoundedRead } from "@/lib/api/logged-bounded-read"
import { RPC_READ_TIMEOUT_CODE } from "@/lib/api/bounded-read"
import { readBallerz, readItemOverview, readSales } from "@/lib/flow-items/read"
import { MFL_COLLECTION_ID } from "@/lib/flow-items/registry"

let errorSpy: ReturnType<typeof vi.spyOn>
const lines = (): string[] => errorSpy.mock.calls.map((c: unknown[]) => String(c[0]))

beforeEach(() => {
  db.queue = []
  errorSpy = vi.spyOn(console, "error").mockImplementation(() => {})
})
afterEach(() => {
  errorSpy.mockRestore()
})

describe("loggedBoundedRead: one line for a failed read", () => {
  it("writes the label, the code and the message for an error the read returned", async () => {
    const error = { code: "57014", message: "canceling statement due to statement timeout" }
    const out = await loggedBoundedRead(Promise.resolve({ data: null, error }), "flow-items/overview")
    expect(out.error).toBe(error)
    expect(lines()).toEqual(["[flow-items/overview] read failed (57014): canceling statement due to statement timeout"])
  })

  it("writes a line when the read outruns its budget, with the timeout code", async () => {
    const out = await loggedBoundedRead(new Promise(() => {}), "flow-items/slow", 15)
    expect(out.data).toBeNull()
    expect(out.error.code).toBe(RPC_READ_TIMEOUT_CODE)
    expect(lines()).toEqual([`[flow-items/slow] read failed (${RPC_READ_TIMEOUT_CODE}): [flow-items/slow] read exceeded 15ms`])
  })

  it("takes the budget from an options object too", async () => {
    const out = await loggedBoundedRead(new Promise(() => {}), "flow-items/slow", { timeoutMs: 12 })
    expect(out.error.message).toBe("[flow-items/slow] read exceeded 12ms")
    expect(lines()).toHaveLength(1)
  })

  it("writes a line when the read rejects, and still resolves", async () => {
    const out = await loggedBoundedRead(Promise.reject(new TypeError("fetch failed")), "flow-items/net")
    expect(out.data).toBeNull()
    expect(lines()).toEqual(["[flow-items/net] read failed (no code): fetch failed"])
  })

  it("keeps the line to the first line of the message and bounds its length", async () => {
    const error = { code: "XX000", message: `first line\nsecond line with a secret ${"x".repeat(900)}` }
    await loggedBoundedRead(Promise.resolve({ data: null, error }), "L".repeat(200))
    const [line] = lines()
    expect(line).toContain("read failed (XX000): first line")
    expect(line).not.toContain("second line")
    expect(line.length).toBeLessThan(200)
  })

  it("cannot throw on an error it cannot print, and returns what the read returned", async () => {
    const circular: Record<string, unknown> = {}
    circular.self = circular
    const hostile = { get code(): string { throw new Error("boom") } }
    for (const error of [circular, hostile, "a bare string", 42, { message: "" }]) {
      const out = await loggedBoundedRead(Promise.resolve({ data: null, error }), "flow-items/odd")
      expect(out.error).toBe(error)
    }
    // Every one of the five is a failed read and every one leaves a line, the unreadable one included.
    expect(lines()).toHaveLength(5)
    for (const line of lines()) expect(line.startsWith("[flow-items/odd] read failed (")).toBe(true)
    expect(lines()[1]).toBe("[flow-items/odd] read failed (no code): an error that could not be printed")
    expect(lines()[2]).toBe("[flow-items/odd] read failed (no code): a bare string")
  })
})

describe("loggedBoundedRead: no line for an answer", () => {
  it("writes nothing when the read worked, and returns it untouched", async () => {
    const settled = { data: [{ id: 1 }], error: null, count: 7 }
    const out = await loggedBoundedRead(Promise.resolve(settled), "flow-items/ok")
    expect(out).toBe(settled)
    expect(lines()).toEqual([])
  })

  it("writes nothing for .single() that matched no row", async () => {
    const error = { code: "PGRST116", details: "The result contains 0 rows", message: "JSON object requested, multiple (or no) rows returned" }
    await loggedBoundedRead(Promise.resolve({ data: null, error }), "flow-items/one")
    expect(lines()).toEqual([])
  })

  it("DOES write for the same code when more than one row matched: that is a fault", async () => {
    const error = { code: "PGRST116", details: "Results contain 2 rows, application/vnd.pgrst.object+json requires 1 row", message: "JSON object requested, multiple (or no) rows returned" }
    await loggedBoundedRead(Promise.resolve({ data: null, error }), "flow-items/one")
    expect(lines()).toHaveLength(1)
  })

  it("writes nothing when the caller says the error is an answer, and does when it says it is not", async () => {
    const error = { code: "PGRST103", message: "Requested range not satisfiable" }
    await loggedBoundedRead(Promise.resolve({ data: null, error }), "flow-items/page", { isAnswer: () => true })
    expect(lines()).toEqual([])
    await loggedBoundedRead(Promise.resolve({ data: null, error }), "flow-items/page", { isAnswer: () => false })
    expect(lines()).toEqual(["[flow-items/page] read failed (PGRST103): Requested range not satisfiable"])
  })

  it("treats a predicate that throws as 'not an answer'", async () => {
    const error = { code: "PGRST103", message: "Requested range not satisfiable" }
    const out = await loggedBoundedRead(Promise.resolve({ data: null, error }), "flow-items/page", {
      isAnswer: () => {
        throw new Error("predicate broke")
      },
    })
    expect(out.error).toBe(error)
    expect(lines()).toHaveLength(1)
  })
})

describe("the flow-items readers, end to end", () => {
  it("a failed overview read is { ok: false } AND leaves a line", async () => {
    db.queue.push({ data: null, error: { code: "57014", message: "canceling statement due to statement timeout" } })
    const out = await readItemOverview(MFL_COLLECTION_ID)
    expect(out.ok).toBe(false)
    expect(lines()).toEqual(["[flow-items/overview] read failed (57014): canceling statement due to statement timeout"])
  })

  it("a page past the end of the sales list is an empty page and leaves NO line", async () => {
    db.queue.push({ data: null, error: { code: "PGRST103", message: "Requested range not satisfiable" }, count: null })
    const out = await readSales(MFL_COLLECTION_ID, { offset: 500, limit: 25 })
    expect(out).toEqual({ ok: true, value: { rows: [], total: null } })
    expect(lines()).toEqual([])
  })

  it("the same code at offset 0 is a failed read and leaves a line", async () => {
    db.queue.push({ data: null, error: { code: "PGRST103", message: "Requested range not satisfiable" }, count: null })
    const out = await readSales(MFL_COLLECTION_ID, { offset: 0, limit: 25 })
    expect(out.ok).toBe(false)
    expect(lines()).toEqual(["[flow-items/sales] read failed (PGRST103): Requested range not satisfiable"])
  })

  it("the Ballerz catalog: past the end is silent, a timeout is not", async () => {
    db.queue.push({ data: null, error: { code: "PGRST103", message: "Requested range not satisfiable" }, count: null })
    expect((await readBallerz({ offset: 96 })).ok).toBe(true)
    expect(lines()).toEqual([])
    db.queue.push({ data: null, error: { code: "57014", message: "canceling statement due to statement timeout" }, count: null })
    expect((await readBallerz({ offset: 96 })).ok).toBe(false)
    expect(lines()).toEqual(["[flow-items/ballerz] read failed (57014): canceling statement due to statement timeout"])
  })

  it("a successful read leaves no line", async () => {
    db.queue.push({ data: { days: 30, by_kind: {}, buyers: 0, last_sale_at: null, first_sale_at: null }, error: null })
    const out = await readItemOverview(MFL_COLLECTION_ID)
    expect(out.ok).toBe(true)
    expect(lines()).toEqual([])
  })
})

describe("lib/flow-items: no reader goes back to the silent helper", () => {
  const dir = join(process.cwd(), "lib", "flow-items")
  const files = readdirSync(dir).filter((f) => f.endsWith(".ts") && !f.endsWith(".test.ts"))
  const src = (f: string) => readFileSync(join(dir, f), "utf8")
  const reads = files.filter((f) => /boundedRead\s*\(/.test(src(f)))

  it("the walk sees the directory", () => {
    // 2026-12-26: 30-odd files, seven of them with bounded reads. A walk that finds no file is broken, not clean.
    expect(files.length).toBeGreaterThan(10)
    expect(files).toContain("read.ts")
  })

  it("every file that makes a bounded read imports the logged one", () => {
    const silent = reads.filter((f) => /from\s+["']@\/lib\/api\/bounded-read["']/.test(src(f)) && /\bboundedRead\b[^}]*\}\s*from\s+["']@\/lib\/api\/bounded-read["']/.test(src(f)))
    expect(silent, `these readers import the helper that logs nothing; import loggedBoundedRead from "@/lib/api/logged-bounded-read": ${silent.join(", ")}`).toEqual([])
    for (const f of reads) {
      expect(src(f), `${f} calls boundedRead( but does not import the logged one`).toMatch(/loggedBoundedRead\s+as\s+boundedRead\s*\}\s*from\s+["']@\/lib\/api\/logged-bounded-read["']/)
    }
  })

  it("the three counted pages each name the past-the-end answer", () => {
    for (const [file, label] of [["read.ts", "flow-items/sales"], ["read.ts", "flow-items/ballerz"], ["sneakerz-read.ts", "flow-items/sneakerz"]] as const) {
      const line = src(file).split("\n").find((l) => l.includes(`"${label}"`) && l.includes("boundedRead("))
      expect(line, `${file}: the ${label} read`).toBeDefined()
      expect(line).toContain("isAnswer: (e) => isPageBeyondTheEnd(e, offset)")
    }
  })
})
