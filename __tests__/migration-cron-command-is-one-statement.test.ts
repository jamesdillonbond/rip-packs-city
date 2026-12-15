import { describe, it, expect } from "vitest"
import { migrationFiles } from "./helpers/migration-defs"
import { stripSqlComments } from "../scripts/lib/strip-sql-comments.mjs"

// A pg_cron command of the shape `SET statement_timeout = '300s'; SELECT …` can FREEZE THE WHOLE SCHEDULER for the
// rest of its run (measured 2026-11-30, docs/reference/database.md "a `SET …; SELECT …` pg_cron command CAN FREEZE
// THE WHOLE SCHEDULER"). In libpq mode the launcher, having read the first result (the SET) on its own, waits
// SYNCHRONOUSLY for the second: on 11-29 / 11-30 NO job started for 231 s / 100 s after 2:23 AM PT (job 632), and
// job 466 did the same at ~6:06 AM PT. Every minute lane due in the gap failed `job startup timeout`.
//
// The remedy is a budget from the ROLE (cron_heavy, 600 s) and a ONE-statement command (20261130151849 /
// 20261130152200). This guard bans the shape in new migrations: a cron.schedule / cron.schedule_in_database /
// cron.alter_job(command := …) whose command starts with SET and carries another statement after the `;`.
//
// POPULATION: every migration newer than CUTOFF (the 39 older SET-prefixed postgres jobs are live history; moving them
// is a per-job decision, not a lint). Comments are stripped, so a REVERT recipe quoting the old shape is not a hit.

const CUTOFF = "20261130151848" // just before the first fix; both fixes are inside the population

/** pg_cron command texts a migration schedules or alters to. */
export function cronCommands(sql: string): string[] {
  const code = stripSqlComments(sql) as string
  const out: string[] = []
  const lit = String.raw`(\$([A-Za-z_]*)\$([\s\S]*?)\$\2\$|'((?:[^']|'')*)')`
  // cron.schedule('name', 'sched', <cmd>) · cron.schedule('sched', <cmd>) · cron.schedule_in_database('name','sched',<cmd>,…)
  const sched = new RegExp(String.raw`cron\.schedule(?:_in_database)?\s*\(\s*(?:'(?:[^']|'')*'\s*,\s*)?'(?:[^']|'')*'\s*,\s*` + lit, "gi")
  for (const m of code.matchAll(sched)) out.push(m[3] ?? (m[4] ?? "").replace(/''/g, "'"))
  const alter = new RegExp(String.raw`cron\.alter_job\s*\([^;]*?command\s*:=\s*` + lit, "gi")
  for (const m of code.matchAll(alter)) out.push(m[3] ?? (m[4] ?? "").replace(/''/g, "'"))
  return out
}

/**
 * True when the command carries more than one statement (`a; b`). 2026-11-30, widened from SET-prefixed only: jobid 62
 * (`SELECT a(); SELECT b()`, no SET) froze the scheduler 4× in 3 days — the hazard is ANY multi-statement command.
 * Naive on purpose: a `;` inside a string literal in a cron command would be a false positive, and none exists.
 */
export function isSetPrefixedMultiStatement(cmd: string): boolean {
  const t = cmd.trim()
  const firstSemi = t.indexOf(";")
  return firstSemi >= 0 && t.slice(firstSemi + 1).trim().length > 0
}

const newFiles = () => migrationFiles().filter((f) => /^\d{14}_/.test(f.name) && f.name.slice(0, 14) > CUTOFF)

/**
 * Applied migrations that scheduled the banned shape and were UNSCHEDULED by a later migration before the job ever ran.
 * The applied file must stay committed verbatim (migration parity), so it is exempt only while the named superseding
 * migration exists and unschedules the same job name — asserted below, so the exemption cannot outlive its reason.
 */
export const SUPERSEDED: Record<string, { by: string; job: string }> = {
  // 2026-12-02 ~12:26 AM PT: job 972 scheduled with `SET statement_timeout = '600s'; INSERT …`; replaced ~12:27 AM PT
  // (first run was 4:51 AM PT) by a cron_heavy one-statement job. This guard caught it before the push.
  "20261202082545_audit_20261202_weekly_quiet_hour_topshot_realign.sql": {
    by: "20261202082709_audit_20261202_weekly_realign_runs_as_cron_heavy_single_statement.sql",
    job: "rpc-weekly-topshot-realign",
  },
  // 2026-12-06 ~12:20 PM PT: job 979 re-scheduled with `SET statement_timeout = '300s'; SELECT …`; replaced ~12:26 PM PT
  // (first run would have been 3:15 PM PT) by a cron_heavy one-statement job (981). This guard caught it on CI, after
  // the push: the local run that preceded the push did not include this file.
  "20261206201643_audit_20261206_panini_set_sales_cache_every_3h_with_budget.sql": {
    by: "20261206202610_audit_20261206_panini_set_sales_cache_job_runs_as_cron_heavy_single_statement.sql",
    job: "rpc-panini-set-sales-cache",
  },
  // 2026-12-14 ~9:20 PM PT: job 1026 scheduled with `SET statement_timeout = '900s'; SELECT …` (main went red on this
  // guard); replaced ~10:15 PM PT, before its first 2:57 AM PT run, by a cron_heavy one-statement job (1032).
  "20261215045317_audit_20261214_reconstructed_rips_matched_to_drops.sql": {
    by: "20261215055812_audit_20261214_match_reconstructed_rips_job_runs_as_cron_heavy_single_statement.sql",
    job: "rpc-match-reconstructed-rips",
  },
  // 2026-12-14 ~10:20 PM PT: same shape, same fix -- rescheduled as cron_heavy one statement before it ever ran
  // on schedule (the one-off fill that did run was unscheduled in the same migration).
  "20261215055359_audit_20261214_wallet_pack_history_cache_for_heavy_wallets.sql": {
    by: "20261215061415_audit_20261214_heavy_wallet_pack_history_cache_job_runs_as_cron_heavy.sql",
    job: "rpc-heavy-wallet-pack-history-cache",
  },
}

