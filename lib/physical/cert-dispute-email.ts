// The emails an admin starts from /admin/cert-disputes (2026-12-24). They open in the admin's own mail app, to read and
// change before sending; nothing is sent by the site.

export type DisputeSlab = { cert: string; subject: string | null; grade: string | null }
export const REPLY_DAYS = 7

const mailto = (to: string, subject: string, body: string) => `mailto:${encodeURIComponent(to)}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`
const slabText = (s: DisputeSlab) => `PSA slab ${s.cert}${[s.subject, s.grade].filter(Boolean).length ? ` (${[s.subject, s.grade].filter(Boolean).join(", ")})` : ""}`

/** Asks the collector who has the slab now. Says nothing about who asked. */
export function holderMailto(to: string, name: string | null, s: DisputeSlab, code: string, now: Date = new Date()): string {
  const by = new Date(now.getTime() + REPLY_DAYS * 86_400_000).toLocaleDateString("en-US", { month: "long", day: "numeric", timeZone: "America/Los_Angeles" })
  return mailto(to, `PSA slab ${s.cert} on your Rip Packs City profile`, `Hi${name ? ` ${name}` : ""},

Another collector says ${slabText(s)}, which is on your Rip Packs City profile, is theirs. A cert number is easy to mistype, so we're checking with you before we change anything.

If you have the slab, write ${code} on a piece of paper, put it next to the slab and reply with one photo that shows both. If you've sold or traded it, just tell us and we'll take it off your profile.

If we haven't heard from you by ${by}, we'll decide from the photo we have.

Rip Packs City`)
}

export function claimantMailto(to: string, name: string | null, s: DisputeSlab, code: string): string {
  return mailto(to, `PSA slab ${s.cert}, ${code}`, `Hi${name ? ` ${name}` : ""},

Thanks for getting in touch about ${slabText(s)}.

Rip Packs City`)
}
