// lib/email/email-types.ts
//
// The kinds of RPC email a reader can turn off one at a time (2026-12-12, Trevor: "Do we have the
// unsubscribe options broken down by the types of emails sent out?" → "Yes"). Each type is one
// boolean column on email_subscribers (true = send). `unsubscribed_at` still means "stop all".
// A sender passes its type to ensureUnsubToken (which then skips readers who turned that type off)
// and to unsubscribeUrl (so the email's link can offer "stop emails like this one").

export const EMAIL_TYPES = {
  digest: {
    column: "digest_weekly",
    label: "Weekly digest",
    description: "One email a week, on Monday or Tuesday morning, with how your saved wallets' value moved over the week.",
  },
  challenges: {
    column: "challenge_emails",
    label: "Challenges and drops",
    description: "When a new Trophy Case Challenge or reward drop goes live.",
  },
  onboarding: {
    column: "onboarding_emails",
    label: "Tips for new accounts",
    description: "A few emails in your first days that help you set up your binder and trophy case.",
  },
} as const

export type EmailType = keyof typeof EMAIL_TYPES

export function isEmailType(v: unknown): v is EmailType {
  return typeof v === "string" && Object.prototype.hasOwnProperty.call(EMAIL_TYPES, v)
}

export function unsubscribeUrl(origin: string, token: string, type?: EmailType): string {
  return `${origin}/api/subscribe/unsubscribe?token=${encodeURIComponent(token)}${type ? `&type=${type}` : ""}`
}
