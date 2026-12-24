// app/login/LoginClient.tsx
//
// Email magic-link sign-in / sign-up page. Primary entry to any collection tool.
//
// Self-serve signup is OPEN (2026-07-20): any email gets a magic link.
//   1. User enters email
//   2. Page POSTs to /api/auth/request-magic-link (server-side gate)
//   3. The gate (check_email_allowed) is allow-by-default — it returns 403 ONLY
//      for an explicitly revoked / deny-listed email. A brand-new email always
//      passes, so the 403 "blocked" branch below is now a genuine access block,
//      not a closed-beta waitlist.
//   4. Otherwise Supabase emails the magic link (shouldCreateUser: true, so a
//      first-time email creates the account) and the link redirects to
//      /auth/confirm which sets cookies + bounces back to ?redirect=.

"use client"

import { useEffect, useState } from "react"
import { loginErrorCopy } from "@/lib/auth/login-error-copy"
import { useSearchParams } from "next/navigation"
import Link from "next/link"
import { sendMagicLink } from "@/lib/auth/supabase-client"
import { navigateAfterSignIn } from "@/lib/auth/navigate-after-sign-in"
import { fetchJson } from "@/lib/analytics/fetch-json"
import { publishedChainsText, publishedCollections } from "@/lib/collections"
import { track } from "@/lib/telemetry/track"
import { gatedDestinationCard } from "@/lib/login-destinations"

/**
 * The challenge slug a login return path carries, or null: `?challenge=<slug>` (the board's own ENTER buttons)
 * or, since 2026-12-13, the board page itself `/trophy-challenges/<slug>` — the site header's SIGN IN /
 * CREATE FREE ACCOUNT on a Challenge page return there, and the sign-in page then showed its generic heading.
 */
