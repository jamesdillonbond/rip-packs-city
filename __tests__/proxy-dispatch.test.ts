import { describe, it, expect, beforeEach, afterEach, vi } from "vitest"
import { NextRequest } from "next/server"

// ─────────────────────────────────────────────────────────────────────────────
// proxy.ts — the async proxy() dispatch chain, driven end-to-end.
//
// The sibling suites pin the two PURE decision functions:
//   · proxy-is-public-path.test.ts  → isPublicPath(pathname, method)
//   · proxy-page-rate-limit.test.ts → isRateLimitedPageRoute + hasAuthCookie
//
// But the request-handling flow that CONSUMES those decisions — the actual
// security wall Next.js runs on every request — was itself undriven:
//   1. CORS preflight (OPTIONS) on the public-CORS API paths,
//   2. the INGEST_SECRET_TOKEN / CRON_SECRET bypass (header form ONLY — the ?token= form was retired 2026-11-04, R133),
//   3. the per-IP 429 rate limiters (API + expensive-page),
//   4. the public-path passthrough (must NOT touch Supabase),
//   5. the unauthenticated → /login?next= redirect,
//   6. the allow-list ladder: cookie-cache hit, RPC-error fail-CLOSED,
//      revoked → signOut + /login?error=access_revoked, allowed → cookie write.
//
// Every ledger allow-list incident (fail-open on RPC error, a revoked user
// keeping access via a stale cookie, one user's cookie honored under another
// session) is a wrong answer from THIS function, not from isPublicPath. This
// file is the runtime contract for the gate; a diff that flips any assertion
// here is a visible, reviewable security change.
//
// The Supabase SSR + service-role clients are mocked (createServerClient /
// createClient) so getUser / check_email_allowed / signOut are driven from
// hoisted state — the same seam api-auth-callback.test.ts uses.
// ─────────────────────────────────────────────────────────────────────────────

const st = vi.hoisted(() => ({
  user: null as { email?: string } | null,
  rpc: { data: null as unknown, error: null as unknown },
  signOutCalls: 0,
  signOutThrows: false,
}))

vi.mock("@supabase/ssr", () => ({
  createServerClient: () => ({
    auth: {
      getUser: async () => ({ data: { user: st.user }, error: null }),
      signOut: async () => {
        st.signOutCalls++
        if (st.signOutThrows) throw new Error("signout boom")
        return { error: null }
      },
    },
  }),
}))

vi.mock("@supabase/supabase-js", () => ({
  createClient: () => ({
    rpc: async (_fn: string, _args: unknown) => st.rpc,
  }),
}))

import { proxy } from "@/proxy"
import { encodeAllowCookie } from "@/lib/auth/allow-cookie"

// A distinct source IP per case keeps the module-scope rate-limit Maps from
// bleeding one test's request count into the next.
let ipCounter = 0
function req(
  path: string,
  {
    method = "GET",
    headers = {},
    cookies = {},
    ip,
  }: {
    method?: string
    headers?: Record<string, string>
    cookies?: Record<string, string>
    ip?: string
  } = {}
): NextRequest {
  const h: Record<string, string> = {
    "x-forwarded-for": ip ?? `10.0.0.${++ipCounter}`,
    ...headers,
  }
  const cookiePairs = Object.entries(cookies)
    .map(([k, v]) => `${k}=${v}`)
    .join("; ")
  if (cookiePairs) h["cookie"] = cookiePairs
  return new NextRequest("https://www.rippackscity.com" + path, {
    method,
    headers: h,
  })
}

beforeEach(() => {
  st.user = null
  st.rpc = { data: null, error: null }
  st.signOutCalls = 0
  st.signOutThrows = false
  process.env.NEXT_PUBLIC_SUPABASE_URL = "https://proj.supabase.co"
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "anon-key"
  process.env.SUPABASE_SERVICE_ROLE_KEY = "service-key"
  process.env.INGEST_SECRET_TOKEN = "ingest-secret"
  process.env.CRON_SECRET = "cron-secret"
})

afterEach(() => {
  vi.clearAllMocks()
})

