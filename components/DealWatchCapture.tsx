// components/DealWatchCapture.tsx
//
// Anon email-capture at the value moment: shown on the public /share/<wallet>
// analyzer result once a wallet's FMV has rendered. Converts an anonymous
// searcher into a lead (and a reason to come back) WITHOUT requiring an
// account. POSTs to the existing unauthenticated /api/subscribe route with
// dealAlerts + the wallet, which upserts email_subscribers and sends a Resend
// double-opt-in confirmation. Fires the email_capture_submitted funnel event so
// the signup funnel is measurable.

"use client"

import { useEffect, useRef, useState } from "react"
import { trackFunnelEvent } from "@/lib/track-funnel"
import { track } from "@/lib/telemetry/track"

// Seen → engaged → submitted (2026-10-03). Until now only the submit was
// logged, so a paste-then-leave visit (0xba14…, 10-02) could not say whether
// the capture was ever on screen. `deal-watch-shown` fires once when half the
// box is in view; `deal-watch-focus` once on the first focus of the field.
// Both ride usage_events with the visit's sid/vid (lib/telemetry/track.ts).

type Status = "idle" | "sending" | "sent" | "error"

// `surface` attributes the capture to the page it sat on (2026-11-02: also mounted on
// /insights/tc-report, the other wallet-paste destination). Defaults to "share" so the
// share page's events keep their historical label.
export default function DealWatchCapture({ wallet, surface = "share" }: { wallet: string; surface?: string }) {
  const [email, setEmail] = useState("")
  const [status, setStatus] = useState<Status>("idle")
  const [error, setError] = useState("")
  const boxRef = useRef<HTMLElement | null>(null)
  const focusedRef = useRef(false)

  useEffect(() => {
    // The <section> carrying the ref renders unconditionally, so it is set here.
    const el = boxRef.current as HTMLElement
    if (typeof IntersectionObserver === "undefined") return
    let fired = false
    const io = new IntersectionObserver(
      (entries) => {
        if (fired) return
        if (entries.some((e) => e.isIntersecting)) {
          fired = true
          track("deal-watch-shown", { surface })
          io.disconnect()
        }
      },
      { threshold: 0.5 }
    )
    io.observe(el)
    return () => io.disconnect()
  }, [surface])

  function handleFocus() {
    if (focusedRef.current) return
    focusedRef.current = true
    track("deal-watch-focus", { surface })
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    const trimmed = email.trim().toLowerCase()
    if (!trimmed || !trimmed.includes("@")) {
      setError("Enter a valid email.")
      setStatus("error")
      return
    }
    setStatus("sending")
    setError("")
    try {
      const res = await fetch("/api/subscribe", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: trimmed,
          walletAddress: wallet,
          dealAlerts: true,
          digestWeekly: true,
        }),
      })
      const data = await res.json().catch(() => ({}))
      if (res.ok && data?.success !== false) {
        // Funnel: an anon searcher left an email at the value moment.
        trackFunnelEvent({
          eventType: "email_capture_submitted",
          walletAddress: wallet,
          surface,
        })
        setStatus("sent")
        return
      }
      setError(typeof data?.error === "string" ? data.error : "Something went wrong — try again.")
      setStatus("error")
    } catch {
      setError("Network error — try again.")
      setStatus("error")
    }
  }

  return (
    <section className="rpc-dw-capture" ref={boxRef}>
      <style>{CSS}</style>
      {status === "sent" ? (
        <div className="rpc-dw-done">
          <div className="rpc-dw-done-title">Check your inbox ✉️</div>
          <div className="rpc-dw-done-sub">
            We sent a confirmation link to <strong>{email.trim().toLowerCase()}</strong>. Click it
            and the weekly digest starts Monday. We&apos;ll also let you know when email deal alerts launch.
          </div>
        </div>
      ) : (
        <>
          <div className="rpc-dw-copy">
            {/* #214 (2026-10-26, decided under Trevor's "do what you think makes sense"): this
                box used to promise "we'll watch this collection and ping you on underpriced
                moments", and nothing sends that email: email_subscribers.deal_alerts has no
                sender, and both digests are off until Trevor's go. It is a WAITLIST until a
                sender ships — the copy says what happens, and no more. 2026-11-02 (Stage B): the
                submit sets digestWeekly, and the digest is now LIVE, so the copy says these
                signups get it — never mail someone a product the box did not name. */}
            {/* 2026-12-06 (onboarding audit, finding 4): the same facts, live one first. The
                card led with "Deal alerts · coming soon" — the thing that does NOT exist — and
                mentioned the digest, which does, in a subordinate clause: 126 shows since
                10-25, one tap into the field. The #214 contract is unchanged: no claim that
                anything is watched or pinged today. */}
            <div className="rpc-dw-eyebrow">Weekly digest · free, no account</div>
            <div className="rpc-dw-title">The best listings below fair value, every Monday</div>
            <div className="rpc-dw-lede">
              Leave your email and the weekly digest starts Monday. Email alerts for single
              underpriced listings aren&apos;t live yet; we&apos;ll let you know when they are.
              Unsubscribe any time.
            </div>
          </div>
          <form className="rpc-dw-form" onSubmit={handleSubmit}>
            <input
              type="email"
              inputMode="email"
              autoComplete="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              onFocus={handleFocus}
              placeholder="you@example.com"
              disabled={status === "sending"}
              className="rpc-dw-input"
              aria-label="Email address"
            />
            <button type="submit" disabled={status === "sending"} className="rpc-dw-btn">
              {status === "sending" ? "Sending…" : "Send me the digest →"}
            </button>
            {status === "error" && error ? <div className="rpc-dw-err">{error}</div> : null}
          </form>
        </>
      )}
    </section>
  )
}

