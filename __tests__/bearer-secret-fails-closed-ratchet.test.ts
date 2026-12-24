import { describe, it, expect, afterEach } from "vitest"
import { readFileSync, readdirSync, statSync } from "node:fs"
import { join } from "node:path"
import { bearerMatches, constantTimeEqual, tokenMatches } from "@/lib/auth/bearer-secret"
import { stripComments } from "../scripts/lib/strip-comments.mjs"

describe("tokenMatches — the bare ?token= form (review S4, 2026-10-11)", () => {
  it("fails closed when the secret is unset, and never matches the literal 'undefined'", () => {
    delete process.env.TEST_SECRET_A
    expect(tokenMatches("undefined", "TEST_SECRET_A")).toBe(false)
    expect(tokenMatches("", "TEST_SECRET_A")).toBe(false)
    expect(tokenMatches(null, "TEST_SECRET_A")).toBe(false)
  })
  it("matches the bare secret, not a Bearer-prefixed one", () => {
    process.env.TEST_SECRET_A = "s3cret"
    expect(tokenMatches("s3cret", "TEST_SECRET_A")).toBe(true)
    expect(tokenMatches("Bearer s3cret", "TEST_SECRET_A")).toBe(false)
    expect(tokenMatches("s3cre", "TEST_SECRET_A")).toBe(false)
    delete process.env.TEST_SECRET_A
  })
})

describe("constantTimeEqual (review S4, 2026-10-11)", () => {
  it("is plain equality in outcome", () => {
    expect(constantTimeEqual("", "")).toBe(true)
    expect(constantTimeEqual("Bearer abc", "Bearer abc")).toBe(true)
    expect(constantTimeEqual("Bearer abc", "Bearer abd")).toBe(false)
    expect(constantTimeEqual("Bearer abc", "Bearer ab")).toBe(false)
    expect(constantTimeEqual("Bearer ab", "Bearer abc")).toBe(false)
    expect(constantTimeEqual("a", "")).toBe(false)
    // A longer input whose prefix matches is not "closer": still false.
    expect(constantTimeEqual("Bearer abc!", "Bearer abc")).toBe(false)
  })
  it("compares every configured secret even after a match (no early return on the first hit)", () => {
    // Pinned by shape: the helper must not short-circuit, so a match on the
    // FIRST secret cannot be distinguished from a match on the SECOND by the
    // number of comparisons. Both orders must agree.
    process.env.TEST_SECRET_A = "a"
    process.env.TEST_SECRET_B = "b"
    expect(bearerMatches("Bearer a", "TEST_SECRET_A", "TEST_SECRET_B")).toBe(true)
    expect(bearerMatches("Bearer a", "TEST_SECRET_B", "TEST_SECRET_A")).toBe(true)
    expect(bearerMatches("Bearer c", "TEST_SECRET_A", "TEST_SECRET_B")).toBe(false)
    delete process.env.TEST_SECRET_A
    delete process.env.TEST_SECRET_B
  })
})

// A secret compare written as `auth !== \`Bearer ${process.env.X}\`` FAILS OPEN:
// with X unset, the literal header "Bearer undefined" passes. The OR form opens
// if EITHER secret is unset. 27 routes carried it on 2026-10-09 (latent: every
// var is set in production). They now use lib/auth/bearer-secret.ts, and this
// ratchet bans the bare compare in app/ at ZERO.

describe("bearerMatches", () => {
  const saved = { ...process.env }
  afterEach(() => {
    process.env = { ...saved }
  })

  it("matches the configured secret", () => {
    process.env.TEST_SECRET_A = "s3cret"
    expect(bearerMatches("Bearer s3cret", "TEST_SECRET_A")).toBe(true)
    expect(bearerMatches("Bearer nope", "TEST_SECRET_A")).toBe(false)
  })

  it("FAILS CLOSED when the secret is unset or empty — 'Bearer undefined' and 'Bearer ' never pass", () => {
    delete process.env.TEST_SECRET_A
    expect(bearerMatches("Bearer undefined", "TEST_SECRET_A")).toBe(false)
    process.env.TEST_SECRET_A = ""
    expect(bearerMatches("Bearer ", "TEST_SECRET_A")).toBe(false)
    expect(bearerMatches("Bearer undefined", "TEST_SECRET_A")).toBe(false)
  })

  it("with two names, an unset one cannot open the route while the other still works", () => {
    delete process.env.TEST_SECRET_A
    process.env.TEST_SECRET_B = "b"
    expect(bearerMatches("Bearer undefined", "TEST_SECRET_A", "TEST_SECRET_B")).toBe(false)
    expect(bearerMatches("Bearer b", "TEST_SECRET_A", "TEST_SECRET_B")).toBe(true)
  })

  it("a missing header never matches", () => {
    process.env.TEST_SECRET_A = "x"
    expect(bearerMatches(null, "TEST_SECRET_A")).toBe(false)
    expect(bearerMatches(undefined, "TEST_SECRET_A")).toBe(false)
    expect(bearerMatches("", "TEST_SECRET_A")).toBe(false)
  })
})

