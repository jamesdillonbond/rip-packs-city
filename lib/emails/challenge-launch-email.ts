// lib/emails/challenge-launch-email.ts
//
// The launch email for a trophy case challenge (2026-12-12, Trevor: "We also need to prep an email
// blast" for Blazers Legends: 3J). Sent only by POST /api/admin/email-blast/challenge, which an
// admin presses; nothing schedules it.
//
// Content per challenge lives in CHALLENGE_LAUNCH_CONTENT, keyed by slug, so the copy Trevor
// approved is the copy that sends (an unknown slug sends nothing). Set names always carry the series
// (Trevor, 12-12: "For repeat sets like Throwdowns, Holo, Metallic Gold, etc, you need to always
// include the series").
//
// Commercial mail: the footer carries the sender line WITH the postal address, and the route
// refuses to send without it (lib/emails/sender-identity commercialSendBlockedReason).

import { EMAIL_RED, EMAIL_SITE, emailBrandHeader, emailButton } from "@/lib/emails/brand"

export interface ChallengeLaunchContent {
  slug: string
  title: string
  subject: string
  preheader: string
  intro: string
  rule: string
  counts: string
  reward: string
  slots: string[]
  chase: string[]
  closes: string
}

export const CHALLENGE_LAUNCH_CONTENT: Record<string, ChallengeLaunchContent> = {
  "blazers-legends-3j": {
    slug: "blazers-legends-3j",
    title: "Blazers Legends: 3J",
    subject: "Blazers Legends: 3J is live — pin 6 CJ pieces, get a reward pack",
    preheader: "A new Trophy Case Challenge on Rip Packs City. Top Shot and Panini both count.",
    intro: "CJ McCollum's Hawks are in Portland this weekend. He's sitting this one out, but we're still welcoming 3J back to town.",
    rule: "Pin 6 CJ McCollum pieces in a trophy case, 3 from his Blazers years.",
    counts: "Top Shot Moments and Panini Blockchain cards both count.",
    reward: "Every finisher gets a 2-Moment reward pack:",
    slots: ["Slot 1: a Blazers floor Moment", "Slot 2: the chaser"],
    chase: [
      "CJ McCollum S2 Holo Icon Legendary #45/99",
      "Anfernee Simons S2 Throwdowns Rare",
      "Deni Avdija 2024-25 Fresh Threads Rare",
      "Terry Porter S4 The Tour",
      "CJ McCollum S3 Metallic Gold LE Rare",
    ],
    closes: "Closes Monday, December 14 at 6 PM PT.",
  },
}

const esc = (t: string): string =>
  t.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;")

const FONT = "-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif"

export function challengeUrl(slug: string): string {
  return `${EMAIL_SITE}/trophy-challenges/${encodeURIComponent(slug)}?utm_source=email&utm_medium=blast&utm_campaign=${encodeURIComponent(slug)}`
}

/**
 * The email. `heroImageUrl` is the challenge's own link-preview card (absolute URL) or null to
 * leave it out; `footerLine` is commercialSenderLine() (sender + postal address).
 */
export function buildChallengeLaunchEmail(
  c: ChallengeLaunchContent,
  opts: { unsubscribeUrl: string; footerLine: string; heroImageUrl: string | null },
): { subject: string; html: string; text: string } {
  const url = challengeUrl(c.slug)
  const li = (s: string) => `<li style="margin:0 0 4px 0;">${esc(s)}</li>`
  const hero = opts.heroImageUrl
    ? `<a href="${esc(url)}" style="text-decoration:none;"><img src="${esc(opts.heroImageUrl)}" alt="${esc(c.title)} — a Rip Packs City Trophy Case Challenge" width="560" style="display:block;width:100%;max-width:560px;height:auto;border:0;border-radius:12px;margin:0 0 20px 0;" /></a>`
    : ""
  const html = `<!doctype html><html><body style="margin:0;padding:0;background:#0a0a0a;">
<div style="display:none;max-height:0;overflow:hidden;color:#0a0a0a;">${esc(c.preheader)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:#0a0a0a;">
<tr><td align="center" style="padding:28px 16px;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:560px;">
<tr><td style="font-family:${FONT};color:#fafafa;">
${emailBrandHeader({ subtitle: "Trophy Case Challenge" })}
${hero}
<div style="font-family:'Barlow Condensed',Arial Narrow,Arial,sans-serif;font-weight:900;font-size:30px;line-height:1.1;letter-spacing:.02em;text-transform:uppercase;margin:0 0 14px 0;">${esc(c.title)} <span style="color:${EMAIL_RED};">is live</span></div>
<p style="font-size:16px;line-height:1.55;margin:0 0 14px 0;color:rgba(255,255,255,0.85);">${esc(c.intro)}</p>
<p style="font-size:16px;line-height:1.55;margin:0 0 6px 0;"><strong>${esc(c.rule)}</strong></p>
<p style="font-size:16px;line-height:1.55;margin:0 0 18px 0;color:rgba(255,255,255,0.85);">${esc(c.counts)}</p>
<p style="font-size:16px;line-height:1.55;margin:0 0 6px 0;"><strong>${esc(c.reward)}</strong></p>
<ul style="font-size:15px;line-height:1.5;margin:0 0 10px 0;padding-left:20px;color:rgba(255,255,255,0.85);">${c.slots.map(li).join("")}</ul>
<p style="font-size:15px;line-height:1.5;margin:0 0 6px 0;color:rgba(255,255,255,0.85);">In the chase:</p>
<ul style="font-size:15px;line-height:1.5;margin:0 0 18px 0;padding-left:20px;color:rgba(255,255,255,0.85);">${c.chase.map(li).join("")}</ul>
<p style="font-size:15px;line-height:1.5;margin:0 0 22px 0;color:rgba(255,255,255,0.65);">${esc(c.closes)}</p>
<div style="margin:0 0 28px 0;">${emailButton({ href: esc(url), labelHtml: "Enter free" })}</div>
<p style="font-size:12px;line-height:1.6;margin:0;color:rgba(255,255,255,0.5);">
${esc(opts.footerLine)}<br/>
You're getting this because you have a Rip Packs City account.
<a href="${esc(opts.unsubscribeUrl)}" style="color:rgba(255,255,255,0.5);">Unsubscribe</a>
</p>
</td></tr></table>
</td></tr></table>
</body></html>`
  const text = [
    `${c.title} is live`,
    "",
    c.intro,
    "",
    c.rule,
    c.counts,
    "",
    c.reward,
    ...c.slots.map((s) => `- ${s}`),
    "In the chase:",
    ...c.chase.map((s) => `- ${s}`),
    "",
    c.closes,
    "",
    `Enter free: ${url}`,
    "",
    opts.footerLine,
    `Unsubscribe: ${opts.unsubscribeUrl}`,
  ].join("\n")
  return { subject: c.subject, html, text }
}
