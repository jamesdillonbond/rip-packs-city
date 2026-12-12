import { describe, it, expect, vi } from "vitest"

// 2026-12-11 evening: get_insight_board 'panini_newest_products' — Panini products by first sale on record.
vi.mock("@/lib/supabase", () => ({ supabaseAdmin: {} }))

import { readPaniniNewestProductsForConcierge } from "@/lib/concierge/panini-boards"

function db(res: { data?: unknown; error?: { message: string } | null }) {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const q: any = { select: () => q, gte: () => q, order: () => q, limit: () => Promise.resolve({ data: res.data ?? null, error: res.error ?? null }) }
  return { from: () => q }
}
const BASE = "https://www.rippackscity.com"

describe("readPaniniNewestProductsForConcierge", () => {
  it("returns products newest first with a PT date and the product page", async () => {
    const r = JSON.parse(await readPaniniNewestProductsForConcierge(db({ data: [{ slug: "2026-panini-nft-mangaverse-football", name: "2026 Panini NFT Mangaverse Football", sport: "Football", first_sale_at: "2026-12-10T15:31:01Z" }] }), BASE, 5))
    expect(r.status).toBe("ok")
    expect(r.rows[0]).toEqual({
      product: "2026 Panini NFT Mangaverse Football",
      sport: "Football",
      first_sale_on_record: "Dec 10, 2026, 7:31 AM PT",
      product_url: `${BASE}/panini-blockchain/product/2026-panini-nft-mangaverse-football`,
    })
  })
  it("⛔ a failed read is an error that forbids 'no new products'", async () => {
    const r = JSON.parse(await readPaniniNewestProductsForConcierge(db({ error: { message: "timeout" } }), BASE, 5))
    expect(r.status).toBe("error")
    expect(r.message).toMatch(/Do not say there are no new products/)
  })
})
