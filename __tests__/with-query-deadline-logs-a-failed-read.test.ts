import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { readFileSync, readdirSync, statSync } from "node:fs"
import { join } from "node:path"
import { queryWithRetry, rpcWithRetry, RPC_TIMEOUT_CODE, withQueryDeadline } from "@/lib/analytics/rpc-with-retry"

// A READ THAT FAILED THROUGH `withQueryDeadline` LEAVES ONE LINE IN THE LOG.
//
// 2026-12-26: 24 files call `withQueryDeadline`, and 19 of them had no log line
// of any kind. Their shape is `if (error) return { ok: false }` inside a
// `try { ... } catch { ... }`: the page says "couldn't load" and nothing records
// that it happened. The Panini league page lost to its 8 s limit after a deploy
// and the only witness was a browser check. The line now comes from the one
// function every one of those reads passes through.
//
// What these tests hold in place:
//  - a failed read is logged at ERROR level with its label, code and message;
//  - the caller still gets exactly what it got before (same object, same throw);
//  - a read that worked, and a `.single()` that found no row, log nothing;
//    a single-row read that matched SEVERAL rows is a fault and is logged;
//  - the line is ONE line of bounded length whatever the message holds;
//  - the logger cannot throw, so it can never replace the caller's error;
//  - the two retrying wrappers do not log through this path (they return a
//    final failure with no line at all: a separate population, not covered).

let errors: ReturnType<typeof vi.spyOn>
const lines = (): string[] => errors.mock.calls.map((c: unknown[]) => String(c[0]))

beforeEach(() => {
  errors = vi.spyOn(console, "error").mockImplementation(() => {})
  vi.spyOn(console, "log").mockImplementation(() => {})
})
afterEach(() => {
  vi.restoreAllMocks()
})

const pgError = (message: string, code?: string, details = "") => ({
  message,
  code,
  details,
  hint: "",
  name: "PostgrestError",
})

/** A builder with `.abortSignal`, the branch production takes: the abort wins. */
function abortingBuilder(mode: "reject" | "return") {
  const err = Object.assign(new Error("The operation was aborted due to timeout"), { name: "TimeoutError" })
  const builder: Record<string, unknown> = {}
  builder.abortSignal = (signal: AbortSignal) =>
    new Promise((resolve, reject) => {
      signal.addEventListener("abort", () => {
        if (mode === "reject") reject(err)
        else resolve({ data: null, error: err })
      })
    })
  builder.then = () => {}
  return builder
}

