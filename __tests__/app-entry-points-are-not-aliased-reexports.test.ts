import { describe, it, expect } from "vitest"
import { readFileSync } from "node:fs"
import { walkSourceFiles, repoRelative } from "./helpers/source-files"
import { stripComments } from "../scripts/lib/strip-comments.mjs"

// A framework entry point's first parameter belongs to the framework.
//
// `app/(analytics)/analytics/sets/[set_id]/page.tsx` carried
//   export { setDetailStaticParams as generateStaticParams } from "@/lib/…"
// where the helper was `setDetailStaticParams(db = supabaseAdmin)`: a dependency-injection
// default in the first position, there so its unit tests could pass a stand-in client. Next
// calls `generateStaticParams` with `{ params }`, so in production `db` was that object, the
// read threw, the helper's own `catch` returned [], and the route prerendered 0 set pages
// while its comment said the top 100. The unit tests passed throughout: they called the
// helper the way a test does, never the way the framework does. Found 2026-12-04 from a
// build log.
//
// POPULATION (a tree walk): every .ts / .tsx under app/. Banned at zero: an `export { x as
// <entry point> }` re-export, the shape that hands a helper's signature to the framework
// unseen. A page that re-exports another page's entry points under their own names
// (`export { default, generateMetadata } from "../player/[slug]/page"`) is fine: those were
// written as entry points.

const ENTRY_POINTS = [
  "default",
  "generateStaticParams",
  "generateMetadata",
  "generateViewport",
  "generateImageMetadata",
  "generateSitemaps",
  "GET",
  "POST",
  "PUT",
  "PATCH",
  "DELETE",
  "HEAD",
  "OPTIONS",
]

// export { … helper as generateStaticParams … }   (with or without a `from`)
const ALIASED = new RegExp(String.raw`export\s*\{[^}]*\bas\s+(?:${ENTRY_POINTS.join("|")})\b[^}]*\}`)

function offendersIn(src: string): boolean {
  return ALIASED.test(stripComments(src))
}

describe("app/ entry points are not aliased re-exports of a helper", () => {
  const files = walkSourceFiles("app", (n) => /\.(ts|tsx)$/.test(n)).map(repoRelative)

  it("inspects a real population", () => {
    // 2026-12-04: 1,000+ files under app/. A walk that found a handful would pass the ban vacuously.
    expect(files.length).toBeGreaterThan(500)
  })

  it("no file under app/ exports a helper AS a framework entry point", () => {
    const offenders = files.filter((f) => offendersIn(readFileSync(f, "utf8")))
    expect(offenders).toEqual([])
  })

  it("the set detail page declares its own empty prerender list", () => {
    const src = stripComments(readFileSync("app/(analytics)/analytics/sets/[set_id]/page.tsx", "utf8"))
    // An empty list keeps the route cacheable on demand; no export at all would render every request.
    expect(src).toMatch(/export\s+async\s+function\s+generateStaticParams\s*\(\s*\)[^\n]*\{\s*return\s*\[\s*\]\s*;?\s*\}/)
  })

  // Planted defects: the detector must see what it claims to, and leave the legitimate shapes alone.
  it("the detector fires on the shape that shipped and not on its neighbours", () => {
    expect(offendersIn(`export { setDetailStaticParams as generateStaticParams } from "@/lib/x"`)).toBe(true)
    expect(offendersIn(`export {\n  handler as GET,\n  handler as POST,\n} from "./handler"`)).toBe(true)
    expect(offendersIn(`const Page = () => null\nexport { Page as default }`)).toBe(true)
    expect(offendersIn(`export { default, generateMetadata, generateStaticParams } from "../../player/[slug]/page"`)).toBe(false)
    expect(offendersIn(`export { loadSet as loadTheSet } from "@/lib/x"`)).toBe(false)
    expect(offendersIn(`// export { helper as generateStaticParams } from "@/lib/x"\nexport const a = 1`)).toBe(false)
    expect(offendersIn(`export async function generateStaticParams() { return [] }`)).toBe(false)
  })
})