// A cookie shaped like the one @supabase/ssr writes for project "proj".
function realSession(): string {
  const b64u = (x: string) => Buffer.from(x).toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "")
  const claims = { role: "authenticated", iss: "https://proj.supabase.co/auth/v1", exp: Math.floor(Date.now() / 1000) + 3600 }
  const access = `${b64u('{"alg":"ES256"}')}.${b64u(JSON.stringify(claims))}.sig`
  return "base64-" + b64u(JSON.stringify({ access_token: access, refresh_token: "r" }))
}

describe("proxy() — security headers", () => {
  it("stamps the hardening headers on a public-path passthrough", async () => {
    const res = await proxy(req("/"))
    expect(res.headers.get("X-Frame-Options")).toBe("DENY")
    expect(res.headers.get("X-Content-Type-Options")).toBe("nosniff")
    expect(res.headers.get("Referrer-Policy")).toBe("strict-origin-when-cross-origin")
    expect(res.headers.get("Strict-Transport-Security")).toContain("max-age=63072000")
    expect(res.headers.get("Content-Security-Policy")).toContain("frame-ancestors 'none'")
  })

  it("R135: the enforced CSP no longer allows 'unsafe-eval' (and the measuring report-only twin is gone)", async () => {
    for (const path of ["/", "/admin/giveaways", "/nba-top-shot/collection"]) {
      const res = await proxy(req(path))
      const enforced = res.headers.get("Content-Security-Policy")!
      expect(enforced, path).toMatch(/script-src 'self' 'unsafe-inline'(;|$)/)
      expect(enforced, path).not.toContain("'unsafe-eval'")
      expect(res.headers.get("Content-Security-Policy-Report-Only"), path).toBeNull()
      // Server-only workers are not browser destinations (2026-10-25).
      expect(enforced, path).not.toContain("tdillonbond.workers.dev")
    }
  })

  it("same-origin media proxies get a script-less sandbox CSP (a document opened from them cannot run script; 2026-10-25)", async () => {
    const cid = "bafybeihwveacmwxs4zyqgma2f5w3ydeiknoajgyufqh2wfsbnaewtd44yu"
    for (const path of [`/api/public/ipfs-media/${cid}`, "/api/public/avatar-media", "/api/badge-image", "/api/og/share"]) {
      const csp = (await proxy(req(path))).headers.get("Content-Security-Policy")!
      expect(csp, path).toContain("default-src 'none'")
      expect(csp, path).toMatch(/(^|; )sandbox(;|$)/)
      expect(csp, path).not.toContain("script-src")
      expect(csp, path).not.toContain("'unsafe-inline'; img") // not the site policy
    }
    // ...and pages / ordinary API routes keep the site policy.
    for (const path of ["/", "/api/public/ipfs-media-evil", "/api/badge-images"]) {
      const csp = (await proxy(req(path))).headers.get("Content-Security-Policy")!
      expect(csp, path).toContain("script-src 'self'")
    }
  })

  it("only the card scanner page gets the camera, WebAssembly and a worker (2026-12-22)", async () => {
    const scan = await proxy(req("/cards/scan"))
    expect(scan.headers.get("Permissions-Policy")).toContain("camera=(self)")
    const csp = scan.headers.get("Content-Security-Policy")!
    expect(csp).toContain("script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval'")
    expect(csp).toContain("worker-src 'self' blob:")
    expect(csp).not.toContain("'unsafe-eval'")
    for (const path of ["/", "/cards", "/cards/scan/x", "/sealed", "/api/physical/scan-match"]) {
      const r = await proxy(req(path))
      expect(r.headers.get("Permissions-Policy"), path).toContain("camera=()")
      const c = r.headers.get("Content-Security-Policy")!
      expect(c, path).not.toContain("wasm-unsafe-eval")
      expect(c, path).not.toContain("worker-src")
    }
  })

  it("only the giveaway pages may frame Flow's wallet picker (2026-09-29; claim page 2026-10-03)", async () => {
    const claim = (await proxy(req("/giveaways/fall-drop"))).headers.get("Content-Security-Policy")!
    expect(claim).toContain("frame-src 'self' https://fcl-discovery.onflow.org")
    expect(claim).toMatch(/connect-src [^;]*wss:\/\/relay\.walletconnect\.org/)
    const admin = (await proxy(req("/admin/giveaways"))).headers.get("Content-Security-Policy")!
    expect(admin).toContain("frame-src 'self' https://fcl-discovery.onflow.org")
    expect(admin).toMatch(/connect-src [^;]*https:\/\/fcl-discovery\.onflow\.org/)
    // WalletConnect lists the Flow Wallet MOBILE app: relay, verify frame, modal images
    expect(admin).toMatch(/connect-src [^;]*wss:\/\/relay\.walletconnect\.org/)
    expect(admin).toMatch(/frame-src [^;]*https:\/\/verify\.walletconnect\.org/)
    expect(admin).toMatch(/img-src [^;]*https:\/\/api\.web3modal\.org/)
    // FCL waits for a signed delivery to seal over the access node's WebSocket
    expect(admin).toMatch(/connect-src [^;]*wss:\/\/rest-mainnet\.onflow\.org/)
    // Flow Wallet's pre-authz endpoint, POSTed from the page (test2 "Load failed", 2026-10-03)
    expect(admin).toMatch(/connect-src [^;]*https:\/\/\*\.wallet\.flow\.com/)
    // ...and its fee payer on the former Lilico domain, plus its logo (test2, 9:10 PM PT)
    expect(admin).toMatch(/connect-src [^;]*https:\/\/lilico\.app/)
    expect(admin).toMatch(/img-src [^;]*https:\/\/\*\.wallet\.flow\.com/)
    expect(claim).toMatch(/connect-src [^;]*https:\/\/lilico\.app/)
    // the admin-only two-signer swap test (2026-10-03)
    const swap = (await proxy(req("/admin/swap-test"))).headers.get("Content-Security-Policy")!
    expect(swap).toContain("frame-src 'self' https://fcl-discovery.onflow.org")
    expect(swap).toMatch(/connect-src [^;]*wss:\/\/relay\.walletconnect\.org/)
    // the admin-only storage fix (2026-11-05): the admin's Flow Wallet signs one FLOW refill
    const storageFix = (await proxy(req("/admin/storage-fix"))).headers.get("Content-Security-Policy")!
    expect(storageFix).toContain("frame-src 'self' https://fcl-discovery.onflow.org")
    expect(storageFix).toMatch(/connect-src [^;]*wss:\/\/rest-mainnet\.onflow\.org/)
    expect(storageFix).toMatch(/connect-src [^;]*https:\/\/\*\.wallet\.flow\.com/)
    // the user trade room (2026-10-31): connect with proof, and sign once execution opens
    const trades = (await proxy(req("/trades/abcdefghij"))).headers.get("Content-Security-Policy")!
    expect(trades).toContain("frame-src 'self' https://fcl-discovery.onflow.org")
    expect(trades).toMatch(/connect-src [^;]*wss:\/\/relay\.walletconnect\.org/)
    expect(trades).toMatch(/connect-src [^;]*wss:\/\/rest-mainnet\.onflow\.org/)
    for (const path of ["/", "/admin", "/admin/rewards", "/giveaways-evil", "/admin/giveaways-evil", "/admin/swap-test-evil", "/admin/storage-fix-evil", "/api/admin/storage-fix", "/trades-evil", "/api/giveaways/fall-drop", "/api/admin/swap-test", "/api/trade-room/abcdefghij"]) {
      const csp = (await proxy(req(path))).headers.get("Content-Security-Policy")!
      expect(csp, path).not.toContain("fcl-discovery")
      expect(csp, path).not.toContain("walletconnect")
      expect(csp, path).not.toContain("web3modal")
      expect(csp, path).not.toContain("wss://rest-mainnet.onflow.org")
      expect(csp, path).not.toContain("wallet.flow.com")
      expect(csp, path).not.toContain("lilico")
    }
  })
})

