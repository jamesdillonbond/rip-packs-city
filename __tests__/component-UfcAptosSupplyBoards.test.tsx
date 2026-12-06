// @vitest-environment jsdom
import { describe, it, expect, afterEach } from "vitest"
import { render, cleanup } from "@testing-library/react"
import UfcAptosSupplyBoards from "@/components/ufc/UfcAptosSupplyBoards"

// The UFC overview's two supply lists. Three states: lists, "couldn't load", and nothing at all while the
// data is simply absent (an older stats payload) — an empty card would read as "no supply".

afterEach(cleanup)

const row = (o: Record<string, unknown> = {}) => ({
  editionId: "ed-1", editionKey: "101", fighter: "Royce Gracie", setName: "UFC 4 SUBMISSION",
  float: 3, onAptos: 3, minted: 3000, holders: 2, issuerHeld: 0, ...o,
})

describe("UfcAptosSupplyBoards", () => {
  it("renders both lists with counts in context and links each row to its edition page", () => {
    const { container, getByTestId } = render(
      <UfcAptosSupplyBoards failed={false} accent="#f00" boards={{
        scarcest: [row()],
        storeStock: [row({ editionId: "ed-2", editionKey: "102", fighter: "Jiri Prochazka", issuerHeld: 1417, onAptos: 3873, float: 2456 })],
      }} />,
    )
    expect(getByTestId("ufc-supply-scarcest").textContent).toContain("3 on Aptos")
    expect(getByTestId("ufc-supply-scarcest").textContent).toContain("of 3,000 minted · 2 holders")
    expect(getByTestId("ufc-supply-store").textContent).toContain("1,417 held")
    expect(getByTestId("ufc-supply-store").textContent).toContain("of 3,873 on Aptos")
    expect(Array.from(container.querySelectorAll("a")).map((a) => a.getAttribute("href"))).toEqual(["/ufc/edition/101", "/ufc/edition/102"])
  })
  it("says one holder, not '1 holders', and a row without an edition key is not a dead link", () => {
    const { container } = render(<UfcAptosSupplyBoards failed={false} accent="#f00" boards={{ scarcest: [row({ holders: 1, editionKey: null })], storeStock: [] }} />)
    expect(container.textContent).toContain("1 holder")
    expect(container.textContent).not.toContain("1 holders")
    expect(container.querySelectorAll("a")).toHaveLength(0)
    expect(container.textContent).toContain("UFC Strike's own wallets hold none right now.")
  })
  it("a failed read says it couldn't load; absent data renders nothing", () => {
    const failed = render(<UfcAptosSupplyBoards boards={null} failed accent="#f00" />)
    expect(failed.getByTestId("ufc-supply-boards-unavailable").textContent).toMatch(/Couldn.t load/)
    cleanup()
    const absent = render(<UfcAptosSupplyBoards boards={undefined} failed={false} accent="#f00" />)
    expect(absent.container.innerHTML).toBe("")
  })
})
