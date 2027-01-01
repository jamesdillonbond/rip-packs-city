import { beforeEach, describe, expect, it, vi } from "vitest"

const st = vi.hoisted(() => ({ calls: 0, next: [] as (() => Promise<{ data: unknown; error: unknown }>)[] }))
vi.mock("@/lib/supabase", () => ({
  supabaseAdmin: { from: () => ({ select: () => ({ eq: () => ({ limit: () => { st.calls++; return (st.next.shift() ?? (async () => ({ data: [{ name: "Noir" }], error: null })))() } }) }) }) },
}))

import { supabaseAdmin } from "@/lib/supabase"
import { JOIN_WITHIN_MS } from "@/lib/api/shared-read"
import { PRODUCT_NAME_TTL_MS, readPaniniProductName } from "@/lib/panini/product-name"

let id = 1000 // a fresh product per test: the memory is the module's
beforeEach(() => { st.calls = 0; st.next = []; id++; vi.useRealTimers() })

describe("readPaniniProductName", () => {
  it("two sections of one page asking together make one request, and later pages make none", async () => {
    const both = await Promise.all([readPaniniProductName(id), readPaniniProductName(id)])
    expect(both).toEqual([{ name: "Noir", error: null }, { name: "Noir", error: null }])
    expect((await readPaniniProductName(id)).name).toBe("Noir")
    expect(st.calls).toBe(1)
  })
  it("never answers one product with another's name", async () => {
    await readPaniniProductName(id)
    st.next = [async () => ({ data: [{ name: "Prizm" }], error: null })]
    expect((await readPaniniProductName(++id)).name).toBe("Prizm")
  })
  it("a failed read, a missing product and an unnamed one are asked again", async () => {
    for (const first of [{ data: null, error: { message: "x" } }, { data: [], error: null }, { data: [{ name: " " }], error: null }]) {
      st.next = [async () => first]
      const r = await readPaniniProductName(++id)
      expect(r).toEqual({ name: null, error: first.error })
      expect((await readPaniniProductName(id)).name).toBe("Noir")
    }
    expect(st.calls).toBe(6)
  })
  it("a rejected request is not kept either", async () => {
    st.next = [async () => { throw new Error("socket") }]
    await expect(readPaniniProductName(id)).rejects.toThrow("socket")
    expect((await readPaniniProductName(id)).name).toBe("Noir")
  })
  it("a request left hanging is joined briefly, then replaced; an old name is re-read", async () => {
    vi.useFakeTimers()
    st.next = [() => new Promise(() => {})]
    void readPaniniProductName(id)
    await vi.advanceTimersByTimeAsync(JOIN_WITHIN_MS + 1)
    expect((await readPaniniProductName(id)).name).toBe("Noir")
    expect(st.calls).toBe(2)
    await vi.advanceTimersByTimeAsync(PRODUCT_NAME_TTL_MS + 1)
    st.next = [async () => ({ data: [{ name: "Renamed" }], error: null })]
    expect((await readPaniniProductName(id)).name).toBe("Renamed")
  })
  it("an injected client is always asked directly", async () => {
    const db = { from: vi.fn(() => (supabaseAdmin as never as { from: () => unknown }).from()) }
    await readPaniniProductName(id, db)
    await readPaniniProductName(id, db)
    expect(db.from).toHaveBeenCalledTimes(2)
  })
})
