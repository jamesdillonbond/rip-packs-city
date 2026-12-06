// app/api/auth/callback/route.ts
//
// Magic-link callback. Supports both the legacy PKCE/code flow (?code=...) and
// the newer email-OTP flow (?token_hash=...&type=magiclink). On success we
// exchange/verify into a session (cookies set on the response) and redirect to
// the ?redirect= target if it's a same-site path, else "/".

import { NextRequest, NextResponse } from "next/server"
import { createServerClient } from "@supabase/ssr"
import type { EmailOtpType } from "@supabase/supabase-js"
import { POST_AUTH_COOKIE, safeRedirectFromCallback, safeRedirectPath } from "@/lib/auth/safe-redirect"
import { recordLandedSession } from "@/lib/auth/landed-session"

const VALID_OTP_TYPES: ReadonlySet<EmailOtpType> = new Set([
  "signup",
  "invite",
  "magiclink",
  "recovery",
  "email_change",
  "email",
])

export async function GET(req: NextRequest) {
  const url = new URL(req.url)
  const code = url.searchParams.get("code")
  const tokenHash = url.searchParams.get("token_hash")
  const typeParam = url.searchParams.get("type")
  const errorDescription = url.searchParams.get("error_description")
  const redirectParam = url.searchParams.get("redirect")

  // ⛔ 2026-10-11 — was `redirectParam.startsWith("/")`, the exact test
  // lib/auth/safe-redirect.ts exists to replace: `//evil.example` starts with
  // "/" and `new URL("//evil.example", req.url)` resolves to
  // https://evil.example/ — an open redirect fired AFTER a successful sign-in,
  // on the one link the user has every reason to trust. Latent today only
  // because request-magic-link sanitises `next` before building the link; a
  // second producer (a dashboard email template, a future OAuth provider)
  // would have re-opened it. The fallback stays "/" (this route's historical
  // default), not DEFAULT_POST_AUTH_PATH, so nothing but the rejection changes.
  //
  // 2026-12-06 — WHERE THE RETURN PATH COMES FROM. The emailed link is built by
  // the Supabase template, which until today carried no `redirect` at all, so
  // this line always took the "/" fallback and every sign-in landed on the
  // dashboard (12 of 12 that started elsewhere since 11-07). Two sources now,
  // both sanitised to a same-origin PATH:
  //   1. `?redirect=` — a plain path, or the template's `{{ .RedirectTo }}`
  //      (our own absolute /auth/confirm?redirect=<path>), unwrapped.
  //   2. the `rpc_post_auth` cookie request-magic-link set in THIS browser —
  //      what still works if a template is ever reset in the dashboard.
  const cookieNext = safeRedirectPath(req.cookies.get(POST_AUTH_COOKIE)?.value)
  const safeRedirect =
    safeRedirectFromCallback(redirectParam, [url.origin, process.env.NEXT_PUBLIC_SITE_URL]) ?? cookieNext ?? "/"

  // Supabase-side failure surfaced in the redirect URL (expired link, denied, etc).
  if (!code && !tokenHash && errorDescription) {
    const target = new URL("/login", req.url)
    target.searchParams.set("error", "auth_failed")
    target.searchParams.set("description", errorDescription)
    return NextResponse.redirect(target)
  }

  // Nothing actionable on the URL — log a redacted param map so the next
  // failure leaves a trail in Vercel logs, then send the user back to /login.
  if (!code && !(tokenHash && typeParam)) {
    const SENSITIVE_KEY = /token|code|hash|secret|key/i
    const redactedParams: Record<string, string> = {}
    url.searchParams.forEach((value, key) => {
      redactedParams[key] = SENSITIVE_KEY.test(key) ? "<redacted>" : value
    })
    console.warn("[auth/callback] missing_code — searchParams:", redactedParams)
    return NextResponse.redirect(new URL("/login?error=missing_code", req.url))
  }

  const response = NextResponse.redirect(new URL(safeRedirect, req.url))
  // Spent either way: a later sign-in must not inherit this one's destination.
  if (req.cookies.get(POST_AUTH_COOKIE)) {
    response.cookies.set({ name: POST_AUTH_COOKIE, value: "", path: "/", maxAge: 0 })
  }

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() {
          return req.cookies.getAll().map((c) => ({ name: c.name, value: c.value }))
        },
        setAll(list) {
          list.forEach(({ name, value, options }) => {
            response.cookies.set({ name, value, ...options })
          })
        },
      },
    }
  )

  if (code) {
    const { data, error } = await supabase.auth.exchangeCodeForSession(code)
    if (error) {
      const target = new URL("/login", req.url)
      target.searchParams.set("error", "auth_failed")
      target.searchParams.set("description", error.message)
      return NextResponse.redirect(target)
    }
    if (data?.user?.id) {
      await recordLandedSession(data.user, "auth/callback")
    }
    return response
  }

  // token_hash + type path
  const otpType = typeParam as EmailOtpType
  if (!VALID_OTP_TYPES.has(otpType)) {
    const target = new URL("/login", req.url)
    target.searchParams.set("error", "auth_failed")
    target.searchParams.set("description", `Unsupported OTP type: ${typeParam}`)
    return NextResponse.redirect(target)
  }

  const { data, error } = await supabase.auth.verifyOtp({
    token_hash: tokenHash!,
    type: otpType,
  })
  if (error) {
    const target = new URL("/login", req.url)
    target.searchParams.set("error", "auth_failed")
    target.searchParams.set("description", error.message)
    return NextResponse.redirect(target)
  }

  if (data?.user?.id) {
    await recordLandedSession(data.user, "auth/callback")
  }

  return response
}
