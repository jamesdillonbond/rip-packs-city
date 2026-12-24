import { describe, it, expect, vi } from "vitest"
import { readFileSync } from "node:fs"
import path from "node:path"
import { CARD_SCAN_PAGE } from "@/proxy"
import { loadedAsAnotherPage, reloadIfAnotherPagesHeaders } from "@/lib/physical/scan-document"

// 2026-12-24: opening the scanner from the "Scan or search a card" button left the camera and the photo reader blocked,
// because only a full load of /cards/scan brings the headers that allow them.

const S = "https://www.rippackscity.com"
function win(loaded: string | undefined, o: { at?: string; stored?: string; noStorage?: boolean } = {}) {
  const store: Record<string, string> = o.stored ? { rpc_scan_reload_at: o.stored } : {}
  const reload = vi.fn()
  const w = {
    location: { pathname: o.at ?? "/cards/scan", reload },
    performance: { getEntriesByType: () => (loaded === undefined ? [] : [{ name: loaded }]) },
    sessionStorage: {
      getItem: (k: string) => { if (o.noStorage) throw new Error("denied"); return store[k] ?? null },
      setItem: (k: string, v: string) => { store[k] = v },
    },
  }
  return { w: w as unknown as Window, reload }
}

describe("the scanner's own headers", () => {
  it("reloads once after an in-app link or the redirect after signing in, and never twice", () => {
    for (const from of [`${S}/cards`, `${S}/login?next=%2Fcards%2Fscan`, `${S}/auth/confirm`]) {
      const { w, reload } = win(from)
      expect(reloadIfAnotherPagesHeaders(w)).toBe(true)
      expect(reloadIfAnotherPagesHeaders(w)).toBe(false)
      expect(reload).toHaveBeenCalledTimes(1)
    }
  })
  it("leaves a full load alone, and anything it cannot tell", () => {
    for (const loaded of [`${S}/cards/scan`, `${S}/cards/scan/`, `${S}/cards/scan?x=1`, undefined, "", "not a url"]) {
      const { w, reload } = win(loaded)
      expect(reloadIfAnotherPagesHeaders(w)).toBe(false)
      expect(reload).not.toHaveBeenCalled()
    }
  })
  it("never reloads another page, or without storage to remember it in; an old reload does not count", () => {
    expect(reloadIfAnotherPagesHeaders(win(`${S}/cards`, { at: "/cards" }).w)).toBe(false)
    expect(reloadIfAnotherPagesHeaders(win(`${S}/cards`, { noStorage: true }).w)).toBe(false)
    expect(reloadIfAnotherPagesHeaders(win(`${S}/cards`, { stored: String(Date.now() - 60_000) }).w)).toBe(true)
  })
  it("names the same page the proxy gives the camera to, and the scanner calls it", () => {
    expect(loadedAsAnotherPage(`${S}${CARD_SCAN_PAGE}`)).toBe(false)
    expect(readFileSync(path.join(process.cwd(), "components/physical/CardScanner.tsx"), "utf8")).toMatch(/^ {4}reloadIfAnotherPagesHeaders\(\)$/m)
  })
})
