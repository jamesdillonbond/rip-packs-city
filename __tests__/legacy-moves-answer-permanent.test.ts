import { beforeEach, describe, expect, it, vi } from "vitest"

// 2026-12-23 (evening audit, SEO item 4). Two retired addresses answered 307, which tells a crawler
// the move is temporary and to keep the old address: the Flowty-era /pinnacle page (retired in May)
// and the flat /edition/<uuid> route (Phase 1G). Both now answer 308.
//
// ⚠ The second half is the part worth pinning: /edition/<uuid> must answer "permanent" ONLY after a
// successful lookup. A failed read still throws (never a 404, never a redirect) and a miss still
// 404s, so nothing temporary is ever cached by a browser or crawler as a permanent move.
//
// Deliberately NOT moved to 308: /pricing (parked until 100 WAU, not retired) and the per-collection
// /badges tab (retired as a tab, but the address may come back).

const nav = vi.hoisted(() => ({
  redirect: vi.fn((to: string) => { throw new Error(`TEMPORARY:${to}`) }),
  permanentRedirect: vi.fn((to: string) => { throw new Error(`PERMANENT:${to}`) }),
  notFound: vi.fn(() => { throw new Error("NOT_FOUND") }),
}))
vi.mock("next/navigation", () => nav)

const lookup = vi.hoisted(() => ({ fn: vi.fn() }))
vi.mock("@/lib/edition/legacy-redirect", () => ({
  lookupLegacyEdition: lookup.fn,
  UUID_RE: /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,
}))

import PinnaclePage from "@/app/pinnacle/page"
import LegacyEditionRedirect from "@/app/edition/[id]/page"

const UUID = "11111111-2222-3333-4444-555555555555"
const run = (id: string) => LegacyEditionRedirect({ params: Promise.resolve({ id }) })

beforeEach(() => {
  nav.redirect.mockClear()
  nav.permanentRedirect.mockClear()
  nav.notFound.mockClear()
  lookup.fn.mockReset()
})

describe("retired addresses answer a permanent move", () => {
  it("/pinnacle answers permanent, to the Pinnacle overview", () => {
    expect(() => PinnaclePage()).toThrow("PERMANENT:/disney-pinnacle/overview")
    expect(nav.redirect).not.toHaveBeenCalled()
  })

  it("/edition/<uuid> answers permanent, to the edition's canonical address", async () => {
    lookup.fn.mockResolvedValue({ ok: true, target: { collectionDbSlug: "nba_top_shot", externalId: "39:1385" } })
    await expect(run(UUID)).rejects.toThrow("PERMANENT:/nba-top-shot/edition/39%3A1385")
    expect(nav.redirect).not.toHaveBeenCalled()
  })

  it("a failed lookup is neither a redirect nor a 404", async () => {
    lookup.fn.mockResolvedValue({ ok: false, target: null })
    await expect(run(UUID)).rejects.toThrow("edition redirect unavailable")
    expect(nav.permanentRedirect).not.toHaveBeenCalled()
    expect(nav.redirect).not.toHaveBeenCalled()
    expect(nav.notFound).not.toHaveBeenCalled()
  })

  it("a miss, an unknown collection and a non-uuid are 404s, never a redirect", async () => {
    lookup.fn.mockResolvedValue({ ok: true, target: null })
    await expect(run(UUID)).rejects.toThrow("NOT_FOUND")
    lookup.fn.mockResolvedValue({ ok: true, target: { collectionDbSlug: "no_such_collection", externalId: "1" } })
    await expect(run(UUID)).rejects.toThrow("NOT_FOUND")
    await expect(run("not-a-uuid")).rejects.toThrow("NOT_FOUND")
    expect(nav.permanentRedirect).not.toHaveBeenCalled()
    expect(nav.redirect).not.toHaveBeenCalled()
  })
})
