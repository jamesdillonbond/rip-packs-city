import { describe, it, expect } from "vitest"
import { readFileSync, readdirSync, statSync } from "node:fs"
import { join } from "node:path"
import { isPublicPath } from "@/proxy"
import {
  leakSites,
  OPERATOR_SECRET_RE,
  SESSION_GATE_RE,
} from "./helpers/driver-message-leak"

// Source guard: no route a SIGNED-IN user can reach may publish a driver
// message either.
//
// WHY A SECOND GUARD.
//
// The sibling guard (anon-api-no-driver-message-leak-guard) derives its file
// set by executing `isPublicPath` from proxy.ts — a genuinely good design, and
// the reason it cannot miss a route someone forgets to add to a list. But that
// design also fixes its SCOPE: it asserts the property only for routes an
// ANONYMOUS visitor can reach. Everything behind sign-in was outside it by
// construction.
//
// That gap was not theoretical. A sweep of the routes proxy.ts gates found the
// same defect on 120 sites across 64 files — the collector's own /profile,
// /wallet, /alerts, /watchlist and /portfolio surfaces — publishing Postgres's
// own text to the logged-in user. One of them, /api/profile/trophy/reorder, was
// rendered STRAIGHT INTO A TOAST by app/dashboard/page.tsx, so a statement
// timeout was shown to a collector as the reason their trophy case did not
// save.
//
// A signed-in user is still a member of the public. The only routes where a
// driver message is acceptable are the ones gated on a shared OPERATOR SECRET,
// where the reader is holding the token.
//
// THE REMEDY when this fails: `apiErrorResponse(err, "api/<route>")` from
// lib/api-error.ts. If the failure is an actionable CALLER error rather than an
// internal one — a username that does not resolve, say — use
// `unresolvedIdentifierResponse()` (or return your own fixed copy). Reading a
// thrown message SERVER-SIDE to classify is fine; publishing it is not.

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name)
    if (statSync(p).isDirectory()) walk(p, out)
    else if (name === "route.ts" || name === "route.tsx") out.push(p)
  }
  return out
}

const ROUTE_FILES = walk(join(process.cwd(), "app", "api")).map((p) =>
  p.slice(process.cwd().length + 1).replace(/\\/g, "/")
)

/** Proxy-bypassed so their own bearer-secret check can BE the gate. */
const SECRET_GATED_PREFIXES = ["app/api/admin/", "app/api/cron/"]

/**
 * A route that turns a caller away: a 401 or 403 somewhere in the file.
 *
 * ⚠ WHY THIS IS PART OF THE EXCLUSION (2026-12-26). "Names an operator secret and
 * resolves no session" was the whole test, and it is a proxy: a route can NAME
 * the secret without REQUIRING it. `/api/cache-refresh` takes the ingest bearer
 * as an optional fast lane and otherwise serves the signed-in collection page;
 * `/api/ufc-wallet-scan` only SENDS the token to an edge function. Both were
 * excused, both published caught text to a signed-in browser, and nine of the
 * 87 excused routes outside /api/admin and /api/cron had no refusal at all (a
 * dated count, 12-26: re-derive it). A route that never refuses is not gated by
 * anything it mentions.
 *
 * Still a heuristic, and its limit is stated: a file with a 401 on one path and
 * an open door on another passes this. It moved nine routes INTO scope and none
 * out, so it can only make this guard see more.
 */
