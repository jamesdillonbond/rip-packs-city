import { describe, it, expect } from "vitest"
import fs from "node:fs"
import path from "node:path"
import { metadata } from "@/app/admin/layout"

// /admin pages are operator tools whose HTML is an empty, token-gated shell.
// They were served `index, follow` under the home page's title until 2026-12-23
// (measured on production: <meta name="robots" content="index, follow"/> on
// /admin and /admin/feedback). app/admin/layout.tsx marks the section noindex.
// Next merges metadata shallowly, so a page or nested layout that exports its
// own `robots` REPLACES the layout's — this walks the tree for that.

const ADMIN = path.join(process.cwd(), "app", "admin")

function walk(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name)
    return e.isDirectory() ? walk(p) : [p]
  })
}

const segmentFiles = walk(ADMIN).filter((f) => /[\\/](page|layout)\.tsx$/.test(f))

describe("the admin section is never indexed", () => {
  it("the section layout exports noindex, nofollow and its own title", () => {
    expect(metadata.robots).toEqual({ index: false, follow: false })
    expect(JSON.stringify(metadata.title)).toContain("Admin")
  })

  it("inspected a real population of admin pages (not vacuous)", () => {
    const pages = segmentFiles.filter((f) => /[\\/]page\.tsx$/.test(f))
    expect(pages.length).toBeGreaterThan(10)
    expect(segmentFiles.some((f) => f === path.join(ADMIN, "layout.tsx"))).toBe(true)
  })

  it.each(segmentFiles.filter((f) => f !== path.join(ADMIN, "layout.tsx")).map((f) => [path.relative(process.cwd(), f)]))(
    "%s does not export a robots value that would replace the section's",
    (rel) => {
      const src = fs.readFileSync(path.join(process.cwd(), rel), "utf8")
      expect(/\brobots\s*:/.test(src), `${rel} sets robots — the section layout owns it`).toBe(false)
    },
  )
})
