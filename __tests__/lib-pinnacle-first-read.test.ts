import { describe, it, expect, vi, beforeEach } from "vitest"

const look = vi.hoisted(() => ({ fn: vi.fn() }))
vi.mock("@/lib/pinnacle/render-lookup", () => ({ resolvePinnacleRenderIds: look.fn }))
import { fillWalletPins } from "@/lib/pinnacle/first-read"

// A wallet's unnamed pins, paged by id while filled ones leave the set.
function db(ids: string[], opts: { readError?: string; fillError?: string } = {}) {
  const open = new Set(ids)
  const calls: Array<Record<string, { r: string }>> = []
  return {
    calls,
    open,
    from: () => {
      let after = ""
      let limit = 0
      const b: any = {
        select: () => b, eq: () => b, is: () => b, order: () => b,
        gt: (_c: string, v: string) => { after = v; return b },
        limit: (n: number) => { limit = n; return b },
        then: (res: any) => Promise.resolve(
          opts.readError ? { data: null, error: { message: opts.readError } }
            : { data: [...open].sort().filter((i) => i > after).slice(0, limit).map((moment_id) => ({ moment_id })), error: null },
        ).then(res),
      }
      return b
    },
    rpc: async (_n: string, a: any) => {
      if (opts.fillError) return { data: null, error: { message: opts.fillError } }
      calls.push(a.p_map)
      for (const k of Object.keys(a.p_map)) open.delete(k)
      return { data: Object.keys(a.p_map).length, error: null }
    },
  }
}
const ids = (n: number) => Array.from({ length: n }, (_, i) => String(100000 + i))
const later = () => Date.now() + 60_000

beforeEach(() => {
  look.fn.mockReset()
  look.fn.mockImplementation(async (_db: unknown, want: string[]) => ({
    hits: new Map(want.filter((i) => !i.endsWith("7")).map((i) => [i, { render_id: "r" + i, serial: null, source: "mint_records" }])),
    unresolvable: want.filter((i) => i.endsWith("7")), mintReadError: null, atlasErrors: 0,
  }))
})

describe("fillWalletPins", () => {
  it("fills every page, leaves what nobody can name, and ends with the price-only call", async () => {
    const d = db(ids(1200))
    const r = await fillWalletPins(d, "0xa", later())
    expect(r).toMatchObject({ unnamed: 1200, filled: 1080, unresolvable: 120, complete: true, error: null })
    expect(d.open.size).toBe(120)
    expect(d.calls.every((m) => Object.keys(m).length <= 500)).toBe(true)
    expect(d.calls.at(-1)).toEqual({})
  })
  it("an empty wallet asks nobody", async () => {
    expect(await fillWalletPins(db([]), "0xa", later())).toMatchObject({ unnamed: 0, complete: true, error: null })
    expect(look.fn).not.toHaveBeenCalled()
  })
  it("stops at its deadline and says it is incomplete", async () => {
    expect(await fillWalletPins(db(ids(3)), "0xa", Date.now() - 1)).toMatchObject({ filled: 0, complete: false, error: null })
  })
  it("reports a failed read or write, and never throws", async () => {
    expect(await fillWalletPins(db(ids(3), { readError: "x" }), "0xa", later())).toMatchObject({ complete: false, error: "read: x" })
    expect(await fillWalletPins(db(ids(3), { fillError: "y" }), "0xa", later())).toMatchObject({ complete: false, error: "fill: y" })
  })
  it("names a failed mint-record read even though the rest went through", async () => {
    look.fn.mockResolvedValue({ hits: new Map(), unresolvable: [], mintReadError: "down", atlasErrors: 1 })
    expect(await fillWalletPins(db(ids(2)), "0xa", later())).toMatchObject({ atlasErrors: 1, error: "mint records: down" })
  })
})
