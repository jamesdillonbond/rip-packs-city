import { describe, it, expect, beforeEach, vi } from "vitest"

// 2026-10-10 (#180 item 4): the anonymous-beacon budget. Allowed unless a test
// says otherwise; the refusal case asserts the event is dropped.
const beacon = vi.hoisted(() => ({ allowed: true, calls: [] as string[] }))
vi.mock("@/lib/abuse/anon-rate", () => ({
  anonTelemetryAllowed: async (_h: unknown, route: string) => { beacon.calls.push(route); return beacon.allowed },
}))

// Route integration test for POST /api/telemetry — the usage_events beacon.
// It NEVER returns a non-204 (telemetry must not surface as a UI error), so the
// interesting behavior is all in what it WRITES: the feature normalization
// (lowercase + non-alnum → _ + 80-char cap), the metadata JSON-safety/truncation
// guard, and the server-side identity resolution (allow_list wallet → user:<id>
// sentinel → "anon"). Captures the usage_events insert payload to assert them.

const state: {
  user: any
  userThrows: boolean
  allowRow: any
  insert: any
  rpc: { fn: string; args: any } | null
  afterWork: Promise<unknown> | null
} = {
  user: null,
  userThrows: false,
  allowRow: null,
  insert: null,
  rpc: null,
  afterWork: null,
}

// ⚠ The route defers its usage_events insert into `after()` (2026-08-27). Before
// that it was a FLOATING PROMISE, and on Vercel most beacons were never written:
// four identical anonymous POSTs returned four 204s and produced exactly ONE row.
// Two consequences for this file: `after()` throws outside a request scope, so the
// callback must be captured; and the deferred work must be DRAINED before assertions
// that read what it wrote.
// ⛔ BUT THE DRAIN IS NOT WHAT CATCHES A REGRESSION, and it would be easy to believe
// it is. The supabase mock records the insert payload SYNCHRONOUSLY, so every
// payload assertion below passes identically against a floating
// `.insert(...).then(...)` — measured 2026-08-27 by restoring that exact offender:
// tsc clean, 11/11 green. The ONLY assertion that separates the two is
// "registers the write as deferred work" below, which fails when `after()` is never
// called. Keep it, and do not add payload assertions expecting them to pin the shape.
vi.mock("next/server", async (importOriginal) => {
  const actual = await importOriginal<typeof import("next/server")>()
  return { ...actual, after: (fn: () => Promise<void>) => { state.afterWork = fn() } }
})

vi.mock("@/lib/auth/supabase-server", () => ({
  getCurrentUser: async () => {
    if (state.userThrows) throw new Error("auth down")
    return state.user
  },
}))

vi.mock("@/lib/supabase", () => {
  const allowBuilder: any = {
    select: () => allowBuilder,
    ilike: () => allowBuilder,
    limit: () => allowBuilder,
    maybeSingle: async () => ({ data: state.allowRow }),
  }
  return {
    supabaseAdmin: {
      rpc: async (fn: string, args: any) => {
        state.rpc = { fn, args }
        return { error: null }
      },
      from: (t: string) => {
        if (t === "usage_events") {
          return {
            insert: (payload: any) => {
              state.insert = payload
              return { then: (res: any) => res({ error: null }) }
            },
          }
        }
        return allowBuilder
      },
    },
  }
})

import { POST } from "@/app/api/telemetry/route"

async function post(r: any) {
  state.afterWork = null
  const res = await POST(r)
  if (state.afterWork) await state.afterWork
  return res
}

const CHROME_UA =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36"

const req = (body: any, isBad = false, ua: string | null = CHROME_UA) =>
  ({
    headers: new Headers(ua == null ? {} : { "user-agent": ua }),
    json: async () => { if (isBad) throw new Error("bad json"); return body },
  }) as any

beforeEach(() => {
  state.user = null
  state.userThrows = false
  state.allowRow = null
  state.insert = null
  state.afterWork = null
})