export function challengeFromNext(next: string): string | null {
  const ok = (slug: string | null | undefined) => (slug && /^[a-z0-9]+(-[a-z0-9]+)*$/.test(slug) && slug.length <= 60 ? slug : null)
  const q = next.indexOf("?")
  const path = q < 0 ? next : next.slice(0, q)
  const board = /^\/trophy-challenges\/([^/?#]+)\/?$/.exec(path)
  if (board) return ok(board[1])
  if (q < 0) return null
  return ok(new URLSearchParams(next.slice(q + 1)).get("challenge"))
}

type Status = "idle" | "sending" | "sent" | "error" | "waitlist"

/** What the sign-in page says about the Challenge a visitor is headed into (2026-12-13). */
export interface LoginChallenge {
  title: string
  rule: string | null
  reward: boolean
}

/**
 * PURE. The OPEN challenge `slug` names, from the public live list — or null. Only a challenge the server says is
 * live right now is named: a closed or unknown slug, or a failed read, leaves the page on its plain sign-in copy
 * rather than inviting someone into something they cannot enter.
 */
export function liveChallengeFor(slug: string | null, list: unknown): LoginChallenge | null {
  if (!slug || !list || typeof list !== "object") return null
  const items = (list as { challenges?: unknown }).challenges
  if (!Array.isArray(items)) return null
  const hit = items.find((c) => c && typeof c === "object" && (c as { slug?: unknown }).slug === slug) as
    | { title?: unknown; rule?: unknown; reward?: unknown }
    | undefined
  if (!hit || typeof hit.title !== "string" || !hit.title.trim()) return null
  return { title: hit.title, rule: typeof hit.rule === "string" ? hit.rule : null, reward: hit.reward === true }
}

// How often the "Check your email" screen asks whether this browser is signed in
// yet, and for how long. The link may be opened in another tab of this browser;
// without this the tab that asked sat on "Check your email" for good.
const SIGNED_IN_POLL_MS = 4000
const SIGNED_IN_POLL_MAX_MS = 15 * 60 * 1000

export default function LoginClient() {
  const params = useSearchParams()
  // `next` is what proxy.ts (root middleware) emits; `redirect` is the legacy
  // param name used by older links and by the magic-link callback chain.
  const redirect = params.get("next") ?? params.get("redirect") ?? "/dashboard"
  const urlErrorRaw = params.get("error")
  // `access_revoked` is the canonical signal from proxy.ts when the auth gate
  // bounces a signed-in but non-allow-listed user. We render a dedicated
  // banner above the form for it (not the inline submit-error div) so the
  // closed-beta messaging stays visible even after the user resubmits with a
  // different email.
  const isClosedBetaBlock = urlErrorRaw === "access_revoked"
  // ⚠ MAPPED, NEVER ECHOED. This used to fall through to `urlErrorRaw` for any
  // value it did not recognise, so (a) real slugs like "session_failed" were
  // shown to people, and (b) — the one that matters — ANY text in the query
  // string rendered inside our own error banner, in our voice, on the login
  // page. A crafted link was a phishing message wearing our UI. See
  // lib/auth/login-error-copy.ts.
  const urlError = loginErrorCopy(urlErrorRaw)
  // 2026-11-07: `?intent=signup` (the CREATE FREE ACCOUNT pills) heads the page as
  // account creation. Same form, same magic link — a first link creates the
  // account — so the toggle below changes WORDS, never the request.
  const [signup, setSignup] = useState(params.get("intent") === "signup")
  // 2026-12-13 (3J): a visitor from X tapped ENTER on alxo's shared 3J Case at 2:20 AM PT, reached this page
  // headed "Sign in to your account" with no word of the Challenge, and left without asking for a code. When
  // `next` carries a live Challenge, the page now says that is where this email step leads.
  const challengeSlug = challengeFromNext(redirect)
  // 2026-12-23: pressing "Trades" (or Alerts, My Teams) signed out lands here, and the form said
  // nothing about what the visitor was signing in to. For those exact destinations it now carries
  // one line from a fixed map. Only when the link NAMED a destination: a bare /login defaults to
  // the dashboard and says nothing extra.
  const destination = params.get("next") ?? params.get("redirect") ? gatedDestinationCard(redirect) : null
  const [challenge, setChallenge] = useState<LoginChallenge | null>(null)
  useEffect(() => {
    if (!challengeSlug) return
    let gone = false
    void fetchJson<unknown>("/api/public/trophy-challenges/live", { cache: "no-store" }).then((r) => {
      if (!gone && r.ok) setChallenge(liveChallengeFor(challengeSlug, r.json))
    })
    return () => {
      gone = true
    }
  }, [challengeSlug])
  const [email, setEmail] = useState("")
  const [status, setStatus] = useState<Status>("idle")
  const [error, setError] = useState(urlError ?? "")
  // 2026-12-06: the code from the same email (8 digits on this project; read 2026-12-06 from a real sign-in email), typed HERE. Signs in the
  // tab that asked, wherever the mail app would have opened the link.
  const [code, setCode] = useState("")
  const [codeStatus, setCodeStatus] = useState<"idle" | "checking" | "error">("idle")
  const [codeError, setCodeError] = useState("")

  // While "Check your email" is showing, notice a sign-in that completed in
  // another tab of this browser and carry on to where the person was headed.
  // /api/profile/me answers { user: null } signed out and never 401s.
  useEffect(() => {
    if (status !== "sent") return
    let stopped = false
    const started = Date.now()
    const check = () => {
      if (stopped) return
      if (typeof document !== "undefined" && document.visibilityState === "hidden") return
      if (Date.now() - started > SIGNED_IN_POLL_MAX_MS) return
      // fetchJson: a failed read is `ok: false`, never "signed out" and never
      // "signed in" — the screen just keeps waiting.
      void fetchJson<{ user?: { id?: string } | null }>("/api/profile/me", { cache: "no-store", credentials: "include" }).then((r) => {
        if (stopped || !r.ok || !r.json?.user?.id) return
        stopped = true
        track("sign-in-completed-elsewhere", { next: redirect.split("?")[0] })
        navigateAfterSignIn(redirect)
      })
    }
    const timer = setInterval(check, SIGNED_IN_POLL_MS)
    const onVisible = () => check()
    document.addEventListener("visibilitychange", onVisible)
    return () => {
      stopped = true
      clearInterval(timer)
      document.removeEventListener("visibilitychange", onVisible)
    }
  }, [status, redirect])

  async function handleCodeSubmit(e: React.FormEvent) {
    e.preventDefault()
    const digits = code.replace(/[\s-]/g, "")
    if (!/^\d{6,10}$/.test(digits)) {
      setCodeError("Enter the code from the email: digits only.")
      setCodeStatus("error")
      return
    }
    setCodeStatus("checking")
    setCodeError("")
    let outcome = "error"
    try {
      const res = await fetch("/api/auth/verify-code", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ email: email.trim().toLowerCase(), code: digits, redirect }),
      })
      let payload: { ok?: boolean; error?: string; redirect?: string } = {}
      try {
        payload = await res.json()
      } catch {
        // Non-JSON body (a CDN error page): falls through to the generic message.
      }
      if (res.ok && payload.ok) {
        // Never the email or the code; the return path without its query.
        track("sign-in-code", { outcome: "ok", next: redirect.split("?")[0] })
        navigateAfterSignIn(typeof payload.redirect === "string" ? payload.redirect : redirect)
        return
      }
      outcome = res.status === 429 ? "limited" : res.status === 400 ? "wrong" : "error"
      setCodeError(payload.error || "We couldn't check that code just now. Please try again, or use the link in the email.")
    } catch {
      setCodeError("We couldn't check that code just now. Please try again, or use the link in the email.")
    }
    track("sign-in-code", { outcome, next: redirect.split("?")[0] })
    setCodeStatus("error")
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    if (!email.trim()) return
    setStatus("sending")
    setError("")
    const result = await sendMagicLink(email.trim().toLowerCase(), redirect)
    // 2026-10-14: the funnel could see a /login view and, much later, a new
    // account — nothing between. One beacon per submit says whether the
    // visitor tried at all and how it ended, so "left without trying" and
    // "link sent, never clicked" stop reading the same. Never the email; the
    // return path without its query.
    track("magic-link-requested", {
      outcome: result.ok ? "sent" : result.notOnAllowList ? "blocked" : "error",
      next: redirect.split("?")[0],
      // 2026-11-08: the query is stripped above, so a challenge deep link
      // (/dashboard?tab=trophy&challenge=dame-time) read as a bare /dashboard
      // and the activity review could not tell a challenge entrant from anyone
      // else. The slug alone is safe to record (DB-constrained shape).
      ...(challengeFromNext(redirect) ? { challenge: challengeFromNext(redirect) } : {}),
    })
    if (result.ok) {
      setStatus("sent")
      return
    }
    if (result.notOnAllowList) {
      setStatus("waitlist")
      return
    }
    setError(result.error)
    setStatus("error")
  }

  return (
    <main style={{
      minHeight: "100vh",
      background: "var(--rpc-black)",
      color: "var(--rpc-text-primary)",
      display: "flex",
      flexDirection: "column",
      alignItems: "center",
      justifyContent: "center",
      padding: "24px 20px",
      fontFamily: "var(--font-body)",
    }}>
      <style>{`
        /* 2026-10-03: this reset MUST sit in @layer base. Unlayered, it outranks every Tailwind utility
           (cascade layers lose to unlayered rules regardless of specificity), so p-* and m-* classes
           rendered as 0 on every page under it. Tailwind preflight already carries the same reset
           in @layer base; this keeps the declaration where it was, in the layer it must be in. */
        @layer base{*{box-sizing:border-box;margin:0;padding:0;}}
        input::placeholder{color:var(--rpc-text-muted);}
        /* 2026-12-06: the sign-in / create-account switch was 15px tall on a phone. Grown, not
           overlaid: min-height adds real line height, so it cannot cover the link beside it. */
        @media (pointer: coarse){.rpc-login-switch{display:inline-flex;align-items:center;min-height:44px;}}
      `}</style>

      <div className="rpc-live-pill" style={{ marginBottom: 24 }}>{signup ? "RIP PACKS CITY · CREATE ACCOUNT" : "RIP PACKS CITY · SIGN IN"}</div>

      <div className="rpc-card-neon rpc-scan-crt" style={{
        maxWidth: 440, width: "100%",
        padding: "32px 28px",
        textAlign: "center",
      }}>
        <div style={{ marginBottom: 22 }}>
          <div style={{
            fontFamily: "var(--font-display)", fontWeight: 900,
            fontSize: 28, letterSpacing: "0.04em",
            textTransform: "uppercase", lineHeight: 1,
            textShadow: "var(--neon-text-glow)",
          }}>
            Rip Packs <span style={{ color: "var(--rpc-red-text)" }}>City</span>
          </div>
          <div style={{
            fontSize: 10, fontFamily: "var(--font-mono)",
            color: "var(--rpc-text-muted)", letterSpacing: "0.2em",
            marginTop: 6, textTransform: "uppercase",
          }}>
            Collector Intelligence {"·"} {publishedChainsText()}
          </div>
        </div>

        {status === "idle" || status === "error" || status === "sending" ? (
          <div style={{ marginBottom: 18, textAlign: "left" }}>
            <h1 style={{
              fontFamily: "var(--font-display)", fontWeight: 900,
              fontSize: 20, letterSpacing: "0.04em", textTransform: "uppercase",
              lineHeight: 1.1, marginBottom: 10, textAlign: "center",
            }}>
              {challenge ? `Enter ${challenge.title}` : signup ? "Create your free account" : "Sign in to your account"}
            </h1>
            {challenge && (
              <div data-testid="login-challenge-context" style={{
                fontFamily: "var(--font-mono)", fontSize: 11, lineHeight: 1.55, textAlign: "center",
                color: "var(--rpc-text-primary)", marginBottom: 12,
              }}>
                {challenge.rule ? `${challenge.rule}.` : null}
                {challenge.reward ? " Every finisher gets a reward pack." : null}
                <div style={{ color: "var(--rpc-text-secondary)", marginTop: 4 }}>
                  Free, and it&apos;s the same email step whether you&apos;re new here or already have an account.
                </div>
              </div>
            )}
            {!challenge && destination && (
              <div data-testid="login-destination-context" style={{
                fontFamily: "var(--font-mono)", fontSize: 11, lineHeight: 1.55, textAlign: "center",
                color: "var(--rpc-text-primary)", marginBottom: 12,
              }}>
                <strong>{destination.title}.</strong> {destination.description}
              </div>
            )}
            <ol aria-label="How it works" style={{
              listStyle: "none", display: "flex", flexDirection: "column", gap: 6,
              fontFamily: "var(--font-mono)", fontSize: 11, lineHeight: 1.55,
              color: "var(--rpc-text-secondary)",
            }}>
              {[
                "Enter your email — no password, no invite.",
                signup ? "Click the link we send, or type the code from that email. Either one creates your account." : "Click the link we send, or type the code from that email, and you're in.",
                "Add what you collect: a Dapper username, a Panini username or a Solana wallet. Your binder, trophy case and FMV alerts load from it.",
              ].map((line, i) => (
                <li key={i} style={{ display: "flex", gap: 10, alignItems: "flex-start" }}>
                  <span aria-hidden style={{
                    flexShrink: 0, width: 18, height: 18, borderRadius: 9,
                    // brand-exception: white numeral on the --rpc-red disc, both themes
                    background: "var(--rpc-red-fill)", color: "#fff",
                    fontFamily: "var(--font-display)", fontWeight: 800, fontSize: 11,
                    display: "inline-flex", alignItems: "center", justifyContent: "center",
                  }}>{i + 1}</span>
                  <span>{line}</span>
                </li>
              ))}
            </ol>
          </div>
        ) : null}

        {status === "sent" ? (
          <div style={{ padding: "24px 8px" }}>
            <div style={{ fontSize: 36, marginBottom: 14 }}>{"✉️"}</div>
            <div style={{
              fontFamily: "var(--font-display)", fontWeight: 800,
              fontSize: 18, textTransform: "uppercase", letterSpacing: "0.04em",
              marginBottom: 8,
            }}>Check your email</div>
            <div role="status" style={{
              fontFamily: "var(--font-mono)", fontSize: 13,
              color: "var(--rpc-text-secondary)", lineHeight: 1.7,
            }}>
              We sent a magic link to <span style={{ color: "var(--rpc-text-primary)" }}>{email}</span>.
              <br />
              {signup ? "Click it and your account is ready, or type the code from that email below." : "Click it to sign in, or type the code from that email below."}
              <br />
              {/* 2026-10-24: the commonest dead end after "check your email" is a
                  link sitting in spam / promotions. (The old "expires in 1 hour"
                  was not verifiable from the repo, so it is not promised here.) */}
              Not there after a minute? Check spam and promotions, or{" "}
              <Link href="/help" style={{ color: "var(--rpc-red-text)", textDecoration: "underline" }}>get help</Link>.
            </div>
            <form onSubmit={handleCodeSubmit} style={{ marginTop: 20, textAlign: "left" }}>
              <label htmlFor="rpc-login-code" style={{
                display: "block",
                fontFamily: "var(--font-mono)", fontSize: 10,
                color: "var(--rpc-text-muted)",
                letterSpacing: "0.15em", textTransform: "uppercase",
                marginBottom: 8,
              }}>
                Code from the email
              </label>
              <div style={{ display: "flex", gap: 8 }}>
                <input
                  id="rpc-login-code"
                  type="text"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  pattern="[0-9 \-]*"
                  maxLength={12}
                  value={code}
                  onChange={(e) => { setCode(e.target.value); if (codeStatus === "error") { setCodeStatus("idle"); setCodeError("") } }}
                  placeholder="12345678"
                  disabled={codeStatus === "checking"}
                  aria-describedby={codeError ? "rpc-login-code-error" : undefined}
                  aria-invalid={codeStatus === "error" ? true : undefined}
                  style={{
                    flex: 1, minWidth: 0,
                    background: "var(--rpc-surface-raised)",
                    border: "1px solid var(--rpc-red-border)",
                    color: "var(--rpc-text-primary)",
                    fontFamily: "var(--font-mono)",
                    // 16px: iOS zooms the page on focus below that.
                    fontSize: 16, letterSpacing: "0.3em", padding: "12px 14px",
                    borderRadius: "var(--radius-sm)",
                    outline: "none",
                  }}
                />
                <button
                  type="submit"
                  disabled={codeStatus === "checking" || !code.trim()}
                  style={{
                    background: "var(--por-red)",
                    border: "none", color: "var(--por-white)",
                    fontFamily: "var(--font-display)", fontWeight: 900,
                    fontSize: 13, letterSpacing: "0.12em", textTransform: "uppercase",
                    padding: "12px 16px",
                    borderRadius: "var(--radius-sm)",
                    cursor: codeStatus === "checking" ? "wait" : "pointer",
                    opacity: !code.trim() ? 0.5 : 1,
                    whiteSpace: "nowrap",
                  }}
                >
                  {codeStatus === "checking" ? "Checking…" : "Sign in"}
                </button>
              </div>
              {codeError && (
                <div id="rpc-login-code-error" role="alert" style={{
                  marginTop: 10,
                  padding: "10px 12px",
                  background: "rgba(248,113,113,0.08)",
                  border: "1px solid rgba(248,113,113,0.3)",
                  borderRadius: "var(--radius-sm)",
                  fontFamily: "var(--font-mono)",
                  fontSize: 11, color: "var(--rpc-danger-text)",
                }}>
                  {codeError}
                </div>
              )}
            </form>
            <button
              onClick={() => { setStatus("idle"); setEmail(""); setCode(""); setCodeStatus("idle"); setCodeError("") }}
              style={{
                marginTop: 22, background: "transparent",
                border: "1px solid var(--rpc-border)",
                color: "var(--rpc-text-muted)",
                padding: "8px 18px", fontFamily: "var(--font-mono)",
                fontSize: 10, letterSpacing: "0.15em", cursor: "pointer",
                borderRadius: "var(--radius-sm)", textTransform: "uppercase",
              }}>
              Use a different email
            </button>
          </div>
        ) : status === "waitlist" ? (
          <div style={{ padding: "24px 8px" }}>
            <div style={{ fontSize: 36, marginBottom: 14 }}>{"🚫"}</div>
            <div style={{
              fontFamily: "var(--font-display)", fontWeight: 800,
              fontSize: 18, textTransform: "uppercase", letterSpacing: "0.04em",
              marginBottom: 10,
            }}>
              Can&apos;t sign in with that email
            </div>
            <div style={{
              fontFamily: "var(--font-mono)", fontSize: 11,
              color: "var(--rpc-text-secondary)", lineHeight: 1.7,
            }}>
              We couldn&apos;t send a magic link to{" "}
              <span style={{ color: "var(--rpc-text-primary)" }}>{email}</span>. If you think
              this is a mistake, reach out on{" "}
              <a
                href="https://twitter.com/RipPacksCity"
                target="_blank"
                rel="noopener noreferrer"
                style={{ color: "var(--rpc-text-primary)", textDecoration: "underline" }}
              >
                X (@RipPacksCity)
              </a>{" "}
              and we&apos;ll sort it out.
            </div>
            <div style={{ marginTop: 22 }}>
              <button
                onClick={() => { setStatus("idle"); setEmail("") }}
                style={{
                  background: "var(--por-red)",
                  border: "none", color: "var(--por-white)",
                  padding: "12px 22px", fontFamily: "var(--font-display)",
                  fontWeight: 900, fontSize: 13, letterSpacing: "0.12em",
                  cursor: "pointer", borderRadius: "var(--radius-sm)",
                  textTransform: "uppercase", boxShadow: "var(--scan-glow)",
                }}>
                Try a different email
              </button>
            </div>
          </div>
        ) : (
          <form onSubmit={handleSubmit}>
            {isClosedBetaBlock && (
              <div style={{
                marginBottom: 18,
                padding: "14px 16px",
                background: "var(--rpc-red-bg)",
                border: "1px solid var(--rpc-red)",
                borderRadius: "var(--radius-sm)",
                textAlign: "left",
              }}>
                <div style={{
                  fontFamily: "var(--font-display)",
                  fontWeight: 800,
                  fontSize: 13,
                  letterSpacing: "0.08em",
                  textTransform: "uppercase",
                  color: "var(--rpc-red-text)",
                  marginBottom: 6,
                }}>
                  Access unavailable
                </div>
                <div style={{
                  fontFamily: "var(--font-mono)",
                  fontSize: 11,
                  lineHeight: 1.6,
                  color: "var(--rpc-text-secondary)",
                }}>
                  This account&apos;s access has been removed. If you think this is a
                  mistake, reach out on
                  {" "}
                  <a
                    href="https://twitter.com/RipPacksCity"
                    target="_blank"
                    rel="noopener noreferrer"
                    style={{ color: "var(--rpc-text-primary)", textDecoration: "underline" }}
                  >
                    X (@RipPacksCity)
                  </a>
                  {" "}and we&apos;ll take a look.
                </div>
              </div>
            )}
            <label htmlFor="rpc-login-email" style={{
              display: "block",
              fontFamily: "var(--font-mono)", fontSize: 10,
              color: "var(--rpc-text-muted)",
              letterSpacing: "0.15em", textTransform: "uppercase",
              marginBottom: 8, textAlign: "left",
            }}>
              Email address
            </label>
            <input
              id="rpc-login-email"
              type="email"
              inputMode="email"
              autoComplete="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="you@example.com"
              disabled={status === "sending"}
              style={{
                width: "100%",
                background: "var(--rpc-surface-raised)",
                border: "1px solid var(--rpc-red-border)",
                color: "var(--rpc-text-primary)",
                fontFamily: "var(--font-mono)",
                fontSize: 14, padding: "12px 14px",
                borderRadius: "var(--radius-sm)",
                outline: "none",
                marginBottom: 16,
              }}
            />

            <button
              type="submit"
              disabled={status === "sending" || !email.trim()}
              style={{
                width: "100%",
                background: "var(--por-red)",
                border: "none", color: "var(--por-white)",
                fontFamily: "var(--font-display)", fontWeight: 900,
                fontSize: 14, letterSpacing: "0.12em", textTransform: "uppercase",
                padding: "14px",
                borderRadius: "var(--radius-sm)",
                cursor: status === "sending" ? "wait" : "pointer",
                opacity: !email.trim() ? 0.5 : 1,
                boxShadow: "var(--scan-glow)",
                transition: "box-shadow 0.2s",
              }}
              onMouseEnter={(e) => (e.currentTarget.style.boxShadow = "var(--scan-glow-strong)")}
              onMouseLeave={(e) => (e.currentTarget.style.boxShadow = "var(--scan-glow)")}
            >
              {status === "sending" ? "Sending link…" : signup ? "Create my account →" : "Send magic link"}
            </button>

            {error && (
              <div style={{
                marginTop: 14,
                padding: "10px 12px",
                background: "rgba(248,113,113,0.08)",
                border: "1px solid rgba(248,113,113,0.3)",
                borderRadius: "var(--radius-sm)",
                fontFamily: "var(--font-mono)",
                fontSize: 11, color: "var(--rpc-danger-text)",
              }}>
                {String(error).trim() || "Something went wrong — please try again."}
              </div>
            )}

            <div style={{
              marginTop: 18,
              fontFamily: "var(--font-mono)",
              fontSize: 10,
              color: "var(--rpc-text-muted)",
              letterSpacing: "0.08em",
              textTransform: "uppercase",
            }}>
              {signup ? (
                <>
                  Already have an account?{" "}
                  <button type="button" onClick={() => setSignup(false)} className="rpc-login-switch" style={{ background: "none", border: "none", padding: 0, font: "inherit", color: "var(--rpc-red-text)", textDecoration: "underline", cursor: "pointer", textTransform: "uppercase", letterSpacing: "0.08em" }}>
                    Sign in instead →
                  </button>
                </>
              ) : (
                <>
                  New here?{" "}
                  <button type="button" onClick={() => setSignup(true)} className="rpc-login-switch" style={{ background: "none", border: "none", padding: 0, font: "inherit", color: "var(--rpc-red-text)", textDecoration: "underline", cursor: "pointer", textTransform: "uppercase", letterSpacing: "0.08em" }}>
                    Create a free account →
                  </button>{" "}
                  Instant, no invite needed.
                </>
              )}{" "}
              <Link href="/insights" style={{ color: "var(--rpc-text-muted)" }}>
                Or browse without an account →
              </Link>{" "}
              {/* 2026-11-27: the beginner's primer, for a visitor who doesn't yet have a Dapper username to add. */}
              <Link href="/help/new-to-collecting" style={{ color: "var(--rpc-text-muted)" }}>
                New to digital collectibles? Start here →
              </Link>
            </div>
          </form>
        )}

        <div style={{
          marginTop: 28, paddingTop: 18,
          borderTop: "1px solid var(--rpc-border)",
          fontFamily: "var(--font-mono)", fontSize: 9,
          color: "var(--rpc-text-muted)",
          letterSpacing: "0.15em", textTransform: "uppercase",
          lineHeight: 1.8,
        }}>
          No password {"·"} Magic-link only
          <br />
          {/* 2026-09-04: 10px text on a 44x10 box is not a tap target on a phone —
              the links get an inline-block hit area of their own. */}
          <Link href="/privacy" style={{ color: "var(--rpc-text-muted)", textDecoration: "none", fontSize: 11, display: "inline-block", padding: "10px 6px" }}>Privacy</Link>
          {"·"}
          <Link href="/terms" style={{ color: "var(--rpc-text-muted)", textDecoration: "none", fontSize: 11, display: "inline-block", padding: "10px 6px" }}>Terms</Link>
        </div>
      </div>

      <Link
        href="/insights"
        style={{
          marginTop: 22,
          display: "inline-block",
          maxWidth: 440,
          width: "100%",
          textAlign: "center",
          padding: "12px 18px",
          background: "rgba(224,58,47,0.08)",
          border: "1px solid var(--rpc-red-border)",
          borderRadius: "var(--radius-sm)",
          color: "var(--rpc-text-primary)",
          textDecoration: "none",
          fontFamily: "var(--font-mono)",
          fontSize: 11,
          letterSpacing: "0.06em",
          lineHeight: 1.5,
        }}
      >
        Explore the public Squeeze Board &amp; insights —{" "}
        <span style={{ color: "var(--rpc-red-text)", whiteSpace: "nowrap" }}>no account needed →</span>
      </Link>

      <div style={{
        marginTop: 24, fontFamily: "var(--font-mono)",
        fontSize: 10, color: "var(--rpc-text-muted)",
        letterSpacing: "0.15em",
      }}>
        {/* 2026-09-24: read from the registry — the typed list had dropped Candy MLB. */}
        {"⚡ " + publishedCollections().map((c) => c.label.toUpperCase()).join(" · ")}
      </div>
    </main>
  )
}
