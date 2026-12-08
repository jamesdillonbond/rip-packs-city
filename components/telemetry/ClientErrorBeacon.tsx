"use client"

// components/telemetry/ClientErrorBeacon.tsx
//
// THE client-side error detector (2026-09-06, known-issues #34 / go-live bar M7).
//
// Until this shipped a browser-only failure was captured by NOTHING: Sentry has
// dropped every event since 08-18 (quota), Vercel sees only server execution,
// and no `window.onerror` existed — the scheduled DOM smoke was the entire
// detection surface, on a handful of URLs, once a night. Trevor delegated the
// decision (Sentry money vs. a free beacon); this is the free beacon, and it can
// coexist with Sentry if that is ever re-enabled.
//
// What it does: on `error` and `unhandledrejection` it POSTs ONE small row to
// `/api/telemetry` (`feature: "client_error"`, public at the proxy, written via
// `after()`), keyed so the reader can group: message, source file, line/col, a
// bounded stack, the page path, the viewport width, and a coarse UA. No cookies,
// no query strings (a `?verify=` or a magic-link fragment must never land in a
// row), no user identity beyond what the route already resolves server-side.
//
// What it refuses to do: flood. Per page load it sends at most MAX_PER_LOAD
// events and never the same (message, source, line) twice — a render loop that
// throws 10,000 times is ONE row, which is what a reader wants. It also skips
// the two classes that are noise by construction: cross-origin "Script error."
// with no detail, and `ResizeObserver loop` warnings.
//
// How it is READ: `select … from usage_events where feature_name = 'client_error'
// and occurred_at > now() - interval '24 hours'` grouped by metadata->>'message'
// — and the pipeline-alerts `client_errors` arm (migration
// `audit_20260906_client_error_beacon_arm`) raises medium when a single message
// recurs across ≥ 5 distinct paths or ≥ 25 times in 24 h. Prove the watcher can
// see a failure before trusting it: throw in the console on prod and read the row.
//
// ── `sid`: WHY A COUNT WAS NOT AN INCIDENCE, AND WHAT FIXED IT (2026-09-09, #69) ──
// The beacon's first real finding was 17 rows of one message on one path, and the
// register could not say whether that was 17 readers or one reader seventeen times
// — a ~17x range on the only number that decides urgency. Every row was written
// with `wallet_address = 'anon'` (the route's sentinel for a signed-out caller),
// so `count(distinct …)` returned 1 and meant nothing.
//
// ⭐ A DETECTOR THAT CANNOT ATTRIBUTE ITS EVENTS TO DISTINCT ACTORS REPORTS A
// COUNT THAT READS LIKE AN INCIDENCE. `sid` is the smallest honest fix: a random
// per-TAB id in sessionStorage. Read it as:
//   • rows with the same `sid`      → repeat loads in ONE tab
//   • distinct `sid` values         → distinct tabs (the floor on "how many people")
//
// ⚠ Two properties make this a discriminator and NOT tracking, and both are
// deliberate: sessionStorage is scoped to one tab and is cleared when that tab
// closes, so it cannot follow a reader across tabs, sessions or devices; and the
// value is random, derived from nothing about the person. Do NOT "improve" this by
// moving it to localStorage or a cookie — that would make it a visitor id, which is
// a different thing with different consent obligations, and it is not needed to
// size a defect.
//
// ⚠ Reading row COUNT as load count is already sound and stays so: `seen` lives for
// the life of the mount (this component sits in the root layout, so one hard load =
// one mount, surviving soft navigations), and for a rejection `source`/`lineno` are
// always undefined — so the dedupe key is the message alone and ONE load can emit at
// most ONE row per distinct message. Rows ≈ loads; `sid` adds tabs.

import { useEffect } from "react"

const MAX_PER_LOAD = 6
const MAX_FIELD = 300
const MAX_STACK = 1200
const SID_KEY = "rpc_err_sid"

/**
 * A random per-tab id, so a row COUNT can be read as an incidence (#69).
 *
 * ⚠ Every path here is failure-tolerant on purpose: `sessionStorage` THROWS (not
 * returns null) in a partitioned/blocked-storage context, and a beacon that throws
 * while reporting an error is worse than no beacon. On any failure we fall back to
 * a module-scoped id, which still discriminates within the page load — strictly
 * more than the `'anon'` it replaces, and never an exception.
 */
