// @vitest-environment jsdom
import { describe, it, expect, afterEach, vi } from "vitest"
import { render, cleanup, screen, fireEvent, waitFor } from "@testing-library/react"
import TopNineShareButton from "@/app/share/[wallet]/top9/TopNineShareButton"

// Top 9 share button: copies the /share/<wallet>/top9 link on desktop, says so, and says when it failed.
afterEach(cleanup)

describe("TopNineShareButton", () => {
  it("copies the Top 9 link", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.assign(navigator, { clipboard: { writeText } })
    render(<TopNineShareButton wallet="0xbd94cade097e50ac" />)
    fireEvent.click(screen.getByTestId("top9-share-button"))
    await waitFor(() => expect(screen.getByText("Link copied!")).toBeTruthy())
    expect(writeText.mock.calls[0][0]).toMatch(/\/share\/0xbd94cade097e50ac\/top9$/)
  })
  it("says when the copy failed", async () => {
    Object.assign(navigator, { clipboard: { writeText: vi.fn().mockRejectedValue(new Error("no")) } })
    render(<TopNineShareButton wallet="0xbd94cade097e50ac" />)
    fireEvent.click(screen.getByTestId("top9-share-button"))
    await waitFor(() => expect(screen.getByText("Copy failed")).toBeTruthy())
  })
})
