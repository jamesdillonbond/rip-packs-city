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
  it("renders the list with counts in context, links each row, and claims no stock for UFC Strike", () => {
    const { container, getByTestId } = render(
      <UfcAptosSupplyBoards failed={false} accent="#f00" boards={{
        scarcest: [row()],
      }} />,
    )
    expect(getByTestId("ufc-supply-scarcest").textContent).toContain("3 on Aptos")
    expect(getByTestId("ufc-supply-scarcest").textContent).toContain("of 3,000 minted · 2 holders")
    expect(container.textContent).not.toMatch(/UFC Strike/)
    expect(Array.from(container.querySelectorAll("a")).map((a) => a.getAttribute("href"))).toEqual(["/ufc/edition/101"])
  })
  it("says one holder, not '1 holders', and a row without an edition key is not a dead link", () => {
    const { container } = render(<UfcAptosSupplyBoards failed={false} accent="#f00" boards={{ scarcest: [row({ holders: 1, editionKey: null })] }} />)
    expect(container.textContent).toContain("1 holder")
    expect(container.textContent).not.toContain("1 holders")
    expect(container.querySelectorAll("a")).toHaveLength(0)
  })
  it("a failed read says it couldn't load; absent data renders nothing", () => {
    const failed = render(<UfcAptosSupplyBoards boards={null} failed accent="#f00" />)
    expect(failed.getByTestId("ufc-supply-boards-unavailable").textContent).toMatch(/Couldn.t load/)
    cleanup()
    const absent = render(<UfcAptosSupplyBoards boards={undefined} failed={false} accent="#f00" />)
    expect(absent.container.innerHTML).toBe("")
  })
})
