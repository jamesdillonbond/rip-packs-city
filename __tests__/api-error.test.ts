import { describe, it, expect } from "vitest"
import { safeApiError, statusForSafeError } from "@/lib/api-error"
import { RPC_READ_TIMEOUT_CODE } from "@/lib/api/bounded-read"

// deep-audit D3. The rule this pins: a driver message never reaches a response
// body. /api/sets returned err.message, the sets page renders body.error verbatim
// under an "ERROR" heading, and under disk-IO saturation that put
// "canceling statement due to statement timeout" on the flagship Top Shot Set
// Tracker for anonymous visitors.

describe("safeApiError", () => {
  it("classifies a PostgrestError statement timeout by SQLSTATE", () => {
    const e = safeApiError({ code: "57014", message: "canceling statement due to statement timeout" })
    expect(e.code).toBe("timeout")
    expect(e.retryable).toBe(true)
  })

  it("never echoes the driver text on any branch", () => {
    const inputs: unknown[] = [
      { code: "57014", message: "canceling statement due to statement timeout" },
      new Error("canceling statement due to statement timeout"),
      { code: "42P01", message: 'relation "mv_topshot_secret_board" does not exist' },
      new Error("Timed out acquiring connection from connection pool"),
      { message: "duplicate key value violates unique constraint sales_2026_pkey" },
      "a bare string",
      null,
    ]
    for (const input of inputs) {
      const out = safeApiError(input)
      expect(out.error).not.toMatch(/canceling statement/i)
      expect(out.error).not.toMatch(/relation "/i)
      expect(out.error).not.toMatch(/mv_topshot_secret_board/i)
      expect(out.error).not.toMatch(/sales_2026_pkey/i)
      expect(out.error).not.toMatch(/connection pool/i)
    }
  })

  it("still catches a timeout that arrives with no SQLSTATE", () => {
    // Not every path preserves `code` — a rethrown Error keeps only the text.
    expect(safeApiError(new Error("canceling statement due to statement timeout")).code).toBe("timeout")
    expect(safeApiError(new Error("Timed out acquiring connection from connection pool")).code).toBe("timeout")
  })

  it("reports a missing relation/function as unavailable, not as the caller's fault", () => {
    expect(safeApiError({ code: "42P01", message: 'relation "x" does not exist' }).code).toBe("unavailable")
    expect(safeApiError({ code: "42883", message: "function y does not exist" }).code).toBe("unavailable")
  })

  it("defaults to the caller's fallback for anything unrecognized", () => {
    const e = safeApiError({ code: "23505", message: "duplicate key" }, "Failed to load sets.")
    expect(e.code).toBe("internal")
    expect(e.error).toBe("Failed to load sets.")
    expect(e.retryable).toBe(false)
  })

  it("survives junk input instead of throwing inside the catch block", () => {
    // This runs INSIDE a catch. If it throws, the route 500s with a stack.
    for (const junk of [null, undefined, 0, "", [], { message: 42 }, { code: 7 }]) {
      expect(() => safeApiError(junk)).not.toThrow()
      expect(typeof safeApiError(junk).error).toBe("string")
    }
  })

  it("maps a timeout to 503 so it stays out of the hard-5xx budget", () => {
    expect(statusForSafeError(safeApiError({ code: "57014" }))).toBe(503)
    expect(statusForSafeError(safeApiError({ code: "23505" }))).toBe(500)
  })

  it("gives the user an action rather than a diagnosis", () => {
    expect(safeApiError({ code: "57014" }).error).toMatch(/try again/i)
  })
})

// ── A BOUND TIMEOUT IS RETRYABLE (2026-09-04) ──────────────────────────────
//
// 🚨 The bug this pins, found in production and not by review. `boundedRead`'s
// timeout resolved `{ message: "[route] read exceeded 8000ms" }` with NO `code`.
// `safeApiError` matches on `code` or on specific message substrings, and that
// message contains none of them — so a bound timeout fell through to the generic
// branch and all **86 routes** pairing the helper with `apiErrorResponse`
// answered `{ code: "internal", retryable: false }` at status **500**, with no
// `Retry-After`.
//
// ⛔ Precisely the OPPOSITE of the bound's purpose: it exists to turn a hang into
// an honest, ACTIONABLE answer, and instead it told the caller the failure was
// permanent. Measured live on /api/collection-stats: **500 at 8.2 s, then 200 at
// 4.0 s on the very next request.**
describe("a client-side read bound classifies as transient, not internal", () => {
  it("maps the bound's own timeout code to a retryable 503", () => {
    const err = { code: RPC_READ_TIMEOUT_CODE, message: "[api/x/y] read exceeded 8000ms" }
    const safe = safeApiError(err)
    expect(safe.code).toBe("timeout")
    expect(safe.retryable).toBe(true)
    expect(statusForSafeError(safe)).toBe(503)
  })

  it("would NOT classify on the message alone — the code is what carries it", () => {
    // The control, and the whole point: strip the code and the exact same
    // timeout goes back to a non-retryable 500. This is the pre-fix behaviour,
    // pinned so nobody "simplifies" the code away again.
    const safe = safeApiError({ message: "[api/x/y] read exceeded 8000ms" })
    expect(safe.code).toBe("internal")
    expect(safe.retryable).toBe(false)
    expect(statusForSafeError(safe)).toBe(500)
  })

  it("still leaks no internal detail in the retryable case", () => {
    const safe = safeApiError({ code: RPC_READ_TIMEOUT_CODE, message: "[api/secret-table] read exceeded 8000ms" })
    expect(safe.error).not.toContain("secret-table")
    expect(safe.error).not.toContain("8000")
  })

  it("a real Postgres statement timeout is unaffected", () => {
    // The no-change control: the pre-existing SQLSTATE path must still work.
    const safe = safeApiError({ code: "57014", message: "canceling statement due to statement timeout" })
    expect(safe.code).toBe("timeout")
    expect(statusForSafeError(safe)).toBe(503)
  })
})

// ─────────────────────────────────────────────────────────────────────────────
// A Supabase-EDGE transport failure is transient, and was being reported as
// permanent (2026-09-18, register #122).
//
// During the platform outage the project origin answered at Cloudflare with a
// 522 page, so a board read got an HTML document where JSON belongs. That
// message carries no SQLSTATE and none of the timeout substrings, so it fell
// through to `{ code: "internal", retryable: false }` at 500 — the same defect
// the RPC_READ_TIMEOUT block pins, through a different door.
//
// ⚠ These assert the STATUS NUMBER and the RETRYABLE FLAG, not merely "an error
// came back" — the vacuous-assertion trap this repo keeps catching. The
// controls below are the load-bearing half: they pin that the match is on
// SPECIFIC tokens, so a future "simplification" to a bare `includes("timeout")`
// or `includes("connection")` reddens here instead of failing open.
// ─────────────────────────────────────────────────────────────────────────────

describe("safeApiError — Supabase edge / transport failures", () => {
  it("classifies the real production 522 message as a retryable 503", () => {
    // Verbatim shape from the Vercel runtime-error cluster.
    const err = new Error(
      "pack_table_rows read failed: <!DOCTYPE html>\n<html>\n<title>supabase.co | 522: Connection timed out</title>"
    )
    const safe = safeApiError(err)
    expect(safe.code).toBe("upstream_unavailable")
    expect(safe.retryable).toBe(true)
    expect(statusForSafeError(safe)).toBe(503)
  })

  it("the DOCTYPE alone is decisive — a DB read that returns a web page is a gateway failure", () => {
    const safe = safeApiError(new Error("totals error: <!DOCTYPE html><html><body>nope</body></html>"))
    expect(safe.code).toBe("upstream_unavailable")
    expect(statusForSafeError(safe)).toBe(503)
  })

  it.each([
    ["fetch failed", "fetch failed"],
    ["socket hang up", "socket hang up"],
    ["ECONNRESET in the message", "read ECONNRESET"],
    ["a 524 edge page", "<html>cloudflare 524: a timeout occurred</html>"],
  ])("treats %s as transient", (_label, message) => {
    const safe = safeApiError(new Error(message))
    expect(safe.retryable).toBe(true)
    expect(statusForSafeError(safe)).toBe(503)
  })

  it("reads a node errno off the error CODE, not just the message", () => {
    const safe = safeApiError({ code: "UND_ERR_CONNECT_TIMEOUT", message: "" })
    expect(safe.code).toBe("upstream_unavailable")
    expect(statusForSafeError(safe)).toBe(503)
  })

  it("publishes no upstream detail — the HTML never reaches the body", () => {
    const safe = safeApiError(
      new Error("secret_table read failed: <!DOCTYPE html><title>supabase.co | 522: Connection timed out</title>")
    )
    expect(safe.error).not.toContain("secret_table")
    expect(safe.error).not.toContain("DOCTYPE")
    expect(safe.error).not.toContain("supabase")
    expect(safe.error).not.toContain("522")
  })

  // ── CONTROLS: the match must stay narrow ──────────────────────────────────

  it("CONTROL — an unrelated internal error is still a non-retryable 500", () => {
    const safe = safeApiError(new Error("could not build the pack table"))
    expect(safe.code).toBe("internal")
    expect(safe.retryable).toBe(false)
    expect(statusForSafeError(safe)).toBe(500)
  })

  it.each([
    ["the bare word timeout", "the request hit a timeout building the board"],
    ["the bare word connection", "no connection between these two editions"],
    ["a 522 that is not an error code", "this edition sold 522 times"],
  ])("CONTROL — %s must NOT be classified transient", (_label, message) => {
    const safe = safeApiError(new Error(message))
    expect(safe.code).toBe("internal")
    expect(safe.retryable).toBe(false)
    expect(statusForSafeError(safe)).toBe(500)
  })

  it("CONTROL — the pre-existing branches are unchanged", () => {
    expect(safeApiError({ code: "57014", message: "canceling statement due to statement timeout" }).code).toBe("timeout")
    expect(safeApiError({ code: "42P01", message: "relation x does not exist" }).code).toBe("unavailable")
  })
})

// 2026-11-28: Top Shot GraphQL answered HTTP 530 for ~7 min and
// /api/pack-listings published it as `internal`, non-retryable, at 500.
describe("safeApiError — a third-party HTTP 5xx/429 is transient, not internal", () => {
  it("classifies the real production message as a retryable 503", () => {
    const safe = safeApiError(new Error("pack listings HTTP 530"))
    expect(safe.code).toBe("upstream_unavailable")
    expect(safe.retryable).toBe(true)
    expect(statusForSafeError(safe)).toBe(503)
  })

  it.each([
    "Flow REST HTTP 503: upstream busy",
    "Top Shot GQL HTTP 502: <html>bad gateway</html>",
    "ME activities HTTP 429: rate limited",
    "script HTTP 500",
    // the GraphQL clients' shape, no HTTP token (11-26 ufc-set-progress 500)
    "username lookup failed: atlas: bad_username; gql: Top Shot GraphQL failed with 530. Response body: <head>",
    "NFL All Day GraphQL failed with 502. Response body: x",
    "External market adapter failed with 429",
  ])("covers the other throw-site prefixes: %s", (message) => {
    expect(safeApiError(new Error(message)).code).toBe("upstream_unavailable")
  })

  it("names no cause it cannot know — not the database, not the status", () => {
    const safe = safeApiError(new Error("pack listings HTTP 530"))
    expect(safe.error).not.toMatch(/database/i)
    expect(safe.error).not.toContain("530")
    expect(safe.error).not.toContain("pack listings")
  })

  it.each([
    ["a 4xx is our request being wrong", "listed read HTTP 404"],
    ["a 400 likewise", "Flow script HTTP 400: invalid argument"],
    ["a status with no HTTP token", "this edition sold 530 times"],
    ["a status run into other digits", "pack listings HTTP 5030"],
    ["a GraphQL 4xx is our request being wrong", "Top Shot GraphQL failed with 400. Response body: x"],
    ["a 'failed with' count that is not a status", "backfill failed with 5300 rows left"],
  ])("CONTROL — %s stays a non-retryable 500", (_label, message) => {
    const safe = safeApiError(new Error(message))
    expect(safe.code).toBe("internal")
    expect(safe.retryable).toBe(false)
    expect(statusForSafeError(safe)).toBe(500)
  })

  it("CONTROL — the Supabase 522 page keeps its own, more specific copy", () => {
    const safe = safeApiError(new Error("read failed: <!DOCTYPE html><title>supabase.co | 522: Connection timed out</title> HTTP 522"))
    expect(safe.error).toMatch(/database/)
  })
})

// 2026-12-22: /api/ufc/moment-chain bounds its Aptos indexer call with
// AbortSignal.timeout(10_000); the bound firing was published as `internal`,
// non-retryable, at 500 (3 visitors in 24 h).
describe("safeApiError — our own bound on a third-party fetch firing is transient, not internal", () => {
  it("classifies the real AbortSignal.timeout rejection as a retryable 503", async () => {
    // the real thing, not a hand-built look-alike: a signal that has timed out
    const signal = AbortSignal.timeout(1)
    await new Promise((r) => setTimeout(r, 15))
    expect(signal.aborted).toBe(true)
    const safe = safeApiError(signal.reason)
    expect(safe.code).toBe("upstream_unavailable")
    expect(safe.retryable).toBe(true)
    expect(statusForSafeError(safe)).toBe(503)
  })

  it("still classifies it when a caller re-threw the message inside its own text", () => {
    expect(safeApiError(new Error("aptos indexer: The operation was aborted due to timeout")).code).toBe("upstream_unavailable")
  })

  it("names no cause it cannot know", () => {
    const safe = safeApiError(Object.assign(new Error("The operation was aborted due to timeout"), { name: "TimeoutError" }))
    expect(safe.error).not.toMatch(/database|aptos|abort/i)
  })

  it.each([
    ["an abort with no timeout (the visitor left, or a caller cancelled)", Object.assign(new Error("This operation was aborted"), { name: "AbortError" })],
    ["the bare word timeout in unrelated text", new Error("unexpected timeout value in config")],
    ["an ordinary TypeError", new TypeError("Cannot read properties of undefined")],
  ])("CONTROL — %s stays a non-retryable 500", (_label, err) => {
    const safe = safeApiError(err)
    expect(safe.code).toBe("internal")
    expect(safe.retryable).toBe(false)
    expect(statusForSafeError(safe)).toBe(500)
  })
})

