// lib/alerts/pipeline-alert-repeat.ts
//
// When /api/check-alerts tells Trevor about a pipeline problem AGAIN (2026-12-26, "Yes, do both").
//
// Until this date the debounce was keyed on the whole SET of problems, for 60 minutes. Two things
// followed: an unresolved problem was emailed again every hour or two all day, and one problem that
// comes and goes changed the set, so everything else in it was emailed again too. On 12-21 (UTC) that
// was most of 31 ops emails on a 100-a-day Resend plan that also carries sign-in links.
//
// The memory is now per PROBLEM (pipeline + type), in the same table (alert_notifications_sent, one
// row per problem). A problem is sent when:
//   * new       — not told in its repeat window, or never;
//   * worse     — it is critical now and was only high when last told (at once, whatever the window);
//   * reminder  — still open when its window ends: 24 h, or 6 h while critical.
// A problem that clears and comes back inside its window is the same problem: it is not sent again.
// When something is sent anyway, problems past HALF their window ride along, so reminders share an
// email instead of each taking its own.
//
// ⚠ "Worse" is the severity the detector assigns. A rate that climbs inside `high` waits for the
// daily reminder, which carries the current figures.

import crypto from "crypto";

export interface PipelineAlert {
  type: string;
  detail: string;
  pipeline: string;
  severity: string;
}

export type DueReason = "new" | "worse" | "reminder";
export interface DueAlert { alert: PipelineAlert; hash: string; reason: DueReason }
export interface LastTold { alert_hash: string; sent_at: string; severity: string | null }

const HOUR_MS = 3_600_000;
export const REPEAT_HOURS = { high: 24, critical: 6 } as const;

const isCritical = (severity: string | null | undefined): boolean => severity === "critical";
const windowMs = (severity: string): number => (isCritical(severity) ? REPEAT_HOURS.critical : REPEAT_HOURS.high) * HOUR_MS;

// Two detectors put DIFFERENT problems under one pipeline + type and tell them apart only in the
// detail: a browser error by its message, a newly exposed database function by its name. Without
// this a second one would wait out the first one's window. Neither fragment carries a count or a time.
function subjectOf(a: PipelineAlert): string {
  if (a.type === "client_error_burst") return /in 24h: ([\s\S]*?) — first /.exec(a.detail)?.[1] ?? "";
  if (a.type === "secdef_anon_exec_drift") return /allowlist: ([\s\S]*)$/.exec(a.detail)?.[1] ?? "";
  return "";
}

/** The row key of one problem. Severity and counts are deliberately not in it. */
export function alertHash(a: PipelineAlert): string {
  return crypto.createHash("sha256").update(JSON.stringify(["problem", a.pipeline, a.type, subjectOf(a)])).digest("hex");
}

/**
 * Split the open problems into the ones to send now and the ones already told.
 * `told` is null when the memory could not be READ: everything is due (toward a duplicate, never silence).
 */
export function splitDueAlerts(
  hot: PipelineAlert[],
  told: LastTold[] | null,
  nowMs: number,
): { due: DueAlert[]; held: PipelineAlert[] } {
  const last = new Map((told ?? []).map((r) => [r.alert_hash, r]));
  const due: DueAlert[] = [];
  const waiting: Array<{ alert: PipelineAlert; hash: string; age: number }> = [];
  for (const alert of hot) {
    const hash = alertHash(alert);
    const row = last.get(hash);
    const age = row ? nowMs - Date.parse(row.sent_at) : NaN;
    // No row, or a time that cannot be read: not told.
    if (!row || !Number.isFinite(age)) due.push({ alert, hash, reason: "new" });
    else if (isCritical(alert.severity) && !isCritical(row.severity)) due.push({ alert, hash, reason: "worse" });
    else if (age >= windowMs(alert.severity)) due.push({ alert, hash, reason: "reminder" });
    else waiting.push({ alert, hash, age });
  }
  const held: PipelineAlert[] = [];
  for (const w of waiting) {
    if (due.length > 0 && w.age >= windowMs(w.alert.severity) / 2) due.push({ alert: w.alert, hash: w.hash, reason: "reminder" });
    else held.push(w.alert);
  }
  return { due, held };
}
