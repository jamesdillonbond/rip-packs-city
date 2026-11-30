// lib/ops-alert.ts
//
// Server-only push helper for OPS/health alerts (the sentinel-bot chat +
// ALERT_EMAIL). Use this when a monitor endpoint detects a red *result* that
// the pipeline-liveness pager (get_pipeline_alerts) can't see — e.g.
// data-integrity found a security-invariant violation, FMV coverage dropped,
// or a smoke test failed while the endpoint itself ran fine.
//
// Two hardening properties the ad-hoc inline senders lacked:
//   1. Delivery is verified (res.ok) and reported per channel — a dead token or
//      a non-2xx is surfaced, never counted as "sent".
//   2. Debounced via ops_alert_should_send(key, cooldown) so a monitor that
//      stays red across many ticks pages once per cooldown, not every run.
//
// This is the OPS plane (TELEGRAM_BOT_TOKEN / TELEGRAM_CHAT_ID / ALERT_EMAIL),
// distinct from the per-user deal/FMV outbox in lib/alerts.ts. NEVER import
// this into a "use client" component (it uses the service-role client).

import { emailBrandHeader } from "@/lib/emails/brand";
import { supabaseAdmin } from "@/lib/supabase";
import { redactSecrets } from "@/lib/redact-secrets";
import { escapeTelegramHtml, fitTelegramText } from "@/lib/telegram-message";
import { REPLY_TO } from "@/lib/emails/sender-identity";

const TELEGRAM_BOT_TOKEN = process.env.TELEGRAM_BOT_TOKEN ?? "";
const TELEGRAM_CHAT_ID = process.env.TELEGRAM_CHAT_ID ?? "";
const RESEND_API_KEY = process.env.RESEND_API_KEY ?? "";
/**
 * The OPS alert recipient.
 *
 * 🚨 WHY THERE IS A FALLBACK AT ALL (measured 2026-09-18). `ALERT_EMAIL` is NOT
 * set in the Vercel project — verified against the live env list, 58 keys, and it
 * is not one of them, while `RESEND_API_KEY` IS set and `rippackscity.com` is a
 * VERIFIED Resend sending domain. So the only thing standing between a working
 * second alert channel and a mute one was an unset variable, and the sentinel's
 * `sendEmail()` returned `not_configured` on **18 of 18** recorded runs.
 *
 * ⛔ That is not a cosmetic gap: `lib/sentinel/alert-delivery.ts` records that on
 * the one CRITICAL sweep that mattered, the single remaining channel returned
 * `telegram-FAILED:http_400 … "message is too long"` — **the alarm reached
 * nobody**, and the estate had no second channel because of this constant.
 *
 * ⭐ THE ACTUAL DEFECT WAS AN INCONSISTENCY, NOT A MISSING VALUE. Three call sites
 * read `ALERT_EMAIL`; exactly ONE (`app/api/check-alerts/route.ts`) carried this
 * fallback and therefore worked, while the sentinel and this shared helper — the
 * whole OPS plane — did not. One address, one place, imported by all three.
 *
 * ⚠ Setting `ALERT_EMAIL` in Vercel still overrides this and is the right way to
 * change the recipient. The literal is only a floor so the channel is never mute
 * by default; the address is already committed elsewhere in this public repo.
 */
export const OPS_ALERT_EMAIL = process.env.ALERT_EMAIL || "tdillonbond@gmail.com";

const ALERT_EMAIL = OPS_ALERT_EMAIL;
// Verified apex sender (same domain alerts-send delivers from). Never the
// onboarding@resend.dev sandbox address.
const OPS_FROM = process.env.RPC_OPS_FROM || "RPC Ops <noreply@rippackscity.com>";

export interface OpsAlertResult {
  suppressed: boolean; // true ⇒ within cooldown, nothing sent
  telegram: boolean;
  email: boolean;
  // ⚠ ADDITIVE (2026-08-30). The booleans keep their exact meaning, so every
  // existing caller is unaffected; these carry WHY a false is false.
  // `undefined` on success. See lib/redact-secrets.ts for why the reason is
  // scrubbed before it is allowed anywhere durable.
  telegramReason?: string;
  emailReason?: string;
}

type Delivery = { ok: true } | { ok: false; reason: string };