describe("proxy() — CORS preflight", () => {
  it("answers OPTIONS on a public-CORS API path with 204 + echoed allowed origin", async () => {
    const res = await proxy(
      req("/api/fmv", {
        method: "OPTIONS",
        headers: { origin: "https://www.rippackscity.com" },
      })
    )
    expect(res.status).toBe(204)
    expect(res.headers.get("Access-Control-Allow-Origin")).toBe("https://www.rippackscity.com")
    expect(res.headers.get("Access-Control-Allow-Methods")).toContain("POST")
  })

  it("does not echo a disallowed origin on preflight", async () => {
    const res = await proxy(
      req("/api/health", {
        method: "OPTIONS",
        headers: { origin: "https://evil.example" },
      })
    )
    expect(res.status).toBe(204)
    expect(res.headers.get("Access-Control-Allow-Origin")).toBe("")
  })
})

describe("proxy() — bypass token short-circuit", () => {
  it("passes through on a matching Authorization: Bearer INGEST_SECRET_TOKEN without touching Supabase", async () => {
    st.user = null // even with no session, the bypass wins
    const res = await proxy(
      req("/api/ingest", { headers: { authorization: "Bearer ingest-secret" } })
    )
    // Passthrough (NextResponse.next) → no redirect; security headers present.
    expect(res.headers.get("location")).toBeNull()
    expect(res.headers.get("X-Frame-Options")).toBe("DENY")
  })

  it("does NOT bypass on a matching ?token= CRON_SECRET query param (URL form retired, R133 2026-11-04)", async () => {
    st.user = null
    const res = await proxy(req("/dashboard?token=cron-secret"))
    expect(res.status).toBe(307)
    expect(res.headers.get("location")).toContain("/login")
  })

  it("does NOT bypass on a wrong token — a gated path still redirects to /login", async () => {
    st.user = null
    const res = await proxy(
      req("/dashboard", { headers: { authorization: "Bearer wrong" } })
    )
    expect(res.status).toBe(307)
    expect(res.headers.get("location")).toContain("/login")
  })
})

