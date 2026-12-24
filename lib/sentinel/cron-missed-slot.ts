/**
 * A slow pg_cron job whose slot passed with NO run row — as a sentinel arm.
 *
 * ── WHY (2026-12-24) ────────────────────────────────────────────────────────
 * `pg_cron Job Failing Every Run` reads `cron.job_run_details` for jobs whose
 * latest run FAILED. A slot pg_cron never dispatched writes no row at all, so
 * that arm has nothing to read. The job's own `pipeline_runs` row is not written
 * either, and Pipeline Silence only watches pipelines that log. A daily job that
 * simply did not fire was visible to nothing.
 *
 * ── WHAT IT FLAGS ───────────────────────────────────────────────────────────
 * `check_pgcron_missed_slots()` works out, for every active job that fires at
 * most twice on a day it fires (once or twice a day, weekly), the latest slot
 * that has come due, and names the job when its newest run row is older than
 * that slot. A failed run IS a row: that job belongs to the sibling arm.
 *
 * ── WHAT IT DOES NOT COVER, STATED IN THE DETAIL EVERY SWEEP ────────────────
 *   • a schedule the reader cannot parse (the `N seconds` form, `$`, names):
 *     counted and NAMED, never dropped;
 *   • a job that has had no slot since it was first seen under its current
 *     schedule (new, re-scheduled, or switched back on);
 *   • the stretch before a restart: the first sweep, a gap longer than one sweep
 *     reads, or a run log that restarted. The database restarts every clock and
 *     says `reseeded`; a restart that is not the first sweep is a WARN here,
 *     because slots in that stretch were not judged.
 * Jobs that fire more often than twice a day are not this arm's question: a
 * missed tick there heals at the next one, and Pipeline Silence and the
 * continuity arms watch the lanes that matter.
 *
 * ── WHY IT WARNS AND NEVER PAGES ────────────────────────────────────────────
 * A missed slot is a day's work that did not happen: for a human to read in the
 * morning, not a 3 am incident. An unreadable payload is UNMEASURED, never
 * clean: a failed read must not render as "no missed slots".
 */

export type CronMissedSlotRow = {
  jobname?: string | null
  schedule?: string | null
  slot?: string | null
  last_run_at?: string | null
}

export type CronMissedSlotPayload = {
  active_jobs?: number | string | null
  watched_jobs?: number | string | null
  unreadable?: number | string | null
  unreadable_names?: unknown
  unseen?: number | string | null
  due?: number | string | null
  missed_count?: number | string | null
  missed?: unknown
  runs_read?: number | string | null
  reseeded?: boolean | null
  minutes_since_last_read?: number | string | null
}

export type CronMissedSlotVerdict = { status: "ok" | "warn"; detail: string; value?: number }

const num = (v: unknown): number | null => {
  if (typeof v === "number" && Number.isFinite(v)) return v
  if (typeof v === "string" && v.trim() !== "" && Number.isFinite(Number(v))) return Number(v)
  return null
}

/** Hours between a readable time and now; null when the time is not readable. */
const hoursAgo = (v: unknown, nowMs: number): number | null => {
  if (typeof v !== "string" || v === "") return null
  const t = new Date(v).getTime()
  if (!Number.isFinite(t)) return null
  const h = (nowMs - t) / 3_600_000
  return h >= 0 ? h : null
}

const UNMEASURED =
  "UNMEASURED — check_pgcron_missed_slots returned no readable result, so scheduled slots with no run " +
  "were not evaluated. This is an unreadable result, not zero missed slots."

