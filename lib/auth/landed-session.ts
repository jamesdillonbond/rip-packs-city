// lib/auth/landed-session.ts
//
// What every SERVER-SIDE sign-in does once the session has landed: stamp
// user_profiles.last_active_at and schedule the one-time welcome email. Shared
// by the emailed-link callback (app/api/auth/callback/route.ts) and the typed
// code (app/api/auth/verify-code/route.ts) so the two cannot drift.
//
// The welcome is claimed in the DB (claim_welcome_email), so calling this on
// every sign-in from every path welcomes no account twice. It is scheduled
// AFTER the response so a slow Resend call never delays the sign-in, and
// wrapped so a scheduling failure never fails one.

import { after } from "next/server"
import { supabaseAdmin } from "@/lib/supabase"
import { sendAccountWelcomeOnce } from "@/lib/welcome/send-account-welcome"

export type LandedUser = { id: string; email?: string | null }

/** Upsert the profile's activity stamp. A failure is logged, never thrown: the session has landed. */
export async function touchUserProfile(userId: string, tag: string): Promise<void> {
  // ON CONFLICT (id) preserves user-set fields like display_name, username,
  // wallet_address.
  const now = new Date().toISOString()
  const { error } = await (supabaseAdmin as any)
    .from("user_profiles")
    .upsert({ id: userId, last_active_at: now, updated_at: now }, { onConflict: "id", ignoreDuplicates: false })
  if (error) {
    console.log(`[${tag}] user_profiles upsert failed:`, error.message)
  }
}

export function scheduleWelcome(user: LandedUser): void {
  const run = () => sendAccountWelcomeOnce({ userId: user.id, email: user.email })
  try {
    after(run)
  } catch {
    void run()
  }
}

export async function recordLandedSession(user: LandedUser, tag: string): Promise<void> {
  await touchUserProfile(user.id, tag)
  scheduleWelcome(user)
}
