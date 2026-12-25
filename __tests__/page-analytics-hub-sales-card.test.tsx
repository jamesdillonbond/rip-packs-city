// @vitest-environment jsdom
import { describe, it, expect, afterEach, vi } from "vitest"
import { render, cleanup, screen } from "@testing-library/react"

// The Analytics hub's Sales card prints two figures and NO time. Since 2026-12-25 the summary route may
// answer its LAST figures when a fresh read fails, stamped with the time they were read and marked
// `last_answer` (lib/analytics/sales-summary.ts). The Sales dashboard prints that time. This card cannot,
// so it must not show a last answer: it falls back to what it showed on a failed read before ("Status: Live").

vi.mock("next/cache", () => ({ unstable_cache: (fn: any) => fn }))
vi.mock("@/lib/supabase", () => ({ supabaseAdmin: { rpc: async () => ({ data: null, error: null }) } }))
vi.mock("next/link", () => ({
  default: ({ children, href }: { children?: React.ReactNode; href?: string }) => <a href={href}>{children}</a>,
}))
vi.mock("@/components/analytics/PipelineHealthBadge", () => ({ default: () => null }))
vi.mock("@/components/analytics/InsiderSignals", () => ({ default: () => null }))
vi.mock("@/components/analytics/RecentWhaleTrades", () => ({ default: () => null }))

import AnalyticsOverviewPage from "@/app/(analytics)/analytics/page"
import { MAX_KEPT_AGE_MS } from "@/lib/analytics/sales-summary"

const minutesAgo = (m: number) => new Date(Date.now() - m * 60_000).toISOString()

function stubFetch(salesBody: unknown, ok = true) {
  vi.stubGlobal("fetch", vi.fn(async (url: string) => {
    if (String(url).includes("/api/analytics/sales/summary")) return { ok, status: ok ? 200 : 500, json: async () => salesBody } as any
    // every other card: a failed read, so only the Sales card is under test
    return { ok: false, status: 503, json: async () => ({}) } as any
  }))
}

async function salesCard(): Promise<string> {
  render(await AnalyticsOverviewPage())
  const link = screen.getAllByRole("link").find((a) => a.getAttribute("href") === "/analytics/sales" && /L30|Status/.test(a.textContent ?? ""))
  expect(link, "the Sales card").toBeTruthy()
  return link!.textContent ?? ""
}

afterEach(() => { cleanup(); vi.unstubAllGlobals() })

describe("Analytics hub: the Sales card and a last answer", () => {
  it("shows the figures of an ordinary answer", async () => {
    stubFetch({ total_sales: 4321, total_volume_usd: 98765, prior_period: null, as_of: minutesAgo(5) })
    const text = await salesCard()
    expect(text).toContain("L30 sales4.3k")
  })

  it("shows no figures for an answer the route marks as its last: the card has no place to say how old they are", async () => {
    stubFetch({ total_sales: 4321, total_volume_usd: 98765, prior_period: null, as_of: minutesAgo(MAX_KEPT_AGE_MS / 60_000 + 30), last_answer: true })
    const text = await salesCard()
    expect(text).not.toContain("4.3k")
    expect(text).not.toContain("L30 sales")
    expect(text).toContain("Status")
  })

  // This page caches its fetch for 30 minutes on top of the route's hour, so an ordinary answer can be
  // 90 minutes old when it is rendered. Judging by age here hid good figures (caught before it shipped).
  it("still shows an ordinary answer that this page's own cache has made older than an hour", async () => {
    stubFetch({ total_sales: 4321, total_volume_usd: 98765, prior_period: null, as_of: minutesAgo(MAX_KEPT_AGE_MS / 60_000 + 30) })
    const text = await salesCard()
    expect(text).toContain("L30 sales4.3k")
  })

  it("no-change control: a failed read still shows no figures", async () => {
    stubFetch({ error: "summary_failed" }, false)
    const text = await salesCard()
    expect(text).not.toContain("L30 sales")
    expect(text).toContain("Status")
  })
})
