// app/api/auth/verify-code/route.ts
//
// Sign in with the code from the sign-in email (2026-12-06).
//
// WHY. The emailed link is the only other way in, and it opens wherever the
// mail app opens links. Measured 11-06 → 12-05: 10 of 26 new members first
// appeared signed in on a browser with no earlier activity (a mail app's
// built-in browser, or another device) — not the one they asked from — so the
// page and wallet they had been looking at were left behind, and those members
// returned on fewer days. A code typed into the tab that asked signs THAT tab
// in. It is also immune to a mail scanner opening the one-time link first.
//
// The code is Supabase's own email OTP (`{{ .Token }}` in the two sign-in
// templates): the same secret the link's token_hash is derived from, so using
// either one spends both. Nothing is stored here.
//
// ⛔ CAPPED AND FAIL-CLOSED. An 8-digit code is guessable in principle; an
// address gets 6 tries per 15 minutes and an IP 20 per hour (durable,
// cross-instance), and a counter that cannot be read refuses.

import { NextRequest, NextResponse } from "next/server"
import { createServerClient } from "@supabase/ssr"
import { anonIpKey, bumpAnonRates } from "@/lib/abuse/anon-rate"
import { recordLandedSession } from "@/lib/auth/landed-session"
import { DEFAULT_POST_AUTH_PATH, POST_AUTH_COOKIE, safeRedirectPath } from "@/lib/auth/safe-redirect"

export const dynamic = "force-dynamic"

const UNAVAILABLE = "Sign-in service is temporarily unavailable. Please try again in a moment."
const WRONG_CODE = "That code didn't work. Check the newest email from us and try again, or tap the link in it."

/** Digits only: people paste "123 456" and "123-456". Supabase's code length is configurable (6–10); this project sends 8 (read from a real sign-in email 2026-12-06). */
export function normalizeSignInCode(raw: unknown): string | null {
  if (typeof raw !== "string") return null
  const digits = raw.replace(/[\s-]/g, "")
  return /^\d{6,10}$/.test(digits) ? digits : null
}

export async function POST(req: NextRequest) {
  let body: unknown
  try {
    body = await req.json()
  } catch {
    return NextResponse.json({ ok: false, error: "Invalid JSON body" }, { status: 400 })
  }
  const data = (body ?? {}) as { email?: unknown; code?: unknown; redirect?: unknown }
  const email = typeof data.email === "string" ? data.email.trim().toLowerCase() : ""
  const code = normalizeSignInCode(data.code)
  if (!email || !email.includes("@")) {
    return NextResponse.json({ ok: false, error: "A valid email is required." }, { status: 400 })
  }
  if (!code) {
    return NextResponse.json({ ok: false, error: "Enter the code from the email: digits only." }, { status: 400 })
  }

  const ip = anonIpKey(req.headers)
  const verdict = await bumpAnonRates([
    { bucket: "sign_in_code:email", key: email, limit: 6, windowSecs: 900 },
    ...(ip ? [{ bucket: "sign_in_code:ip", key: ip, limit: 20, windowSecs: 3600 }] : []),
  ])
  if (!verdict.allowed) {
    return NextResponse.json(
      {
        ok: false,
        error: verdict.failed ? UNAVAILABLE : "Too many tries. Wait a few minutes, then ask for a new sign-in email.",
      },
      { status: verdict.failed ? 503 : 429 },
    )
  }

  // The session cookies Supabase asks for are collected, then written onto
  // whichever response is returned — only a verified code reaches that point.
  const sessionCookies: Array<{ name: string; value: string; options?: Record<string, unknown> }> = []
  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() {
          return req.cookies.getAll().map((c) => ({ name: c.name, value: c.value }))
        },
        setAll(list) {
          for (const c of list) sessionCookies.push(c)
        },
      },
    },
  )

  let result: { data: { user?: { id?: string; email?: string | null } | null } | null; error: { message?: string; status?: number } | null }
  try {
    // `email` covers both a first sign-in (signup confirmation) and a returning one.
    result = await supabase.auth.verifyOtp({ email, token: code, type: "email" })
  } catch (err) {
    console.error("[auth/verify-code] verifyOtp threw:", err instanceof Error ? err.message : String(err))
    return NextResponse.json({ ok: false, error: UNAVAILABLE }, { status: 503 })
  }
  if (result.error || !result.data?.user?.id) {
    // Supabase's own wording ("Token has expired or is invalid") stays in the log.
    const status = result.error?.status ?? 400
    console.warn("[auth/verify-code] verifyOtp refused:", status, result.error?.message ?? "no user")
    if (status >= 500) return NextResponse.json({ ok: false, error: UNAVAILABLE }, { status: 503 })
    return NextResponse.json({ ok: false, error: WRONG_CODE }, { status: 400 })
  }

  const user = { id: result.data.user.id, email: result.data.user.email ?? email }
  await recordLandedSession(user, "auth/verify-code")

  // Where next: what the form asked for, else what this browser asked for when
  // it requested the email, else the dashboard. Always a same-origin PATH.
  const target =
    safeRedirectPath(typeof data.redirect === "string" ? data.redirect : null) ??
    safeRedirectPath(req.cookies.get(POST_AUTH_COOKIE)?.value) ??
    DEFAULT_POST_AUTH_PATH

  const res = NextResponse.json({ ok: true, redirect: target })
  for (const c of sessionCookies) res.cookies.set({ name: c.name, value: c.value, ...(c.options ?? {}) })
  if (req.cookies.get(POST_AUTH_COOKIE)) res.cookies.set({ name: POST_AUTH_COOKIE, value: "", path: "/", maxAge: 0 })
  return res
}
