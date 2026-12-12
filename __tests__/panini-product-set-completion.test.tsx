import { describe, it, expect, vi } from "vitest"
import { renderToStaticMarkup } from "react-dom/server"

// 2026-12-11 evening: "Set Completion" on Panini product pages, from panini_set_completers. Pinned: a failed read is
// "couldn't load" (never "no sets completed"), an unbuilt table says so, counts come from their own head counts, and
// set names link the product's set pages.

vi.mock("@/lib/supabase", () => ({ supabaseAdmin: {} }))
vi.mock("next/link", () => ({ default: ({ href, children }: { href: string; children: React.ReactNode }) => <a href={href}>{children}</a> }))

import { fetchPaniniSetCompletionForProduct } from "@/lib/insights/panini-set-completers"
import PaniniProductSetCompletionSection from "@/components/panini/PaniniProductSetCompletion"

const ROW = {
  product_set_id: 2130, set_name: "Base Vertical Prizms Silver", set_slug: "p2130-base-vertical-prizms-silver",
  product_name: "2026 Panini NFT Prizm The Rolling Stones", sport: "Entertainment", cards: 5, holders: 518, completers: 120,
  one_away: 49, leaders: [{ owner: "21standAwesome", owned: 5 }], computed_at: "2026-12-12T03:36:32Z",
}

// Each from() call takes the next scripted response.
function scripted(responses: Array<{ data?: unknown; error?: { message: string } | null; count?: number | null }>) {
  let i = 0
  return {
    from: () => {
      const res = responses[i++] ?? { data: null, error: { message: "unscripted" } }
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const q: any = {
        select: () => q, eq: () => q, gt: () => q, order: () => q, limit: () => q,
        then: (ok: (v: unknown) => unknown) => ok({ data: res.data ?? null, error: res.error ?? null, count: res.count ?? null }),
      }
      return q
    },
  }
}

describe("fetchPaniniSetCompletionForProduct", () => {
  it("returns the most-completed sets with the ranked / completed counts", async () => {
    const r = await fetchPaniniSetCompletionForProduct(scripted([{ data: [ROW] }, { count: 12 }, { count: 9 }]), ROW.product_name)
    expect(r).toMatchObject({ setsRanked: 12, setsWithCompleter: 9, built: true })
    expect(r!.rows[0].completers).toBe(120)
  })
  it("a failed read or a missing count is null, never zeros", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {})
    expect(await fetchPaniniSetCompletionForProduct(scripted([{ error: { message: "boom" } }, { count: 1 }, { count: 1 }]), "P")).toBeNull()
    expect(await fetchPaniniSetCompletionForProduct(scripted([{ data: [] }, { count: null }, { count: 0 }]), "P")).toBeNull()
    spy.mockRestore()
  })
  it("no ranked set: built is decided by the whole table", async () => {
    expect(await fetchPaniniSetCompletionForProduct(scripted([{ data: [] }, { count: 0 }, { count: 0 }, { count: 0 }]), "P"))
      .toEqual({ rows: [], setsRanked: 0, setsWithCompleter: 0, built: false })
    expect((await fetchPaniniSetCompletionForProduct(scripted([{ data: [] }, { count: 0 }, { count: 0 }, { count: 2164 }]), "P"))?.built).toBe(true)
  })
})

describe("PaniniProductSetCompletionSection", () => {
  it("renders counts and links each set page", () => {
    const html = renderToStaticMarkup(
      <PaniniProductSetCompletionSection collection="panini-blockchain" res={{ rows: [{ ...ROW, leaders: [] } as never], setsRanked: 12, setsWithCompleter: 9, built: true }} />,
    )
    expect(html).toContain('href="/panini-blockchain/set/p2130-base-vertical-prizms-silver"')
    expect(html).toContain("Sets ranked")
    expect(html).toContain("120")
  })
  it("a failed read says so and never claims no set was completed", () => {
    const html = renderToStaticMarkup(<PaniniProductSetCompletionSection collection="panini-blockchain" res={null} />)
    expect(html).toContain("Couldn")
    expect(html).toContain("does not mean nobody has completed a set")
  })
  it("an unbuilt table says it is being built", () => {
    const html = renderToStaticMarkup(<PaniniProductSetCompletionSection collection="panini-blockchain" res={{ rows: [], setsRanked: 0, setsWithCompleter: 0, built: false }} />)
    expect(html).toContain("being built")
  })
})
