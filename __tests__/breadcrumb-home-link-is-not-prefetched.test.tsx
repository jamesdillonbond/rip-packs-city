// @vitest-environment jsdom
import { describe, it, expect, afterEach, vi } from "vitest"
import { render, cleanup } from "@testing-library/react"

// 2026-12-26. The two breadcrumb trails take their addresses from data, so the tree walk in
// links-to-the-login-and-home-pages-are-not-prefetched.test.ts cannot read them. Both start with a
// "Home" item whose address is /, a page rendered per request whose prefetch returns 158 bytes and
// none of the page (read on production). This pins that item off, and that the other items are left
// at the default.

const pathname = "/analytics/fmv/accuracy"
vi.mock("next/navigation", () => ({ usePathname: () => pathname }))
vi.mock("next/link", () => ({
  default: ({ href, prefetch, children, ...rest }: { href: string; prefetch?: boolean; children: React.ReactNode }) => (
    <a href={href} data-prefetch={prefetch === undefined ? "default" : String(prefetch)} {...rest}>{children}</a>
  ),
}))

import Breadcrumbs from "@/components/entity/Breadcrumbs"
import AnalyticsBreadcrumb from "@/components/analytics/AnalyticsBreadcrumb"

afterEach(cleanup)

const read = (root: ParentNode) =>
  Array.from(root.querySelectorAll("a")).map((a) => [a.getAttribute("href"), a.getAttribute("data-prefetch")])

describe("breadcrumbs: the Home item is not prefetched", () => {
  it("entity pages: Home is off, the items after it keep the default", () => {
    const { container } = render(
      <Breadcrumbs
        items={[
          { name: "Home", href: "/" },
          { name: "NBA Top Shot", href: "/nba-top-shot/overview" },
          { name: "Base Set", href: "/nba-top-shot/set/base-set" },
          { name: "This edition" },
        ]}
      />,
    )
    expect(read(container)).toEqual([
      ["/", "false"],
      ["/nba-top-shot/overview", "default"],
      ["/nba-top-shot/set/base-set", "default"],
    ])
  })

  it("analytics pages: Home is off, the items after it keep the default", () => {
    const { container } = render(<AnalyticsBreadcrumb />)
    const rows = read(container)
    expect(rows[0]).toEqual(["/", "false"])
    expect(rows.length).toBeGreaterThan(1)
    expect(rows.slice(1).every(([, p]) => p === "default")).toBe(true)
  })
})
