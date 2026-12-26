import { describe, it, expect } from "vitest"
import { execFileSync } from "node:child_process"
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"

// `scripts/check-driver-message-leaks.mjs` guards the defect lib/api-error.ts was
// written for: /api/sets caught its error, pulled `err.message`, and returned it to
// the browser, so under the disk-IO band the flagship Set Tracker showed anonymous
// visitors "canceling statement due to statement timeout". The helper existed; the
// discipline of reaching for it did not hold — 73 sites across 57 route files.
//
// ⚠ WHAT MAKES THIS GUARD DIFFERENT FROM A BAN ON THE EXPRESSION, and what these
// tests exist to pin: most of those 73 are CORRECT. Operator surface reached with a
// secret is not browser-reachable, so a driver message there is diagnostic. The
// guard therefore excludes GATED handlers — and the exclusion is PER HANDLER.
// CLAUDE.md records the file-level version of this as a live mistake ("a gated POST
// vouched for the ungated GET beside it"), and it was 4 real handlers here.

const SCRIPT = path.resolve(__dirname, "../scripts/check-driver-message-leaks.mjs")
const REPO = path.resolve(__dirname, "..")

function run(root: string): { code: number; out: string } {
  try {
    const out = execFileSync(process.execPath, [SCRIPT, "--root", root], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    })
    return { code: 0, out }
  } catch (e: any) {
    return { code: e.status ?? 1, out: `${e.stdout ?? ""}${e.stderr ?? ""}` }
  }
}

/** Build a fixture route tree: { "sub/route.ts": "<source>" }. */
function fixture(routes: Record<string, string>): string {
  const dir = mkdtempSync(path.join(tmpdir(), "leakguard-"))
  for (const [rel, body] of Object.entries(routes)) {
    const full = path.join(dir, "app/api", rel)
    mkdirSync(path.dirname(full), { recursive: true })
    writeFileSync(full, body)
  }
  return dir
}

const LEAKY = `return NextResponse.json({ error: err.message }, { status: 500 })`
const GATED = `if (req.headers.get("authorization") !== \`Bearer \${process.env.INGEST_SECRET_TOKEN}\`) return new Response("no", { status: 401 })`

describe("driver-message leak guard — detection", () => {
  it("FAILS on an ungated handler that returns a raw driver message", () => {
    const dir = fixture({
      "x/route.ts": `export async function GET() {\n  ${LEAKY}\n}\n`,
      // a gated sibling file keeps the positive control non-zero
      "y/route.ts": `export async function POST(req) {\n  ${GATED}\n  ${LEAKY}\n}\n`,
    })
    const { code, out } = run(dir)
    expect(code).toBe(1)
    expect(out).toContain("x/route.ts")
  })

  it("PASSES when the only leaks are inside gated handlers", () => {
    const dir = fixture({
      "y/route.ts": `export async function POST(req) {\n  ${GATED}\n  ${LEAKY}\n}\n`,
    })
    expect(run(dir).code).toBe(0)
  })
})

describe("driver-message leak guard — the exclusion is PER HANDLER", () => {
  // ⚠ THE WHOLE REASON THIS GUARD IS HANDLER-SCOPED. A file-level auth grep sees
  // INGEST_SECRET_TOKEN in this file and calls it clean; the GET is wide open.
  // Four real handlers had exactly this shape when the guard was written.
  it("FAILS on an ungated GET even when the POST in the SAME FILE is gated", () => {
    const dir = fixture({
      "mixed/route.ts":
        `export async function GET() {\n  ${LEAKY}\n}\n\n` +
        `export async function POST(req) {\n  ${GATED}\n  ${LEAKY}\n}\n`,
    })
    const { code, out } = run(dir)
    expect(code).toBe(1)
    expect(out).toContain("GET")
    expect(out).toContain("mixed/route.ts")
  })

  it("PASSES when the gate is in the module PREAMBLE, which covers every handler", () => {
    const dir = fixture({
      "pre/route.ts":
        `const TOKEN = process.env.INGEST_SECRET_TOKEN\n\n` +
        `export async function GET() {\n  ${LEAKY}\n}\n` +
        `export async function POST(req) {\n  ${LEAKY}\n}\n`,
    })
    expect(run(dir).code).toBe(0)
  })
})

