import { describe, it, expect } from "vitest"
import { isPublicPath } from "@/proxy"

// /sealed and /sealed/<product uuid> are public paths (the pages themselves 404 until SEALED_BOARD_PUBLIC=1).
// 2026-12-21: the product pages shipped without this line and a signed-out visitor got the sign-in wall (307
// to /login) — found on the live check. Exact shape only: nothing else under /sealed/ opens.
describe("isPublicPath — /sealed", () => {
  it("opens the board and a product page by UUID", () => {
    expect(isPublicPath("/sealed", "GET")).toBe(true)
    expect(isPublicPath("/sealed/sets", "GET")).toBe(true)
    expect(isPublicPath("/sealed/7aaee9a9-c865-43cd-a05f-fcc36822021b", "GET")).toBe(true)
    // /sealed/set/<group id> (2026-12-21) is open through the generic /<segment>/set/<slug> entity rule; the page
    // itself 404s anything that is not a launched set's digits.
    expect(isPublicPath("/sealed/set/23821", "GET")).toBe(true)
  })
  it("does not open other shapes under /sealed/", () => {
    expect(isPublicPath("/sealed/admin", "GET")).toBe(false)
    expect(isPublicPath("/sealed/7aaee9a9-c865-43cd-a05f-fcc36822021b/edit", "GET")).toBe(false)
    expect(isPublicPath("/sealed/not-a-uuid", "GET")).toBe(false)
    expect(isPublicPath("/sealed/set", "GET")).toBe(false)
  })
})