describe("proxy() — rate limiting", () => {
  it("returns 429 once an anon IP exceeds the /api/ burst cap", async () => {
    const ip = "203.0.113.9"
    let last: Response | null = null
    // 60 is the cap; the 61st must trip.
    for (let i = 0; i < 61; i++) {
      last = await proxy(req("/api/market", { ip }))
    }
    expect(last!.status).toBe(429)
    const body = await last!.json()
    expect(body.error).toContain("Rate limit")
    expect(last!.headers.get("Retry-After")).toBe("60")
  })

  it("does NOT rate-limit /api/cron or /api/ingest (bot lanes)", async () => {
    const ip = "203.0.113.10"
    let last: Response | null = null
    for (let i = 0; i < 65; i++) {
      last = await proxy(req("/api/cron/anything", { ip, headers: { authorization: "Bearer cron-secret" } }))
    }
    // bypass-token path returns passthrough, never 429
    expect(last!.status).not.toBe(429)
  })

  // 2026-10-11 (review S4) — the cron/ingest lanes were exempt from the limiter
  // even for a WRONG token: an unmetered 401 oracle against the shared secret.
  // A valid token still passes through hasValidBypassToken above (the test
  // before this one); a wrong one is metered like any anonymous /api/ hit.
  it("DOES rate-limit /api/cron and /api/ingest when the token is WRONG", async () => {
    const ip = "203.0.113.99"
    let sawLimit = false
    for (let i = 0; i < 300; i++) {
      const res = await proxy(req("/api/cron/anything?token=not-the-secret", { ip }))
      if (res.status === 429) { sawLimit = true; break }
    }
    expect(sawLimit, "a wrong-token cron probe must hit the per-IP cap").toBe(true)
  })

  it("returns 429 once an anon IP exceeds the expensive-PAGE cap", async () => {
    const ip = "203.0.113.11"
    let last: Response | null = null
    // page cap is 120; the 121st trips.
    for (let i = 0; i < 121; i++) {
      last = await proxy(req("/nba-top-shot/edition/257:8867", { ip }))
    }
    expect(last!.status).toBe(429)
    expect(last!.headers.get("Cache-Control")).toBe("no-store")
  })

  it("does NOT meter a page request that carries an auth cookie", async () => {
    const ip = "203.0.113.12"
    st.user = { email: "member@x.com" }
    st.rpc = { data: true, error: null }
    let last: Response | null = null
    for (let i = 0; i < 130; i++) {
      last = await proxy(
        req("/nba-top-shot/collection", {
          ip,
          cookies: { "sb-proj-auth-token": realSession() },
        })
      )
    }
    // /collection is a public page, so it never reaches the auth gate; the point
    // is only that the signed-in-cookie exemption keeps it off the 429 path.
    expect(last!.status).not.toBe(429)
  })

  // 2026-10-10 (#180 item 2): the cookie NAME alone no longer exempts.
  it("DOES meter a page request whose auth cookie is junk (a forged name buys nothing)", async () => {
    const ip = "203.0.113.13"
    st.user = null
    let last: Response | null = null
    for (let i = 0; i < 130; i++) {
      last = await proxy(req("/nba-top-shot/collection", { ip, cookies: { "sb-proj-auth-token": "tok" } }))
    }
    expect(last!.status).toBe(429)
  })
})

