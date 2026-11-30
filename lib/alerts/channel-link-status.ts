// lib/alerts/channel-link-status.ts
//
// Which of an alert's delivery channels can actually deliver (2026-11-30).
//
// dispatch_due_deal_alerts() sends on a channel only when the owner has a VERIFIED
// notification_channels row for it, and otherwise skips it with no error, no
// delivery row and no signal to anyone (`IF v_target IS NULL THEN CONTINUE`). That
// holds for email too: email is a linked channel like Telegram and Discord.
//
// The 11-30 activity review found a member (tetrisLblock) with three Discord-only
// alerts made 11-23 and no Discord link at all — a week of alerts that could never
// fire, and an /alerts page that listed them as live. These helpers let the route
// refuse an alert none of whose channels can deliver, and the page say plainly
// which saved alerts are not sending.
//
// THREE states, never two: a failed channel read returns null, and callers treat
// null as "unknown" — never as "nothing linked" (that would block a member whose
// links are fine) and never as "all linked" in copy.

export type LinkedChannelRow = { channel: string; verified: boolean | null }

/** The set of channels this owner can receive on, from their notification_channels rows. */
export function verifiedChannelSet(rows: ReadonlyArray<LinkedChannelRow>): Set<string> {
  const out = new Set<string>()
  for (const r of rows) if (r && r.verified === true && typeof r.channel === "string") out.add(r.channel)
  return out
}

/** The alert's channels that are NOT linked. Empty = every chosen channel can deliver. */
export function unlinkedChannels(channels: ReadonlyArray<string>, verified: ReadonlySet<string>): string[] {
  return channels.filter((c) => !verified.has(c))
}

/** True when the alert can deliver on at least one of its channels. */
export function canDeliver(channels: ReadonlyArray<string>, verified: ReadonlySet<string>): boolean {
  return channels.some((c) => verified.has(c))
}

const LABEL: Record<string, string> = { email: "Email", telegram: "Telegram", discord: "Discord" }

/** "Discord", "Telegram and Discord", "Email, Telegram and Discord". */
export function channelList(channels: ReadonlyArray<string>): string {
  const names = channels.map((c) => LABEL[c] ?? c)
  if (names.length <= 1) return names.join("")
  return names.slice(0, -1).join(", ") + " and " + names[names.length - 1]
}

/** The refusal copy when none of an alert's channels is linked. */
export function noLinkedChannelMessage(channels: ReadonlyArray<string>): string {
  const many = channels.length > 1
  return `Link ${channelList(channels)} first, under Delivery channels — ${many ? "none of these is" : "it isn't"} connected yet, so this alert could not send.`
}
