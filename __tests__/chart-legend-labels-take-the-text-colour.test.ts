// A recharts <Legend /> with no `formatter` colours each LABEL with its series
// hue. On the light canvas that is unreadable for most of the palette:
//   2026-11-17  /nfl-all-day/analytics   ULTIMATE gold           1.31:1
//   2026-12-06  signed-in /dashboard     "Sealed packs" amber    2.0:1
//                                        "Panini cards" blue     2.4:1
// The 11-17 fix was made in ONE file, with a comment in that file; the dashboard
// card added later never read it. A comment is only read by someone already in
// that file — so this walks the tree instead.
//
// Rule: every <Legend> carries a `formatter`, which is where the label gets the
// theme-aware text colour while the swatch keeps the hue.
//
// Out of scope, on purpose: app/admin/** — the Flowty admin board paints fixed
// dark-surface colours in both themes, so a theme-aware label would be WRONG
// there (dark text on its dark card in light theme). It is not public.
import { describe, expect, it } from "vitest"
import { readFileSync, readdirSync, statSync } from "node:fs"
import { join } from "node:path"
import { stripComments } from "../scripts/lib/strip-comments.mjs"

const ROOTS = ["app", "components"].map((d) => join(process.cwd(), d))

function walk(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    const p = join(dir, entry)
    if (statSync(p).isDirectory()) walk(p, out)
    else if (/\.tsx$/.test(entry)) out.push(p)
  }
  return out
}
const toRel = (abs: string): string => abs.slice(process.cwd().length + 1).split("\\").join("/")

/** Each `<Legend …>` opening tag in a source, whole — braces balanced, so an arrow's `>` does not end it. */
export function legendTags(src: string): string[] {
  const tags: string[] = []
  const re = /<Legend(?=[\s/>])/g
  let m: RegExpExecArray | null
  while ((m = re.exec(src))) {
    let depth = 0
    let i = m.index + "<Legend".length
    for (; i < src.length; i++) {
      const ch = src[i]
      if (ch === "{") depth++
      else if (ch === "}") depth--
      else if (ch === ">" && depth === 0) break
    }
    tags.push(src.slice(m.index, i + 1))
  }
  return tags
}

export function bareLegends(sources: Array<{ rel: string; src: string }>): { inspected: number; bare: string[] } {
  let inspected = 0
  const bare: string[] = []
  for (const { rel, src } of sources) {
    for (const tag of legendTags(stripComments(src))) {
      inspected++
      if (!/\bformatter=/.test(tag)) bare.push(rel)
    }
  }
  return { inspected, bare }
}

describe("chart legends: the label takes the text colour, the swatch keeps the hue", () => {
  const sources = ROOTS.flatMap((r) => walk(r))
    .map((abs) => ({ rel: toRel(abs), src: readFileSync(abs, "utf8") }))
    .filter((s) => !s.rel.startsWith("app/admin/"))

  it("no public <Legend> is left without a formatter", () => {
    const { inspected, bare } = bareLegends(sources)
    // The walk must be SEEING legends: seven existed on 2026-12-06. A count of
    // zero would mean the matcher went blind, not that the tree is clean.
    expect(inspected, "legends inspected").toBeGreaterThanOrEqual(5)
    expect(bare, "a <Legend> with no formatter colours its label with the series hue").toEqual([])
  })

  it("the matcher catches a planted bare legend, and is not fooled by an arrow's >", () => {
    const planted = bareLegends([
      { rel: "bare.tsx", src: `<AreaChart><Legend wrapperStyle={{ fontSize: 10 }} /></AreaChart>` },
      { rel: "ok.tsx", src: `<Legend\n  wrapperStyle={{ fontSize: 10 }}\n  formatter={(v) => <span style={{ color: "var(--rpc-text-secondary)" }}>{v}</span>}\n/>` },
      { rel: "arrow-then-nothing.tsx", src: `<Legend onClick={(e) => go(e)} />` },
      { rel: "other.tsx", src: `<LegendToggle kind="x" />` },
      { rel: "commented.tsx", src: `// a bare <Legend /> used to live here\nexport const x = 1` },
    ])
    expect(planted.inspected).toBe(3)
    expect(planted.bare).toEqual(["bare.tsx", "arrow-then-nothing.tsx"])
  })

  // Same sweep, same chart: the sets legend read "panini_blockchain" — the raw DB
  // slug — because the dashboard's five-entry label map fell back to the key.
  it("the sets chart never falls back to a raw collection key", () => {
    const src = stripComments(sources.find((s) => s.rel === "components/analytics/SetsDashboard.tsx")?.src ?? "")
    const lookups = [...src.matchAll(/COLLECTION_LABEL\[[^\]]+\]\s*\?\?\s*(\w+)/g)].map((m) => m[1])
    expect(lookups.length).toBeGreaterThanOrEqual(3)
    expect(lookups.filter((fallback) => fallback !== "collectionLabel")).toEqual([])
  })

  it("the three charts fixed 2026-12-06 colour the label with the theme text token", () => {
    for (const rel of ["components/dashboard/ValueHistoryCard.tsx", "components/analytics/PulseDashboard.tsx", "components/analytics/SetsDashboard.tsx"]) {
      const src = sources.find((s) => s.rel === rel)?.src ?? ""
      const tags = legendTags(stripComments(src))
      expect(tags.length, rel).toBeGreaterThan(0)
      const body = tags.join("\n") + (rel.includes("ValueHistoryCard") ? src.slice(src.indexOf("function legendLabel")) : "")
      expect(body, rel).toContain("var(--rpc-text-secondary)")
    }
  })
})