// The bare compare, on a line that does not first test that same env var.
const BARE = /[=!]==\s*`Bearer \$\{process\.env\.(\w+)\}`/
export function bareSecretCompares(src: string): string[] {
  const hits: string[] = []
  for (const line of src.split("\n")) {
    const m = line.match(BARE)
    if (!m) continue
    const name = m[1]
    const guarded = new RegExp(`process\\.env\\.${name}\\s*&&|!process\\.env\\.${name}\\s*\\|\\|`).test(line)
    if (!guarded) hits.push(line.trim())
  }
  return hits
}

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name)
    if (statSync(p).isDirectory()) walk(p, out)
    else if (/\.(ts|tsx)$/.test(name)) out.push(p)
  }
  return out
}

describe("no bare `Bearer ${process.env.X}` compare in app/", () => {
  const files = walk("app")
  it("inspects a real population", () => {
    expect(files.length).toBeGreaterThan(500)
  })
  it("is at zero", () => {
    const offenders = files.flatMap((f) => bareSecretCompares(readFileSync(f, "utf8")).map((l) => `${f}: ${l}`))
    expect(offenders).toEqual([])
  })
  it("is not vacuous: the detector flags both shapes and spares the guarded one", () => {
    expect(bareSecretCompares("if (auth !== `Bearer ${process.env.X}`) {")).toHaveLength(1)
    expect(bareSecretCompares("    auth === `Bearer ${process.env.CRON_SECRET}`")).toHaveLength(1)
    expect(bareSecretCompares("if (process.env.X && auth === `Bearer ${process.env.X}`) return true")).toHaveLength(0)
    expect(bareSecretCompares("if (!process.env.X || auth !== `Bearer ${process.env.X}`) {")).toHaveLength(0)
  })
})

// 2026-12-24. The ban above keys on `process.env.X` inside a template, so a compare built
// from a module constant (`auth !== "Bearer " + INGEST_TOKEN`) passed it. Two cost-basis
// backfill routes carried that form: guarded against an unset secret, but a plain `!==`,
// which returns at the first differing character. ANY `===` / `!==` against a string that
// starts with "Bearer " is a hand-rolled secret compare; the helper is the only place one
// belongs. Comments are stripped first: a route may quote the old form to explain itself.
const HAND_ROLLED = /[=!]==\s*(?:"Bearer "|'Bearer '|`Bearer `)\s*\+|[=!]==\s*`Bearer \$\{|(?:"Bearer "|'Bearer ')\s*\+\s*[\w.]+\s*[=!]==/
export function handRolledBearerCompares(src: string): string[] {
  return (stripComments(src) as string)
    .split("\n")
    .filter((line) => HAND_ROLLED.test(line))
    .map((line) => line.trim())
}

describe("no hand-rolled `Bearer` string compare in app/", () => {
  const files = walk("app")
  it("inspects a real population", () => {
    expect(files.length).toBeGreaterThan(500)
  })
  it("is at zero", () => {
    const offenders = files.flatMap((f) => handRolledBearerCompares(readFileSync(f, "utf8")).map((l) => `${f}: ${l}`))
    expect(offenders).toEqual([])
  })
  it("is not vacuous: it flags the concatenated, the template and the reversed form, and spares the helper and a comment", () => {
    expect(handRolledBearerCompares('if (!TOKEN || auth !== "Bearer " + TOKEN) {')).toHaveLength(1)
    expect(handRolledBearerCompares("if (auth === 'Bearer ' + secret) return true")).toHaveLength(1)
    expect(handRolledBearerCompares("if (process.env.X && auth === `Bearer ${process.env.X}`) return true")).toHaveLength(1)
    expect(handRolledBearerCompares('if ("Bearer " + TOKEN !== auth) {')).toHaveLength(1)
    expect(handRolledBearerCompares('if (!bearerMatches(auth, "INGEST_SECRET_TOKEN")) {')).toHaveLength(0)
    expect(handRolledBearerCompares('  // was: auth !== "Bearer " + TOKEN')).toHaveLength(0)
    expect(handRolledBearerCompares('headers.authorization = "Bearer " + token')).toHaveLength(0)
  })
})
