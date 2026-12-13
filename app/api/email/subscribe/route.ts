// app/api/email/subscribe/route.ts
//
// Upsert email_subscribers preferences for the current user and send a
// confirmation email. Auth: Supabase cookie (server-side). The email is
// pinned to the signed-in user's account email — clients can't pass an
// arbitrary `email` field. verification_token defaults to a 32-byte hex
// on insert; we surface it back through a confirmation link.

import { emailBrandHeader, emailButton } from "@/lib/emails/brand"
import { NextRequest, NextResponse } from "next/server"
import { apiErrorResponse } from "@/lib/api-error";
import { supabaseAdmin } from "@/lib/supabase"
import { getCurrentUser } from "@/lib/auth/supabase-server"
import { REPLY_TO } from "@/lib/emails/sender-identity";
import { ilikeLiteral } from "@/lib/db/ilike-literal";

export const dynamic = "force-dynamic"

const FROM_ADDRESS = "Rip Packs City <noreply@rippackscity.com>"
const SITE_URL = process.env.NEXT_PUBLIC_SITE_URL ?? "https://www.rippackscity.com"

interface PrefsBody {
  digest_weekly?: boolean
  challenge_emails?: boolean
  onboarding_emails?: boolean
  deal_alerts?: boolean
  badge_alerts?: boolean
  portfolio_alerts?: boolean
  collection_ids?: string[]
  deal_min_discount?: number
  deal_max_price?: number | null
  deal_tiers?: string[]
  wallet_address?: string | null
}

function buildConfirmationEmail(email: string, token: string): { html: string; text: string } {
  const link = `${SITE_URL}/api/email/confirm?token=${encodeURIComponent(token)}`
  const text = [
    "Confirm your Rip Packs City email subscription.",
    "",
    `Click to confirm: ${link}`,
    "",
    "If you didn't request this, ignore this email.",
  ].join("\n")
  const html = `
    <div style="background:#0a0a0a;color:#fafafa;font-family:system-ui,sans-serif;padding:32px;">
      <div style="max-width:520px;margin:0 auto;background:#18181b;border:1px solid #27272a;border-radius:12px;padding:32px;">
        ${emailBrandHeader()}
        <h1 style="color:#fafafa;font-size:24px;margin:0 0 16px;">Confirm your subscription</h1>
        <p style="color:#fafafa;font-size:16px;line-height:1.55;margin:0 0 24px;">
          Click the button below to verify <strong>${email}</strong> and start receiving Rip Packs City alerts based on your preferences.
        </p>
        <div style="margin:0 0 16px;">
          ${emailButton({ href: link, labelHtml: "Confirm subscription", color: "#0a0a0a", padX: 24, fontSize: 15 })}
        </div>
        <p style="color:rgba(255,255,255,0.5);font-size:13px;line-height:1.5;margin:24px 0 0;">
          If you didn't request this, you can ignore this email.
        </p>
      </div>
    </div>
  `.trim()
  return { html, text }
}

