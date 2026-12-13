// app/api/cron/signup-reminder/route.ts
//
// Cold-signup reminder (retention P3). Re-engages approved allow_list users who
// never completed first login — the 2026-07-20 signup pattern: approved,
// prewarmed, welcomed, but never clicked the magic link. Reads the read-only
// SECURITY DEFINER selector get_cold_signup_reminders (status active, no
// auth.users, welcome sent, approved within [p_min_hours, p_max_days]) and emails
// each a one-click "your dashboard is ready" nudge via Resend.
//
// DISABLED BY DEFAULT. It sends nothing unless SIGNUP_REMINDER_ENABLED === "1" AND the
// CAN-SPAM postal address (RPC_SENDER_POSTAL_ADDRESS, C2) is set.
// This is proactive outbound email; it is gated on Trevor's explicit go (see
// CLAUDE.md / memory no-promo-until-launch-ready). Deploying the route changes
// nothing until the flag is set. No cron entry of its own — scheduling is wired
// separately (cron-job.org / vercel.json) on go.
//
// Safety / correctness (mirrors weekly-digest):
//   * ?dry=1 previews the exact recipient list (after unsubscribe + dedup) and
//     SENDS NOTHING, ignoring the flag — the operator's tool.
//   * Every send carries a working unsubscribe link. We ensure an
//     email_subscribers row per recipient (reusing verification_token as the
//     unsubscribe token) and skip anyone with unsubscribed_at set.
//   * Idempotency via alert_deliveries' UNIQUE (owner_key, channel, alert_kind,
//     subject_key, dedup_bucket): owner_key = the lowercased email (cold signups
//     have no auth uid yet), dedup_bucket = the stage (nudge1 / nudge2), so each
//     stage fires at most once per email. We CLAIM the row (status='sending',
//     insert-only) BEFORE the send and mark it 'sent' after (claimEmailDelivery,
//     2026-11-02); never 'pending', which keeps the generic alerts-send sender —
//     which only claims 'pending' rows — from ever touching these.
//
// Auth: Bearer ${INGEST_SECRET_TOKEN} or ${CRON_SECRET}. Method: POST or GET.

import { bearerMatches } from "@/lib/auth/bearer-secret"
import { commercialSendBlockedReason, REPLY_TO } from "@/lib/emails/sender-identity";
import { NextRequest, NextResponse, after } from "next/server";
import { alreadySentEmail, claimEmailDelivery, ensureUnsubToken } from "@/lib/email/recipient-guards";
import { supabaseAdmin } from "@/lib/supabase";
import {
  buildSignupReminderSubject,
  buildSignupReminderHtml,
  buildSignupReminderText,
} from "@/lib/emails/signup-reminder-email";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const PIPELINE_NAME = "signup-reminder";
const FROM = "rpc-alerts@rippackscity.com";
const SUBJECT_KEY = "signup_reminder";
const ALERT_KIND = "signup_reminder";
const ORIGIN = process.env.NEXT_PUBLIC_SITE_URL || "https://www.rippackscity.com";
const DEFAULT_MIN_HOURS = 24;
const DEFAULT_MAX_DAYS = 14;
const MAX_RECIPIENTS = 500; // safety cap per run

type ColdSignup = {
  email: string | null;
  wallet_addr: string | null;
  username: string | null;
  approved_at: string | null;
  hours_since_approved: number | null;
  stage: string | null;
};

function authed(req: NextRequest): boolean {
  const auth = req.headers.get("authorization");
  return (
    bearerMatches(auth, "INGEST_SECRET_TOKEN", "CRON_SECRET")
  );
}

async function loadEligible(minHours: number, maxDays: number): Promise<ColdSignup[]> {
  const { data, error } = await (supabaseAdmin as any).rpc("get_cold_signup_reminders", {
    p_min_hours: minHours,
    p_max_days: maxDays,
  });
  if (error) throw new Error(`get_cold_signup_reminders: ${error.message}`);
  return ((data ?? []) as ColdSignup[]).filter((r) => r.email && r.email.includes("@"));
}

async function ensureUnsubTokenPreview(email: string): Promise<"ok" | "unsubscribed" | "unverified"> {
  const { data, error } = await (supabaseAdmin as any)
    .from("email_subscribers")
    .select("unsubscribed_at")
    .eq("email", email)
    .maybeSingle();
  // A failed read is not "not unsubscribed" — the live run skips it, so must the preview.
  if (error) return "unverified";
  return data?.unsubscribed_at ? "unsubscribed" : "ok";
}

