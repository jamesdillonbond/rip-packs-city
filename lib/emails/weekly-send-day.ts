// lib/emails/weekly-send-day.ts
//
// Which day a member's weekly portfolio email goes out (2026-12-26, "Yes, do both"). Resend's plan
// allows 100 emails a UTC day for the whole site, sign-in links included, and on 12-21 the Monday send
// (67) plus the day's ops alerts reached exactly 100. Half the members now get it on Tuesday.
//
// The day is a hash of the user id, so a member keeps the same one every week and nothing is stored.
// The Tuesday run mails everyone not yet mailed that week, so a member the Monday run missed (a failed
// send, a stopped run) still gets the email. `alert_deliveries` keeps it to one a week: the two days
// share one Monday-anchored bucket.

import crypto from "crypto"

export type WeeklySendDay = "monday" | "tuesday"

/** SQL twin, for counting: get_byte(sha256(convert_to(user_id::text, 'utf8')), 0) % 2 = 0 is Monday. */
export function weeklySendDay(userId: string): WeeklySendDay {
  return crypto.createHash("sha256").update(userId, "utf8").digest()[0] % 2 === 0 ? "monday" : "tuesday"
}

/** Is this member held back by a run at `now`? Only a Monday (UTC) run holds anyone: the Tuesday half. */
export function heldForTuesday(userId: string, now: Date): boolean {
  return now.getUTCDay() === 1 && weeklySendDay(userId) === "tuesday"
}
