// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from "vitest"
import { render, screen, fireEvent, cleanup, waitFor } from "@testing-library/react"

vi.mock("@/lib/telemetry/track", () => ({ track: vi.fn() }))
import AiPromptList from "@/components/analytics/AiPromptList"
import { AI_PROMPTS } from "@/lib/analytics/ai-prompts"

afterEach(cleanup)
const clip = (writeText: (t: string) => Promise<void>) => Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } })

describe("AiPromptList", () => {
  it("copies the whole prompt", async () => {
    const write = vi.fn(async () => {})
    clip(write)
    render(<AiPromptList />)
    fireEvent.click(screen.getByLabelText(`Copy the prompt: ${AI_PROMPTS[1].title}`))
    await screen.findByText("Copied")
    expect(write).toHaveBeenCalledWith(AI_PROMPTS[1].prompt)
  })
  it("a copy that fails says so and shows the text; it never says Copied", async () => {
    clip(async () => { throw new Error("denied") })
    render(<AiPromptList />)
    fireEvent.click(screen.getByLabelText(`Copy the prompt: ${AI_PROMPTS[0].title}`))
    await waitFor(() => expect(screen.getByText(/Couldn't copy it/)).toBeTruthy())
    expect(screen.queryByText("Copied")).toBeNull()
    expect(screen.getByText(AI_PROMPTS[0].prompt)).toBeTruthy()
  })
})