describe("driver-message leak guard — must not red on correct code", () => {
  it("ignores a handler that uses apiErrorResponse", () => {
    const dir = fixture({
      "ok/route.ts": `export async function GET() {\n  return apiErrorResponse(err, "tag")\n}\n`,
      "y/route.ts": `export async function POST(req) {\n  ${GATED}\n  ${LEAKY}\n}\n`,
    })
    expect(run(dir).code).toBe(0)
  })

  it("ignores a message that is only LOGGED, never returned", () => {
    const dir = fixture({
      "log/route.ts":
        `export async function GET() {\n  console.error(err.message)\n  return apiErrorResponse(err, "t")\n}\n`,
      "y/route.ts": `export async function POST(req) {\n  ${GATED}\n  ${LEAKY}\n}\n`,
    })
    expect(run(dir).code).toBe(0)
  })
})

describe("driver-message leak guard — it cannot pass by inspecting nothing", () => {
  it("FAILS rather than passes when there are no handlers at all", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "leakguard-empty-"))
    const { code, out } = run(dir)
    expect(code).toBe(1)
    expect(out.toLowerCase()).toContain("nothing")
  })
})

describe("driver-message leak guard — it is actually RUN, and the live tree is clean", () => {
  it("is wired into ci.yml as a blocking step", () => {
    const ci = readFileSync(path.join(REPO, ".github/workflows/ci.yml"), "utf8")
    expect(ci).toContain("scripts/check-driver-message-leaks.mjs")
  })

  it("the LIVE app/api tree has zero ungated leaks — a ban at population zero", () => {
    let code = 0
    try {
      execFileSync(process.execPath, [SCRIPT], { encoding: "utf8", cwd: REPO, stdio: ["ignore", "pipe", "pipe"] })
    } catch (e: any) {
      code = e.status ?? 1
    }
    expect(code).toBe(0)
  })
})

// ─────────────────────────────────────────────────────────────────────────────
// `leakSites` strips comments before it looks.
//
// ⚠ Added 2026-08-23 after the detector fired on the PROSE explaining a fix it
// had just accepted: `app/api/top-sales/route.ts` renamed an internal envelope
// field away from `message:` to satisfy this guard, and the comment describing
// WHY quoted the banned shape — so the guard reddened on the documentation,
// minutes after the code satisfied it. At least six guards in this repo have hit
// that trap; the standing rule is that any check greping source for a string
// strips comments first.
//
// ⚠ Stripping can only make this detector fire LESS, so the pair below is what
// keeps it from being a loosening: the comment case must NOT be reported, and a
// real leak on the very next line MUST still be.
// ─────────────────────────────────────────────────────────────────────────────

import { leakSites } from "./helpers/driver-message-leak"

describe("leakSites — comments are not code", () => {
  it("does NOT report a leak that exists only inside a comment", () => {
    const src = [
      "// the shape of a published leak is `message: error.message`, which is why",
      "/* a block comment naming error: err.message must not count either */",
      "const safe = 1",
    ].join("\n")

    expect(leakSites(src)).toEqual([])
  })

  it("STILL reports a real leak on the line after a comment naming one", () => {
    // ⚠ The control that makes the assertion above meaningful. Without it,
    // "strip comments" could be satisfied by a stripper that blanked the file.
    const src = [
      "// documented shape: error: err.message",
      'return NextResponse.json({ error: err.message }, { status: 500 })',
    ].join("\n")

    const hits = leakSites(src)
    expect(hits).toHaveLength(1)
    // ⚠ Line numbers must survive the strip — the shared stripper blanks rather
    // than deletes, and the report is only actionable if it points at the real
    // line.
    expect(hits[0].startsWith("2:"), `expected the hit on line 2, got ${hits[0]}`).toBe(true)
  })

  it("STILL reports a leak on a line that also carries a trailing comment", () => {
    const src = 'return NextResponse.json({ error: err.message }) // known leak'

    expect(leakSites(src)).toHaveLength(1)
  })
})

