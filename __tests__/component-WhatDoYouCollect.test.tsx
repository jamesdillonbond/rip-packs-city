// @vitest-environment jsdom
import { describe, it, expect, afterEach, beforeEach, vi } from "vitest"
import { render, cleanup, screen, fireEvent } from "@testing-library/react"

// 2026-12-06 onboarding audit, finding 5. The first-visit form asked every new member for a
// Dapper wallet. A Panini collector has a username, a Candy collector a Solana address, and
// someone with nothing yet has neither. One tap says which identifier this person needs and
// where it goes — and it must change NO save path: a Panini handle typed into the wallet box
// would go to the Top Shot resolver.

const track = vi.fn()
vi.mock("@/lib/telemetry/track", () => ({ track: (...a: unknown[]) => track(...a) }))
vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a>,
}))
let published: Record<string, boolean> = {}
vi.mock("@/lib/collections", () => ({
  getPublishedCollection: (id: string) => (published[id] ? { id } : undefined),
}))

import WhatDoYouCollect, { collectOptions } from "@/components/dashboard/WhatDoYouCollect"

function mount() {
  return render(
    <div>
      <WhatDoYouCollect walletInputId="w" />
      <input id="w" aria-label="wallet box" />
      <section id="panini-username">
        <input aria-label="panini box" />
      </section>
    </div>,
  )
}
const chip = (name: RegExp) => screen.getByRole("button", { name })

beforeEach(() => {
  track.mockClear()
  published = { "nba-top-shot": true, ufc: true, "panini-blockchain": true, "candy-mlb": true }
  // jsdom has no scrollIntoView
  Element.prototype.scrollIntoView = vi.fn()
})
afterEach(() => cleanup())

describe("WhatDoYouCollect", () => {
  it("asks one question per IDENTIFIER, not per collection, and says nothing until a pick", () => {
    mount()
    expect(screen.getByText("What do you collect?")).toBeTruthy()
    expect(screen.getAllByRole("button").map((b) => b.textContent)).toEqual([
      "Top Shot, All Day, Golazos or Pinnacle",
      "UFC Strike",
      "Panini",
      "Candy",
      "Nothing yet",
    ])
    expect(screen.queryByRole("status")).toBeNull()
  })

  it("a Dapper pick explains the one wallet, focuses the wallet box and is counted", () => {
    mount()
    fireEvent.click(chip(/Top Shot/))
    expect(screen.getByRole("status").textContent).toMatch(/one Dapper wallet/i)
    expect(document.activeElement).toBe(screen.getByLabelText("wallet box"))
    expect(chip(/Top Shot/).getAttribute("aria-pressed")).toBe("true")
    expect(track).toHaveBeenCalledWith("first-visit-collect-pick", { kind: "dapper" })
  })

  it("a Candy pick asks for the Solana address in the wallet box", () => {
    mount()
    fireEvent.click(chip(/^Candy$/))
    expect(screen.getByRole("status").textContent).toMatch(/Solana wallet/i)
    expect(document.activeElement).toBe(screen.getByLabelText("wallet box"))
  })

  it("a UFC pick names both places a Moment can be", () => {
    mount()
    fireEvent.click(chip(/UFC Strike/))
    expect(screen.getByRole("status").textContent).toMatch(/Dapper wallet, or on Aptos/i)
  })

  it("a Panini pick NEVER points at the wallet box: it says so and links the Panini panel", () => {
    mount()
    fireEvent.click(chip(/^Panini$/))
    const status = screen.getByRole("status")
    expect(status.textContent).toMatch(/Panini username, not a wallet/i)
    expect(status.textContent).toMatch(/not in the box below/i)
    // The wallet box was not focused by the pick…
    expect(document.activeElement).not.toBe(screen.getByLabelText("wallet box"))
    // …and the link lands on the field inside the Panini section.
    const link = screen.getByRole("link", { name: /Link your Panini username/ })
    expect(link.getAttribute("href")).toBe("#panini-username")
    fireEvent.click(link)
    expect(document.activeElement).toBe(screen.getByLabelText("panini box"))
  })

  it("nothing yet gets somewhere to go that needs no wallet, and every link is a real route", () => {
    mount()
    fireEvent.click(chip(/Nothing yet/))
    const hrefs = [...screen.getByRole("status").querySelectorAll("a")].map((a) => a.getAttribute("href"))
    expect(hrefs).toEqual(["/help/new-to-collecting", "/sniper", "/teams"])
    expect(track).toHaveBeenCalledWith("first-visit-collect-pick", { kind: "none" })
  })

  it("offers only what is published; Nothing yet is always there", () => {
    published = { "nba-top-shot": true }
    expect(collectOptions().map((o) => o.kind)).toEqual(["dapper", "none"])
  })

  it("a missing target does not throw", () => {
    render(<WhatDoYouCollect walletInputId="does-not-exist" />)
    expect(() => fireEvent.click(chip(/Top Shot/))).not.toThrow()
  })
})
