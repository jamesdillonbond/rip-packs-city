// "This is my slab" (2026-12-24). A PSA cert sits on one profile at a time, and PSA's record proves the card and the
// grade, not who holds it, so whoever types a cert first gets it. This is the way back: the collector asks, gets a code,
// and emails one photo of the slab beside the code written on paper. An admin settles it at /admin/cert-disputes.
//
// A request is a row in support_conversations (the queue every other request to the team already uses), so nothing new is
// stored anywhere else: it is kept until settled, and owner_key = the account id means deleting the account erases it.
// user_email stays NULL: the email is read from the account when an admin opens the page, never copied.

import { randomInt } from "node:crypto"

export const CERT_DISPUTE_CATEGORY = "cert_dispute"
export const OPEN_STATUSES = ["new", "reviewed", "in_progress"] as const
/** No 0/O, 1/I/L, 2/Z, 5/S or 8/B: the code is copied by hand onto paper and read off a photo. */
const ALPHABET = "34679ACDEFGHJKMNPQRTUVWXY"

export const newDisputeCode = (): string => `RPC-${Array.from({ length: 5 }, () => ALPHABET[randomInt(ALPHABET.length)]).join("")}`
export const disputeSession = (cert: string, userId: string): string => `cert-dispute:${cert}:${userId}`

export function disputeRow(userId: string, cert: string, code: string) {
  return {
    session_id: disputeSession(cert, userId),
    owner_key: userId,
    category: CERT_DISPUTE_CATEGORY,
    feedback_type: "general_feedback",
    feedback_status: "new",
    feedback_summary: `PSA cert ${cert}: a collector says this slab is theirs. Settle it at /admin/cert-disputes`,
    feedback_details: `Cert: ${cert}\nCode: ${code}`,
    user_message: `This is my slab: PSA cert ${cert}`,
    bot_response: "Asked for a photo of the slab beside the code.",
    page_context: "/cards",
    escalated: false,
    resolved: false,
    is_smoke_test: false,
  }
}

export type DisputeRequest = { id: number; cert: string; code: string; claimant_id: string; asked_at: string }
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** A stored request read back, or null when the row does not carry all of it. */
export function readDispute(row: { id?: unknown; owner_key?: unknown; feedback_details?: unknown; created_at?: unknown } | null | undefined): DisputeRequest | null {
  const m = /^Cert: ([0-9]{6,12})\nCode: (RPC-[A-Z0-9]{5})$/.exec(typeof row?.feedback_details === "string" ? row.feedback_details : "")
  const id = Number(row?.id)
  if (!m || !Number.isInteger(id) || id <= 0 || typeof row?.owner_key !== "string" || !UUID.test(row.owner_key)) return null
  return { id, cert: m[1], code: m[2], claimant_id: row.owner_key, asked_at: String(row.created_at ?? "") }
}
