import { describe, it, expect } from "vitest"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { parsePinnacleReleases } from "@/lib/pinnacle/releases-page"

// 2026-12-06: Disney Pinnacle's releases page carries the issuer's release book, including the official
// per-edition odds of every mystery capsule. The fixture is three real release objects from the page as
// read that day (assets removed, capsule editions trimmed to the first few).
const html = readFileSync(join(__dirname, "fixtures", "pinnacle-releases-page.html"), "utf8")

describe("parsePinnacleReleases", () => {
  const releases = parsePinnacleReleases(html)

  it("reads every release once, in page order", () => {
    expect(releases.map((r) => r.title)).toEqual([
      "Winnie the Pooh Gingerbread Vol.1",
      "Winnie the Pooh: Friends-Giving Vol.2",
      "Walt Disney Mugs Vol.2",
    ])
  })

  it("reads a capsule release: price, window, units sold and its odds table", () => {
    const g = releases[0]
    expect(g.releaseId).toBe("80c62891-b1a1-4ecc-8877-18303649fe60")
    expect(g.setKey).toBe("OEV1-WPGB")
    expect(g.priceUsd).toBe(4.99)
    expect(g.isPurchasable).toBe(true)
    // Dec 1 2026 9 AM PT → Jan 5 2027 9 AM PT, as the release page states in words.
    expect(g.purchaseStart).toBe("2026-12-01T17:00:00.000Z")
    expect(g.purchaseEnd).toBe("2027-01-05T17:00:00.000Z")
    expect(g.totalPurchaseCount).toBe(19169)
    expect(g.distIds).toEqual([])
    expect(g.capsuleEditions).toEqual([
      { editionId: "2996", odds: 192667, sortOrder: 0 },
      { editionId: "2997", odds: 77666, sortOrder: 1 },
      { editionId: "2998", odds: 48000, sortOrder: 2 },
      { editionId: "2999", odds: 11000, sortOrder: 3 },
      { editionId: "3000", odds: 192667, sortOrder: 4 },
    ])
  })

  it("reads a Limited Edition release: its PackNFT distribution and cap, and no odds", () => {
    const f = releases[1]
    expect(f.distIds).toEqual(["8948"])
    expect(f.maxTotal).toBe(577)
    expect(f.priceUsd).toBe(49.95)
    expect(f.capsuleEditions).toEqual([])
  })

  it("never reads one release's capsule editions into another", () => {
    const ids = (i: number) => releases[i].capsuleEditions.map((c) => c.editionId)
    expect(ids(0).some((id) => ids(2).includes(id))).toBe(false)
    expect(ids(2).length).toBe(4)
  })

  it("⛔ a page without the release book throws — never an empty list read as 'no releases'", () => {
    expect(() => parsePinnacleReleases("<html><body>Just a moment...</body></html>")).toThrow(/no release objects/)
    expect(() => parsePinnacleReleases("")).toThrow(/empty body/)
  })

  it("⛔ a capsule edition that lost its odds fails the read instead of shrinking the odds table", () => {
    // Dropping one edition's weight would raise every other pin's published chance.
    const broken = html.replace('\\"odds\\":\\"$n77666\\",', "")
    expect(broken).not.toBe(html)
    expect(() => parsePinnacleReleases(broken)).toThrow(/without odds/)
  })

  it("a duplicated hydration payload yields each release once", () => {
    expect(parsePinnacleReleases(html + html)).toHaveLength(3)
  })
})
