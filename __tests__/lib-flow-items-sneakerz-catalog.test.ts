import { beforeEach, describe, expect, it, vi } from "vitest"

// readNewSneakerzTemplates (lib/flow-items/catalog.ts, 2026-12-11): the catalog step reads only the
// Sneakerz templates RPC has not stored, caps a run, and leaves a minted count it could not read
// NULL — never 0.
const chain = vi.hoisted(() => ({ runScript: vi.fn() }))
vi.mock("@/lib/flow-items/chain", async (orig) => ({
  ...(await orig<typeof import("@/lib/flow-items/chain")>()),
  runScript: chain.runScript,
}))

import { readNewSneakerzTemplates } from "@/lib/flow-items/catalog"

const meta = (n: number) => ({ id: String(n), rarity: "Common", design: "Lowtop", style: n % 2 ? "Portland Bats 702" : "NYC", teamcolor: n % 2 ? "Yes" : "No", jump: "70", dripfactor: "1", image: `ipfs://Qm/${n}.png` })

beforeEach(() => {
  chain.runScript.mockReset()
})

describe("readNewSneakerzTemplates", () => {
  it("reads only templates not yet stored, with their metadata and minted counts", async () => {
    chain.runScript.mockImplementation(async (script: string, args: Array<{ value: unknown }>) => {
      if (String(script).includes("getTemplatesInSet")) return { "7": ["10", "11", "12"] }
      if (String(script).includes("getTemplateMetaData")) {
        const ids = (args[0].value as Array<{ value: string }>).map((v) => Number(v.value))
        return Object.fromEntries(ids.map((id) => [String(id), meta(id)]))
      }
      if (String(script).includes("getTotalMinted")) {
        const ids = (args[1].value as Array<{ value: string }>).map((v) => v.value)
        return Object.fromEntries(ids.map((id) => [id, "1"]))
      }
      throw new Error("unexpected script")
    })
    const r = await readNewSneakerzTemplates(new Set([10]), "2026-12-11T00:00:00Z")
    expect(r.templatesInSet).toBe(3)
    expect(r.skippedOverCap).toBe(0)
    expect(r.rows.map((x) => x.template_id)).toEqual([11, 12])
    expect(r.rows.every((x) => x.minted === 1)).toBe(true)
    expect(r.rows.find((x) => x.template_id === 11)?.team).toBe("Portland Bats")
  })

  it("caps a run and counts what it left; a failed minted read stays NULL, never 0", async () => {
    chain.runScript.mockImplementation(async (script: string, args: Array<{ value: unknown }>) => {
      if (String(script).includes("getTemplatesInSet")) return { "7": ["1", "2", "3", "4", "5"] }
      if (String(script).includes("getTemplateMetaData")) {
        const ids = (args[0].value as Array<{ value: string }>).map((v) => Number(v.value))
        return Object.fromEntries(ids.map((id) => [String(id), meta(id)]))
      }
      throw new Error("HTTP 500")
    })
    const r = await readNewSneakerzTemplates(new Set(), "t", 3)
    expect(r.rows).toHaveLength(3)
    expect(r.skippedOverCap).toBe(2)
    expect(r.rows.every((x) => x.minted === null)).toBe(true)
  })

  it("a set the chain does not list yields no rows", async () => {
    chain.runScript.mockResolvedValueOnce({})
    expect(await readNewSneakerzTemplates(new Set(), "t")).toEqual({ rows: [], templatesInSet: 0, skippedOverCap: 0 })
  })
})
