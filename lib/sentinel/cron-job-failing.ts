/**
 * A pg_cron job that fails EVERY run — as a sentinel arm.
 *
 * ── WHY (2026-11-22) ────────────────────────────────────────────────────────
 * `rpc-portfolio-snapshot-packs` (pg_cron 901) shipped 11-21 and FAILED both of its
 * runs (`invalid transaction termination` — a `SET …;` prefix made its CALL a
 * transaction block). 0 of 58 portfolio snapshots got a pack value, and nothing
 * said so: the fleet-level `pg_cron Failures (6h)` arm fires at ≥ 10 failures in
 * 6 h across the instance, and a twice-a-day job failing every run contributes 1
 * per window. `check_pgcron_recent_failures()` named it correctly — and had no
 * caller that alerts. The 11-22 overnight pass did not see it either.
 *
 * ── WHAT IT FLAGS ───────────────────────────────────────────────────────────
 * From `check_pgcron_recent_failures(p_window)` — jobs whose LATEST run failed —
 * the ones whose EVERY run in the window failed, with at least `minRuns` runs.
 * The window is 48 h so a daily job that fails twice in a row is caught; a job
 * whose period exceeds the window, or that ran once, cannot be told apart from a
 * one-off and is not flagged (it stays visible to the fleet arm).
 * An intermittent job (latest failed, some succeeded) is not this arm's question.
 *
 * ── SECOND CLASS: A SLOW JOB WHOSE LATEST RUN FAILED (2026-12-24) ───────────
 * On 12-23 `rpc-allday-pull-sales-naming` (daily, 12:27 PM PT) got `job startup
 * timeout`: pg_cron never started it, so the body's own `pipeline_runs` row was
 * never written and that day's work did not happen. This arm read "0 jobs failed
 * every run (1 with a failed latest run)" and stayed green, because 1 of 2 runs
 * failed; an audit found it by hand eleven hours later. For a job that runs every
 * few minutes a failed latest run heals at the next tick. For one that runs at
 * most `SLOW_MAX_RUNS` times in the window (every 12 hours or slower over 48 h)
 * it is a missed slot that nothing retries, so it is named here. It clears when
 * the job's next scheduled run succeeds; a manual re-run does not write
 * `cron.job_run_details` and does not clear it.
 *
 * ── WHY IT WARNS AND NEVER PAGES ────────────────────────────────────────────
 * A job that never succeeds is real and silent, but it is a lane defect for a
 * human to read, not a 3 am incident. An unreadable payload is UNMEASURED, never
 * clean: a failed read must not render as "no failing jobs".
 */

export type CronFailingRow = {
  jobname?: string | null
  latest_status?: string | null
  last_run?: string | null
  fails_in_window?: number | string | null
  runs_in_window?: number | string | null
  last_fail_message?: string | null
}

export type CronFailingVerdict = { status: "ok" | "warn"; detail: string; value?: number }

const num = (v: unknown): number | null => {
  const n = typeof v === "string" ? Number(v) : typeof v === "number" ? v : NaN
  return Number.isFinite(n) ? n : null
}

/** Runs in the window at or under which a job counts as slow (12-hourly or slower over 48 h). */
export const SLOW_MAX_RUNS = 4

export function summariseCronJobsFailing(
  payload: unknown,
  windowLabel = "48h",
  minRuns = 2,
  nowMs: number = Date.now(),
): CronFailingVerdict {
  if (!Array.isArray(payload)) {
    return {
      status: "warn",
      detail:
        "UNMEASURED — check_pgcron_recent_failures returned no readable rows, so jobs failing " +
        "every run were not evaluated. This is an unreadable result, not zero failing jobs.",
    }
  }
  const always: Array<{ name: string; runs: number; msg: string }> = []
  const missed: Array<{ name: string; runs: number; fails: number; msg: string; ago: string }> = []
  for (const r of payload as CronFailingRow[]) {
    if (!r || typeof r !== "object") continue
    const runs = num(r.runs_in_window)
    const fails = num(r.fails_in_window)
    if (runs == null || fails == null) continue
    if (r.latest_status !== "failed") continue
    const msg = String(r.last_fail_message ?? "")
      .replace(/\s+/g, " ")
      .replace(/^ERROR:\s*/, "")
      .slice(0, 90)
    const name = String(r.jobname ?? "?")
    if (runs >= minRuns && fails >= runs) {
      always.push({ name, runs, msg })
      continue
    }
    // A slow job's failed latest run is a missed slot. `runs >= 1` keeps a row
    // with no runs at all (which cannot have a latest run) out of the claim.
    if (runs >= 1 && runs <= SLOW_MAX_RUNS && fails >= 1) {
      // The age is stated only when `last_run` is a readable time: `new Date(null)`
      // is the epoch, which would print an age of half a million hours.
      const t = typeof r.last_run === "string" ? new Date(r.last_run).getTime() : NaN
      const hours = Number.isFinite(t) ? (nowMs - t) / 3_600_000 : NaN
      const ago = Number.isFinite(hours) && hours >= 0 ? `, ${hours.toFixed(1)}h ago` : ""
      missed.push({ name, runs, fails, msg, ago })
    }
  }
  if (always.length === 0 && missed.length === 0) {
    return {
      status: "ok",
      detail:
        `0 pg_cron jobs failed every run in ${windowLabel} (${payload.length} with a failed latest run); ` +
        `0 of those run ${SLOW_MAX_RUNS} times or fewer in the window.`,
      value: 0,
    }
  }
  const parts: string[] = []
  if (always.length > 0) {
    always.sort((a, b) => b.runs - a.runs || a.name.localeCompare(b.name))
    const list = always
      .slice(0, 5)
      .map((j) => `${j.name} (${j.runs}/${j.runs} failed: ${j.msg})`)
      .join("; ")
    const more = always.length > 5 ? ` …and ${always.length - 5} more` : ""
    parts.push(
      `${always.length} pg_cron job(s) failed EVERY run in ${windowLabel} — a lane that never ` +
        `succeeds: ${list}${more}. Read the job's command and return_message before anything else.`,
    )
  }
  if (missed.length > 0) {
    missed.sort((a, b) => a.name.localeCompare(b.name))
    const list = missed
      .slice(0, 5)
      .map((j) => `${j.name} (${j.fails} of ${j.runs} run(s) failed${j.ago}: ${j.msg})`)
      .join("; ")
    const more = missed.length > 5 ? ` …and ${missed.length - 5} more` : ""
    parts.push(
      `${missed.length} slow pg_cron job(s) (${SLOW_MAX_RUNS} runs or fewer in ${windowLabel}) had the LATEST ` +
        `run fail — that slot's work did not happen and nothing retries it before the next slot: ` +
        `${list}${more}. Clears when the next scheduled run succeeds; a manual re-run does not clear it.`,
    )
  }
  return {
    status: "warn",
    detail: parts.join(" "),
    value: always.length + missed.length,
  }
}
