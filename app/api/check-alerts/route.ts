// app/api/check-alerts/route.ts
// Bearer-protected cron endpoint (INGEST_SECRET_TOKEN).
// 1. Pipeline-health alerts: calls public.get_pipeline_alerts(), emails Trevor
//    on a critical/high problem ONCE, then only when it turns critical or stays
//    open past its repeat window (lib/alerts/pipeline-alert-repeat.ts; the memory
//    is alert_notifications_sent, one row per problem since 2026-12-26).
// 2. (retired 2026-10-14) User FMV alerts are delivered ONLY by the outbox:
//    /api/cron/alerts-dispatch → alert_deliveries → /api/cron/alerts-send.

import { emailBrandHeader } from "@/lib/emails/brand";
import { OPS_ALERT_EMAIL } from "@/lib/ops-alert";
import { NextRequest, NextResponse, after } from "next/server";
import { fitTelegramText } from "@/lib/telegram-message";
import { supabaseAdmin } from "@/lib/supabase";
import { writeInvocationHeartbeat } from "@/lib/pipeline/heartbeat"
import { bearerMatches } from "@/lib/auth/bearer-secret";
import { REPLY_TO } from "@/lib/emails/sender-identity";
import { alertHash, REPEAT_HOURS, splitDueAlerts, type DueAlert, type DueReason, type LastTold, type PipelineAlert } from "@/lib/alerts/pipeline-alert-repeat";

export const maxDuration = 60;

const TOKEN = process.env.INGEST_SECRET_TOKEN ?? "";
const RESEND_KEY = process.env.RESEND_API_KEY ?? "";
const FROM = process.env.RPC_ALERTS_FROM || "RPC Alerts <noreply@rippackscity.com>";
// The literal that used to live here is now OPS_ALERT_EMAIL in lib/ops-alert.ts,
// so the OPS plane has ONE recipient rather than three readings of one env var.
const OPS_EMAIL = OPS_ALERT_EMAIL;
const TELEGRAM_BOT_TOKEN = process.env.TELEGRAM_BOT_TOKEN ?? "";
const TELEGRAM_CHAT_ID = process.env.TELEGRAM_CHAT_ID ?? "";

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));
}

// Per-request cap on the outbound OPS-ALERT calls.
//
// 🚨 An alert dispatcher's output is SILENCE, so a hung delivery is the least
// falsifiable failure shape there is — CLAUDE.md names it the worst sub-class.
// `fetch()` has no default timeout and this work runs in `after()` under
// maxDuration 60, where a kill writes NO terminal row: "no alerts sent" would be
// indistinguishable from "no alerts to send".
//
// ⚠ Measured over 48h, this route is ALREADY exceeding its ceiling: 135 runs,
// avg 9,697 ms, p95 36,255 ms, **max 84,836 ms against a 60,000 ms maxDuration**.
// The sibling alerts-send shows the same shape more starkly (p95 1,644 ms, max
// 58,670 ms — within 1.3s of a kill).
//
// ⚠ Both senders here already try/catch and return { ok: false, error }, so an
// abort is RECORDED as a failed send rather than thrown — the alert failure
// becomes visible instead of silent, which is the entire point.
const ALERT_FETCH_TIMEOUT_MS = 10_000;

async function sendTelegram(text: string): Promise<{ ok: boolean; error?: string }> {
  if (!TELEGRAM_BOT_TOKEN || !TELEGRAM_CHAT_ID) {
    return { ok: false, error: "TELEGRAM_BOT_TOKEN/CHAT_ID not configured" };
  }
  // ⚠ BOUNDED 2026-09-12 (register #77). Telegram REJECTS a message over 4,096
  // characters with HTTP 400 rather than truncating it, and this text GROWS WITH
  // THE INCIDENT — `buildPipelineAlertTelegram` caps the LINE COUNT at 12 but each
  // line embeds an unbounded `detail`. Measured live 2026-09-12 with 13 active
  // alerts: ~3,250 characters, **79 % of the cap**, longest single detail 574.
  // One more verbose alert and the send 400s, so the alarm goes silent exactly
  // when the fleet is worst. `fitTelegramText` truncates with a VISIBLE notice;
  // it is a no-op below the limit.
  text = fitTelegramText(text);
  try {
    const res = await fetch(
      `https://api.telegram.org/bot${TELEGRAM_BOT_TOKEN}/sendMessage`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ chat_id: TELEGRAM_CHAT_ID, text, parse_mode: "HTML" }),
        signal: AbortSignal.timeout(ALERT_FETCH_TIMEOUT_MS),
      }
    );
    if (!res.ok) {
      const body = await res.text().catch(() => "");
      return { ok: false, error: `Telegram ${res.status}: ${body.slice(0, 200)}` };
    }
    return { ok: true };
  } catch (err: any) {
    return { ok: false, error: err?.message ?? String(err) };
  }
}