let memorySid: string | null = null
export function pageSessionId(): string {
  const mint = () => {
    try {
      if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") return crypto.randomUUID()
    } catch {
      /* fall through to the arithmetic id */
    }
    return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`
  }
  try {
    const existing = sessionStorage.getItem(SID_KEY)
    if (existing) return existing
    const fresh = mint()
    sessionStorage.setItem(SID_KEY, fresh)
    return fresh
  } catch {
    if (!memorySid) memorySid = mint()
    return memorySid
  }
}

// A rejection's REASON need not be an Error. A plain object with no `message`
// (a PostgREST-shaped `{ code, details }`, a `{ status }`, a DOM `Event`) used to
// reach `String(v)` and land as the literal "[object Object]" — 5 of the 6 beacon
// rows on 2026-12-07 read exactly that, so the only client-side instrument named
// the path and nothing else. Describe the object instead: its constructor name
// when it is not a bare Object, then a bounded JSON of its own fields.
export function rejectionMessage(reason: unknown): unknown {
  if (!reason || typeof reason !== "object") return reason
  const m = (reason as { message?: unknown }).message
  if (typeof m === "string" && m.length > 0) return m
  const ctor = (reason as { constructor?: { name?: unknown } }).constructor?.name
  const label = typeof ctor === "string" && ctor !== "Object" ? ctor : ""
  let json = ""
  try {
    json = JSON.stringify(reason) ?? ""
  } catch {
    json = ""
  }
  if (json === "{}") json = ""
  const out = [label, json].filter(Boolean).join(" ")
  return out.length > 0 ? out.slice(0, MAX_FIELD) : "non-Error rejection with no readable fields"
}

export function clientErrorPayload(input: {
  kind: "error" | "unhandledrejection"
  message: unknown
  source?: unknown
  lineno?: unknown
  colno?: unknown
  stack?: unknown
  path: string
  width: number
  ua: string
  sid?: string
}): { feature: string; metadata: Record<string, unknown> } {
  const s = (v: unknown, max = MAX_FIELD) => (typeof v === "string" ? v.slice(0, max) : v == null ? null : String(v).slice(0, max))
  return {
    feature: "client_error",
    metadata: {
      kind: input.kind,
      message: s(input.message),
      source: s(input.source),
      line: typeof input.lineno === "number" ? input.lineno : null,
      col: typeof input.colno === "number" ? input.colno : null,
      stack: s(input.stack, MAX_STACK),
      // Path ONLY — never `location.href` (query strings can carry tokens).
      path: s(input.path),
      width: input.width,
      ua: s(input.ua, 120),
      // Per-tab discriminator, NOT an identity — see the `sid` note in the header.
      sid: s(input.sid),
    },
  }
}

/** Errors that carry no actionable detail; sending them only buries the real ones. */
// Report an error that a React ERROR BOUNDARY caught (2026-10-11). React does
// not re-raise a caught render error to window.onerror, so the listener in
// ClientErrorBeacon below never sees it — before this, a page that crashed into
// app/(collections)/[collection]/error.tsx was recorded NOWHERE but a
// console.log. Every boundary (global, root, collection segment, pack dist)
// posts the same client_error payload, tagged with the boundary's name and
// Next's digest (the only link to the server log line). Best-effort and silent
// on failure, like the beacon itself.
export function reportBoundaryError(error: Error & { digest?: string }, boundary: string): void {
  try {
    const body = JSON.stringify(
      clientErrorPayload({
        kind: "error",
        message: error.message,
        source: error.digest ? `${boundary}:${error.digest}` : boundary,
        stack: error.stack,
        path: typeof location !== "undefined" ? location.pathname : "",
        width: typeof window !== "undefined" ? window.innerWidth : 0,
        ua: typeof navigator !== "undefined" ? navigator.userAgent : "",
        sid: pageSessionId(),
      }),
    )
    if (typeof navigator !== "undefined" && typeof navigator.sendBeacon === "function") {
      if (navigator.sendBeacon("/api/telemetry", new Blob([body], { type: "application/json" }))) return
    }
    void fetch("/api/telemetry", { method: "POST", headers: { "Content-Type": "application/json" }, body, keepalive: true }).catch(() => {})
  } catch {
    // Reporting must never throw inside the boundary that reports.
  }
}

export function isNoiseError(message: unknown, source: unknown): boolean {
  const m = typeof message === "string" ? message : ""
  if (/^Script error\.?$/i.test(m) && !source) return true
  if (/ResizeObserver loop/i.test(m)) return true
  return false
}

export function dedupeKey(message: unknown, source: unknown, lineno: unknown): string {
  return `${String(message ?? "").slice(0, 120)}|${String(source ?? "").slice(0, 120)}|${String(lineno ?? "")}`
}

export default function ClientErrorBeacon() {
  useEffect(() => {
    if (typeof window === "undefined") return
    let sent = 0
    const seen = new Set<string>()

    const send = (payload: { feature: string; metadata: Record<string, unknown> }) => {
      try {
        const body = JSON.stringify(payload)
        // sendBeacon survives page unload; keepalive fetch is the fallback.
        if (typeof navigator !== "undefined" && typeof navigator.sendBeacon === "function") {
          const ok = navigator.sendBeacon("/api/telemetry", new Blob([body], { type: "application/json" }))
          if (ok) return
        }
        void fetch("/api/telemetry", { method: "POST", headers: { "Content-Type": "application/json" }, body, keepalive: true }).catch(() => {})
      } catch {
        /* a failing beacon must never throw into the page it is watching */
      }
    }

    const report = (kind: "error" | "unhandledrejection", message: unknown, source: unknown, lineno: unknown, colno: unknown, stack: unknown) => {
      if (sent >= MAX_PER_LOAD) return
      if (isNoiseError(message, source)) return
      const key = dedupeKey(message, source, lineno)
      if (seen.has(key)) return
      seen.add(key)
      sent += 1
      send(
        clientErrorPayload({
          kind,
          message,
          source,
          lineno,
          colno,
          stack,
          path: window.location.pathname,
          width: window.innerWidth,
          ua: navigator.userAgent,
          sid: pageSessionId(),
        }),
      )
    }

    const onError = (e: ErrorEvent) => {
      const err = e.error as { stack?: unknown } | undefined
      report("error", e.message, e.filename, e.lineno, e.colno, err && typeof err === "object" ? err.stack : undefined)
    }
    const onRejection = (e: PromiseRejectionEvent) => {
      const r = e.reason as { message?: unknown; stack?: unknown } | undefined
      const stack = r && typeof r === "object" && "stack" in r ? r.stack : undefined
      report("unhandledrejection", rejectionMessage(e.reason), undefined, undefined, undefined, stack)
    }

    window.addEventListener("error", onError)
    window.addEventListener("unhandledrejection", onRejection)
    return () => {
      window.removeEventListener("error", onError)
      window.removeEventListener("unhandledrejection", onRejection)
    }
  }, [])

  return null
}