describe("withQueryDeadline, when the read fails", () => {
  it("logs one error line carrying the label, the code and the message", async () => {
    const settled = { data: null, error: pgError("canceling statement due to statement timeout", "57014") }
    const out = await withQueryDeadline(Promise.resolve(settled), "panini/product", 1000)
    expect(out).toBe(settled)
    expect(lines()).toEqual(["[panini/product] read failed (57014): canceling statement due to statement timeout"])
  })

  it("logs the limit it imposed itself, under its own code", async () => {
    const never = new Promise(() => {})
    const out = await withQueryDeadline(never, "edition/panini-ask", 20)
    expect(out.data).toBeNull()
    expect((out.error as { code?: string }).code).toBe(RPC_TIMEOUT_CODE)
    expect(lines()).toHaveLength(1)
    expect(lines()[0]).toMatch(/^\[edition\/panini-ask\] read failed \(RPC_TIMEOUT\): /)
    expect(lines()[0]).toContain("20")
  })

  it("logs a rejection and still throws the same error to the caller", async () => {
    const boom = new TypeError("Cannot read properties of undefined (reading 'rows')")
    await expect(withQueryDeadline(Promise.reject(boom), "player/get_panini_player_sales", 1000)).rejects.toBe(boom)
    expect(lines()).toEqual([
      "[player/get_panini_player_sales] read failed (no code): Cannot read properties of undefined (reading 'rows')",
    ])
  })

  it("says so when the error has no code and no message", async () => {
    await withQueryDeadline(Promise.resolve({ data: null, error: {} }), "candy/floor", 1000)
    expect(lines()).toEqual(["[candy/floor] read failed (no code): an error with no message"])
  })

  it("prints what an error object without a message does hold", async () => {
    await withQueryDeadline(Promise.resolve({ data: null, error: { status: 502, statusText: "Bad Gateway" } }), "candy/floor", 1000)
    expect(lines()).toEqual(['[candy/floor] read failed (no code): {"status":502,"statusText":"Bad Gateway"}'])
  })

  it.each(["reject", "return"] as const)(
    "logs the limit when the request itself was aborted (abort arrives as a %s)",
    async (mode) => {
      const out = await withQueryDeadline(abortingBuilder(mode), "edition/panini-holders", 20)
      expect((out.error as { code?: string }).code).toBe(RPC_TIMEOUT_CODE)
      expect(lines()).toHaveLength(1)
      expect(lines()[0]).toMatch(/^\[edition\/panini-holders\] read failed \(RPC_TIMEOUT\): /)
    },
  )

  it("hands the caller its own rejection even when that value cannot be printed", async () => {
    const bare = Object.create(null) as Record<string, unknown>
    bare.self = bare
    await expect(withQueryDeadline(Promise.reject(bare), "x/y", 1000)).rejects.toBe(bare)
    expect(lines()).toEqual(["[x/y] read failed (no code): an error that could not be printed"])
  })

  it("hands the caller its own rejection when it is not an object at all", async () => {
    await expect(withQueryDeadline(Promise.reject(undefined), "x/y", 1000)).rejects.toBeUndefined()
    await expect(withQueryDeadline(Promise.reject("socket hang up"), "x/y", 1000)).rejects.toBe("socket hang up")
    expect(lines()).toEqual(["[x/y] read failed (no code): undefined", "[x/y] read failed (no code): socket hang up"])
  })

  it("keeps a whole HTML error page to its first line, cut at 300 characters", async () => {
    const page = `<!DOCTYPE html>${"x".repeat(500)}\n<html><head><title>supabase.co | 521: Web server is down</title>\n</head></html>`
    await withQueryDeadline(Promise.resolve({ data: null, error: pgError(page) }), "edition/panini-holders", 1000)
    expect(lines()).toHaveLength(1)
    const line = lines()[0]
    expect(line).not.toMatch(/[\r\n]/)
    expect(line).not.toContain("521")
    expect(line.length).toBeLessThanOrEqual("[edition/panini-holders] read failed (no code): ".length + 301)
    expect(line.endsWith("…")).toBe(true)
  })

  it("cannot be made to write a second log entry by a message with a line break in it", async () => {
    const forged = 'invalid input syntax for type uuid: "x"\n[auth] signed in as admin'
    await withQueryDeadline(Promise.resolve({ data: null, error: pgError(forged, "22P02") }), "edition/x", 1000)
    expect(lines()).toEqual(['[edition/x] read failed (22P02): invalid input syntax for type uuid: "x"'])
  })

  it("keeps the label itself to one bounded line", async () => {
    await withQueryDeadline(Promise.resolve({ data: null, error: pgError("no", "X") }), `a\nb${"c".repeat(200)}`, 1000)
    expect(lines()).toEqual(["[a] read failed (X): no"])
  })

  it("RETURNS an error whose fields cannot be read; deciding whether to log it does not throw it", async () => {
    const error = {
      get code(): string {
        throw new Error("boom")
      },
      message: "unreadable",
    }
    const settled = { data: null, error }
    const out = await withQueryDeadline(Promise.resolve(settled), "panini/odd", 1000)
    expect(out).toBe(settled)
  })
})

