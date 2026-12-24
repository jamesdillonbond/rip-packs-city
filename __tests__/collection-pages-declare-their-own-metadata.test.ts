import { describe, it, expect } from "vitest"
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs"
import { dirname, join, relative, sep } from "node:path"
import { fastBreakTabMetadata, OG_INHERITED, TWITTER_INHERITED } from "@/lib/seo"
import { packSimulatorMetadata } from "@/app/(collections)/[collection]/packs/simulator/[distId]/simulator-metadata"

// ───────────────────────────────────────────────────────────────────────────
// BAN: a page under app/(collections)/[collection]/ with NO metadata of its own.
//
// The `[collection]` layout's metadata describes the collection ROOT: its title
// ("NBA Top Shot Analytics") and a canonical naming /<collection>, a URL that
// redirects. A page folder below it with no `generateMetadata` / `metadata`
// anywhere on its own path inherits all of that, and is served `index, follow`
// claiming to be the root.
//
// Measured live 2026-12-23 (SEO audit), both 200 and `index, follow`:
//   /nba-top-shot/fast-break            title "NBA Top Shot Analytics — Rip Packs City",
//                                       canonical https://www.rippackscity.com/nba-top-shot
//   /nba-top-shot/packs/simulator/5639  the Packs tab's title, description and canonical
//                                       (one near-duplicate per pack page that links it)
//
// The existing guards could not see either: `gated-feature-tab-shells-are-noindex`
// and `folded-tab-canonicals-are-anon-public` derive from PAGE_META and
// FOLDED_TAB_PARENT, and neither page is in either map. So this one WALKS THE TREE.
// What is curated is the suppression list, and each entry must still be true.
// ───────────────────────────────────────────────────────────────────────────

const ROOT = join(process.cwd(), "app", "(collections)", "[collection]")
const HAS_METADATA = /export\s+(?:async\s+)?function\s+generateMetadata\b|export\s+const\s+metadata\b|export\s*\{[^}]*\bgenerateMetadata\b[^}]*\}\s*from/

function pageDirs(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name)
    if (statSync(p).isDirectory()) pageDirs(p, out)
  }
  if (existsSync(join(dir, "page.tsx"))) out.push(dir)
  return out
}

/** True when the page's own folder, or any folder between it and the collection
 *  root (the root itself EXCLUDED — its metadata is the thing being inherited),
 *  exports metadata. */
function declaresOwnMetadata(dir: string): boolean {
  for (let cur = dir; cur !== ROOT; cur = dirname(cur)) {
    for (const f of ["page.tsx", "layout.tsx"]) {
      const p = join(cur, f)
      if (existsSync(p) && HAS_METADATA.test(readFileSync(p, "utf8"))) return true
    }
  }
  return false
}

const key = (dir: string) => relative(ROOT, dir).split(sep).join("/")

// Pages that legitimately have none. `redirect`: the page renders nothing, it
// only sends the visitor elsewhere. `gated`: proxy.ts sends a signed-out request
// to /login, so no crawler or link-preview fetcher ever reads its tags.
const SUPPRESSED: Record<string, "redirect" | "gated"> = {
  "badges": "redirect",
  "moment/[momentId]": "redirect",
  "road-to-the-ring": "redirect",
  "profile/[username]": "gated",
}

const all = pageDirs(ROOT).filter((d) => d !== ROOT)
const bare = all.filter((d) => !declaresOwnMetadata(d)).map(key).sort()

