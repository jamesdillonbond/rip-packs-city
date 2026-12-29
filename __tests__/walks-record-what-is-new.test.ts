// 2026-12-28: a complete walk records which ids are new, before it stamps itself clean, and never fails over it.
import { describe, it, expect, vi, beforeEach } from "vitest"

const h = vi.hoisted(() => ({ log: [] as string[], rpcs: [] as Array<{ name: string; args: { p_ids: string[] } }>, fail: false }))
vi.mock("@/lib/supabase", () => {
  const q: Record<string, unknown> = {}
  for (const m of ["select", "eq", "in", "delete", "order", "range", "limit", "gt"]) q[m] = () => q
  q.upsert = async () => (h.log.push("stamp"), { error: null })
  q.maybeSingle = async () => ({ data: null, error: null })
  q.then = (r: (v: unknown) => void) => r({ data: [], count: 0, error: null })
  return { supabaseAdmin: { from: () => q, rpc: async (name: string, args: { p_ids: string[] }) => {
    h.rpcs.push({ name, args }); h.log.push(name)
    if (h.fail) throw new Error("db down")
    return { data: 1, error: null }
  } } }
})
import { MAX_ARRIVALS_PER_WALK, deleteUnseenWmcRows } from "@/lib/chains/flow/wmc-unseen-delete"

const walk = (observed: string[], cachedIds?: string[]) =>
  deleteUnseenWmcRows({ wallet: "0x10c3e0e964452821", collectionUuid: "u", observedIds: new Set(observed), pipelineName: "t", cachedIds })
const recorded = () => h.rpcs.filter((r) => r.name === "record_binder_arrivals").map((r) => r.args.p_ids)

beforeEach(() => { h.log = []; h.rpcs = []; h.fail = false })

describe("a walk records arrivals", () => {
  it("only the ids the binder did not list, before the clean stamp", async () => {
    await walk(["1", "2", "3"], ["1", "2"])
    expect(recorded()).toEqual([["3"]])
    expect(h.log.indexOf("record_binder_arrivals")).toBeLessThan(h.log.indexOf("stamp"))
    expect(h.log).toContain("stamp")
  })
  it("nothing for an unchanged binder, a first walk, a walk without its own snapshot, or a mass import", async () => {
    await walk(["1", "2"], ["1", "2"])
    await walk(["1", "2"], [])
    await walk(["1", "2"])
    await walk(Array.from({ length: MAX_ARRIVALS_PER_WALK + 2 }, (_, i) => String(i)), ["0"])
    expect(recorded()).toEqual([])
  })
  it("a failed record does not fail the walk", async () => {
    h.fail = true
    expect((await walk(["1", "2", "3"], ["1", "2"])).error).toBeUndefined()
    expect(h.log).toContain("stamp")
  })
})
