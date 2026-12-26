// @vitest-environment jsdom
import { describe, it, expect, afterEach, vi } from "vitest"
import { render, cleanup, waitFor, screen } from "@testing-library/react"

// ChaseView — three states, never two: a failed read must not render as
// "No buyable pack still holds…" (an empty state that CONCLUDES).

vi.mock("next/link", () => ({
  default: ({ children, href, ...props }: { children: React.ReactNode; href: string }) => (
    <a href={href} {...props}>{children}</a>
  ),
}))

import ChaseView from "@/components/packs/ChaseView"

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

function stub(status: number, body: unknown) {
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } })))
}

const row = {
  distId: "8903", title: "Rookie Year Royalty Pack", imageUrl: null, tier: "legendary",
  remaining: 1, original: 3, unopened: 18, totalPacks: 719,
  per100Now: 100 / 18, per100Launch: 300 / 719, vsLaunch: (100 / 18) / (300 / 719),
  buyable: true, asOf: new Date().toISOString(),
}

describe("ChaseView", () => {
  it("renders a row with density, launch comparison and a dist link", async () => {
    stub(200, { rows: [row], total: 1, refuted: 0 })
    render(<ChaseView collection="nba-top-shot" accent="var(--rpc-red)" />)
    await waitFor(() => expect(screen.getByText("Rookie Year Royalty Pack")).toBeTruthy())
    expect(screen.getByText("5.6")).toBeTruthy()
    expect(screen.getByText("13× launch rate")).toBeTruthy()
    expect(screen.getByText("Rookie Year Royalty Pack").getAttribute("href")).toBe("/nba-top-shot/pack/dist/8903")
    expect(document.body.textContent).not.toMatch(/5\.6\s*%/)
  })

  it("a failed read says it failed and does NOT conclude there is no chase left", async () => {
    stub(503, { error: "x" })
    render(<ChaseView collection="nba-top-shot" accent="var(--rpc-red)" />)
    await waitFor(() => expect(screen.getByRole("alert")).toBeTruthy())
    expect(document.body.textContent).not.toMatch(/No (buyable|sealed) pack still holds/)
  })

  it("an ok empty read says nothing matched", async () => {
    stub(200, { rows: [], total: 0, refuted: 0 })
    render(<ChaseView collection="nba-top-shot" accent="var(--rpc-red)" />)
    await waitFor(() => expect(document.body.textContent).toMatch(/No buyable pack still holds a Legendary/))
    expect(screen.queryByRole("alert")).toBeNull()
  })
})

describe("ChaseView controls", () => {
  it("tier, sort and buyable toggles change the request; Try again re-reads", async () => {
    const urls: string[] = []
    let fail = true
    vi.stubGlobal("fetch", vi.fn(async (u: string) => {
      urls.push(u)
      if (fail) { fail = false; return new Response("{}", { status: 500 }) }
      return new Response(JSON.stringify({ rows: [], total: 0, refuted: 0 }), { status: 200 })
    }))
    render(<ChaseView collection="nba-top-shot" accent="var(--rpc-red)" />)
    await waitFor(() => screen.getByText("Try again"))
    screen.getByText("Try again").click()
    await waitFor(() => expect(urls.length).toBe(2))
    screen.getByText("Rare").click()
    await waitFor(() => expect(urls.at(-1)).toContain("tier=rare"))
    screen.getByText("Most left").click()
    await waitFor(() => expect(urls.at(-1)).toContain("sort=remaining"))
    screen.getByText("Buyable only").click()
    await waitFor(() => expect(urls.at(-1)).not.toContain("buyableOnly"))
    await waitFor(() => expect(document.body.textContent).toMatch(/No sealed pack still holds a Rare/))
  })
})

// 2026-12-26: a pack whose count of opens could not be read is left out of the list by the route. The view
// says how many, and never draws the "No ... pack still holds" conclusion from a list it knows is short.
describe("ChaseView says when packs could not be checked", () => {
  it("with rows: one line, singular, beside the list", async () => {
    stub(200, { rows: [row], total: 1, refuted: 0, unchecked: 1 })
    render(<ChaseView collection="nba-top-shot" accent="var(--rpc-red)" />)
    await waitFor(() => expect(screen.getByTestId("chase-unchecked")).toBeTruthy())
    expect(screen.getByTestId("chase-unchecked").textContent).toBe(
      "1 pack could not be checked against our record of opens just now, so it is left out of this list. Try again in a minute.",
    )
    expect(screen.getByTestId("chase-unchecked").getAttribute("role")).toBe("status")
    expect(screen.getByText("Rookie Year Royalty Pack")).toBeTruthy()
    expect(screen.queryByRole("alert")).toBeNull()
  })

  it("plural wording for more than one", async () => {
    stub(200, { rows: [row], total: 1, refuted: 0, unchecked: 3 })
    render(<ChaseView collection="nba-top-shot" accent="var(--rpc-red)" />)
    await waitFor(() => expect(screen.getByTestId("chase-unchecked")).toBeTruthy())
    expect(screen.getByTestId("chase-unchecked").textContent).toMatch(/^3 packs could not be checked .* so they are left out of this list\. Try again in a minute\.$/)
  })

  it("with NO rows: the line is shown and the view does NOT conclude that no pack holds one", async () => {
    stub(200, { rows: [], total: 0, refuted: 2, unchecked: 2 })
    render(<ChaseView collection="nba-top-shot" accent="var(--rpc-red)" />)
    await waitFor(() => expect(screen.getByTestId("chase-unchecked")).toBeTruthy())
    expect(document.body.textContent).not.toMatch(/No (buyable|sealed) pack still holds/)
  })

  it.each([
    ["absent", undefined],
    ["zero", 0],
    ["a string", "2"],
    ["negative", -1],
    ["a fraction", 1.5],
    ["null", null],
    ["true", true],
  ])("no line when unchecked is %s, and an empty read still says nothing matched", async (_label, unchecked) => {
    stub(200, { rows: [], total: 0, refuted: 0, ...(unchecked === undefined ? {} : { unchecked }) })
    render(<ChaseView collection="nba-top-shot" accent="var(--rpc-red)" />)
    await waitFor(() => expect(document.body.textContent).toMatch(/No buyable pack still holds a Legendary/))
    expect(screen.queryByTestId("chase-unchecked")).toBeNull()
  })

  it("the line goes away when the next read checked every pack", async () => {
    let n = 0
    vi.stubGlobal("fetch", vi.fn(async () => {
      n++
      return new Response(JSON.stringify({ rows: [row], total: 1, refuted: 0, unchecked: n === 1 ? 2 : 0 }), { status: 200 })
    }))
    render(<ChaseView collection="nba-top-shot" accent="var(--rpc-red)" />)
    await waitFor(() => expect(screen.getByTestId("chase-unchecked")).toBeTruthy())
    screen.getByText("Rare").click()
    await waitFor(() => expect(n).toBe(2))
    await waitFor(() => expect(screen.queryByTestId("chase-unchecked")).toBeNull())
    expect(screen.getByText("Rookie Year Royalty Pack")).toBeTruthy()
  })
})
