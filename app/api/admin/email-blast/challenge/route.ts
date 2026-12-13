// app/api/admin/email-blast/challenge/route.ts
//
// POST /api/admin/email-blast/challenge
// Authorization: Bearer <RPC_ADMIN_TOKEN>
// Body: { slug: string, mode: "dry_run" | "test" | "send", test_to?: string }
//
// The launch email for a trophy case challenge (2026-12-12, Trevor: "We also need to prep an email
// blast"). Nothing schedules this; an admin presses it.
//   dry_run — who WOULD get it and why the rest would not; sends nothing, writes nothing.
//   test    — one copy to `test_to` (no claim row, so the real send still reaches that address).
//   send    — everyone eligible, once each.
//
// Who is eligible: every account with a confirmed email, minus internal accounts
// (`internal_accounts`), minus anyone who already has an entry in this challenge, minus anyone who
// unsubscribed (ensureUnsubToken). Each recipient is CLAIMED in alert_deliveries
// ('challenge_launch', subject = slug) BEFORE the send, so a second press or a retry never mails
// anyone twice; a failed send releases its claim. Every guard fails closed: a read it cannot
// confirm skips the recipient and is counted, never a guess.
//
// Commercial mail: refuses to send without the postal address (sender-identity).

import { NextRequest, NextResponse } from "next/server"
import { bearerMatches } from "@/lib/auth/bearer-secret"
import { supabaseAdmin } from "@/lib/supabase"
import { claimEmailDelivery, ensureUnsubToken } from "@/lib/email/recipient-guards"
import { commercialSendBlockedReason, commercialSenderLine, REPLY_TO } from "@/lib/emails/sender-identity"
import { buildChallengeLaunchEmail, CHALLENGE_LAUNCH_CONTENT } from "@/lib/emails/challenge-launch-email"
import { challengeBoardToken } from "@/lib/trophy/challenge-copy"
import { ownLookup } from "@/lib/safe-lookup"
import { CHALLENGE_PROBE_ENTRIES } from "@/lib/trophy/challenge-probe"

export const maxDuration = 300
export const dynamic = "force-dynamic"

const FROM = "Rip Packs City <rpc-alerts@rippackscity.com>"
const ORIGIN = "https://www.rippackscity.com"
const ALERT_KIND = "challenge_launch"
const BUCKET = "launch"
const SEND_TIMEOUT_MS = 10_000
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

type Mode = "dry_run" | "test" | "send"

async function sendOne(to: string, subject: string, html: string, text: string, unsubscribeUrl: string): Promise<string | null> {
  const key = process.env.RESEND_API_KEY
  if (!key) throw new Error("RESEND_API_KEY missing")
  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      from: FROM,
      to,
      reply_to: REPLY_TO,
      subject,
      html,
      text,
      headers: { "List-Unsubscribe": `<${unsubscribeUrl}>`, "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" },
    }),
    signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
  })
  if (!res.ok) throw new Error(`resend ${res.status}: ${(await res.text()).slice(0, 200)}`)
  const j = (await res.json().catch(() => null)) as { id?: string } | null
  return j?.id ?? null
}

/** Every auth user with a confirmed email, or throws. A partial walk is refused. */
async function confirmedUsers(sb: any): Promise<{ id: string; email: string }[]> {
  const out: { id: string; email: string }[] = []
  for (let page = 1; page <= 20; page++) {
    const { data, error } = await sb.auth.admin.listUsers({ page, perPage: 1000 })
    if (error) throw new Error(`auth.admin.listUsers page ${page}: ${error.message}`)
    const users = (data?.users ?? []) as Array<Record<string, any>>
    for (const u of users) {
      const email = typeof u.email === "string" ? u.email.trim().toLowerCase() : ""
      if (email && u.email_confirmed_at && EMAIL_RE.test(email)) out.push({ id: String(u.id), email })
    }
    if (users.length < 1000) return out
  }
  throw new Error("auth.admin.listUsers: more than 20 pages")
}

