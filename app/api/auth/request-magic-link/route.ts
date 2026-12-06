// app/api/auth/request-magic-link/route.ts
//
// Signup / sign-in gate for magic-link auth. The browser POSTs { email, redirect }
// here instead of calling supabase.auth.signInWithOtp directly. We:
//
//   1. Run the email through `check_email_allowed` (service-role only RPC).
//      That gate is ALLOW-BY-DEFAULT as of 2026-07-20 (self-serve signup): it
//      returns false ONLY for explicitly revoked / deny-listed emails.
//   2. If blocked → 403 { ok: false, reason: "not_on_allow_list" } so the login
//      page can show the "access unavailable" branch (a genuine block now, not a
//      waitlist — a brand-new email always passes).
//   3. If allowed → call signInWithOtp on the server with an absolute
//      emailRedirectTo pointing at /auth/confirm (with the optional redirect
//      query param appended). The Supabase project is configured for the
//      implicit flow, so the magic link returns to /auth/confirm with tokens
//      in the URL fragment hash; a browser-only page consumes them and writes
//      the session cookies. Server routes cannot read URL fragments, which is
//      why the legacy /api/auth/callback target stopped working for this flow.
//
// check_email_allowed is restricted to service-role and must NEVER be called
// from client code.

import { NextRequest, NextResponse } from "next/server"
import { POST_AUTH_COOKIE, POST_AUTH_COOKIE_MAX_AGE_S, safeRedirectPath } from "@/lib/auth/safe-redirect"
import { createClient } from "@supabase/supabase-js"
import { supabaseAdmin } from "@/lib/supabase"
import { anonIpKey, bumpAnonRates } from "@/lib/abuse/anon-rate"

function buildCallbackUrl(req: NextRequest, redirect?: string | null): string {
  const envOrigin = process.env.NEXT_PUBLIC_SITE_URL?.replace(/\/$/, "") ?? ""
  const reqOrigin = new URL(req.url).origin
  const origin = envOrigin || reqOrigin
  // ⚠ `startsWith("/")` was NOT a same-origin test: `//evil.example/x` passes
  // it and resolves to an absolute URL, so the emailed link itself carried the
  // open redirect. Sanitised with the shared helper on both sides — the value
  // written here and the value read in /auth/confirm.
  const safeRedirect = safeRedirectPath(redirect)
  return (
    `${origin}/auth/confirm` +
    (safeRedirect ? `?redirect=${encodeURIComponent(safeRedirect)}` : "")
  )
}

export async function POST(req: NextRequest) {
  let body: unknown
  try {
    body = await req.json()
  } catch {
    return NextResponse.json({ ok: false, error: "Invalid JSON body" }, { status: 400 })
  }

  const data = (body ?? {}) as { email?: unknown; redirect?: unknown }
  const email = typeof data.email === "string" ? data.email.trim().toLowerCase() : ""
  const redirect = typeof data.redirect === "string" ? data.redirect : null

  if (!email || !email.includes("@")) {
    return NextResponse.json({ ok: false, error: "A valid email is required." }, { status: 400 })
  }

  // Allow-list gate. Service-role RPC — never expose to client.
  const { data: allowedRaw, error: gateError } = await supabaseAdmin.rpc("check_email_allowed", {
    p_email: email,
  })
  if (gateError) {
    console.error("[request-magic-link] check_email_allowed error", gateError)
    return NextResponse.json(
      { ok: false, error: "Sign-in service is temporarily unavailable. Please try again in a moment." },
      { status: 503 }
    )
  }
  if (allowedRaw !== true) {
    return NextResponse.json(
      { ok: false, reason: "not_on_allow_list" },
      { status: 403 }
    )
  }

  // ⛔ DURABLE CAPS (2026-10-10). The allow-list is allow-by-default, so this
  // anonymous route sent a Supabase auth mail (and created an auth.users row) for
  // ANY address, capped only by proxy.ts's per-instance limiter — mail to
  // arbitrary people, and a way to exhaust the project's auth-email quota and
  // block real logins. Per IP 10/h, per address 5/h; FAIL CLOSED, like the
  // allow-list check above.
  {
    const ip = anonIpKey(req.headers)
    const verdict = await bumpAnonRates([
      ...(ip ? [{ bucket: "magic_link:ip", key: ip, limit: 10, windowSecs: 3600 }] : []),
      { bucket: "magic_link:email", key: email, limit: 5, windowSecs: 3600 },
    ])
    if (!verdict.allowed) {
      return NextResponse.json(
        {
          ok: false,
          error: verdict.failed
            ? "Sign-in service is temporarily unavailable. Please try again in a moment."
            : "Too many sign-in links requested. Please wait a few minutes and check your inbox.",
        },
        { status: verdict.failed ? 503 : 429 },
      )
    }
  }

  // Allow-listed — send the magic link from a server-side anon client.
  // We use the anon (publishable) client here, not service-role, so Supabase
  // applies its normal email-OTP flow.
  const supabaseAuth = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    { auth: { autoRefreshToken: false, persistSession: false } }
  )

  const emailRedirectTo = buildCallbackUrl(req, redirect)

  // Sanity: emailRedirectTo MUST be absolute. If it isn't, Supabase silently
  // falls back to the project Site URL and our callback never runs.
  if (!/^https?:\/\//i.test(emailRedirectTo)) {
    console.error("[request-magic-link] non-absolute emailRedirectTo computed", { emailRedirectTo })
    return NextResponse.json(
      { ok: false, error: "Sign-in service is misconfigured. Please contact support." },
      { status: 500 }
    )
  }

  const { error: otpError } = await supabaseAuth.auth.signInWithOtp({
    email,
    options: {
      emailRedirectTo,
      shouldCreateUser: true,
    },
  })

  if (otpError) {
    console.error("[request-magic-link] signInWithOtp error", otpError)
    const status = (otpError as { status?: number }).status ?? 500
    // 2026-10-24: Supabase's own English ("For security purposes, you can only
    // request this after 51 seconds", SMTP errors) reached the login form as-is.
    // Say what the reader can DO; the raw message stays in the log line above.
    const raw = String(otpError.message ?? "")
    const msg =
      status === 429 || /rate|after \d+ seconds|too many/i.test(raw)
        ? "We just sent you a link. Please wait a minute before asking for another — and check your spam folder."
        : /invalid.*email|email.*invalid/i.test(raw)
          ? "That email address doesn't look right. Check it and try again."
          : "We couldn't send the sign-in email just now. Please try again in a moment."
    return NextResponse.json({ ok: false, error: msg }, { status })
  }

  // 2026-12-06: remember the return path in THIS browser for the link's lifetime.
  // The emailed link reaches /api/auth/callback, which reads `?redirect=` first
  // and this cookie second (httpOnly; SameSite=Lax is sent on the top-level GET
  // an email link makes). A request with no return path clears an older one.
  const res = NextResponse.json({ ok: true })
  const next = safeRedirectPath(redirect)
  res.cookies.set({
    name: POST_AUTH_COOKIE,
    value: next ?? "",
    path: "/",
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    maxAge: next ? POST_AUTH_COOKIE_MAX_AGE_S : 0,
  })
  return res
}