async function sendTelegram(text: string): Promise<Delivery> {
  if (!TELEGRAM_BOT_TOKEN || !TELEGRAM_CHAT_ID) return { ok: false, reason: "not_configured" };
  // See lib/telegram-message.ts: an over-long alert is REJECTED, not truncated,
  // by Telegram — so an unbounded message is a silent alert. Observed live on
  // the sentinel 2026-09-11; this sender has the same unbounded shape.
  //
  // ⚠ And a `<` in the text is rejected the same way (observed live on the
  // sentinel 2026-09-19: five hours of `can't parse entities` on one `< 400`
  // in an ack note). This sender's callers pass PLAIN TEXT built from data —
  // smoke-test failure details (which can literally carry Cloudflare's
  // `<!DOCTYPE html>` on an origin outage), data-integrity issue strings,
  // stale-FMV wording — and none of them sends markup (checked 2026-09-19:
  // data-integrity, stale-fmv-monitor, smoke-test), so the text is escaped
  // whole. Telegram gets `parse_mode: "HTML"` for its entity handling; the
  // email channel receives the SAME `text` unescaped, as plain text.
  text = fitTelegramText(escapeTelegramHtml(text));
  try {
    const res = await fetch(`https://api.telegram.org/bot${TELEGRAM_BOT_TOKEN}/sendMessage`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ chat_id: TELEGRAM_CHAT_ID, text, parse_mode: "HTML" }),
    });
    if (!res.ok) {
      const body = redactSecrets((await res.text().catch(() => "")).slice(0, 200));
      console.error("[ops-alert] telegram non-OK", res.status, body);
      return { ok: false, reason: `http_${res.status}: ${body}` };
    }
    return { ok: true };
  } catch (e) {
    const msg = redactSecrets(e instanceof Error ? e.message : String(e));
    console.error("[ops-alert] telegram failed", msg);
    return { ok: false, reason: `threw: ${msg}` };
  }
}

// 2026-11-30 (Trevor: every email carries the RPC logo and branding): ops mail always goes out as
// HTML with the brand header — a caller's own HTML gets the header prepended (unless it already
// carries one), and a text-only alert is wrapped (escaped, whitespace kept) under it.
export function brandedOpsHtml(text: string, html?: string): string {
  if (html) return html.includes("data-rpc-email-brand") ? html : `${emailBrandHeader({ subtitle: "Ops alert", light: true })}${html}`
  const esc = text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
  return `<div style="font-family:Arial,sans-serif;max-width:640px;margin:0 auto">${emailBrandHeader({ subtitle: "Ops alert", light: true })}<pre style="white-space:pre-wrap;font-family:ui-monospace,Menlo,monospace;font-size:13px;line-height:1.45;color:#111;margin:0">${esc}</pre></div>`
}

async function sendEmail(subject: string, text: string, html?: string): Promise<Delivery> {
  if (!RESEND_API_KEY || !ALERT_EMAIL) return { ok: false, reason: "not_configured" };
  try {
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${RESEND_API_KEY}`, "Content-Type": "application/json" },
      body: JSON.stringify({ from: OPS_FROM, reply_to: REPLY_TO, to: [ALERT_EMAIL], subject, text, html: brandedOpsHtml(text, html) }),
    });
    if (!res.ok) {
      const body = redactSecrets((await res.text().catch(() => "")).slice(0, 200));
      console.error("[ops-alert] email non-OK", res.status, body);
      return { ok: false, reason: `http_${res.status}: ${body}` };
    }
    return { ok: true };
  } catch (e) {
    const msg = redactSecrets(e instanceof Error ? e.message : String(e));
    console.error("[ops-alert] email failed", msg);
    return { ok: false, reason: `threw: ${msg}` };
  }
}

/**
 * Push an ops alert to Telegram + email, debounced by `key`.
 * Returns which channels actually accepted the message (or suppressed=true if
 * within the cooldown window). Best-effort: never throws.
 */
export async function sendOpsAlert(opts: {
  key: string;
  subject: string;
  text: string;
  html?: string;
  cooldownMinutes?: number;
}): Promise<OpsAlertResult> {
  const { key, subject, text, html, cooldownMinutes = 180 } = opts;

  // Debounce gate. If the RPC errors, fail OPEN (send) — a broken debounce
  // must not silence a real alert.
  let allowed = true;
  try {
    const { data, error } = await (supabaseAdmin as any).rpc("ops_alert_should_send", {
      p_key: key,
      p_cooldown_minutes: cooldownMinutes,
    });
    if (!error && data === false) allowed = false;
  } catch (e) {
    console.error("[ops-alert] dedup check failed, sending anyway", e instanceof Error ? e.message : String(e));
  }
  if (!allowed) return { suppressed: true, telegram: false, email: false };

  const [tg, em] = await Promise.all([sendTelegram(text), sendEmail(subject, text, html)]);
  if (!tg.ok && !em.ok) {
    // ⚠ The reasons are IN the line now. "BOTH channels failed" on its own is
    // the unfalsifiable shape: it says an alert was lost and nothing about why.
    console.error(
      `[ops-alert] BOTH channels failed for key=${key} — alert not delivered: ${subject} ` +
        `(telegram: ${tg.ok ? "ok" : tg.reason}; email: ${em.ok ? "ok" : em.reason})`,
    );
  }
  return {
    suppressed: false,
    telegram: tg.ok,
    email: em.ok,
    ...(tg.ok ? {} : { telegramReason: tg.reason }),
    ...(em.ok ? {} : { emailReason: em.reason }),
  };
}
