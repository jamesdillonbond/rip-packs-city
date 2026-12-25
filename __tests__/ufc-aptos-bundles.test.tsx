// @vitest-environment jsdom
// UFC Strike's bundles for sale (2026-12-24): lib/ufc-aptos-bundles.ts, /api/ufc/bundles and the Sniper panel.
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { NextRequest } from "next/server"
import { bundleSavingPct, bundleSinglesLine, parseUfcBundles } from "@/lib/ufc-aptos-bundles"
import UfcAptosBundles, { FIRST_BUNDLES } from "@/components/ufc/UfcAptosBundles"

const db = { data: null as unknown, error: null as unknown }
vi.mock("@/lib/supabase", () => ({ supabaseAdmin: { rpc: () => Promise.resolve({ data: db.data, error: db.error }) } }))

const item = (over: Record<string, unknown> = {}) => ({ edition_key: "DAN IGE-1", player: "Dan Ige", set_name: "UFC 247", tier: "COMMON", serial: 7, single_usd: 5, ...over })
const bundle = (over: Record<string, unknown> = {}) => ({
  listing: "0xb1", price_usd: 4.59, price_apt: 13, moments: 2, with_single: 2, singles_usd: 7.21, listed_at: "2026-12-15T00:22:33Z", from_store: true,
  items: [item(), item({ serial: 8, single_usd: null })], ...over,
})
const raw = (bundles: unknown[], over: Record<string, unknown> = {}) => ({ checked_at: "2026-12-24T20:51:38Z", current: true, bundles, ...over })
const one = (over = {}) => { const p = parseUfcBundles(raw([bundle(over)])); if (!p.ok) throw new Error("not ok"); return p.data.bundles[0] }

describe("parseUfcBundles", () => {
  it("rejects a malformed answer and drops a bundle it cannot price", () => {
    expect(parseUfcBundles(null).ok).toBe(false)
    expect(parseUfcBundles({ current: true }).ok).toBe(false)
    expect(parseUfcBundles(raw([bundle({ price_usd: null }), bundle({ items: null })]))).toMatchObject({ ok: true, data: { bundles: [] } })
  })
  it("compares with the one-at-a-time price only when every Moment inside is listed", () => {
    expect(bundleSavingPct(one())).toBe(36)
    expect(bundleSinglesLine(one())).toBe("from $7.21 one at a time")
    const part = one({ with_single: 1, singles_usd: 114757.5 })
    expect(bundleSavingPct(part)).toBeNull()
    expect(bundleSinglesLine(part)).toBe("1 of 2 are also listed one at a time")
    expect(bundleSavingPct(one({ price_usd: 9 }))).toBeNull()
  })
})

describe("GET /api/ufc/bundles", () => {
  beforeEach(() => { db.data = null; db.error = null })
  it("is anon-public, and a failed or malformed read is a 5xx, never an empty list", async () => {
    const { GET } = await import("@/app/api/ufc/bundles/route")
    db.data = raw([bundle()])
    const ok = await GET()
    expect(ok.status).toBe(200)
    expect((await ok.json()).bundles.bundles).toHaveLength(1)
    db.data = { nope: 1 }
    expect((await GET()).status).toBeGreaterThanOrEqual(500)
    db.error = { message: "timeout" }
    expect((await GET()).status).toBeGreaterThanOrEqual(500)
    const { proxy } = await import("@/proxy")
    const res = await proxy(new NextRequest("https://www.rippackscity.com/api/ufc/bundles"))
    expect(res.status).not.toBe(401)
    expect(res.headers.get("location")).toBeNull()
  })
})

describe("UfcAptosBundles", () => {
  afterEach(() => { cleanup(); vi.unstubAllGlobals() })
  const serve = (bundles: unknown, ok = true) => vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok, status: ok ? 200 : 503, json: async () => ({ bundles }) }))

  it("folds the list, and a bundle opens to what is inside", async () => {
    serve(raw(Array.from({ length: FIRST_BUNDLES + 2 }, (_, i) => bundle({ listing: `0x${i}` }))))
    render(<UfcAptosBundles accent="#fff" />)
    await waitFor(() => expect(screen.getAllByTestId("ufc-bundle")).toHaveLength(FIRST_BUNDLES))
    expect(screen.getAllByTestId("ufc-bundle")[0].textContent).toContain("36% less")
    expect(screen.queryByRole("link", { name: "Dan Ige #7" })).toBeNull()
    fireEvent.click(screen.getAllByRole("button", { name: "What's inside" })[0])
    expect(screen.getByRole("link", { name: "Dan Ige #7" }).getAttribute("href")).toBe("/ufc/edition/DAN%20IGE-1")
    expect(screen.getAllByTestId("ufc-bundle")[0].textContent).toContain("not listed")
    fireEvent.click(screen.getByRole("button", { name: `Show all ${FIRST_BUNDLES + 2}` }))
    expect(screen.getAllByTestId("ufc-bundle")).toHaveLength(FIRST_BUNDLES + 2)
  })

  it("a failed read says so; a stale book shows no bundle that may have sold", async () => {
    serve(null, false)
    render(<UfcAptosBundles accent="#fff" />)
    expect(await screen.findByTestId("ufc-bundles-unavailable")).toBeTruthy()
    cleanup()
    serve(raw([bundle()], { current: false }))
    const { container } = render(<UfcAptosBundles accent="#fff" />)
    await waitFor(() => expect(fetch).toHaveBeenCalled())
    await new Promise((r) => setTimeout(r, 0))
    expect(container.innerHTML).toBe("")
  })
})