const CSS = `
.rpc-dw-capture {
  margin: 20px auto 0;
  max-width: 720px;
  width: 100%;
  border: 1px solid var(--rpc-red-border);
  background: rgba(224,58,47,0.06);
  border-radius: 12px;
  padding: 20px;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
}
.rpc-dw-copy { max-width: 380px; }
.rpc-dw-eyebrow {
  font-family: var(--font-mono);
  font-size: 10px;
  letter-spacing: 0.2em;
  text-transform: uppercase;
  color: var(--rpc-red-text);
  margin-bottom: 6px;
}
.rpc-dw-title {
  font-family: var(--font-display);
  font-weight: 800;
  font-size: 17px;
  line-height: 1.15;
  color: var(--rpc-text-primary);
  margin-bottom: 6px;
}
.rpc-dw-lede {
  font-family: var(--font-mono);
  font-size: 11px;
  line-height: 1.5;
  color: var(--rpc-text-secondary);
}
.rpc-dw-form {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  align-items: center;
  min-width: 260px;
  flex: 1;
}
.rpc-dw-input {
  flex: 1;
  min-width: 180px;
  background: rgba(255,255,255,0.04);
  border: 1px solid var(--rpc-red-border);
  color: var(--rpc-text-primary);
  font-family: var(--font-mono);
  font-size: 13px;
  padding: 11px 11px;
  border-radius: var(--radius-sm);
  outline: none;
}
.rpc-dw-input::placeholder { color: var(--rpc-text-muted); }
.rpc-dw-btn {
  background: var(--rpc-red-fill);
  border: none;
  color: #fff;
  font-family: var(--font-display);
  font-weight: 800;
  font-size: 12px;
  letter-spacing: 0.1em;
  text-transform: uppercase;
  padding: 11px 18px;
  border-radius: var(--radius-sm);
  cursor: pointer;
  white-space: nowrap;
}
.rpc-dw-btn:disabled { opacity: 0.6; cursor: wait; }
.rpc-dw-err {
  flex-basis: 100%;
  font-family: var(--font-mono);
  font-size: 11px;
  color: var(--rpc-danger-text);
}
.rpc-dw-done-title {
  font-family: var(--font-display);
  font-weight: 800;
  font-size: 18px;
  color: var(--rpc-text-primary);
  margin-bottom: 6px;
}
.rpc-dw-done-sub {
  font-family: var(--font-mono);
  font-size: 12px;
  line-height: 1.6;
  color: var(--rpc-text-secondary);
}
@media (max-width: 620px) {
  .rpc-dw-form { width: 100%; }
}
`