// ── BOTH SPELLINGS OF THE MEMBER ACCESS (2026-12-26) ──────────────────────────
//
// Every pattern in the helper ended in `(?:\?\.)?\.message`: an optional `?.`
// and then a SECOND dot, so `err.message` matched and `err?.message` could not.
// Ten `detail: err?.message ?? String(err)` sites on the fast-break and Road to
// the Ring routes were green under both tree-walking guards for four months.
// Nothing here had ever fed the detector the optional-chaining form, so each
// spelling is now fed BOTH ways, and the exemptions are fed both ways too.
describe("leakSites — `.message` and `?.message` are the same leak", () => {
  const LEAKS: [string, string][] = [
    ["direct, error key", "return NextResponse.json({ error: err.message })"],
    ["direct, error key, optional", "return NextResponse.json({ error: err?.message })"],
    ["direct, details key, optional", "return NextResponse.json({ details: e?.message })"],
    ["sibling detail", 'return NextResponse.json({ error: "internal_error", detail: err.message })'],
    ["sibling detail, optional", 'return NextResponse.json({ error: "internal_error", detail: err?.message ?? String(err) })'],
    ["sibling reason, optional", 'return NextResponse.json({ error: "x", reason: runErr?.message })'],
    ["interpolated", "return NextResponse.json({ error: `failed: ${err.message}` })"],
    ["interpolated, optional", "return NextResponse.json({ error: `failed: ${err?.message}` })"],
    ["sibling interpolated, optional", 'return NextResponse.json({ error: "x", detail: `failed: ${e?.message}` })'],
    ["inline ternary", 'return NextResponse.json({ error: e instanceof Error ? e.message : "x" })'],
    ["inline ternary, optional", 'return NextResponse.json({ error: e instanceof Error ? e?.message : "x" })'],
    ["held result, error key", "return NextResponse.json({ error: res.error.message })"],
    ["held result, error key, optional", "return NextResponse.json({ error: res?.error?.message })"],
    ["held result, sibling key, optional", 'return NextResponse.json({ error: "x", detail: res?.error?.message })'],
    ["held result, ANY key", "    total: totalRes.error.message,"],
    ["held result, ANY key, optional", "    total: totalRes?.error?.message ?? null,"],
    ["held result two levels down, ANY key", "    variants: legs.variants?.error?.message ?? null,"],
    ["error-named key, inline ternary", "    { ok: true, enrichError: err instanceof Error ? err.message : String(err) },"],
    ["error-named key (snake), inline ternary, optional", "    prices_error: e instanceof Error ? e?.message : null,"],
  ]
  for (const [name, line] of LEAKS) {
    it(`reports: ${name}`, () => {
      expect(leakSites(`${line}\n`)).toEqual([`1: ${line.trim()}`])
    })
  }

  const CLEAN: [string, string][] = [
    ["a domain value under message", "return NextResponse.json({ ok: false, message: result.message })"],
    ["a domain value under message, optional", "return NextResponse.json({ ok: false, message: result?.message })"],
    ["a domain value under error, optional", "return NextResponse.json({ error: payload?.message })"],
    ["a classified code", "    total: legFailure(totalRes),"],
    ["fixed copy", 'return NextResponse.json({ error: "internal_error" })'],
    ["a message that is only logged", 'console.error("[x]", err?.message ?? err)'],
    ["a result's data, not its error", "    total: totalRes?.data?.message ?? null,"],
    ["an error-named key holding fixed copy", '    { ok: true, enrichError: "enrich failed" },'],
    ["an internal envelope under a plain key", "    (e: unknown) => ({ failed: e instanceof Error ? e.message : String(e) }),"],
  ]
  for (const [name, line] of CLEAN) {
    it(`does not report: ${name}`, () => {
      expect(leakSites(`${line}\n`)).toEqual([])
    })
  }

  it("reports an error-named key holding a variable that was ASSIGNED a message earlier", () => {
    const src = [
      "let arrivalFillError: string | null = null",
      "if (fillErr) {",
      "  arrivalFillError = fillErr.message",
      "}",
      "return NextResponse.json({ ok: true, acquisitions_proven_error: arrivalFillError })",
    ].join("\n")
    expect(leakSites(src)).toEqual(["5: return NextResponse.json({ ok: true, acquisitions_proven_error: arrivalFillError })"])
  })

  it("does not report that key once the variable holds a classified code", () => {
    const src = [
      "let arrivalFillError: string | null = null",
      "if (fillErr) {",
      "  arrivalFillError = safeApiError(fillErr).code",
      "}",
      "return NextResponse.json({ ok: true, acquisitions_proven_error: arrivalFillError })",
    ].join("\n")
    expect(leakSites(src)).toEqual([])
  })
})
