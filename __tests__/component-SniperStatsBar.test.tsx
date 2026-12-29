// @vitest-environment jsdom
import { describe, it, expect, afterEach } from "vitest"
import { render, cleanup } from "@testing-library/react"
import SniperStatsBar from "@/components/sniper/SniperStatsBar"

// SniperStatsBar shows a deal-summary row. The interesting behavior is the
// collection-conditional visibility: badge count is hidden for Pinnacle
// (and when zero); special-serial count is hidden when zero (All Day shows it since 10-27);
// owned-editions caption hidden for AllDay (and when zero); the updated-at
// stamp only renders when lastRefreshed is set.

afterEach(cleanup)

function stats(overrides: Partial<{ total: number; hot: number; badge: number; special: number; avgDiscount: number }> = {}) {
  return { total: 10, hot: 3, badge: 4, special: 2, avgDiscount: 22.5, ...overrides }
}

describe("SniperStatsBar", () => {
  it("shows deals, hot, badged, special and avg-off for a Top Shot bar", () => {
    const { container } = render(
      <SniperStatsBar stats={stats()} isPinnacle={false} isAllDay={false} ownedCount={7} lastRefreshed={null} />
    )
    const txt = container.textContent!
    expect(txt).toContain("10")
    expect(txt).toContain("deals")
    expect(txt).toContain("hot (40%+)")
    expect(txt).toContain("badged")
    expect(txt).toContain("special serials")
    expect(txt).toContain("22.5%")
    expect(txt).toContain("7 owned editions tracked")
  })

  // RE-PINNED 2026-10-26: All Day deals carry badges now (get_allday_listing_badges), so the badged
  // count shows. RE-PINNED 2026-10-27: All Day deals are listings with real serials, so the feed flags
  // #1 / jersey / last mint and the special count shows; owned stays hidden (owned-flow-ids is Top Shot's).
  it("shows badged + special serials but hides owned for an AllDay bar", () => {
    const { container } = render(
      <SniperStatsBar stats={stats()} isPinnacle={false} isAllDay={true} ownedCount={7} lastRefreshed={null} />
    )
    const txt = container.textContent!
    expect(txt).toContain("badged")
    expect(txt).toContain("special serials")
    expect(txt).not.toContain("owned editions tracked")
  })

  it("hides only the badged stat for Pinnacle (special serials still shown)", () => {
    const { container } = render(
      <SniperStatsBar stats={stats()} isPinnacle={true} isAllDay={false} ownedCount={0} lastRefreshed={null} />
    )
    const txt = container.textContent!
    expect(txt).not.toContain("badged")
    expect(txt).toContain("special serials")
  })

  it("suppresses zero-valued badge/special counts even on Top Shot", () => {
    const { container } = render(
      <SniperStatsBar stats={stats({ badge: 0, special: 0 })} isPinnacle={false} isAllDay={false} ownedCount={0} lastRefreshed={null} />
    )
    const txt = container.textContent!
    expect(txt).not.toContain("badged")
    expect(txt).not.toContain("special serials")
  })

  it("renders the updated-at stamp only when lastRefreshed is present", () => {
    const off = render(
      <SniperStatsBar stats={stats()} isPinnacle={false} isAllDay={false} ownedCount={0} lastRefreshed={null} />
    )
    expect(off.container.textContent).not.toContain("updated")
    cleanup()
    const on = render(
      <SniperStatsBar stats={stats()} isPinnacle={false} isAllDay={false} ownedCount={0} lastRefreshed={"2026-07-12T10:00:00Z"} />
    )
    expect(on.container.textContent).toContain("updated")
  })

  // 2026-10-15 (R127 residual): before the first feed read lands the page computes
  // stats from an empty list, and this bar read "0 deals · avg 0.0% off" for the
  // ~30 s the Top Shot feed takes. Assert the ABSENCE of the false claim.
  it("while the feed is loading, states no count at all", () => {
    const { container } = render(
      <SniperStatsBar stats={stats({ total: 0, hot: 0, avgDiscount: 0 })} isPinnacle={false} isAllDay={false} ownedCount={0} lastRefreshed={null} feedState="loading" />
    )
    const txt = container.textContent!
    expect(txt).toContain("Loading deals")
    expect(txt).not.toMatch(/\b0\s*deals/)
    expect(txt).not.toContain("% off")
  })

  it("when the feed failed, says so and states no count", () => {
    const { container } = render(
      <SniperStatsBar stats={stats({ total: 0, hot: 0, avgDiscount: 0 })} isPinnacle={false} isAllDay={false} ownedCount={0} lastRefreshed={null} feedState="failed" />
    )
    const txt = container.textContent!
    expect(txt).toContain("Deal feed unavailable")
    expect(txt).not.toMatch(/\b0\s*deals/)
    expect(txt).not.toContain("% off")
  })

  it("a loaded empty feed still reports its real zero", () => {
    const { container } = render(
      <SniperStatsBar stats={stats({ total: 0, hot: 0, avgDiscount: 0 })} isPinnacle={false} isAllDay={false} ownedCount={0} lastRefreshed={null} feedState="ok" />
    )
    expect(container.textContent!).toMatch(/0\s*deals/)
  })

  // 2026-12-05: UFC's sniper is an ASKS board (Aptos Rarible asks, 11-26) — every open
  // ask, most priced ABOVE FMV. The bar read "463 deals · 0 hot (40%+) · avg 0.0% off"
  // over rows marked +4,681%. Assert the ABSENCE of the deal/discount claims.
  it("an all-asks board counts listed asks and claims no deals, hot or discount", () => {
    const { container } = render(
      <SniperStatsBar stats={{ total: 463, hot: 0, badge: 0, special: 0, avgDiscount: 0, asks: 463 }} isPinnacle={false} isAllDay={false} ownedCount={0} lastRefreshed={null} feedState="ok" />
    )
    const txt = container.textContent!
    expect(txt).toMatch(/463\s*listed asks/)
    expect(txt).not.toMatch(/deals/)
    expect(txt).not.toContain("hot (40%+)")
    expect(txt).not.toContain("% off")
  })

  it("a board with some non-ask rows keeps the deal summary", () => {
    const { container } = render(
      <SniperStatsBar stats={{ total: 10, hot: 2, badge: 0, special: 0, avgDiscount: 30, asks: 4 }} isPinnacle={false} isAllDay={false} ownedCount={0} lastRefreshed={null} feedState="ok" />
    )
    const txt = container.textContent!
    expect(txt).toMatch(/10\s*deals/)
    expect(txt).toContain("hot (40%+)")
    expect(txt).toContain("30.0%")
  })

  // 2026-12-05: Golazos' tier-median fallback. The FMV feed was empty, so the bar read
  // "0 deals · 0 hot (40%+) · avg 0.0% off" directly above asks listed 93–96 % under their
  // tier median. With the fallback active it counts those rows and makes no FMV claims.
  it("with the tier-median fallback active, counts its deals and claims no FMV hot/avg", () => {
    const { container } = render(
      <SniperStatsBar stats={stats({ total: 0, hot: 0, badge: 0, special: 0, avgDiscount: 0 })} isPinnacle={false} isAllDay={false} ownedCount={0} lastRefreshed={null} feedState="ok" relative={{ state: "ok", count: 50 }} />
    )
    const txt = container.textContent!
    expect(txt).toMatch(/50\s*editions asked under their tier's median/)
    expect(txt).not.toMatch(/50\+/)
    expect(txt).not.toMatch(/\b0\s*deals/)
    expect(txt).not.toContain("hot (40%+)")
    expect(txt).not.toContain("% off")
  })

  // 2026-12-05 (later): the fallback fetches ONE page (limit 50). Live, 200+ qualified and the
  // bar read "50 tier-median deals". A full page is a lower bound, so it reads "50+".
  it("a FULL page of tier-median deals is a lower bound: it reads N+, never N", () => {
    const { container } = render(
      <SniperStatsBar stats={stats({ total: 0, hot: 0, badge: 0, special: 0, avgDiscount: 0 })} isPinnacle={false} isAllDay={false} ownedCount={0} lastRefreshed={null} feedState="ok" relative={{ state: "ok", count: 50, capped: true }} />
    )
    const txt = container.textContent!
    expect(txt).toMatch(/50\+\s*editions asked under/)
    expect(txt).not.toMatch(/50\s+editions asked under/)
  })

  it("while the tier-median read is loading or failed, states no count", () => {
    for (const state of ["loading", "failed"] as const) {
      const { container } = render(
        <SniperStatsBar stats={stats({ total: 0, hot: 0, badge: 0, special: 0, avgDiscount: 0 })} isPinnacle={false} isAllDay={false} ownedCount={0} lastRefreshed={null} feedState="ok" relative={{ state, count: 0 }} />
      )
      const txt = container.textContent!
      expect(txt).toMatch(state === "loading" ? /Loading asks/ : /Asks unavailable/)
      expect(txt).not.toMatch(/\b0\s*(tier-median )?deals/)
      expect(txt).not.toContain("% off")
      cleanup()
    }
  })

  it("an FMV feed with deals ignores the fallback prop", () => {
    const { container } = render(
      <SniperStatsBar stats={stats()} isPinnacle={false} isAllDay={false} ownedCount={0} lastRefreshed={null} feedState="ok" relative={{ state: "ok", count: 50 }} />
    )
    const txt = container.textContent!
    expect(txt).toMatch(/10\s*deals/)
    expect(txt).not.toContain("tier-median")
  })

  // 2026-12-06: an asks board's stamp is the listings lane's last re-check (about twice a day). As a bare
  // clock time it read as "a moment ago"; it now states its age.
  it("an asks board states how long ago its book was checked, not a bare clock time", () => {
    const nineHoursAgo = new Date(Date.now() - 9 * 3600_000).toISOString()
    const { container } = render(
      <SniperStatsBar stats={{ total: 463, hot: 0, badge: 0, special: 0, avgDiscount: 0, asks: 463 }} isPinnacle={false} isAllDay={false} ownedCount={0} lastRefreshed={nineHoursAgo} feedState="ok" />
    )
    expect(container.textContent).toContain("asks checked 9h ago")
    expect(container.textContent).not.toContain("updated")
  })
})
