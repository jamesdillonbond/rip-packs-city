// @vitest-environment jsdom
import { describe, it, expect, afterEach } from "vitest"
import { render, cleanup, screen } from "@testing-library/react"
import RealizedPulls from "@/components/packs/RealizedPulls"
import { shapeRealizedPulls } from "@/lib/packs/realized-pulls"

// Pack-page "What packs actually pulled" (2026-12-20). Pinned: a failed read says so
// (never an empty distribution); thin drops say how many openings; an unreached band
// reads "<1%", never "0%"; the copy says values are today's and not promised odds.

afterEach(cleanup)
const ramp = Array.from({ length: 99 }, (_, i) => i + 1)

describe("RealizedPulls", () => {
  it("says the read failed", () => {
    render(<RealizedPulls result={{ ok: false }} />)
    expect(screen.getByText(/Couldn.t load what this pack.s openings pulled/)).toBeTruthy()
  })
  it("renders nothing when the drop has no row", () => {
    const { container } = render(<RealizedPulls result={{ ok: true, data: null }} />)
    expect(container.innerHTML).toBe("")
  })
  it("says how many openings a thin drop has", () => {
    render(<RealizedPulls result={{ ok: true, data: { kind: "thin", n: 7 } }} />)
    expect(screen.getByText(/Only 7 valued openings so far/)).toBeTruthy()
  })
  it("states a flat drop in one sentence, in the collection's unit", () => {
    render(<RealizedPulls unit="Pins" result={{ ok: true, data: { kind: "flat", n: 3041, value: 0.15, computedAt: null } }} />)
    expect(screen.getByText(/Every one of the 3,041 valued openings pulled Pins worth \$0.15 today/)).toBeTruthy()
  })
  it("shows the bands with <1% for an unreached band and never 0%", () => {
    const data = shapeRealizedPulls({ n: 500, q: ramp }, { retail_price_usd: 40, ev_pack_price: null })
    render(<RealizedPulls result={{ ok: true, data }} />)
    const bands = screen.getByTestId("realized-pull-bands")
    expect(bands.textContent).toContain("<1%")
    expect(bands.textContent).not.toMatch(/(^|[^0-9])0%/)
    expect(screen.getByText(/pulled at least the drop price \(\$40\)/)).toBeTruthy()
    expect(screen.getByText(/not promised odds/)).toBeTruthy()
    expect(screen.getByText(/from 500 opened packs/)).toBeTruthy()
  })
})