// ensureUnsubToken / alreadySentEmail live in lib/email/recipient-guards.ts and
// FAIL CLOSED: a read or write they cannot confirm skips the recipient.
async function alreadySent(ownerKey: string, stage: string): Promise<boolean | null> {
  return alreadySentEmail({ ownerKey, alertKind: ALERT_KIND, subjectKey: SUBJECT_KEY, bucket: stage })
}

// Per-request cap on the outbound transactional call below.
//
// `fetch()` has NO default timeout, and this work runs inside `after()` under a
// `maxDuration` — where a kill runs neither the success path nor the catch, so
// NO terminal `pipeline_runs` row is written and the outage reads as "the cron
// never fired". Class triage:
// docs/overnight/inbox/2026-08-27T0320Z-unbounded-fetch-is-a-class-29-sites-...
//
// ⭐ 10s is NOT a fresh guess. It is the bound already measured and shipped for
// this SAME upstream in app/api/cron/alerts-send/route.ts, where 276 runs over
// 48h gave avg 1,494 ms and p95 1,644 ms — against one outlier of 58,670 ms
// that came within 1.3 SECONDS of a 60s maxDuration kill. Generous for an API
// that normally answers in ~1.5s.
//
// ⚠ An abort THROWS, which is the shape this caller wants: the send is already
// wrapped per-recipient in try/catch, counted as a failed delivery, and its
// alert_deliveries claim is RELEASED — so a later run retries that recipient while
// the rest of the batch continues, instead of one stuck recipient silently
// costing every remaining recipient their email.
const SEND_TIMEOUT_MS = 10_000;

async function sendEmail(to: string, subject: string, html: string, text: string): Promise<void> {
  const key = process.env.RESEND_API_KEY;
  if (!key) throw new Error("RESEND_API_KEY missing");
  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify({ from: FROM, reply_to: REPLY_TO, to, subject, html, text }),
    signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`resend ${res.status}: ${(await res.text()).slice(0, 200)}`);
}

export async function GET(req: NextRequest) {
  return run(req);
}
export async function POST(req: NextRequest) {
  return run(req);
}