describe("proxy() — unauthenticated gate", () => {
  it("redirects a gated path to /login?next=<path+search> when there is no session", async () => {
    st.user = null
    const res = await proxy(req("/dashboard/watchlist?tab=fmv"))
    expect(res.status).toBe(307)
    const loc = res.headers.get("location") ?? ""
    expect(loc).toContain("/login")
    expect(loc).toContain("next=")
    expect(decodeURIComponent(loc)).toContain("/dashboard/watchlist?tab=fmv")
  })
})

// 2026-11-07: the shared challenge link is /dashboard?tab=trophy&challenge=<slug>.
// A link-preview crawler (never signed in) used to get /login and unfurl as the
// sign-in page; it now goes to the public challenge board (the challenge's own
// card). A PERSON signed out still gets /login?next=… (else the board's own
// "Enter" link, which points back here, would loop).
describe("proxy() — link-preview crawler on the challenge deep link", () => {
  const DISCORD = "Mozilla/5.0 (compatible; Discordbot/2.0; +https://discordapp.com)"
  const SAFARI = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Version/18.0 Mobile/15E148 Safari/604.1"
  it("Discordbot → the public challenge board, not /login", async () => {
    st.user = null
    const res = await proxy(req("/dashboard?tab=trophy&challenge=dame-time", { headers: { "user-agent": DISCORD } }))
    expect(res.status).toBe(307)
    expect(new URL(res.headers.get("location")!).pathname).toBe("/trophy-challenges/dame-time")
  })
  it("⚠ a signed-out PERSON still gets /login?next=<the challenge link>", async () => {
    st.user = null
    const res = await proxy(req("/dashboard?tab=trophy&challenge=dame-time", { headers: { "user-agent": SAFARI } }))
    const loc = decodeURIComponent(res.headers.get("location") ?? "")
    expect(loc).toContain("/login")
    expect(loc).toContain("/dashboard?tab=trophy&challenge=dame-time")
  })
  it("a crawler on the dashboard WITHOUT a valid challenge keeps the normal sign-in redirect", async () => {
    st.user = null
    for (const path of ["/dashboard", "/dashboard?challenge=..%2Fx"]) {
      const res = await proxy(req(path, { headers: { "user-agent": DISCORD } }))
      expect(res.headers.get("location") ?? "").toContain("/login")
    }
  })
})

// 2026-10-15: a path no route serves used to redirect to /login (a sign-in wall in
// front of a 404, and a soft 404 to crawlers). It now passes through so Next renders
// its 404; every routed path keeps the gate. Mutation-checked: removing the
// pass-through reds the first case; dropping the routable check reds the rest.
describe("proxy() — an unroutable path gets Next's 404, not the sign-in wall", () => {
  it("passes a signed-out navigation to an unknown first segment straight through", async () => {
    st.user = null
    const res = await proxy(req("/this-page-does-not-exist"))
    expect(res.status).not.toBe(307)
    expect(res.headers.get("location")).toBeNull()
  })
  it("still gates a routed page (static segment)", async () => {
    st.user = null
    const res = await proxy(req("/dashboard"))
    expect(res.status).toBe(307)
    expect(res.headers.get("location") ?? "").toContain("/login")
  })
  it("still gates an unknown sub-path under a real collection slug", async () => {
    st.user = null
    const res = await proxy(req("/nba-top-shot/not-a-tab"))
    expect(res.status).toBe(307)
    expect(res.headers.get("location") ?? "").toContain("/login")
  })
})