const REASON_LABEL: Record<DueReason, string> = { new: "New", worse: "Now critical", reminder: "Still open" };
const heldNames = (held: PipelineAlert[]): string => [...new Set(held.map((a) => a.pipeline))].join(", ");

function buildPipelineAlertTelegram(due: DueAlert[], held: PipelineAlert[]): string {
  const header = `🚨 <b>RPC Pipeline Alert</b> — ${due.length} to report`;
  const lines = due.slice(0, 12).map(({ alert: a, reason }) => {
    const sevTag = a.severity === "critical" ? "🔴" : "🟠";
    return `${sevTag} ${REASON_LABEL[reason]}: <b>${escapeHtml(a.pipeline)}</b> · ${escapeHtml(a.type)} — ${escapeHtml(a.detail)}`;
  });
  const truncated = due.length > 12 ? `\n…and ${due.length - 12} more` : "";
  const already = held.length > 0 ? `\nAlready reported, still open: ${escapeHtml(heldNames(held))}` : "";
  return `${header}\n${lines.join("\n")}${truncated}${already}`;
}

async function sendEmail(to: string, subject: string, html: string): Promise<{ ok: boolean; error?: string }> {
  if (!RESEND_KEY) return { ok: false, error: "RESEND_API_KEY not configured" };
  try {
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${RESEND_KEY}`, "Content-Type": "application/json" },
      body: JSON.stringify({ from: FROM, reply_to: REPLY_TO, to, subject, html }),
      signal: AbortSignal.timeout(ALERT_FETCH_TIMEOUT_MS),
    });
    if (!res.ok) {
      const text = await res.text().catch(() => "");
      return { ok: false, error: `Resend ${res.status}: ${text.slice(0, 200)}` };
    }
    return { ok: true };
  } catch (err: any) {
    return { ok: false, error: err?.message ?? String(err) };
  }
}

function buildPipelineAlertHtml(due: DueAlert[], held: PipelineAlert[]): string {
  const rows = due
    .map(
      ({ alert: a, reason }) => `
      <tr>
        <td style="padding:6px 10px;border:1px solid #26262d;font-size:12px;color:#fff;">${REASON_LABEL[reason]}</td>
        <td style="padding:6px 10px;border:1px solid #26262d;color:${a.severity === "critical" ? "#ef4444" : "#f59e0b"};font-weight:700;text-transform:uppercase;font-size:11px;letter-spacing:0.08em;">${escapeHtml(a.severity)}</td>
        <td style="padding:6px 10px;border:1px solid #26262d;font-family:ui-monospace,Menlo,monospace;font-size:12px;color:#fff;">${escapeHtml(a.pipeline)}</td>
        <td style="padding:6px 10px;border:1px solid #26262d;font-size:12px;color:#cbd5e1;">${escapeHtml(a.type)}</td>
        <td style="padding:6px 10px;border:1px solid #26262d;font-size:12px;color:#9ca3af;">${escapeHtml(a.detail)}</td>
      </tr>`
    )
    .join("");
  return `<!doctype html><html><body style="margin:0;padding:24px;background:#0b0b0d;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;color:#e8e8ea;">
  <div style="max-width:720px;margin:0 auto;background:#15151a;border:1px solid #26262d;border-radius:12px;overflow:hidden;">
    <div style="padding:20px 24px;border-bottom:1px solid #26262d;">
      ${emailBrandHeader({ subtitle: "Pipeline alert" })}
      <div style="font-size:12px;letter-spacing:0.18em;color:#ef4444;text-transform:uppercase;font-weight:700;">RPC Pipeline Alert</div>
      <h1 style="margin:8px 0 0;font-size:20px;font-weight:700;color:#fff;">${due.length} pipeline alert${due.length === 1 ? "" : "s"}</h1>
      <div style="margin-top:4px;font-size:13px;color:#9ca3af;">Generated by get_pipeline_alerts() — ${new Date().toISOString()}</div>
    </div>
    <div style="padding:16px 24px;">
      <table style="width:100%;border-collapse:collapse;font-size:12px;">
        <thead><tr>
          <th style="padding:6px 10px;border:1px solid #26262d;text-align:left;color:#9ca3af;">Status</th>
          <th style="padding:6px 10px;border:1px solid #26262d;text-align:left;color:#9ca3af;">Severity</th>
          <th style="padding:6px 10px;border:1px solid #26262d;text-align:left;color:#9ca3af;">Pipeline</th>
          <th style="padding:6px 10px;border:1px solid #26262d;text-align:left;color:#9ca3af;">Type</th>
          <th style="padding:6px 10px;border:1px solid #26262d;text-align:left;color:#9ca3af;">Detail</th>
        </tr></thead>
        <tbody>${rows}</tbody>
      </table>
${held.length > 0 ? `      <div style="margin-top:16px;font-size:12px;color:#9ca3af;">Already reported, still open: ${escapeHtml(heldNames(held))}</div>` : ""}
      <div style="margin-top:16px;font-size:12px;color:#6b7280;">
        Each problem is sent once, again at once if it turns critical, and then every ${REPEAT_HOURS.high} hours while it stays open (every ${REPEAT_HOURS.critical} hours if critical).
      </div>
    </div>
  </div>
</body></html>`;
}

async function processPipelineAlerts(): Promise<{
  alerts_active: number;
  alerts_critical_or_high: number;
  // 2026-12-26: which problems went out ("new|pipeline|type"), and how many open ones were held as
  // already told. The memory table keeps only the newest send per problem, so this is the history.
  notified?: string[];
  alerts_held?: number;
  emails_sent: number;
  telegrams_sent: number;
  debounced: boolean;
  error?: string;
  channel_errors?: { email?: string; telegram?: string };
  // R123 (2026-09-20): the debounce marker's own failures. Neither one silences
  // the alert (a missed ops alert is worse than a duplicate), but both are
  // reported, and a failed WRITE fails the run — the next tick WILL re-send.
  debounce_error?: string;
}> {
  const { data, error } = await (supabaseAdmin as any).rpc("get_pipeline_alerts");
  if (error) {
    console.log(`[check-alerts] get_pipeline_alerts err: ${error.message}`);
    return { alerts_active: 0, alerts_critical_or_high: 0, emails_sent: 0, telegrams_sent: 0, debounced: false, error: error.message };
  }
  // ⚠ FAIL CLOSED ON SHAPE — this is the sub-class whose failure output is SILENCE.
  //
  // get_pipeline_alerts returns scalar `jsonb` (pg_proc, verified 2026-08-25), NOT
  // SETOF, so `data` is whatever that jsonb happens to be. The old
  // `Array.isArray(data) ? data : []` turned ANY non-array into an EMPTY alert
  // list — and an empty list means hot.length === 0, so: no email, no Telegram,
  // `alerts_active: 0`, and `p_ok: true` on the pipeline_runs row (p_ok is
  // `!pipelineAlerts.error`, and the coercion sets no error). A read that did not
  // work would render as "nothing is wrong" on the one instrument whose entire job
  // is to say when something is, and nothing downstream could tell the difference.
  // The `error` branch above is already honest; only this path was not.
  //
  // ⚠ Structurally an array TODAY — the body is
  //   coalesce(get_pipeline_alerts_core(), '[]') || coalesce(check_edge_fn_http_failures(...), '[]')
  // — so this is PROSPECTIVE hardening, not a live repair. ⚠ Verified by READING
  // prosrc rather than by calling it: this function's core is exactly what times
  // out during a disk-IO spell, and one was in progress when this was written.
  //
  // Reported as an `error` so p_ok goes FALSE and p_error names the shape. Only
  // the TYPE is recorded, never the payload.
  if (!Array.isArray(data)) {
    const shape = data === null ? "null" : typeof data;
    console.log(`[check-alerts] get_pipeline_alerts returned a non-array payload (${shape}) — no alert evaluated`);
    return {
      alerts_active: 0,
      alerts_critical_or_high: 0,
      emails_sent: 0,
      telegrams_sent: 0,
      debounced: false,
      error: `get_pipeline_alerts returned an unexpected payload shape (${shape}, expected array)`,
    };
  }
  const allAlerts: PipelineAlert[] = data as PipelineAlert[];
  const hot = allAlerts.filter((a) => a.severity === "critical" || a.severity === "high");

  if (hot.length === 0) {
    return { alerts_active: allAlerts.length, alerts_critical_or_high: 0, emails_sent: 0, telegrams_sent: 0, debounced: false };
  }

  const { data: toldRows, error: toldError } = await (supabaseAdmin as any)
    .from("alert_notifications_sent")
    .select("alert_hash, sent_at, severity")
    .in("alert_hash", hot.map(alertHash));
  // A failed read, or an answer that is not a list, is not "never told". Send anyway (fail toward the
  // duplicate, never toward silence) and say so in the run row.
  const debounceReadError: { message: string } | null = toldError ?? (Array.isArray(toldRows) ? null : { message: "unexpected payload shape" });
  if (debounceReadError) {
    console.log(`[check-alerts] debounce read failed (${debounceReadError.message}) — sending without the debounce`);
  }
  const { due, held } = splitDueAlerts(hot, debounceReadError ? null : (toldRows as LastTold[]), Date.now());

  if (due.length === 0) {
    console.log(`[check-alerts] ${hot.length} open problem(s), all already reported — nothing sent`);
    return { alerts_active: allAlerts.length, alerts_critical_or_high: hot.length, alerts_held: held.length, emails_sent: 0, telegrams_sent: 0, debounced: true };
  }

  const topNames = due
    .slice(0, 3)
    .map((d) => d.alert.pipeline)
    .join(", ");
  const stillOpen = due.every((d) => d.reason === "reminder") ? " still open" : "";
  const subject = `[RPC] ${due.length} pipeline alert${due.length === 1 ? "" : "s"}${stillOpen}: ${topNames}${due.length > 3 ? "…" : ""}`;

  const [emailRes, telegramRes] = await Promise.all([
    sendEmail(OPS_EMAIL, subject, buildPipelineAlertHtml(due, held)),
    sendTelegram(buildPipelineAlertTelegram(due, held)),
  ]);

  const channel_errors: { email?: string; telegram?: string } = {};
  if (!emailRes.ok) channel_errors.email = emailRes.error;
  if (!telegramRes.ok) channel_errors.telegram = telegramRes.error;

  if (!emailRes.ok && !telegramRes.ok) {
    console.log(`[check-alerts] pipeline notify failed on all channels — email:${emailRes.error} telegram:${telegramRes.error}`);
    return {
      alerts_active: allAlerts.length,
      alerts_critical_or_high: hot.length,
      emails_sent: 0,
      telegrams_sent: 0,
      debounced: false,
      error: `all channels failed`,
      channel_errors,
    };
  }

  // R123: this write used to be awaited with no error binding — a rejected
  // marker meant the SAME alert set went out again every tick for an hour, and
  // the run row said ok=true.
  // One row per problem. Two rows of one problem (same key) would make the upsert touch a row twice,
  // which Postgres refuses, so the last one per key is written, critical winning.
  const sentAt = new Date().toISOString();
  const markers = new Map<string, Record<string, unknown>>();
  for (const { alert: a, hash } of due) {
    if (markers.get(hash)?.severity === "critical") continue;
    markers.set(hash, {
      alert_hash: hash,
      sent_at: sentAt,
      severity: a.severity,
      pipeline_count: 1,
      body_preview: `${a.severity}|${a.pipeline}|${a.type}`.slice(0, 500),
    });
  }
  const { error: debounceWriteError } = await (supabaseAdmin as any)
    .from("alert_notifications_sent")
    .upsert([...markers.values()], { onConflict: "alert_hash" });
  if (debounceWriteError) {
    console.log(`[check-alerts] debounce marker write failed (${debounceWriteError.message}) — the next tick will re-send these`);
  }
  const debounce_error =
    debounceWriteError
      ? `debounce marker write: ${debounceWriteError.message}`
      : debounceReadError
        ? `debounce read: ${debounceReadError.message}`
        : undefined;

  console.log(
    `[check-alerts] pipeline notify — ${due.length} sent, ${held.length} already reported; email=${emailRes.ok ? "ok" : "fail"} telegram=${telegramRes.ok ? "ok" : "fail"}`
  );

  return {
    alerts_active: allAlerts.length,
    alerts_critical_or_high: hot.length,
    notified: due.map((d) => `${d.reason}|${d.alert.pipeline}|${d.alert.type}`),
    alerts_held: held.length,
    emails_sent: emailRes.ok ? 1 : 0,
    telegrams_sent: telegramRes.ok ? 1 : 0,
    debounced: false,
    ...(Object.keys(channel_errors).length > 0 ? { channel_errors } : {}),
    ...(debounce_error ? { debounce_error } : {}),
    // A failed marker WRITE fails the run: the alerts went out, but the debounce
    // that stops them going out again did not land.
    ...(debounceWriteError ? { error: debounce_error } : {}),
  };
}

export async function GET(req: NextRequest) {
  const auth = req.headers.get("authorization") ?? "";
  if (!TOKEN || !bearerMatches(auth, "INGEST_SECRET_TOKEN")) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  const startedAt = new Date().toISOString();

  // 202 + after(): the alert sweep does pipeline-alert work plus
  // outbound email/Telegram and can exceed cron-job.org's 30s client cap under
  // DB saturation. Auth stays sync; the sweep + log_pipeline_run move into
  // after(). The email/Telegram sends and the pipeline_runs row are the real
  // signal, not the HTTP status. Returns 202 immediately.
  after(async () => {
    // Invocation heartbeat, written BEFORE the work and awaited.
    //
    // 🚨 THIS IS THE ALERTING ROUTE, WHICH MAKES A KILL THE WORST CASE ON THE
    // FLEET. `try/catch` cannot catch a `maxDuration` kill; the 202 has already
    // told cron-job.org this succeeded; and the OUTPUT of a killed tick is
    // SILENCE — no email, no Telegram, no `pipeline_runs` row. An alerting
    // pipeline that fails by going quiet is unfalsifiable from the outside,
    // which is precisely the class CLAUDE.md names as the worst honesty
    // sub-shape. The marker is the only thing that can say it started.
    //
    // ⭐ SELECTED ON MEASURED MARGIN: over the 73 h retained (read 2026-09-02)
    // the p90 is a quiet 2,242 ms but the maximum is **37,415 ms — 62% of this
    // route's 60,000 ms wall.** The route's own comment already says the sweep
    // "can exceed cron-job.org's 30s client cap under DB saturation"; the wall
    // is the next ceiling up, and the tail is over half of it.
    await writeInvocationHeartbeat({
      pipeline: "check-alerts",
      startedAtMs: Date.parse(startedAt),
    });
   try {
    const pipelineAlerts = await processPipelineAlerts();

    // 2026-10-14: this route no longer delivers USER FMV alerts. It used to read
    // check_triggered_fmv_alerts and email them itself with its own 6-hour
    // cooldown, beside the canonical outbox (/api/cron/alerts-dispatch →
    // dispatch_triggered_fmv_alerts → alert_deliveries → /api/cron/alerts-send).
    // Two senders meant: (1) the outbox's fire-on-transition rule could not
    // hold — this path re-sent every 6 h while a condition held; (2) a Top Shot
    // Sniper link on every alert whatever the collection; (3) no verified-
    // channel routing. The outbox is now the only sender; this route is the
    // OPS pipeline-alert plane only.
    const pipelineNotifications = (pipelineAlerts.emails_sent ?? 0) + (pipelineAlerts.telegrams_sent ?? 0);
    await (supabaseAdmin as any).rpc("log_pipeline_run", {
      p_pipeline: "check-alerts",
      p_started_at: startedAt,
      p_rows_found: pipelineAlerts.alerts_active ?? 0,
      p_rows_written: pipelineNotifications,
      p_ok: !pipelineAlerts.error,
      p_error: pipelineAlerts.error ?? null,
      p_extra: { pipeline_alerts: pipelineAlerts },
    });
   } catch (e) {
     // 2026-06-11: top-level fatal-catch — a throw anywhere in the after() body
     // (processPipelineAlerts internals) previously left NO pipeline_runs row, so a real
     // failure looked like silence while cron-job.org acked green. Always log.
     try {
       await (supabaseAdmin as any).rpc("log_pipeline_run", {
         p_pipeline: "check-alerts",
         p_started_at: startedAt,
         p_rows_found: 0,
         p_rows_written: 0,
         p_ok: false,
         p_error: `fatal: ${e instanceof Error ? e.message : String(e)}`,
         p_extra: { fatal: true },
       });
     } catch {
       // best-effort
     }
   }
  });

  return NextResponse.json(
    { ok: true, accepted: true, pipeline: "check-alerts" },
    { status: 202 }
  );
}