describe("every [collection] page declares metadata of its own", () => {
  it("the walk inspected the tree (not vacuous)", () => {
    expect(all.length).toBeGreaterThan(20)
    expect(all.map(key)).toContain("fast-break")
    expect(all.map(key)).toContain("packs/simulator/[distId]")
  })

  it("no page inherits the collection root's title and canonical", () => {
    expect(bare.filter((k) => !(k in SUPPRESSED))).toEqual([])
  })

  it("every suppression is still needed, and a `redirect` one still only redirects", () => {
    for (const [k, why] of Object.entries(SUPPRESSED)) {
      expect(bare, `${k} now declares metadata — drop it from SUPPRESSED`).toContain(k)
      if (why !== "redirect") continue
      const dir = join(ROOT, ...k.split("/"))
      const src = ["page.tsx", "layout.tsx"]
        .map((f) => join(dir, f))
        .filter((p) => existsSync(p))
        .map((p) => readFileSync(p, "utf8"))
        .join("\n")
      expect(src, `${k} is suppressed as redirect-only but no longer calls redirect()`).toMatch(/\b(?:permanentRedirect|redirect)\(/)
    }
  })
})

describe("fastBreakTabMetadata", () => {
  const m = fastBreakTabMetadata("nba-top-shot")

  it("Top Shot's page names ITSELF: own title, self-canonical, og:url the same", () => {
    expect(m.title).toBe("Fast Break Lineup Optimizer — NBA Top Shot")
    expect(m.alternates?.canonical).toBe("https://www.rippackscity.com/nba-top-shot/fast-break")
    expect((m.openGraph as { url?: string }).url).toBe("https://www.rippackscity.com/nba-top-shot/fast-break")
    // stays indexable: no robots override
    expect(m.robots).toBeUndefined()
  })

  it("does not claim to be the collection root (the defect)", () => {
    expect(String(m.title)).not.toMatch(/Analytics/)
    expect(m.alternates?.canonical).not.toBe("https://www.rippackscity.com/nba-top-shot")
  })

  it("carries a card image and the root's inherited og/twitter fields (shallow-merge rule)", () => {
    const og = m.openGraph as Record<string, unknown>
    const tw = m.twitter as Record<string, unknown>
    expect((og.images as { url: string }[])[0].url).toContain("/api/og/collection?id=nba-top-shot")
    expect((tw.images as string[])[0]).toContain("/api/og/collection?id=nba-top-shot")
    for (const [k, v] of Object.entries(OG_INHERITED)) expect(og[k]).toBe(v)
    for (const [k, v] of Object.entries(TWITTER_INHERITED)) expect(tw[k]).toBe(v)
  })

  it.each(["nfl-all-day", "disney-pinnacle", "candy-mlb", "totally-bogus-slug", "constructor"])(
    "%s: the Top-Shot-only shell is noindex and claims no canonical",
    (id) => {
      const shell = fastBreakTabMetadata(id)
      expect(shell.robots).toEqual({ index: false, follow: true })
      expect(shell.alternates?.canonical).toBeNull()
      expect(shell.openGraph).toBeUndefined()
    },
  )
})

describe("packSimulatorMetadata", () => {
  const m = packSimulatorMetadata("nba-top-shot", "5639")

  it("is noindex,follow with a canonical naming ITSELF, not the Packs tab", () => {
    expect(m.robots).toEqual({ index: false, follow: true })
    expect(m.alternates?.canonical).toBe("https://www.rippackscity.com/nba-top-shot/packs/simulator/5639")
    expect(m.alternates?.canonical).not.toBe("https://www.rippackscity.com/nba-top-shot/packs")
    expect((m.openGraph as { url?: string }).url).toBe(m.alternates?.canonical)
  })

  it("has its own title, not the Packs tab's", () => {
    expect(m.title).toBe("Pack Simulator — NBA Top Shot")
    expect(String(m.title)).not.toMatch(/Pack Drop Tools/)
  })

  it("encodes the id segment it puts in a URL", () => {
    const odd = packSimulatorMetadata("nba-top-shot", "a b/c")
    expect(odd.alternates?.canonical).toBe("https://www.rippackscity.com/nba-top-shot/packs/simulator/a%20b%2Fc")
  })

  it("an unknown collection is noindex with no canonical at all", () => {
    const bogus = packSimulatorMetadata("totally-bogus-slug", "1")
    expect(bogus.robots).toEqual({ index: false, follow: true })
    expect(bogus.alternates?.canonical).toBeNull()
  })
})