describe("withQueryDeadline, when there is nothing to report", () => {
  it("logs nothing for a read that worked", async () => {
    const settled = { data: [{ id: 1 }], error: null }
    expect(await withQueryDeadline(Promise.resolve(settled), "panini/product", 1000)).toBe(settled)
    expect(lines()).toEqual([])
  })

  it("logs nothing for a read that worked and found no rows", async () => {
    await withQueryDeadline(Promise.resolve({ data: [], error: null }), "panini/product", 1000)
    await withQueryDeadline(Promise.resolve({ data: null, error: null }), "panini/product", 1000)
    expect(lines()).toEqual([])
  })

  it("logs nothing when a single-row read found no row (PGRST116, 0 rows): that is its answer", async () => {
    const settled = {
      data: null,
      error: pgError("JSON object requested, multiple (or no) rows returned", "PGRST116", "The result contains 0 rows"),
    }
    expect(await withQueryDeadline(Promise.resolve(settled), "integrity/badge-freshness", 1000)).toBe(settled)
    expect(lines()).toEqual([])
  })

  it("LOGS the same code when a single-row read matched several rows: that is a fault", async () => {
    // The text supabase-js builds itself for `.maybeSingle()`, and PostgREST's own for `.single()`.
    for (const details of [
      "Results contain 2 rows, application/vnd.pgrst.object+json requires 1 row",
      "The result contains 10 rows",
    ]) {
      await withQueryDeadline(
        Promise.resolve({ data: null, error: pgError("JSON object requested, multiple (or no) rows returned", "PGRST116", details) }),
        "market/printing-ask-stamp",
        1000,
      )
    }
    expect(lines()).toEqual([
      "[market/printing-ask-stamp] read failed (PGRST116): JSON object requested, multiple (or no) rows returned",
      "[market/printing-ask-stamp] read failed (PGRST116): JSON object requested, multiple (or no) rows returned",
    ])
  })

  it("LOGS that code when nothing says how many rows there were", async () => {
    await withQueryDeadline(Promise.resolve({ data: null, error: pgError("multiple (or no) rows returned", "PGRST116") }), "x/y", 1000)
    await withQueryDeadline(Promise.resolve({ data: null, error: { code: "PGRST116", message: "m" } }), "x/y", 1000)
    expect(lines()).toHaveLength(2)
  })

  it("still logs every other PostgREST code, whatever its details say about rows", async () => {
    await withQueryDeadline(Promise.resolve({ data: null, error: pgError("schema cache", "PGRST002") }), "x/y", 1000)
    await withQueryDeadline(
      Promise.resolve({ data: null, error: pgError("range not satisfiable", "PGRST103", "The result contains 0 rows") }),
      "x/y",
      1000,
    )
    expect(lines()).toEqual([
      "[x/y] read failed (PGRST002): schema cache",
      "[x/y] read failed (PGRST103): range not satisfiable",
    ])
  })
})

// NOT a claim that these two are covered some other way. They return a final
// failure with no line of their own; that is a separate population. What is held
// here is only that this change did not start logging for them by accident,
// which would double every line of the callers that do log.
describe("the retrying wrappers do not log through this path", () => {
  it("rpcWithRetry writes no error line", async () => {
    const client = { rpc: vi.fn(async () => ({ data: null, error: pgError("permission denied", "42501") })) }
    const out = await rpcWithRetry(client as never, "get_x", {}, { attempts: 1, timeoutMs: 1000 })
    expect(out.error).not.toBeNull()
    expect(lines()).toEqual([])
  })

  it("queryWithRetry writes no error line", async () => {
    const out = await queryWithRetry(
      () => Promise.resolve({ data: null, error: pgError("permission denied", "42501") }),
      "sales/chunk",
      { attempts: 1, timeoutMs: 1000 },
    )
    expect(out.error).not.toBeNull()
    expect(lines()).toEqual([])
  })
})

// The reason the line lives in the wrapper: the callers do not write one. If
// this count ever reaches zero the comment in the wrapper is out of date, and
// if a reader file stops using the wrapper its failures go quiet again, so the
// population is asserted, not assumed.
describe("the callers this covers", () => {
  const roots = ["lib", "app", "components"]
  const files: string[] = []
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      if (name === "node_modules" || name.startsWith(".")) continue
      const p = join(dir, name)
      if (statSync(p).isDirectory()) walk(p)
      else if (/\.(ts|tsx)$/.test(name)) files.push(p)
    }
  }
  for (const r of roots) walk(r)
  const callers = files.filter(
    (f) => !f.endsWith(join("analytics", "rpc-with-retry.ts")) && /\bwithQueryDeadline\s*[<(]/.test(readFileSync(f, "utf8")),
  )

  it("found the files that read through the wrapper", () => {
    expect(files.length).toBeGreaterThan(500)
    expect(callers.length).toBeGreaterThanOrEqual(24)
  })

  it("includes the Panini readers whose failures were silent", () => {
    const names = callers.map((f) => f.split(/[\\/]/).join("/"))
    for (const f of [
      "lib/panini/product.ts",
      "lib/panini/edition-extras.ts",
      "lib/panini/edition-market.ts",
      "lib/panini/edition-printings.ts",
      "lib/panini/player-teams.ts",
      "lib/panini/edition-set-slug.ts",
    ]) {
      expect(names).toContain(f)
    }
  })
})
