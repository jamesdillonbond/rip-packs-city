import { describe, it, expect } from "vitest"
import { paniniIssuedUnderLicence } from "@/lib/panini/league-licence"

// 2026-12-11: a Panini product is called "issued under the NBA / NFL licence" ONLY on positive evidence — a sale on
// record before the licence ended. Anything else makes no claim (never "unlicensed").
describe("paniniIssuedUnderLicence", () => {
  it("an NBA product first sold before October 2025 was issued under the NBA licence", () => {
    expect(paniniIssuedUnderLicence("Basketball", "2025-09-25T12:00:00Z")).toEqual({ league: "NBA", endedLabel: "moved to Fanatics in October 2025" })
  })
  it("an NFL product first sold before April 1, 2026 PT was issued under the NFL licence", () => {
    expect(paniniIssuedUnderLicence("Football", "2026-01-08T22:54:01Z")?.league).toBe("NFL")
    expect(paniniIssuedUnderLicence("Football", "2026-04-01T06:59:59Z")?.league).toBe("NFL")
  })
  it("a product first sold after the licence ended gets NO claim (2026 Mangaverse Football)", () => {
    expect(paniniIssuedUnderLicence("Football", "2026-12-10T15:31:01Z")).toBeNull()
    expect(paniniIssuedUnderLicence("Basketball", "2025-10-15T00:00:00Z")).toBeNull()
  })
  it("no sale on record, an unparseable date, or another sport makes no claim", () => {
    expect(paniniIssuedUnderLicence("Basketball", null)).toBeNull()
    expect(paniniIssuedUnderLicence("Football", "not a date")).toBeNull()
    expect(paniniIssuedUnderLicence("Womens Basketball", "2024-01-01T00:00:00Z")).toBeNull()
    expect(paniniIssuedUnderLicence("Soccer", "2024-01-01T00:00:00Z")).toBeNull()
    expect(paniniIssuedUnderLicence(null, "2024-01-01T00:00:00Z")).toBeNull()
  })
})