const REFUSES_A_CALLER_RE = /status:\s*40[13]\b|Unauthorized|unauthorized\(/

function isOperatorSurface(file: string, src: string): boolean {
  if (SECRET_GATED_PREFIXES.some((p) => file.startsWith(p))) return true
  // A shared operator secret AND no session resolution — the reader is holding
  // the token. A route doing both (e.g. a user route that also accepts a cron
  // bearer) is NOT excused: a real person can still reach it.
  return OPERATOR_SECRET_RE.test(src) && !SESSION_GATE_RE.test(src) && REFUSES_A_CALLER_RE.test(src)
}

const USER_REACHABLE = ROUTE_FILES.filter(
  (f) => !isOperatorSurface(f, readFileSync(join(process.cwd(), f), "utf8"))
)

/**
 * Named suppressions: routes that ARE user-reachable and DO put caught text in a
 * body, on purpose. Each entry is a claim that the code is right, so each carries
 * its reason, and the test below fails an entry that no longer needs to exist.
 *
 * `/api/smoke-test` (2026-12-26): its whole answer is a diagnostic report. A check
 * that throws is reported as `{ passed: false, detail: <what was thrown> }`, and
 * the GHA smoke job and the operator triage from that line. Any signed-in account
 * can run the free battery (the route's own 12-23 note), so that account can read
 * the report too. Whether it should is an open question for Trevor, recorded in
 * docs/handoff-2026-12-23-evening-full-audit.md; this entry keeps the route in
 * view until it is answered instead of leaving it excused by a secret it names
 * and does not require.
 */
const DIAGNOSTIC_REPORTS: Record<string, string> = {
  "app/api/smoke-test/route.ts": "smoke report: a thrown check is reported as its own detail line",
}

describe("API routes a signed-in user can reach never publish a driver message", () => {
  it("derives a non-trivial route set", () => {
    // A sanity floor. Without it a broken walk() would leave this guard
    // asserting the property over an EMPTY set — the exact failure mode that
    // made an earlier version of a sibling guard useless.
    expect(ROUTE_FILES.length).toBeGreaterThan(300)
    expect(USER_REACHABLE.length).toBeGreaterThan(150)
    for (const anchor of [
      "app/api/profile/trophy/route.ts",
      "app/api/watchlist/route.ts",
      "app/api/portfolio/route.ts",
      "app/api/wallet/pack-summary/route.ts",
    ]) {
      expect(USER_REACHABLE, `${anchor} must be in the user-reachable set`).toContain(anchor)
    }
  })

  it("excludes only surfaces that really are operator-gated", () => {
    // The exclusion is sound only while every excluded route actually requires
    // a shared secret. If one stops, it becomes a genuinely user-reachable
    // surface this guard is skipping — the worst possible combination.
    const excluded = ROUTE_FILES.filter((f) => !USER_REACHABLE.includes(f))
    const ungated: string[] = []
    for (const f of excluded) {
      const src = readFileSync(join(process.cwd(), f), "utf8")
      if (!OPERATOR_SECRET_RE.test(src)) ungated.push(f)
    }
    expect(ungated, `excluded but carrying no operator-secret gate:\n${ungated.join("\n")}`).toEqual([])
  })

  it("an excused route outside /api/admin and /api/cron both names a secret and refuses a caller", () => {
    const excusedByContent = ROUTE_FILES.filter(
      (f) => !USER_REACHABLE.includes(f) && !SECRET_GATED_PREFIXES.some((p) => f.startsWith(p))
    )
    // The walk found the population (not vacuous)...
    expect(excusedByContent.length).toBeGreaterThan(40)
    // ...and every member can turn a caller away.
    const open = excusedByContent.filter((f) => !REFUSES_A_CALLER_RE.test(readFileSync(join(process.cwd(), f), "utf8")))
    expect(open).toEqual([])
    // The two routes that showed the gap are in scope now, by name.
    for (const f of ["app/api/cache-refresh/route.ts", "app/api/ufc-wallet-scan/route.ts"]) {
      expect(USER_REACHABLE, `${f} serves a signed-in browser and must be inspected`).toContain(f)
    }
  })

  it("publishes no driver message on any user-reachable route", () => {
    const offenders: string[] = []
    for (const f of USER_REACHABLE) {
      if (f in DIAGNOSTIC_REPORTS) continue
      const hits = leakSites(readFileSync(join(process.cwd(), f), "utf8"))
      if (hits.length) offenders.push(`${f}\n    ${hits.join("\n    ")}`)
    }
    expect(
      offenders,
      `These routes publish a driver message to a signed-in user.\n` +
        `Use apiErrorResponse(err, "api/<route>") from lib/api-error.ts.\n\n` +
        offenders.join("\n")
    ).toEqual([])
  })

  it("every named suppression is still needed, still user-reachable and not reachable signed-out", () => {
    for (const f of Object.keys(DIAGNOSTIC_REPORTS)) {
      const src = readFileSync(join(process.cwd(), f), "utf8")
      expect(USER_REACHABLE, `${f} is suppressed but no longer in the inspected set`).toContain(f)
      // A suppression with nothing to suppress is stale: delete the entry.
      expect(leakSites(src).length, `${f} publishes nothing now: remove its suppression`).toBeGreaterThan(0)
      // The reason holds only behind sign-in. If proxy.ts ever lets an anonymous
      // caller reach it, the anon guard (which has no suppressions) must own it.
      const url = "/" + f.replace(/^app\//, "").replace(/\/route\.tsx?$/, "")
      expect(isPublicPath(url, "GET") || isPublicPath(url, "POST"), `${f} is anon-reachable`).toBe(false)
    }
  })

  it("the anon guard's set is a SUBSET of this one (no route is unguarded)", () => {
    // Belt and braces: every anon-reachable, non-operator route must also be
    // covered here, so the two guards together leave no gap between them.
    const anonNonOperator = ROUTE_FILES.filter((f) => {
      const src = readFileSync(join(process.cwd(), f), "utf8")
      if (isOperatorSurface(f, src)) return false
      const url =
        "/" +
        f
          .replace(/^app\//, "")
          .replace(/\/route\.tsx?$/, "")
          .replace(/\/\([^)]*\)/g, "")
          .replace(/\[\.\.\.([^\]]+)\]/g, "$1")
          .replace(/\[([^\]]+)\]/g, "$1")
      return isPublicPath(url, "GET") || isPublicPath(url, "POST")
    })
    const missing = anonNonOperator.filter((f) => !USER_REACHABLE.includes(f))
    expect(missing).toEqual([])
  })
})
