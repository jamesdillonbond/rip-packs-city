// robots.txt must let a link-preview fetcher read the pages built to be shared.
//
// 2026-12-10: the wildcard group refused `/share/<wallet>` (the collection card,
// handed out by two Share buttons), its card image `/api/og/share?wallet=...`
// (`Disallow: /*?wallet=` outranks `Allow: /api/og/` under longest-match-wins),
// `/insights/tc-report?wallet=...` and `/analytics/wallets/<address>`. X, Facebook
// and LinkedIn obey robots.txt when they build a card, so a pasted card link
// showed no preview there. app/robots.ts now gives those fetchers their own group.
//
// The same group lets them reach `/dashboard` and `/login`, which is where a shared
// challenge deep link and a trade room invite are redirected (proxy.ts).
//
// What this pins:
//   1. every named fetcher may read the shared page AND its card image;
//   2. /api/, /admin/, /auth/ and the editor stay refused for those fetchers;
//   3. nothing changed for search crawlers (the no-change control): the wildcard
//      group still refuses every user-scoped URL;
//   4. the let-through list is a subset of the wildcard list, so the filter that
//      builds the preview group cannot be a silent no-op.

import { describe, it, expect } from "vitest"
import robots, { LINK_PREVIEW_AGENTS, PREVIEW_FETCHERS_MAY_READ } from "@/app/robots"

type Rule = { allow?: string | string[]; disallow?: string | string[]; userAgent?: string | string[] }
const arr = (v?: string | string[]) => (v == null ? [] : Array.isArray(v) ? v : [v])

function groupFor(agent: string): { allow: string[]; disallow: string[] } {
  const r = robots().rules
  const list = (Array.isArray(r) ? r : [r]) as Rule[]
  // A crawler follows the most specific group naming it, else the wildcard.
  const named = list.find((x) => arr(x.userAgent).some((u) => u.toLowerCase() === agent.toLowerCase()))
  const rule = named ?? list.find((x) => arr(x.userAgent).includes("*"))
  if (!rule) throw new Error(`no robots group for ${agent}`)
  return { allow: arr(rule.allow), disallow: arr(rule.disallow) }
}

// Google's matching: `*` is any run of characters, a pattern matches as a
// prefix, the longest matching pattern wins, and Allow wins a tie.
function matches(pattern: string, path: string): boolean {
  const re = new RegExp("^" + pattern.split("*").map((s) => s.replace(/[.+?^${}()|[\]\\]/g, "\\$&")).join(".*"))
  return re.test(path)
}
function allowed(agent: string, pathWithQuery: string): boolean {
  const g = groupFor(agent)
  let best: { len: number; allow: boolean } | null = null
  for (const [list, allow] of [[g.allow, true], [g.disallow, false]] as const) {
    for (const p of list) {
      if (!matches(p, pathWithQuery)) continue
      if (!best || p.length > best.len || (p.length === best.len && allow)) best = { len: p.length, allow }
    }
  }
  return best ? best.allow : true
}

const SHARED = [
  "/share/0x026ae10d4d65856f",
  "/share/12J1uhKQcBYauomKvXDP2MA6msT3k8wx8oHHhV8gENAK",
  "/api/og/share?wallet=0x026ae10d4d65856f",
  "/insights/tc-report?wallet=0x026ae10d4d65856f",
  "/analytics/wallets/0x026ae10d4d65856f",
  "/nba-top-shot/collection?wallet=0x026ae10d4d65856f",
  // where a shared link to a signed-in page ends up (proxy.ts redirects)
  "/dashboard?tab=trophy&challenge=dame-time",
  "/login?next=%2Ftrades%2Fabcdefghij",
]
const PRIVATE = ["/api/wallet-search", "/api/trade-room", "/admin/feedback", "/auth/confirm", "/profile/edit", "/_next/data/x.json"]

describe("robots: link-preview fetchers can read shared pages", () => {
  it("names the fetchers of the platforms that obey robots.txt when building a card", () => {
    for (const a of ["Twitterbot", "facebookexternalhit", "LinkedInBot"]) {
      expect(LINK_PREVIEW_AGENTS, a).toContain(a)
    }
  })

  it("every named fetcher may read each shared page and the collection card image", () => {
    expect(LINK_PREVIEW_AGENTS.length).toBeGreaterThanOrEqual(3)
    for (const agent of LINK_PREVIEW_AGENTS) {
      for (const p of SHARED) expect(allowed(agent, p), `${agent} ${p}`).toBe(true)
    }
  })

  it("the API, admin, auth and editor paths stay refused for every named fetcher", () => {
    for (const agent of LINK_PREVIEW_AGENTS) {
      for (const p of PRIVATE) expect(allowed(agent, p), `${agent} ${p}`).toBe(false)
      // the carve-outs a card needs are still there
      expect(allowed(agent, "/api/og/default?v=2"), agent).toBe(true)
      expect(allowed(agent, "/api/public/ipfs-media/bafy123"), agent).toBe(true)
    }
  })

  it("no-change control: search crawlers still cannot fetch any user-scoped URL", () => {
    for (const agent of ["Googlebot", "bingbot", "GPTBot", "SomeUnknownBot"]) {
      for (const p of SHARED) expect(allowed(agent, p), `${agent} ${p}`).toBe(false)
      expect(allowed(agent, "/nba-top-shot/edition/90%3A3571"), agent).toBe(true)
    }
  })

  it("the let-through list is a subset of the wildcard list, and removing it changes the preview group", () => {
    const wildcard = groupFor("Googlebot").disallow
    expect(PREVIEW_FETCHERS_MAY_READ.length).toBeGreaterThan(0)
    for (const d of PREVIEW_FETCHERS_MAY_READ) expect(wildcard, d).toContain(d)
    const preview = groupFor("Twitterbot").disallow
    for (const d of PREVIEW_FETCHERS_MAY_READ) expect(preview, d).not.toContain(d)
    expect(preview.length).toBe(wildcard.length - PREVIEW_FETCHERS_MAY_READ.length)
  })
})
