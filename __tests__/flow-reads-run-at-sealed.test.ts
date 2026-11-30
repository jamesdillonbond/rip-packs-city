import { describe, it, expect, vi } from "vitest"

// 2026-11-30: the public Flow access node stalls ~3 s on a large share of scripts executed
// at block_height=final (7 of 24 measured) and none at sealed (0 of 24). Every server-side
// read imports the default export of lib/chains/flow/flow, so that export must default
// fcl.query to isSealed: true — while still letting a caller ask for `final` on purpose.

const calls = vi.hoisted(() => [] as Array<Record<string, unknown>>)
vi.mock("@onflow/fcl", () => ({
  config: () => {},
  query: async (opts: Record<string, unknown>) => { calls.push(opts); return "ok" },
  send: async () => "sent",
}))

const { default: fcl, querySealed } = await import("@/lib/chains/flow/flow")

describe("server-side Flow reads run at the latest sealed block", () => {
  it("the default export's query passes isSealed: true", async () => {
    calls.length = 0
    await fcl.query({ cadence: "access(all) fun main(): Int { return 1 }" })
    expect(calls).toHaveLength(1)
    expect(calls[0].isSealed).toBe(true)
    expect(calls[0].cadence).toContain("main")
  })

  it("keeps the caller's args and limit", async () => {
    calls.length = 0
    const args = () => []
    await querySealed({ cadence: "x", args, limit: 9999 })
    expect(calls[0]).toMatchObject({ isSealed: true, args, limit: 9999 })
  })

  it("a caller can still ask for `final` explicitly", async () => {
    calls.length = 0
    await fcl.query({ cadence: "x", isSealed: false })
    expect(calls[0].isSealed).toBe(false)
  })

  it("everything else on the export is still FCL", () => {
    expect(typeof fcl.send).toBe("function")
  })
})
