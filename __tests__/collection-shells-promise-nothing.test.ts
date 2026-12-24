import { describe, it, expect } from "vitest"
import { readFileSync, readdirSync, statSync } from "node:fs"
import { join } from "node:path"
import { stripComments } from "../scripts/lib/strip-comments.mjs"

// 2026-12-24: three shells under app/(collections)/[collection] told a visitor a tool was
// "coming soon for" a collection it will never reach: pack tools for UFC Strike (its roadmap
// rules them out: there is no Aptos pack market), and Fast Break / Road to the Ring, which are
// NBA Top Shot games, for every other collection. The packs shell also said the collection
// "either doesn't sell packs today or the pipeline isn't seeded yet": an unknown the registry
// already answers. A shell for a tool a collection does not have says so and promises nothing.

const ROOT = join(process.cwd(), "app", "(collections)", "[collection]")

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name)
    return statSync(p).isDirectory() ? walk(p) : /\.tsx?$/.test(name) ? [p] : []
  })
}

/** Phrases that promise a tool to "this collection" or guess at why it is missing. */
export function shellPromises(src: string): string[] {
  const code = stripComments(src) as string
  const hits: string[] = []
  for (const re of [/coming soon for\b/gi, /pipeline isn(?:'|&apos;|\u2019)t seeded/gi, /either doesn(?:'|&apos;|\u2019)t sell/gi]) {
    for (const m of code.matchAll(re)) hits.push(m[0])
  }
  return hits
}

describe("a collection shell for a tool the collection does not have promises nothing", () => {
  const files = walk(ROOT)

  it("walks the shared collection pages (not a hand list)", () => {
    expect(files.length).toBeGreaterThan(30)
    expect(files.some((f) => f.endsWith(join("packs", "layout.tsx")))).toBe(true)
  })

  it("is at zero", () => {
    const offenders = files
      .map((f) => ({ f: f.slice(process.cwd().length + 1), hits: shellPromises(readFileSync(f, "utf8")) }))
      .filter((x) => x.hits.length > 0)
    expect(offenders).toEqual([])
  })

  it("not vacuous: the three phrases it replaced are each caught, in JSX and in a string", () => {
    expect(shellPromises(`<div>Coming soon for {label}</div>`)).toHaveLength(1)
    expect(shellPromises(`const t = "Fast Break is only on Top Shot — coming soon for other collections."`)).toHaveLength(1)
    expect(shellPromises(`<p>{label} either doesn&apos;t sell packs today or the pipeline isn&apos;t seeded yet.</p>`)).toHaveLength(2)
  })

  it("spares a comment, and a feature note that names no collection", () => {
    expect(shellPromises(`// this used to say "coming soon for other collections"\nexport const x = 1`)).toEqual([])
    expect(shellPromises(`<div>Lock ROI · Tier progress · Nightly picks (coming soon)</div>`)).toEqual([])
  })

  it("the packs shell states the fact and carries the page's h1", () => {
    const src = stripComments(readFileSync(join(ROOT, "packs", "layout.tsx"), "utf8")) as string
    expect(src).toMatch(/<h1[^>]*>\s*No pack tools for \{label\}\s*<\/h1>/)
    expect(src).toContain("RPC reads none for {label} today")
    // It names no tab but the Overview and makes no present-tense market claim
    // (FeatureTabGate's rule: the missing tab can be the sniper, and a collection
    // without packs can be one whose market has closed).
    expect(src).not.toMatch(/Sniper/)
    expect(src).not.toMatch(/live deals|market state/i)
    expect(src).toMatch(/Head back to the Overview/)
  })
})
