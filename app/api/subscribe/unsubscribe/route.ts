// app/api/subscribe/unsubscribe/route.ts
// GET  ?token=... — a confirm page with ONE button; a GET changes nothing (2026-10-27). Mail scanners and link
//        previews fetch every link in a message, so a GET that unsubscribed opted readers out who never clicked.
//        Same shape as /api/subscribe/alerts-pause.
// POST ?token=... — unsubscribes: the confirm page's form, and RFC 8058 one-click (Gmail / Yahoo POST
//        "List-Unsubscribe=One-Click" and expect the opt-out with no further step). Says "unsubscribed" only when
//        the token matched a subscriber.

import { NextRequest, NextResponse } from "next/server"
import { supabaseAdmin } from "@/lib/supabase"
import { EMAIL_TYPES, isEmailType } from "@/lib/email/email-types"

// The tab title is the heading (2026-11-02): it said "Unsubscribed" on the confirm page and the
// error pages too — a claim the page body did not make.
function html(message: string): string {
  return `<!doctype html><html><head><meta charset="utf-8"><title>${esc(message)} · Rip Packs City</title>
  <style>body{background:#080808;color:#fff;font-family:'Share Tech Mono',monospace;display:flex;align-items:center;justify-content:center;min-height:100vh;margin:0}
  .card{padding:32px;border:1px solid rgba(224,58,47,0.3);border-radius:10px;text-align:center;max-width:420px}
  h1{font-family:'Barlow Condensed',sans-serif;letter-spacing:.05em;color:#E03A2F;margin:0 0 12px}
  p{color:rgba(255,255,255,0.6);font-size:13px;line-height:1.6;margin:0}</style></head>
  <body><div class="card"><h1>${message}</h1><p>Change it back any time on <a href="/dashboard/notifications" style="color:#fca5a5">Notifications</a> (sign in first).</p></div></body></html>`
}

function esc(v: string): string {
  return v.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!)
}

const HTML = { "Content-Type": "text/html", "Cache-Control": "no-store", "X-Robots-Tag": "noindex" }

export async function GET(req: NextRequest) {
  const token = req.nextUrl.searchParams.get("token")?.trim()
  if (!token) {
    return new NextResponse(html("Invalid unsubscribe link"), { status: 400, headers: HTML })
  }
  // 2026-12-12: a link that names its email type offers two choices — stop this kind, or stop all.
  const type = req.nextUrl.searchParams.get("type")
  const base = `${req.nextUrl.pathname}?token=${encodeURIComponent(token)}`
  const btn = (label: string, action: string, primary: boolean) =>
    `<form method="post" action="${esc(action)}" style="margin:0 0 12px"><button type="submit" style="background:${primary ? "#e55a4c" : "transparent"};color:${primary ? "#0a0a0a" : "#fca5a5"};border:${primary ? "0" : "1px solid rgba(229,90,76,0.6)"};border-radius:10px;padding:12px 22px;font-size:16px;font-weight:700;cursor:pointer;min-height:44px;min-width:240px">${esc(label)}</button></form>`
  const buttons = isEmailType(type)
    ? btn(`Stop ${EMAIL_TYPES[type].label.toLowerCase()} emails`, `${base}&type=${type}`, true) + btn("Stop all RPC emails", `${base}&all=1`, false)
    : btn("Unsubscribe", base, true)
  const heading = isEmailType(type) ? "Which emails should we stop?" : "Unsubscribe from RPC emails?"
  const page = html(heading).replace("<p>Change it back", `${buttons}<p>Change it back`)
  return new NextResponse(page, { status: 200, headers: HTML })
}

export async function POST(req: NextRequest) {
  const token = req.nextUrl.searchParams.get("token")?.trim()
  if (!token) {
    return new NextResponse(html("Invalid unsubscribe link"), { status: 400, headers: HTML })
  }
  try {
    const now = new Date().toISOString()
    // 2026-12-12: `type` (without `all=1`) stops only that kind of email — also what an RFC 8058
    // one-click POST to a typed link does. No type, or `all=1`, stops everything (unsubscribed_at).
    const type = req.nextUrl.searchParams.get("type")
    const onlyType = isEmailType(type) && req.nextUrl.searchParams.get("all") !== "1" ? type : null
    const patch = onlyType
      ? { [EMAIL_TYPES[onlyType].column]: false, updated_at: now }
      : { unsubscribed_at: now, updated_at: now }
    const { data, error } = await (supabaseAdmin as any)
      .from("email_subscribers")
      .update(patch)
      .eq("verification_token", token)
      .select("id")
    if (error) {
      return new NextResponse(html("Could not unsubscribe"), { status: 500, headers: HTML })
    }
    // A token that matches no subscriber changed nothing — never tell the reader they are unsubscribed.
    if (!Array.isArray(data) || data.length === 0) {
      return new NextResponse(html("We don't recognise this link"), { status: 404, headers: HTML })
    }
    return new NextResponse(
      html(onlyType ? `${EMAIL_TYPES[onlyType].label} emails stopped` : "You've been unsubscribed"),
      { status: 200, headers: HTML },
    )
  } catch {
    return new NextResponse(html("Could not unsubscribe"), { status: 500, headers: HTML })
  }
}