describe("proxy() — an anonymous fetch() to a gated API path gets 401, a navigation still gets the redirect (2026-09-06)", () => {
  it("answers 401 JSON to a signed-out fetch (sec-fetch-dest: empty) on /api/*", async () => {
    st.user = null
    const res = await proxy(req("/api/profile/saved-wallets?ownerKey=0xabc", { headers: { "sec-fetch-dest": "empty" } }))
    expect(res.status).toBe(401)
    expect(res.headers.get("location")).toBeNull()
    expect(res.headers.get("cache-control")).toContain("no-store")
    expect(await res.json()).toMatchObject({ error: "unauthorized" })
  })

  it("a signed-out NAVIGATION to a gated API path keeps the /login?next= redirect", async () => {
    st.user = null
    const res = await proxy(req("/api/profile/saved-wallets?ownerKey=0xabc", { headers: { "sec-fetch-dest": "document" } }))
    expect(res.status).toBe(307)
    expect(res.headers.get("location") ?? "").toContain("/login")
  })

  it("a signed-out fetch to a gated PAGE (not /api) keeps the redirect — pages are for navigations", async () => {
    st.user = null
    const res = await proxy(req("/dashboard/watchlist", { headers: { "sec-fetch-dest": "empty" } }))
    expect(res.status).toBe(307)
  })

  it("a fetch WITHOUT the header (old client) keeps the redirect", async () => {
    st.user = null
    const res = await proxy(req("/api/profile/saved-wallets?ownerKey=0xabc"))
    expect(res.status).toBe(307)
  })
})