export async function POST(req: NextRequest) {
  if (!bearerMatches(req.headers.get("authorization"), "RPC_ADMIN_TOKEN")) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 })
  }
  const body = (await req.json().catch(() => null)) as { slug?: unknown; mode?: unknown; test_to?: unknown } | null
  const slug = typeof body?.slug === "string" ? body.slug : ""
  const mode = (["dry_run", "test", "send"] as const).find((m) => m === body?.mode) as Mode | undefined
  const content = ownLookup(CHALLENGE_LAUNCH_CONTENT, slug)
  if (!content) return NextResponse.json({ error: "unknown_slug" }, { status: 400 })
  if (!mode) return NextResponse.json({ error: "mode must be dry_run, test or send" }, { status: 400 })

  const blocked = mode === "dry_run" ? null : commercialSendBlockedReason(true)
  if (blocked) return NextResponse.json({ error: `send blocked: ${blocked}` }, { status: 409 })

  const sb = supabaseAdmin as any

  // The hero image is the challenge's own link-preview card, at its current token.
  const board = await sb.rpc("get_trophy_challenge_entries", { p_slug: slug, p_limit: CHALLENGE_PROBE_ENTRIES })
  if (board.error) return NextResponse.json({ error: `board read: ${board.error.message}` }, { status: 502 })
  const token = challengeBoardToken(board.data)
  const heroImageUrl = token ? `${ORIGIN}/api/og/trophy-challenge/${encodeURIComponent(slug)}?s=${token}` : null
  const footerLine = mode === "dry_run" ? "(postal address line)" : commercialSenderLine()

  if (mode === "test") {
    const to = typeof body?.test_to === "string" ? body.test_to.trim().toLowerCase() : ""
    if (!EMAIL_RE.test(to)) return NextResponse.json({ error: "test_to must be an email" }, { status: 400 })
    const tok = await ensureUnsubToken(to, { type: "challenges" })
    if ("skip" in tok) return NextResponse.json({ error: `test recipient skipped: ${tok.reason}` }, { status: 409 })
    const email = buildChallengeLaunchEmail(content, { unsubscribeUrl: `${ORIGIN}/api/subscribe/unsubscribe?token=${tok.token}&type=challenges`, footerLine, heroImageUrl })
    const id = await sendOne(to, `[TEST] ${email.subject}`, email.html, email.text, `${ORIGIN}/api/subscribe/unsubscribe?token=${tok.token}&type=challenges`)
    return NextResponse.json({ ok: true, mode, sent_to: to, resend_id: id })
  }

  // Audience.
  let users: { id: string; email: string }[]
  try {
    users = await confirmedUsers(sb)
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : String(e) }, { status: 502 })
  }
  const internal = await sb.from("internal_accounts").select("user_id")
  if (internal.error) return NextResponse.json({ error: `internal_accounts read: ${internal.error.message}` }, { status: 502 })
  const internalIds = new Set<string>((internal.data ?? []).map((r: any) => String(r.user_id)))
  const ch = await sb.from("trophy_challenges").select("id").eq("slug", slug).limit(1)
  if (ch.error || !ch.data?.[0]) return NextResponse.json({ error: `challenge read: ${ch.error?.message ?? "not found"}` }, { status: 502 })
  const entered = await sb.from("trophy_cases").select("user_id").eq("challenge_id", ch.data[0].id)
  if (entered.error) return NextResponse.json({ error: `entries read: ${entered.error.message}` }, { status: 502 })
  const enteredIds = new Set<string>((entered.data ?? []).map((r: any) => String(r.user_id)))

  const seen = new Set<string>()
  const audience = users.filter((u) => {
    if (seen.has(u.email)) return false
    seen.add(u.email)
    return !internalIds.has(u.id) && !enteredIds.has(u.id)
  })
  const excluded = {
    internal: users.filter((u) => internalIds.has(u.id)).length,
    already_entered: users.filter((u) => !internalIds.has(u.id) && enteredIds.has(u.id)).length,
  }

  if (mode === "dry_run") {
    let unsubscribed = 0
    let unverified = 0
    let already_sent = 0
    for (const u of audience) {
      const s = await sb.from("email_subscribers").select("unsubscribed_at, challenge_emails").eq("email", u.email).maybeSingle()
      if (s.error) { unverified++; continue }
      if (s.data?.unsubscribed_at || s.data?.challenge_emails === false) { unsubscribed++; continue }
      const d = await sb.from("alert_deliveries").select("id").eq("owner_key", u.id).eq("alert_kind", ALERT_KIND).eq("subject_key", slug).eq("dedup_bucket", BUCKET).limit(1)
      if (d.error) { unverified++; continue }
      if ((d.data ?? []).length) already_sent++
    }
    const sample = buildChallengeLaunchEmail(content, { unsubscribeUrl: `${ORIGIN}/api/subscribe/unsubscribe?token=preview`, footerLine, heroImageUrl })
    return NextResponse.json({
      ok: true, mode, confirmed_accounts: users.length, excluded, audience: audience.length,
      would_send: audience.length - unsubscribed - unverified - already_sent, unsubscribed, unverified, already_sent,
      subject: sample.subject, hero_image: heroImageUrl,
    })
  }

  // mode === "send"
  let sent = 0
  let skipped = 0
  const errors: string[] = []
  const ids: string[] = []
  for (const u of audience) {
    const tok = await ensureUnsubToken(u.email, { type: "challenges" })
    if ("skip" in tok) { skipped++; if (tok.reason === "error") errors.push(`unsub ${u.email.slice(-10)}: ${tok.error}`); continue }
    const unsubscribeUrl = `${ORIGIN}/api/subscribe/unsubscribe?token=${tok.token}&type=challenges`
    const email = buildChallengeLaunchEmail(content, { unsubscribeUrl, footerLine, heroImageUrl })
    const claim = await claimEmailDelivery({ ownerKey: u.id, channelUserId: u.email, alertKind: ALERT_KIND, subjectKey: slug, bucket: BUCKET, payload: { slug } })
    if (claim.state === "held") { skipped++; continue }
    if (claim.state === "error") { skipped++; errors.push(`claim ${u.email.slice(-10)}: ${claim.error}`); continue }
    try {
      const id = await sendOne(u.email, email.subject, email.html, email.text, unsubscribeUrl)
      if (id) ids.push(id)
    } catch (e) {
      await claim.release()
      skipped++
      errors.push(`send ${u.email.slice(-10)}: ${e instanceof Error ? e.message : String(e)}`)
      continue
    }
    await claim.markSent()
    sent++
    // Resend's default limit is 2 requests/second.
    await new Promise((r) => setTimeout(r, 550))
  }
  await sb.rpc("log_pipeline_run", {
    p_pipeline: "challenge-launch-email", p_started_at: new Date().toISOString(), p_rows_found: audience.length,
    p_rows_written: sent, p_rows_skipped: skipped, p_ok: errors.length === 0, p_error: errors.slice(0, 5).join("; ") || null,
    p_extra: { slug, excluded },
  }).then(() => undefined, () => undefined)
  return NextResponse.json({ ok: errors.length === 0, mode, audience: audience.length, excluded, sent, skipped, errors: errors.slice(0, 20), resend_ids: ids.length })
}
