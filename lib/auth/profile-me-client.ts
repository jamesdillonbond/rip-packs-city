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

type Slot = { fetchImpl: typeof fetch; p: Promise<Response> }

const KEY = "__rpcProfileMeInflight"

function slot(): Slot | undefined {
  return (globalThis as Record<string, unknown>)[KEY] as Slot | undefined
}

export function fetchProfileMe(fetchImpl: typeof fetch = fetch): Promise<Response> {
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