describe("proxy() — allow-list ladder", () => {
  it("fails CLOSED on an RPC error → /login?error=allowlist_unavailable", async () => {
    st.user = { email: "member@x.com" }
    st.rpc = { data: null, error: { message: "db down" } }
    const res = await proxy(req("/dashboard"))
    expect(res.status).toBe(307)
    expect(res.headers.get("location")).toContain("error=allowlist_unavailable")
  })

  it("signs out + redirects access_revoked when the RPC returns not-allowed", async () => {
    st.user = { email: "revoked@x.com" }
    st.rpc = { data: false, error: null }
    const res = await proxy(req("/dashboard"))
    expect(res.status).toBe(307)
    expect(res.headers.get("location")).toContain("error=access_revoked")
    expect(st.signOutCalls).toBe(1)
  })

  it("still redirects access_revoked even if signOut throws (best-effort)", async () => {
    st.user = { email: "revoked@x.com" }
    st.rpc = { data: false, error: null }
    st.signOutThrows = true
    const res = await proxy(req("/dashboard"))
    expect(res.status).toBe(307)
    expect(res.headers.get("location")).toContain("error=access_revoked")
  })

  it("passes an allowed user through and writes the rpc_al_check cache cookie", async () => {
    st.user = { email: "member@x.com" }
    st.rpc = { data: true, error: null }
    const res = await proxy(req("/dashboard"))
    expect(res.headers.get("location")).toBeNull()
    const setCookie = res.headers.get("set-cookie") ?? ""
    expect(setCookie).toContain("rpc_al_check=")
    expect(res.headers.get("X-Frame-Options")).toBe("DENY")
  })

  it("honors a valid (signed) cache cookie WITHOUT calling the RPC", async () => {
    st.user = { email: "member@x.com" }
    // If the RPC were consulted it would revoke; a passthrough proves the
    // cookie short-circuited it. Re-pinned 2026-10-27: a valid cookie is one the proxy SIGNED.
    st.rpc = { data: false, error: null }
    const cookieVal = encodeURIComponent(
      encodeAllowCookie("member@x.com", Date.now() + 30_000, "service-key")!
    )
    const res = await proxy(
      req("/dashboard", { cookies: { rpc_al_check: cookieVal } })
    )
    expect(res.headers.get("location")).toBeNull()
    expect(st.signOutCalls).toBe(0)
  })

  it("ignores a cache cookie whose email does not match the session (falls to RPC)", async () => {
    st.user = { email: "real@x.com" }
    st.rpc = { data: false, error: null } // RPC will now revoke
    const cookieVal = encodeURIComponent(
      JSON.stringify({ email: "someone-else@x.com", expiresAt: Date.now() + 30_000 })
    )
    const res = await proxy(
      req("/dashboard", { cookies: { rpc_al_check: cookieVal } })
    )
    expect(res.headers.get("location")).toContain("error=access_revoked")
  })

  it("ignores an expired cache cookie (falls to RPC, which allows)", async () => {
    st.user = { email: "member@x.com" }
    st.rpc = { data: true, error: null }
    const cookieVal = encodeURIComponent(
      JSON.stringify({ email: "member@x.com", expiresAt: Date.now() - 1 })
    )
    const res = await proxy(
      req("/dashboard", { cookies: { rpc_al_check: cookieVal } })
    )
    expect(res.headers.get("location")).toBeNull()
    const setCookie = res.headers.get("set-cookie") ?? ""
    expect(setCookie).toContain("rpc_al_check=")
  })

  it("ignores a self-written cache cookie whose expiry is beyond the TTL (falls to RPC, which revokes)", async () => {
    // The cookie is unsigned; a banned user can write a far-future expiresAt.
    // The proxy only ever writes now + 60 s, so anything further out is forged.
    st.user = { email: "member@x.com" }
    st.rpc = { data: false, error: null }
    const cookieVal = encodeURIComponent(
      JSON.stringify({ email: "member@x.com", expiresAt: Date.now() + 365 * 24 * 3600 * 1000 })
    )
    const res = await proxy(
      req("/dashboard", { cookies: { rpc_al_check: cookieVal } })
    )
    expect(res.headers.get("location")).toContain("error=access_revoked")
  })

  it("ignores a self-written UNSIGNED cookie with a fresh in-TTL expiry (falls to RPC, which revokes) — 2026-10-27", async () => {
    // The attack the 10-25 TTL cap did not stop: a removed user rewrites { email, expiresAt: now + 30 s } each request.
    st.user = { email: "member@x.com" }
    st.rpc = { data: false, error: null }
    const cookieVal = encodeURIComponent(JSON.stringify({ email: "member@x.com", expiresAt: Date.now() + 30_000 }))
    const res = await proxy(req("/dashboard", { cookies: { rpc_al_check: cookieVal } }))
    expect(res.headers.get("location")).toContain("error=access_revoked")
  })

  it("ignores a cookie whose expiry was edited after signing (falls to RPC, which revokes)", async () => {
    st.user = { email: "member@x.com" }
    st.rpc = { data: false, error: null }
    const signed = JSON.parse(encodeAllowCookie("member@x.com", Date.now() - 1_000, "service-key")!)
    const cookieVal = encodeURIComponent(JSON.stringify({ ...signed, expiresAt: Date.now() + 30_000 }))
    const res = await proxy(req("/dashboard", { cookies: { rpc_al_check: cookieVal } }))
    expect(res.headers.get("location")).toContain("error=access_revoked")
  })

  it("ignores a malformed cache cookie (falls to RPC)", async () => {
    st.user = { email: "member@x.com" }
    st.rpc = { data: true, error: null }
    const res = await proxy(
      req("/dashboard", { cookies: { rpc_al_check: "not-json" } })
    )
    expect(res.headers.get("location")).toBeNull()
  })
})

describe("a backslash in the path is a 404 before anything else runs (2026-09-03)", () => {
  // Bots requested /api/og/insights%5C and the encoded backslash reached the
  // pages router as a 500 "Cannot find module" — four hits in one health pass.
  it("404s the URL-encoded form, on a public path, without touching auth or rate limits", async () => {
    const res = await proxy(req("/api/og/insights%5C"))
    expect(res.status).toBe(404)
  })

  it("404s a decoded backslash in the pathname too", async () => {
    const res = await proxy(req("/insights/pack-drops" + encodeURIComponent("\\") + "x"))
    expect(res.status).toBe(404)
  })

  it("NEGATIVE CONTROL: the same public path without the backslash passes through", async () => {
    const res = await proxy(req("/api/og/insights"))
    expect(res.status).not.toBe(404)
  })
})
