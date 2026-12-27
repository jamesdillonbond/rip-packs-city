import { existsSync } from "node:fs"
import { describe, it, expect } from "vitest"
import { AI_PROMPTS, RPC_ORIGIN } from "@/lib/analytics/ai-prompts"
import { isPublicPath } from "@/proxy"

const paths = (t: string) => [...t.matchAll(/https:\/\/www\.rippackscity\.com(\/[A-Za-z0-9/_-]+)/g)].map((m) => m[1])

describe("AI prompts on /analytics/api", () => {
  it("every address named is public and has a route behind it", () => {
    const all = AI_PROMPTS.flatMap((p) => paths(p.prompt))
    expect(all.length).toBeGreaterThan(5)
    for (const path of new Set(all)) {
      expect(isPublicPath(path, "GET"), path).toBe(true)
      if (path.startsWith("/api/")) expect(existsSync(`app${path}/route.ts`), path).toBe(true)
    }
    expect(isPublicPath("/api/fmv", "POST")).toBe(true)
  })
  it("no prompt asks for RPC's internal pricing confidence, or for buying advice", () => {
    for (const p of AI_PROMPTS) {
      expect(p.prompt).not.toMatch(/confidence/i)
      expect(p.prompt).toMatch(/don't tell me what to buy or sell/)
      expect(p.prompt).toContain(RPC_ORIGIN)
    }
  })
  it("ids are unique", () => {
    expect(new Set(AI_PROMPTS.map((p) => p.id)).size).toBe(AI_PROMPTS.length)
  })
})