describe("POST /api/telemetry", () => {
  // ⚠ THE ONE ASSERTION THAT PINS THE 2026-08-27 FIX. The route must register its
  // usage_events write as DEFERRED work via next/server's `after()`. Before the fix it
  // was a floating `.insert(...).then(...)`, and on Vercel the lambda can be frozen the
  // moment the response returns — four identical anonymous POSTs in production produced
  // four 204s and exactly ONE row. A floating promise never calls `after()`, so
  // `state.afterWork` stays null here and this fails. ✅ Proven against that offender.
  it("registers the usage_events write as deferred after() work, not a floating promise", async () => {
    state.afterWork = null
    const res = await POST(req({ feature: "deferred_probe" }))
    expect(res.status).toBe(204)
    expect(state.afterWork).not.toBeNull()
    await state.afterWork
    expect(state.insert.feature_name).toBe("deferred_probe")
  })

  it("204s and writes nothing on an invalid JSON body", async () => {
    const res = await post(req(null, true))
    expect(res.status).toBe(204)
    expect(state.insert).toBeNull()
  })

  it("204s and writes nothing when feature is missing/blank", async () => {
    expect((await post(req({}))).status).toBe(204)
    expect((await post(req({ feature: "   " }))).status).toBe(204)
    expect(state.insert).toBeNull()
  })

  it("normalizes the feature (lowercase, non-alnum → _)", async () => {
    await post(req({ feature: "  Pack Sniper!!  " }))
    expect(state.insert.feature_name).toBe("pack_sniper__")
  })

  it("caps the feature at 80 chars", async () => {
    await post(req({ feature: "a".repeat(200) }))
    expect(state.insert.feature_name).toHaveLength(80)
  })

  it("resolves an authed user's wallet from allow_list", async () => {
    state.user = { id: "u1", email: "trevor@x.com" }
    state.allowRow = { wallet_addr: "0xabc" }
    await post(req({ feature: "view" }))
    expect(state.insert.wallet_address).toBe("0xabc")
  })

  it("falls back to the user:<id> sentinel when the user has no allow_list wallet", async () => {
    state.user = { id: "u1", email: "trevor@x.com" }
    state.allowRow = null
    await post(req({ feature: "view" }))
    expect(state.insert.wallet_address).toBe("user:u1")
  })

  it("uses 'anon' for an unauthenticated caller", async () => {
    state.user = null
    await post(req({ feature: "view" }))
    expect(state.insert.wallet_address).toBe("anon")
  })

  it("drops an anonymous beacon over its durable budget: 204, no insert (#180)", async () => {
    state.user = null
    state.insert = null
    beacon.allowed = false
    try {
      const res = await post(req({ feature: "view" }))
      expect(res.status).toBe(204)
      expect(state.insert).toBeNull()
    } finally {
      beacon.allowed = true
    }
  })

  it("never charges a SIGNED-IN beacon to the anonymous budget", async () => {
    state.user = { id: "11111111-1111-4111-8111-111111111111", email: null }
    beacon.calls.length = 0
    beacon.allowed = false
    try {
      await post(req({ feature: "view" }))
      expect(beacon.calls).toEqual([])
      expect(state.insert).not.toBeNull()
    } finally {
      beacon.allowed = true
    }
  })

  it("uses 'anon' when identity resolution throws", async () => {
    state.userThrows = true
    await post(req({ feature: "view" }))
    expect(state.insert.wallet_address).toBe("anon")
  })

  // 2026-09-29: user_id is the ONE identity column — the auth uid on every signed-in
  // row, whichever shape wallet_address took. Before it, one person could appear as
  // both `0x…` and `user:<uuid>`, and a report of "who was on" had to re-resolve both.
  describe("uniform user_id", () => {
    const UID = "307c4d03-2b65-4244-8b8c-96cd6d364bbd"

    it("writes the auth uid on a wallet-keyed (allow_list) row, not only on user:<id> rows", async () => {
      state.user = { id: UID, email: "a@x.com" }
      state.allowRow = { wallet_addr: "0xabc" }
      await post(req({ feature: "view" }))
      expect(state.insert.wallet_address).toBe("0xabc")
      expect(state.insert.user_id).toBe(UID)
    })

    it("writes the same auth uid on a user:<id>-keyed row", async () => {
      state.user = { id: UID, email: "a@x.com" }
      await post(req({ feature: "view" }))
      expect(state.insert.wallet_address).toBe(`user:${UID}`)
      expect(state.insert.user_id).toBe(UID)
    })

    it("is null for a signed-out caller and when identity resolution throws", async () => {
      await post(req({ feature: "view" }))
      expect(state.insert.user_id).toBeNull()
      state.userThrows = true
      await post(req({ feature: "view" }))
      expect(state.insert.user_id).toBeNull()
    })

    it("is null, not a failed insert, when the id is not a uuid (the column is uuid-typed)", async () => {
      state.user = { id: "u1", email: "a@x.com" }
      await post(req({ feature: "view" }))
      expect(state.insert.wallet_address).toBe("user:u1")
      expect(state.insert.user_id).toBeNull()
    })
  })

  it("keeps small JSON-safe metadata", async () => {
    await post(req({ feature: "view", metadata: { tab: "market", n: 3 } }))
    expect(state.insert.metadata).toEqual({ tab: "market", n: 3 })
  })

  it("replaces oversized metadata with a truncation marker", async () => {
    const big = { blob: "x".repeat(5000) }
    await post(req({ feature: "view", metadata: big }))
    expect(state.insert.metadata._truncated).toBe(true)
    expect(state.insert.metadata._bytes).toBeGreaterThan(4096)
  })

  // 2026-09-29: ~320 anon page-views per /insights page in 48 h were automated —
  // mostly our own post-deploy Playwright smoke, plus a Lightpanda scraper —
  // and indistinguishable from a collector. The tag is what lets a
  // human count exclude them — and a human beacon must NOT carry it.
  describe("automated-traffic tag", () => {
    it("does not tag a real browser's beacon", async () => {
      await post(req({ feature: "page-view", metadata: { path: "/" } }))
      expect(state.insert.metadata).toEqual({ path: "/" })
      expect(state.insert.metadata.automated).toBeUndefined()
    })

    it("tags a Lightpanda beacon (the measured 09-29 scraper) and keeps the row", async () => {
      await post(req({ feature: "page-view", metadata: { path: "/insights" } }, false, "Lightpanda/1.0"))
      expect(state.insert.feature_name).toBe("page-view")
      expect(state.insert.metadata).toEqual({ path: "/insights", automated: true, automated_by: "lightpanda" })
    })

    // 2026-12-06: Meta's agent runs our JS under a desktop-Chrome UA with one token
    // appended. Untagged, its 78 binder loads on 12-04 read as people.
    it("tags Meta's external agent (12-04's 78 'engaged browsers') and keeps the row", async () => {
      const ua = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/158.0.0.0 Safari/537.36 (compatible; meta-externalagent/1.1)"
      await post(req({ feature: "search-executed", metadata: { collection: "candy-mlb" } }, false, ua))
      expect(state.insert.metadata).toEqual({ collection: "candy-mlb", automated: true, automated_by: "meta-externalagent" })
    })

    // `view`, not `page-view`: our own sweeps' PAGE VIEWS (headless Chrome, Playwright)
    // are counted instead of stored since 2026-11-09 (pinned below). The tag itself
    // still applies to every other beacon from these agents.
    it("tags headless Chrome, crawlers and HTTP clients", async () => {
      for (const ua of [
        "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) HeadlessChrome/140.0.0.0 Safari/537.36",
        "Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)",
        "Mozilla/5.0 (compatible; AhrefsBot/7.0)",
        "python-requests/2.32.3",
        "curl/8.5.0",
      ]) {
        state.insert = null
        await post(req({ feature: "view" }, false, ua))
        expect(state.insert.metadata.automated, ua).toBe(true)
        expect(typeof state.insert.metadata.automated_by, ua).toBe("string")
      }
    })

    it("does not tag a phone whose model name merely ends in 'bot' (Cubot)", async () => {
      await post(req({ feature: "page-view" }, false,
        "Mozilla/5.0 (Linux; Android 12; CUBOT X50) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36"))
      expect(state.insert.metadata).toBeNull()
    })

    it("tags a beacon with no user-agent at all", async () => {
      await post(req({ feature: "page-view" }, false, null))
      expect(state.insert.metadata).toEqual({ automated: true, automated_by: "no-ua" })
    })

    it("tags a page that reported navigator.webdriver, even from a browser UA", async () => {
      await post(req({ feature: "page-view", metadata: { path: "/", webdriver: true } }))
      expect(state.insert.metadata.automated).toBe(true)
      expect(state.insert.metadata.automated_by).toBe("webdriver")
    })

    // 2026-10-31: 8 /insights/first-mint client_errors on 10-28 came from a driver with a spoofed
    // browser UA; only the stack (`eval at evaluate (`, Puppeteer/Playwright page.evaluate) told.
    it("tags a client_error whose stack runs through a driver's page.evaluate, even under a browser UA", async () => {
      await post(req({ feature: "client_error", metadata: { path: "/insights/first-mint",
        stack: "EvalError: Refused to evaluate a string as JavaScript\n    at eval (<anonymous>)\n    at predicate (eval at evaluate (:234:30), <anonymous>:11:37)" } }))
      expect(state.insert.metadata.automated).toBe(true)
      expect(state.insert.metadata.automated_by).toBe("page-evaluate")
    })

    it("CONTROL: an ordinary client_error stack from our bundle stays untagged", async () => {
      await post(req({ feature: "client_error", metadata: { path: "/", stack: "TypeError: x is undefined\n    at Board (https://www.rippackscity.com/_next/static/chunks/app.js:1:200)" } }))
      expect(state.insert.metadata.automated).toBeUndefined()
    })

    // 2026-11-09 weekend review: Playwright + headless Chrome page views were 97 % of
    // all page-view rows (21,943 of 22,548). They become an hourly count.
    describe("our own sweeps' page views are counted, not stored", () => {
      const PLAYWRIGHT = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36 Playwright/1.56"
      const HEADLESS = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) HeadlessChrome/140.0.0.0 Safari/537.36"

      it("a Playwright page view bumps the hourly count and writes NO usage_events row", async () => {
        state.insert = null
        state.rpc = null
        await post(req({ feature: "page-view", metadata: { path: "/insights" } }, false, PLAYWRIGHT))
        expect(state.insert).toBeNull()
        expect(state.rpc).toEqual({ fn: "bump_automated_pageview", args: { p_by: "playwright" } })
      })

      it("a headless Chrome page view is counted too", async () => {
        state.insert = null
        state.rpc = null
        await post(req({ feature: "page-view" }, false, HEADLESS))
        expect(state.insert).toBeNull()
        expect(state.rpc).toEqual({ fn: "bump_automated_pageview", args: { p_by: "headlesschrome" } })
      })

      it("the count is DEFERRED work, like the insert it replaces", async () => {
        state.afterWork = null
        await post(req({ feature: "page-view" }, false, PLAYWRIGHT))
        expect(state.afterWork).not.toBeNull()
      })

      it("a third-party scraper's page view is still a tagged ROW (forensics)", async () => {
        state.insert = null
        state.rpc = null
        await post(req({ feature: "page-view", metadata: { path: "/" } }, false, "Lightpanda/1.0"))
        expect(state.rpc).toBeNull()
        expect(state.insert.metadata).toEqual({ path: "/", automated: true, automated_by: "lightpanda" })
      })

      it("a Playwright client_error is still a ROW — only page views are counted", async () => {
        state.insert = null
        state.rpc = null
        await post(req({ feature: "client_error", metadata: { path: "/" } }, false, PLAYWRIGHT))
        expect(state.rpc).toBeNull()
        expect(state.insert.feature_name).toBe("client_error")
        expect(state.insert.metadata.automated_by).toBe("playwright")
      })

      it("CONTROL: a human page view is still stored", async () => {
        state.insert = null
        state.rpc = null
        await post(req({ feature: "page-view", metadata: { path: "/" } }))
        expect(state.rpc).toBeNull()
        expect(state.insert.metadata).toEqual({ path: "/" })
      })
    })

    it("a client cannot claim to be human: its own `automated` key is discarded", async () => {
      await post(req({ feature: "page-view", metadata: { automated: false, automated_by: "x" } }, false, "Lightpanda/1.0"))
      expect(state.insert.metadata).toEqual({ automated: true, automated_by: "lightpanda" })
      await post(req({ feature: "page-view", metadata: { path: "/", automated: true, automated_by: "x" } }))
      expect(state.insert.metadata).toEqual({ path: "/" })
    })
  })

  it("nulls non-object metadata", async () => {
    await post(req({ feature: "view", metadata: "not-an-object" }))
    expect(state.insert.metadata).toBeNull()
  })
})
