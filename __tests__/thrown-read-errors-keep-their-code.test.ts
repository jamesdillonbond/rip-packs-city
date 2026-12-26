import { describe, it, expect } from "vitest"
import { readdirSync, readFileSync, statSync } from "node:fs"
import path from "node:path"
import { stripComments } from "../scripts/lib/strip-comments.mjs"

// `throw new Error(x.message)` is banned across app/, lib/ and components/ (2026-12-26).
//
// The copy keeps a failed read's text and drops its code, and lib/api-error.ts
// classifies by the code. __tests__/bounded-read-errors-keep-their-code.test.ts
// (12-02) bans the shape in routes that read through boundedRead; 79 sites in 61
// files sat outside that scope (45 bare, 34 with a `?? "…"` or `|| "…"` fallback,
// which that ban's pattern does not match even inside its scope). The board readers
// in lib/ were most of them, and their routes answer through boardUnavailable(),
// so a restarting database (57P01 / 57P03) or a missing function (42883) was a
// 500 "internal" on a public board where it should be a retryable 503.
//
// This is a tree walk and a ban at zero, with no allowlist: throw
// errorKeepingCode(x[, fallback]) from lib/error-keeping-code.ts instead. It is
// harmless where the source never carries a code.
//
// What it is silent about, stated: a template-literal message
// (`throw new Error(\`label: ${error.message}\`)`, about 400 sites, most of them
// chain and fetch errors) is not matched, and neither is an error copied into a
// variable first. Those are not claimed.

const ROOT = process.cwd()
const ROOTS = ["app", "lib", "components"]
const CHAIN = String.raw`[A-Za-z_$][\w$]*(?:\??\.(?!message\b)[\w$]+)*`
const BARE = new RegExp(String.raw`throw\s+new\s+Error\(\s*${CHAIN}\??\.message\s*\)`)
const WITH_FALLBACK = new RegExp(
  String.raw`throw\s+new\s+Error\(\s*${CHAIN}\??\.message\s*(?:\?\?|\|\|)\s*(?:"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|` + "`[^`$]*`" + String.raw`)\s*\)`,
)

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    if (name === "node_modules" || name.startsWith(".")) continue
    const p = path.join(dir, name)
    if (statSync(p).isDirectory()) walk(p, out)
    else if (/\.(ts|tsx)$/.test(name) && !/\.test\.tsx?$/.test(name)) out.push(p)
  }
  return out
}

function sites(src: string): string[] {
  const code = stripComments(src)
  const out: string[] = []
  code.split("\n").forEach((line: string, i: number) => {
    if (BARE.test(line) || WITH_FALLBACK.test(line)) out.push(`${i + 1}: ${line.trim()}`)
  })
  // A statement broken across lines is still one statement.
  const flat = code.replace(/\s+/g, " ")
  const whole = (flat.match(new RegExp(BARE.source, "g")) ?? []).length + (flat.match(new RegExp(WITH_FALLBACK.source, "g")) ?? []).length
  if (whole > out.length) out.push(`(${whole - out.length} more, split across lines)`)
  return out
}

describe("a thrown read error keeps its code", () => {
  const files = ROOTS.flatMap((r) => walk(path.join(ROOT, r)))

  it("inspects the tree it claims to (not a vacuous pass)", () => {
    // 2026-12-26: 3,000+ files under the three roots. A walk that finds a few
    // hundred is looking at the wrong directory, not at a clean tree.
    expect(files.length).toBeGreaterThan(2000)
    expect(files.some((f) => f.includes(`${path.sep}lib${path.sep}`))).toBe(true)
    expect(files.some((f) => f.includes(`${path.sep}app${path.sep}api${path.sep}`))).toBe(true)
    expect(files.some((f) => f.includes(`${path.sep}components${path.sep}`))).toBe(true)
  })

  it("the pattern matches the shapes it bans, and not the replacement", () => {
    for (const bad of [
      "if (error) throw new Error(error.message)",
      "if (flow.error) throw new Error(flow.error.message);",
      "throw new Error(r.error?.message)",
      'if (!r.data) throw new Error(r.error?.message ?? "big nights read failed")',
      "throw new Error(countRes.error.message || 'throttle count read failed')",
      "throw new Error(e.message ?? `read failed`)",
      "throw new Error(\n  error.message\n)",
    ]) {
      expect(sites(bad).length, bad).toBeGreaterThan(0)
    }
    for (const fine of [
      "if (error) throw errorKeepingCode(error)",
      'throw errorKeepingCode(r.error, "big nights read failed")',
      "throw error",
      'throw new Error("a fixed message")',
      "// if (error) throw new Error(error.message)",
      "/* throw new Error(error.message) */",
      "const m = new Error(error.message)",
    ]) {
      expect(sites(fine), fine).toEqual([])
    }
  })

  it("no file under app/, lib/ or components/ throws a message-only copy", () => {
    const offenders: string[] = []
    for (const f of files) {
      const hits = sites(readFileSync(f, "utf8"))
      if (hits.length) offenders.push(`${path.relative(ROOT, f)}\n    ${hits.join("\n    ")}`)
    }
    expect(
      offenders,
      "These throw a copy of an error's message and drop its code.\n" +
        "Use `throw errorKeepingCode(x)` or `throw errorKeepingCode(x, \"fallback\")` from lib/error-keeping-code.ts.\n\n" +
        offenders.join("\n"),
    ).toEqual([])
  })
})
