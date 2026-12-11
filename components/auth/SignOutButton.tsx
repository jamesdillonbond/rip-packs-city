// components/auth/SignOutButton.tsx
//
// Header identity widget. When signed in, renders a compact pill with the
// user's email initials and a click-to-open dropdown containing the full
// email, a Profile link, and a Sign Out button. When signed out, renders a
// Sign In link to /login.
//
// This REPLACES the raw "Profile" link in the site header; Profile is now
// accessed through the dropdown.

"use client"

import { useEffect, useRef, useState } from "react"
import Link from "next/link"
import AccountCta from "@/components/auth/AccountCta"
import { signOut } from "@/lib/auth/supabase-client"
import { fetchProfileMe } from "@/lib/auth/profile-me-client"
import { track } from "@/lib/telemetry/track"

function initialsFromEmail(email: string): string {
  const local = email.split("@")[0] ?? email
  const parts = local.split(/[._-]/).filter(Boolean)
  if (parts.length >= 2) return (parts[0][0] + parts[1][0]).toUpperCase()
  return local.slice(0, 2).toUpperCase()
}

export default function SignOutButton() {
  const [email, setEmail] = useState<string | null>(null)
  const [loaded, setLoaded] = useState(false)
  const [open, setOpen] = useState(false)
  const rootRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    let cancelled = false
    fetchProfileMe()
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (cancelled) return
        setEmail(d?.user?.email ?? null)
        setLoaded(true)
      })
      .catch(() => { if (!cancelled) setLoaded(true) })
    return () => { cancelled = true }
  }, [])

  useEffect(() => {
    if (!open) return
    function onClick(e: MouseEvent) {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setOpen(false)
      }
    }
    document.addEventListener("mousedown", onClick)
    return () => document.removeEventListener("mousedown", onClick)
  }, [open])

  if (!loaded) {
    return <div style={{ width: 64, height: 28, borderRadius: 4, background: "rgba(255,255,255,0.04)" }} />
  }

  if (!email) {
    // 2026-11-06: carry ?next=<current path> so login returns the visitor to the
    // page they were reading. This was the ONE thing the collection banner's
    // AnonSignInPill (07-17) had that this button lacked; with it here, that
    // second "Sign in" (two on one mobile viewport) is retired. Auth pages never
    // name themselves as the return target.
    // 2026-11-07: CREATE FREE ACCOUNT + "Sign in" (components/auth/AccountCta.tsx),
    // the same pair the landing header shows; `next` is built there.
    return <AccountCta surface="site_header" />
  }

  const initials = initialsFromEmail(email)

  return (
    <div ref={rootRef} style={{ position: "relative" }}>
      <button
        onClick={() => setOpen((v) => !v)}
        title={email}
        aria-expanded={open}
        aria-controls="rpc-account-panel"
        style={{
          display: "flex",
          alignItems: "center",
          gap: 6,
          background: "rgba(224,58,47,0.15)",
          border: "1px solid rgba(224,58,47,0.4)",
          color: "var(--rpc-red-text)",
          padding: "4px 8px 4px 6px",
          borderRadius: 4,
          fontSize: 10,
          fontFamily: "var(--font-display)",
          fontWeight: 700,
          letterSpacing: "0.08em",
          textTransform: "uppercase",
          cursor: "pointer",
        }}
      >
        <span
          aria-hidden
          style={{
            width: 18,
            height: 18,
            borderRadius: "50%",
            background: "var(--rpc-red-fill)",
            color: "#fff",
            display: "inline-flex",
            alignItems: "center",
            justifyContent: "center",
            fontSize: 9,
            fontWeight: 800,
            letterSpacing: 0,
          }}
        >
          {initials}
        </span>
        <span>Me</span>
      </button>

      {open && (
        // 2026-11-07: a labelled group, not role="menu" — that role promises
        // arrow-key / Escape menu behaviour and menuitem children, neither of
        // which this panel has (axe aria-required-children would flag the
        // empty menu; it is signed-in-only, so no gate saw it).
        <div
          id="rpc-account-panel"
          role="group"
          aria-label="Account"
          data-account-panel
          style={{
            position: "absolute",
            top: "calc(100% + 6px)",
            right: 0,
            minWidth: 240,
            background: "#0D0D0D",
            border: "1px solid rgba(224,58,47,0.4)",
            borderRadius: 6,
            boxShadow: "0 10px 30px rgba(0,0,0,0.6)",
            padding: 10,
            zIndex: 200,
          }}
        >
          <div style={{
            fontFamily: "var(--font-mono)",
            fontSize: 10,
            color: "rgba(255,255,255,0.5)",
            letterSpacing: "0.12em",
            textTransform: "uppercase",
            marginBottom: 4,
          }}>
            Signed in as
          </div>
          <div
            style={{
              fontFamily: "var(--font-mono)",
              fontSize: 12,
              color: "#F1F1F1",
              wordBreak: "break-all",
              marginBottom: 10,
              lineHeight: 1.4,
            }}
          >
            {email}
          </div>
          <Link
            href="/dashboard"
            onClick={() => setOpen(false)}
            style={{
              display: "block",
              fontFamily: "var(--font-display)",
              fontWeight: 700,
              fontSize: 12,
              letterSpacing: "0.1em",
              textTransform: "uppercase",
              color: "#F1F1F1",
              textDecoration: "none",
              padding: "8px 10px",
              border: "1px solid rgba(255,255,255,0.08)",
              borderRadius: 4,
              marginBottom: 6,
              textAlign: "center",
            }}
          >
            Profile
          </Link>
          {/* 2026-12-10: Sign Out is the quiet control here, not the red one. Red fill
              is this site's "do this" colour, and this panel's only other item is a
              link to the page a new member is usually already on, so the one button
              that looked like the next step was the one that ends the session. On
              12-07 a member 17 seconds into a first sign-in (first visit, from
              Google) was signed out from here, then failed two code entries and has
              not been back: the only account of 49 signed in over 35 days with no
              session left. One case, so the event below is what says whether it
              recurs. It is sent before signOut() because that call navigates away. */}
          <button
            onClick={() => {
              track("sign-out-click", { path: typeof window !== "undefined" ? window.location.pathname : "" })
              signOut()
            }}
            style={{
              display: "block",
              width: "100%",
              fontFamily: "var(--font-display)",
              fontWeight: 700,
              fontSize: 12,
              letterSpacing: "0.1em",
              textTransform: "uppercase",
              color: "rgba(255,255,255,0.72)",
              background: "transparent",
              border: "1px solid rgba(255,255,255,0.16)",
              padding: "8px 10px",
              borderRadius: 4,
              cursor: "pointer",
            }}
          >
            Sign Out
          </button>
        </div>
      )}
    </div>
  )
}