describe("a pg_cron command scheduled by a migration is ONE statement (no SET-prefix, no `a; b`)", () => {
  it("PLANTED DEFECT: finds the 20261128162818 shape, in each command-literal form", () => {
    const planted = [
      `SELECT cron.alter_job(632, command := 'SET statement_timeout = ''300s''; SELECT public.refresh_topshot_moment_id_editions();');`,
      `SELECT cron.schedule('rpc-x', '1-56/5 * * * *', $$SET statement_timeout = '240s'; SELECT public.atlas_listing_verify_tick(2)$$);`,
      `SELECT cron.schedule_in_database('rpc-y', '23 10 * * *', $cmd$SET statement_timeout = '300s'; SELECT 1$cmd$, 'postgres');`,
      // jobid 62's shape: two statements, no SET
      `SELECT cron.alter_job(62, command := 'SELECT public.remap_misattributed_topshot_sales(); SELECT public.refresh_topshot_conflated_editions_detector_only()');`,
    ].join("\n")
    const cmds = cronCommands(planted)
    expect(cmds).toHaveLength(4)
    expect(cmds.every(isSetPrefixedMultiStatement)).toBe(true)
  })

  it("NO-CHANGE CONTROL: one-statement commands, and a bare SET with nothing after it, are not hits", () => {
    const ok = [
      `SELECT cron.schedule('rpc-ok', '23 10 * * *', $$SELECT public.refresh_topshot_moment_id_editions();$$);`,
      `SELECT cron.schedule('rpc-ok2', '*/5 * * * *', 'SELECT public.f(''a'')');`,
      `SELECT cron.alter_job(62, command := $$SELECT public.a(), public.b()$$);`,
      `-- SELECT cron.schedule('rpc-commented', '* * * * *', $$SET statement_timeout = '9s'; SELECT 1$$);`,
    ].join("\n")
    const cmds = cronCommands(ok)
    expect(cmds).toHaveLength(3)
    expect(cmds.some(isSetPrefixedMultiStatement)).toBe(false)
    expect(isSetPrefixedMultiStatement("SET statement_timeout = '9s';")).toBe(false)
  })

  it("inspects a real population (the two 11-30 fixes are inside it and schedule one-statement commands)", () => {
    const files = newFiles()
    const names = files.map((f) => f.name)
    expect(names.some((n) => n.startsWith("20261130151849_"))).toBe(true)
    expect(names.some((n) => n.startsWith("20261130152200_"))).toBe(true)
    const scheduled = files.flatMap((f) => cronCommands(f.src))
    expect(scheduled.length).toBeGreaterThanOrEqual(2)
  })

  it("SUPERSEDED exemptions are real: each superseding migration exists and unschedules the same job", () => {
    const all = migrationFiles()
    for (const [file, { by, job }] of Object.entries(SUPERSEDED)) {
      const orig = all.find((f) => f.name === file)
      const sup = all.find((f) => f.name === by)
      expect(orig, file).toBeDefined()
      expect(sup, by).toBeDefined()
      expect(cronCommands(orig!.src).some(isSetPrefixedMultiStatement), `${file} still holds the banned shape`).toBe(true)
      const code = stripSqlComments(sup!.src) as string
      expect(code.includes(`cron.unschedule('${job}')`), `${by} unschedules ${job}`).toBe(true)
      expect(cronCommands(sup!.src).some(isSetPrefixedMultiStatement)).toBe(false)
    }
  })

  it("BAN: no migration newer than the cutoff schedules a multi-statement pg_cron command", () => {
    const offenders = newFiles().filter((f) => !(f.name in SUPERSEDED)).flatMap((f) =>
      cronCommands(f.src).filter(isSetPrefixedMultiStatement).map((c) => `${f.name}: ${c.slice(0, 80)}`),
    )
    expect(
      offenders,
      "give the job its budget from the ROLE (cron_heavy, 600 s) and a one-statement command — see database.md " +
        '"a `SET …; SELECT …` pg_cron command CAN FREEZE THE WHOLE SCHEDULER"',
    ).toEqual([])
  })
})