export async function POST(req: NextRequest) {
  const user = await getCurrentUser()
  if (!user || !user.email) {
    return NextResponse.json({ error: "Authentication required" }, { status: 401 })
  }

  let body: PrefsBody
  try {
    body = (await req.json()) as PrefsBody
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 })
  }

  const email = user.email.toLowerCase()

  // ⛔ MERGE, never REPLACE (2026-10-10). This used to upsert a FULL row, so
  // every field the caller left out was reset to its default — the settings
  // page never sends wallet_address, so each save wiped the digest wallet that
  // /api/send-digest reads, and a save after a failed settings load wrote the
  // form's defaults over every real preference. An EXISTING row now gets only
  // the fields present in the body; a NEW row gets the defaults.
  const provided: Record<string, unknown> = {}
  if (typeof body.digest_weekly === "boolean") provided.digest_weekly = body.digest_weekly
  if (typeof body.challenge_emails === "boolean") provided.challenge_emails = body.challenge_emails
  if (typeof body.onboarding_emails === "boolean") provided.onboarding_emails = body.onboarding_emails
  if (typeof body.deal_alerts === "boolean") provided.deal_alerts = body.deal_alerts
  if (typeof body.badge_alerts === "boolean") provided.badge_alerts = body.badge_alerts
  if (typeof body.portfolio_alerts === "boolean") provided.portfolio_alerts = body.portfolio_alerts
  if ("wallet_address" in body) provided.wallet_address = body.wallet_address ?? null
  if (typeof body.deal_min_discount === "number") provided.deal_min_discount = body.deal_min_discount
  if ("deal_max_price" in body) provided.deal_max_price = typeof body.deal_max_price === "number" ? body.deal_max_price : null
  if ("deal_tiers" in body) provided.deal_tiers = Array.isArray(body.deal_tiers) ? body.deal_tiers : null
  if ("collection_ids" in body) provided.collection_ids = Array.isArray(body.collection_ids) ? body.collection_ids : null
  // Saving preferences while signed in is the owner's explicit opt-in.
  provided.unsubscribed_at = null

  const defaults: Record<string, unknown> = {
    email,
    digest_weekly: true,
    challenge_emails: true,
    onboarding_emails: true,
    deal_alerts: false,
    badge_alerts: false,
    portfolio_alerts: false,
    wallet_address: null,
    deal_min_discount: 20,
    deal_max_price: null,
    deal_tiers: null,
    collection_ids: null,
  }

  const SELECT = "id, email, verified, verification_token"
  const updateExisting = () =>
    (supabaseAdmin as any).from("email_subscribers").update(provided).eq("email", email).select(SELECT).maybeSingle()

  let { data: upserted, error } = await updateExisting()
  if (!error && !upserted) {
    const ins = await (supabaseAdmin as any)
      .from("email_subscribers")
      .insert({ ...defaults, ...provided })
      .select(SELECT)
      .maybeSingle()
    if (ins.error?.code === "23505") {
      // A concurrent save created the row first: merge into it instead.
      ;({ data: upserted, error } = await updateExisting())
    } else {
      upserted = ins.data
      error = ins.error
    }
  }

  if (error) {
    return apiErrorResponse(error, "api/email/subscribe");
  }
  if (!upserted) {
    return NextResponse.json({ error: "upsert returned no row" }, { status: 500 })
  }

  let emailSent = false
  let emailError: string | null = null
  if (!upserted.verified) {
    const apiKey = process.env.RESEND_API_KEY
    if (!apiKey) {
      emailError = "RESEND_API_KEY not set"
    } else {
      const { html, text } = buildConfirmationEmail(email, upserted.verification_token)
      try {
        const res = await fetch("https://api.resend.com/emails", {
          method: "POST",
          headers: {
            Authorization: `Bearer ${apiKey}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            from: FROM_ADDRESS,
            reply_to: REPLY_TO,
            to: [email],
            subject: "Confirm your Rip Packs City email subscription",
            html,
            text,
          }),
        })
        if (res.ok) {
          emailSent = true
        } else {
          emailError = `Resend HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`
        }
      } catch (err) {
        emailError = err instanceof Error ? err.message : String(err)
      }
    }
  }

  return NextResponse.json({
    ok: true,
    id: upserted.id,
    email: upserted.email,
    verified: !!upserted.verified,
    confirmation_email_sent: emailSent,
    confirmation_email_error: emailError,
  })
}

export async function GET() {
  const user = await getCurrentUser()
  if (!user || !user.email) {
    return NextResponse.json({ error: "Authentication required" }, { status: 401 })
  }
  const { data, error } = await (supabaseAdmin as any)
    .from("email_subscribers")
    .select("id, email, verified, wallet_address, digest_weekly, challenge_emails, onboarding_emails, deal_alerts, badge_alerts, portfolio_alerts, collection_ids, deal_min_discount, deal_max_price, deal_tiers, unsubscribed_at")
    .ilike("email", ilikeLiteral(user.email.toLowerCase()))
    .maybeSingle()
  if (error) {
    return apiErrorResponse(error, "api/email/subscribe");
  }
  return NextResponse.json({ ok: true, subscriber: data ?? null })
}
