import { describe, it, expect, afterEach, vi } from "vitest"
import { readFileSync } from "node:fs"
import { conciergeModel, DEFAULT_CONCIERGE_MODEL } from "@/lib/concierge/model"

describe("concierge model", () => {
  afterEach(() => vi.unstubAllEnvs())

  it("defaults to Sonnet 5.5 until the 5.6 replay is read", () => {
    vi.stubEnv("CONCIERGE_MODEL", "")
    expect(conciergeModel()).toBe("claude-sonnet-5-5")
  })

  it("the env var picks a listed model; anything else falls back", () => {
    vi.stubEnv("CONCIERGE_MODEL", " claude-sonnet-5-6 ")
    expect(conciergeModel()).toBe("claude-sonnet-5-6")
    vi.stubEnv("CONCIERGE_MODEL", "claude-sonet-5-6")
    expect(conciergeModel()).toBe(DEFAULT_CONCIERGE_MODEL)
  })

  // Each of these is a 400 on Sonnet 5.6.
  it("no model call turns thinking off, sets sampling, or forces a tool", () => {
    const src = readFileSync("app/api/support-chat/route.ts", "utf8")
    expect(src).not.toMatch(/\bthinking:\s*\{/)
    expect(src).not.toMatch(/\b(temperature|top_p|top_k):\s*[\d.]/)
    expect(src).not.toMatch(/tool_choice:\s*\{\s*type:\s*"(any|tool)"/)
  })
})