export function summariseCronMissedSlots(payload: unknown, nowMs: number = Date.now()): CronMissedSlotVerdict {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    return { status: "warn", detail: UNMEASURED }
  }
  const p = payload as CronMissedSlotPayload
  const active = num(p.active_jobs)
  const watched = num(p.watched_jobs)
  const due = num(p.due)
  const missedCount = num(p.missed_count)
  if (active == null || watched == null || due == null || missedCount == null || !Array.isArray(p.missed)) {
    return { status: "warn", detail: UNMEASURED }
  }
  // The estate has hundreds of schedules. Zero read, or none recognised as slow,
  // is the reader not working, and "0 missed" out of it would be a claim about
  // jobs that were never looked at.
  if (active === 0 || watched === 0) {
    return {
      status: "warn",
      detail:
        `UNMEASURED — the schedule reader saw ${active} active pg_cron job(s) and recognised ${watched} as ` +
        `once-or-twice-a-day, so no slot was checked. This is the check not reading the schedules, not zero missed slots.`,
    }
  }

  const unreadable = num(p.unreadable) ?? 0
  const names = Array.isArray(p.unreadable_names) ? p.unreadable_names.filter((n): n is string => typeof n === "string") : []
  const unreadNote =
    unreadable > 0
      ? ` ${unreadable} schedule(s) could not be read and are NOT watched here: ` +
        `${names.length > 0 ? names.slice(0, 5).join(", ") : "names not returned"}` +
        `${names.length > 5 || unreadable > Math.max(names.length, 5) ? " …and more" : ""}.`
      : ""
  const unseen = num(p.unseen) ?? 0
  const unseenNote = unseen > 0 ? ` ${unseen} watched job(s) have no first-seen record and were not judged.` : ""
  const sinceRead = num(p.minutes_since_last_read)
  const scope = `${watched} once-or-twice-a-day job(s) watched of ${active} active`

  if (p.reseeded === true) {
    if (sinceRead == null) {
      // The first sweep ever: there was nothing before it to judge.
      return {
        status: "ok",
        detail:
          `Watching started this sweep: ${scope}. No slot before now is judged; a daily job is first ` +
          `checked after its next slot.${unreadNote}`,
        value: 0,
      }
    }
    return {
      status: "warn",
      detail:
        `UNMEASURED for the stretch since the last read ${Math.round(sinceRead)} min ago — the pg_cron run log moved ` +
        `further than one sweep reads (or restarted), so every job's clock was restarted and slots in that stretch ` +
        `were NOT judged. ${scope}. Clears at the next sweep.${unreadNote}`,
    }
  }

  if (missedCount === 0) {
    const notYet = watched - due
    const runsRead = num(p.runs_read)
    return {
      status: "ok",
      detail:
        `0 of ${due} due slot(s) missed (${scope}` +
        `${notYet > 0 ? `; ${notYet} have had no slot since they were first seen under their current schedule` : ""}` +
        `${runsRead != null && sinceRead != null ? `; ${runsRead} run row(s) read since the last sweep ${Math.round(sinceRead)} min ago` : ""}` +
        `).${unseenNote}${unreadNote}`,
      value: 0,
    }
  }

  const rows = (p.missed as CronMissedSlotRow[]).filter((r) => r && typeof r === "object")
  const list = rows
    .slice(0, 5)
    .map((r) => {
      const slotAge = hoursAgo(r.slot, nowMs)
      const runAge = hoursAgo(r.last_run_at, nowMs)
      const slot = slotAge != null ? `slot ${slotAge.toFixed(1)}h ago` : "slot time unreadable"
      const run = runAge != null ? `newest run ${runAge.toFixed(1)}h ago` : "no run seen since watching began"
      return `${String(r.jobname ?? "?")} (${String(r.schedule ?? "?")}; ${slot}; ${run})`
    })
    .join("; ")
  const more = missedCount > Math.min(rows.length, 5) ? ` …and ${missedCount - Math.min(rows.length, 5)} more` : ""
  return {
    status: "warn",
    detail:
      `${missedCount} of ${due} due slot(s) passed with NO pg_cron run row — the job was never started, so that ` +
      `slot's work did not happen and nothing retries it: ${list}${more}. Clears when the job next runs on its ` +
      `schedule; running its function by hand writes no pg_cron row and does not clear it. (${scope}.)` +
      `${unseenNote}${unreadNote}`,
    value: missedCount,
  }
}
