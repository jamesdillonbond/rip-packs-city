// @vitest-environment jsdom
// 2026-12-29: the ranking leaves 1-of-1s out, and one button brings them back. The button has to change the
// REQUEST (the server applies the floor), and it has no meaning when the order is by price.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"

import AllDayScarcityBoardClient from "@/app/insights/allday-scarcity/AllDayScarcityBoardClient"

const fetchMock = vi.fn()

beforeEach(() => {
  fetchMock.mockReset()
  fetchMock.mockResolvedValue({ ok: true, json: async () => ({ rows: [], meta: { fetched_at: null } }) })
  vi.stubGlobal("fetch", fetchMock)
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

const lastQuery = () => new URL(String(fetchMock.mock.calls.at(-1)?.[0]), "https://x.test").searchParams

describe("All Day scarcity: Include 1-of-1s", () => {
  it("asks the server for every edition when pressed, and goes back when released", async () => {
    render(<AllDayScarcityBoardClient initialRows={[]} initialFetchedAt={null} />)
    expect(fetchMock).not.toHaveBeenCalled()

    const button = screen.getByRole("button", { name: "Include 1-of-1s" })
    expect(button.getAttribute("aria-pressed")).toBe("false")
    fireEvent.click(button)
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1))
    expect(lastQuery().get("min_mint")).toBe("1")
    expect(button.getAttribute("aria-pressed")).toBe("true")

    fireEvent.click(button)
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2))
    expect(lastQuery().has("min_mint")).toBe(false)
  })

  it("is not offered when ordering by FMV, which lists 1-of-1s already", async () => {
    render(<AllDayScarcityBoardClient initialRows={[]} initialFetchedAt={null} />)
    fireEvent.change(screen.getByRole("combobox"), { target: { value: "fmv" } })
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1))
    expect(screen.queryByRole("button", { name: "Include 1-of-1s" })).toBeNull()
  })
})