async function run(req: NextRequest) {
  if (!authed(req)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const sp = req.nextUrl.searchParams;
  const dry = sp.get("dry") === "1";
  const minHours = Number(sp.get("min_hours") ?? DEFAULT_MIN_HOURS) || DEFAULT_MIN_HOURS;
  const maxDays = Number(sp.get("max_days") ?? DEFAULT_MAX_DAYS) || DEFAULT_MAX_DAYS;
  const enabled = process.env.SIGNUP_REMINDER_ENABLED === "1";
  const startedAt = new Date().toISOString();

  // ── Dry run: preview the exact recipient list (post unsubscribe + dedup), send nothing.
  if (dry) {
    try {
      const rows = await loadEligible(minHours, maxDays);
      const seen = new Set<string>();
      const would: Array<{ email: string; stage: string | null; wallet_addr: string | null }> = [];
      let unsub = 0;
      let dedup = 0;
      let unverified = 0; // a guard read failed: the live run would skip these too
      for (const r of rows) {
        const email = (r.email as string).toLowerCase();
        const stage = r.stage ?? "nudge1";
        const key = `${email}|${stage}`;
        if (seen.has(key)) continue;
        seen.add(key);
        const tok = await ensureUnsubTokenPreview(email);
        if (tok === "unsubscribed") { unsub++; continue; }
        if (tok === "unverified") { unverified++; continue; }
        const sentBefore = await alreadySent(email, stage);
        if (sentBefore === null) { unverified++; continue; }
        if (sentBefore) { dedup++; continue; }
        would.push({ email, stage, wallet_addr: r.wallet_addr });
      }
      return NextResponse.json({
        ok: true,
        dry: true,
        enabled,
        min_hours: minHours,
        max_days: maxDays,
        eligible_total: rows.length,
        would_send: would.length,
        skipped_unsubscribed: unsub,
        skipped_already_sent: dedup,
        skipped_unverified: unverified,
        recipients: would,
      });
    } catch (e) {
      return NextResponse.json(
        { ok: false, dry: true, error: e instanceof Error ? e.message : String(e) },
        { status: 500 }
      );
    }
  }

  // ── Real run: gated behind the flag AND the CAN-SPAM postal address (C2,
  // 2026-10-18). A nudge to finish sign-up is arguably commercial; gating it
  // the same way as the digests settles the question at no cost while it is dark.
  const blocked = commercialSendBlockedReason(enabled);
  if (blocked) {
    const skippedAs = blocked === "flag_off" ? "disabled" : blocked;
    try {
      await supabaseAdmin.rpc("log_pipeline_run", {
        p_pipeline: PIPELINE_NAME,
        p_started_at: startedAt,
        p_rows_found: 0,
        p_rows_written: 0,
        p_rows_skipped: 0,
        p_ok: true,
        p_error: null,
        p_extra: { skipped: skippedAs },
      });
    } catch {
      /* non-fatal */
    }
    return NextResponse.json(
      { ok: true, accepted: true, pipeline: PIPELINE_NAME, skipped: skippedAs },
      { status: 202 }
    );
  }

  after(async () => {
    const startedMs = Date.now();
    let ok = true;
    let errMsg: string | null = null;
    let found = 0;
    let sent = 0;
    let skipped = 0;
    let guardErrors = 0;

    try {
      const rows = await loadEligible(minHours, maxDays);
      found = rows.length;
      const seen = new Set<string>();

      for (const r of rows) {
        if (sent >= MAX_RECIPIENTS) break;
        const email = (r.email as string).toLowerCase();
        const stage = r.stage ?? "nudge1";
        const key = `${email}|${stage}`;
        if (seen.has(key)) { skipped++; continue; }
        seen.add(key);

        const tok = await ensureUnsubToken(email, { type: "onboarding" });
        if ("skip" in tok) {
          skipped++;
          if (tok.reason === "error") {
            guardErrors++;
            errMsg = `${errMsg ? errMsg + "; " : ""}guard ${email.slice(-8)}: ${tok.error}`;
          }
          continue;
        }

        const sentBefore = await alreadySent(email, stage);
        if (sentBefore === null) {
          skipped++;
          guardErrors++;
          errMsg = `${errMsg ? errMsg + "; " : ""}guard ${email.slice(-8)}: dedup_read_failed`;
          continue;
        }
        if (sentBefore) { skipped++; continue; }

        const unsubscribeUrl = `${ORIGIN}/api/subscribe/unsubscribe?token=${tok.token}&type=onboarding`;
        const opts = {
          email,
          wallet_addr: r.wallet_addr,
          username: r.username,
          stage,
          unsubscribeUrl,
        };
        const subject = buildSignupReminderSubject(opts);
        const html = buildSignupReminderHtml(opts);
        const text = buildSignupReminderText(opts);

        // ⛔ CLAIM BEFORE SEND (2026-11-02): the delivery row used to be written AFTER
        // the send with a failed insert only logged, so overlapping runs — or any run
        // after a failed record — mailed the recipient again. Claim first (insert-only
        // on the unique key); held = another run owns it; a claim error fails closed.
        const claim = await claimEmailDelivery({
          ownerKey: email, channelUserId: email, alertKind: ALERT_KIND, subjectKey: SUBJECT_KEY, bucket: stage,
          payload: { stage, wallet_addr: r.wallet_addr, approved_at: r.approved_at, hours_since_approved: r.hours_since_approved },
          log: (msg) => console.log(`[${PIPELINE_NAME}] ${msg}`),
        });
        if (claim.state === "held") { skipped++; continue; }
        if (claim.state === "error") {
          skipped++;
          guardErrors++;
          errMsg = `${errMsg ? errMsg + "; " : ""}guard ${email.slice(-8)}: ${claim.error}`;
          continue;
        }

        try {
          await sendEmail(email, subject, html, text);
        } catch (e) {
          // Transient send failure: RELEASE the claim, so a later run retries the recipient.
          await claim.release();
          skipped++;
          errMsg = `${errMsg ? errMsg + "; " : ""}send ${email.slice(-8)}: ${e instanceof Error ? e.message : String(e)}`;
          continue;
        }
        await claim.markSent();
        sent++;
      }
    } catch (e) {
      ok = false;
      errMsg = `${errMsg ? errMsg + "; " : ""}threw: ${e instanceof Error ? e.message : String(e)}`;
    }

    try {
      await supabaseAdmin.rpc("log_pipeline_run", {
        p_pipeline: PIPELINE_NAME,
        p_started_at: startedAt,
        p_rows_found: found,
        p_rows_written: sent,
        p_rows_skipped: skipped,
        p_ok: ok,
        p_error: errMsg,
        p_extra: { sent, skipped, guard_errors: guardErrors, min_hours: minHours, max_days: maxDays, duration_ms: Date.now() - startedMs },
      });
    } catch (logErr) {
      console.log(`[${PIPELINE_NAME}] log err: ${logErr instanceof Error ? logErr.message : String(logErr)}`);
    }
  });

  return NextResponse.json({ ok: true, accepted: true, pipeline: PIPELINE_NAME }, { status: 202 });
}
