// lib/auth/profile-me-client.ts
//
// Client-side: ONE /api/profile/me request for every caller that asks at the
// same moment.
//
// WHY (2026-12-05, Claude Code autonomous pass): one page view fired
// /api/profile/me three times at mount — useSessionOwner, SupportChatConnected
// and SignOutButton (plus signedInOnce on collection pages) each fetched it on
// their own. Every call is a cookie session read plus the route's profile
// reads, so a single visitor cost three of each.
//
// IN-FLIGHT ONLY, never a cache. Callers that ask while a request is still
// open share it; once it settles the slot is cleared, and the next caller (a
// later mount, a client-side navigation, a re-check after signing in) gets a
// fresh read. Caching a settled answer would let a pre-sign-in `{ user: null }`
// outlive the sign-in and render a signed-in reader as anonymous — a false
// claim about their own account. signedInOnce keeps its own 60 s memo for the
// background helpers that only need yes/no.
//
// Each caller receives its own `clone()` of the shared Response, so each can
// read the body once as before; the shared original is never read. A test
// double without `clone` is passed through unchanged.
//
// The slot lives on globalThis so vitest.setup.ts can clear it between tests
// even when a test re-imports modules, and it is keyed on the fetch function:
// a caller passing its own fetchImpl never shares another caller's request.

// ── NO SESSION COOKIE, NO REQUEST (2026-12-27) ─────────────────────────────
// A visitor with no Supabase session cookie cannot be signed in: the route's only
// credential is that cookie (getCurrentUser reads it and nothing else), and it
// answers `{ user: null }`. Asking anyway cost one function call on every
// signed-out page view: 613 in ten minutes on 12-26, 580 of them one crawler.
//
// THE PREMISE IS THAT PAGE SCRIPT CAN SEE THE COOKIE. @supabase/ssr writes
// `sb-<project ref>-auth-token` (chunked `.0`, `.1` on a large session) with
// httpOnly FALSE, and every writer here (proxy.ts, /api/auth/verify-code,
// /api/auth/callback, lib/auth/supabase-server.ts) passes the library's options
// through unchanged; the browser client (lib/auth/supabase-client.ts) reads the
// same cookie from document.cookie. Checked 12-27 with the real library and a
// local Chromium: the page lists the cookie after sign-in, lists nothing before
// it or after sign-out, and does NOT list an HttpOnly control cookie.
// `__tests__/profile-me-client-skips-without-a-session-cookie.test.ts` runs the
// library and fails if the cookie ever becomes HttpOnly, because this skip would
// then show every member as signed out.
//
// Deliberately loose in ONE direction only: ANY cookie whose name starts `sb-`
// and contains `-auth-token` makes the request (a stale or foreign cookie costs a
// call and gets the server's answer). Only a jar with no such name skips. Where
// the cookie jar cannot be read at all, the server is asked.

/** Pure: does this `document.cookie` string name a Supabase session cookie? Names only; no value is read. */
export function namesSessionCookie(cookieString: string): boolean {
  return cookieString.split(";").some((part) => {
    const name = part.split("=")[0].trim()
    return name.startsWith("sb-") && name.includes("-auth-token")
  })
}

function knownSignedOut(): boolean {
  try {
    if (typeof document === "undefined") return false
    const jar = document.cookie
    return typeof jar === "string" && !namesSessionCookie(jar)
  } catch {
    return false // a sandboxed frame can refuse the read: ask the server
  }
}

/** The route's own signed-out answer (app/api/profile/me/route.ts), made here. A fresh one per caller. */
function signedOutAnswer(): Response {
  return new Response(JSON.stringify({ user: null }), {
    status: 200,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
  })
}

type Slot = { fetchImpl: typeof fetch; p: Promise<Response> }

const KEY = "__rpcProfileMeInflight"

function slot(): Slot | undefined {
  return (globalThis as Record<string, unknown>)[KEY] as Slot | undefined
}

export function fetchProfileMe(fetchImpl: typeof fetch = fetch): Promise<Response> {
  if (knownSignedOut()) return Promise.resolve(signedOutAnswer())
  let s = slot()
  if (!s || s.fetchImpl !== fetchImpl) {
    const p = fetchImpl("/api/profile/me", { cache: "no-store", credentials: "include" })
    const mine: Slot = { fetchImpl, p }
    ;(globalThis as Record<string, unknown>)[KEY] = mine
    const clear = () => {
      if (slot() === mine) delete (globalThis as Record<string, unknown>)[KEY]
    }
    p.then(clear, clear)
    s = mine
  }
  return s.p.then((r) => (r && typeof r.clone === "function" ? r.clone() : r))
}

export function _resetProfileMeForTests(): void {
  delete (globalThis as Record<string, unknown>)[KEY]
}
