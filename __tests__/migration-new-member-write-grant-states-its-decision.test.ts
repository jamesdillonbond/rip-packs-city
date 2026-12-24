import { describe, it, expect } from "vitest"
import fs from "node:fs"
import path from "node:path"
import { stripSqlComments } from "../scripts/lib/strip-sql-comments.mjs"

// ─────────────────────────────────────────────────────────────────────────────
// A NEW migration that lets `anon`, `authenticated` or PUBLIC write a table
// directly must say, in the file, that this is meant.
//
// WHY (2026-12-23). Five account tables — wallet_verification_challenges,
// trophy_moments, profile_bio, user_profiles, email_subscribers — carried own-row
// write grants and RLS write policies for `authenticated` (one for `anon`), while
// the app wrote every one of them with the service role only. Sign-up is open and
// the anon key is public, so any member could write those tables through
// /rest/v1/<table> and skip every check the routes make. The worst case let a
// member be recorded as the verified owner of someone else's wallet, because the
// verify route trusts the challenge row's amount and target Moment. Nothing looked
// at it: `check_anon_write_surface()` reads `anon` only, and an own-row policy
// (`auth.uid() = user_id`) reads as safe on its own line.
//
// An own-row policy IS right for data nothing else trusts (follows, favorites, a
// wishlist) and the cookie-session client legitimately writes two such tables. So
// this is not a ban. It asks for a decision, per table, on one line:
//
//     -- member-write: intended (<table>) — <why a member may write it directly>
//
// What counts as a member write:
//   · GRANT INSERT | UPDATE | DELETE | TRUNCATE | ALL … ON <tables> TO a list that
//     names anon, authenticated or PUBLIC (also ON ALL TABLES IN SCHEMA public);
//   · CREATE POLICY … ON <table> FOR INSERT | UPDATE | DELETE | ALL whose TO list
//     names one of those roles, or has no TO list (which means PUBLIC).
// What does not: a policy TO service_role only, a policy whose whole test is
// `false`, and a policy that tests `auth.role() = 'service_role'` (the estate's
// "service_role_all" shape, which admits no member).
//
// Files at or before FLOOR are history and are not re-read: the five tables above
// were found and closed by reading production, not migrations.
//
// WHAT THIS IS SILENT ABOUT. It reads migration FILES. Run over all 3,483 files on
// 2026-12-23 it flagged four, and none of the five tables: their grants and
// policies were made outside a versioned migration (the dashboard, an unversioned
// file) or changed by ALTER POLICY, which this does not read. A table opened that
// way is visible only in the catalog. The catalog-side check (the `authenticated`
// twin of check_anon_write_surface) is queued in
// docs/handoff-2026-12-23-evening-full-audit.md.
// ─────────────────────────────────────────────────────────────────────────────

const MIGRATIONS_DIR = path.join(process.cwd(), "supabase", "migrations")
const FLOOR = "20261224014057"
const MARKER = /member-write:\s*intended\s*\(([^)]+)\)\s*\S/i
const MEMBER_ROLE = /^(anon|authenticated|public)$/i

const bare = (name: string) => name.trim().replace(/^only\s+/i, "").replace(/^public\./i, "").replace(/"/g, "").toLowerCase()

/** Tables (or `*` for a schema-wide grant) a migration opens to a member role. */
export function memberWriteTargets(sql: string): string[] {
  const code = stripSqlComments(sql)
  const out = new Set<string>()

  const grant = /\bgrant\s+([^;]*?)\s+on\s+([^;]*?)\s+to\s+([^;]*?)(?:\s+with\s+grant\s+option)?\s*;/gi
  for (const m of code.matchAll(grant)) {
    const [, privs, target, roles] = m
    if (!/\b(insert|update|delete|truncate|all)\b/i.test(privs)) continue
    if (/^\s*(function|procedure|routine|sequence|schema|type|database)\b/i.test(target)) continue
    if (/\ball\s+(functions|sequences|routines|procedures)\b/i.test(target)) continue
    if (!roles.split(",").some((r) => MEMBER_ROLE.test(r.trim().replace(/"/g, "")))) continue
    if (/\ball\s+tables\s+in\s+schema\b/i.test(target)) {
      out.add("*")
      continue
    }
    for (const t of target.replace(/^\s*table\s+/i, "").split(",")) out.add(bare(t))
  }

  const policy = /\bcreate\s+policy\s+("[^"]+"|\S+)\s+on\s+(\S+)([^;]*);/gi
  for (const m of code.matchAll(policy)) {
    const [, , table, rest] = m
    const cmd = /\bfor\s+(all|select|insert|update|delete)\b/i.exec(rest)?.[1]?.toLowerCase() ?? "all"
    if (cmd === "select") continue
    const to = /\bto\s+([a-z_",\s]+?)(?=\s+(?:using|with)\b|\s*$)/i.exec(rest)?.[1]
    const roles = to ? to.split(",").map((r) => r.trim().replace(/"/g, "")) : ["public"]
    if (!roles.some((r) => MEMBER_ROLE.test(r))) continue
    if (/auth\.role\(\)[^;]*=\s*'service_role'/i.test(rest)) continue
    const tests = [...rest.matchAll(/\b(?:using|with\s+check)\s*\(\s*([\s\S]*?)\s*\)\s*(?=with\s+check|$)/gi)].map((x) => x[1].trim().toLowerCase())
    if (tests.length > 0 && tests.every((t) => t === "false")) continue
    out.add(bare(table))
  }
  return [...out].sort()
}

/** Member-write targets in a file that carry no `member-write: intended (<table>)` line. */
export function undecidedMemberWrites(sql: string): string[] {
  const decided = new Set<string>()
  for (const line of sql.split("\n")) {
    const m = MARKER.exec(line)
    if (m) for (const t of m[1].split(",")) decided.add(bare(t))
  }
  return memberWriteTargets(sql).filter((t) => !decided.has(t))
}

describe("a new migration that opens a table to member writes states the decision", () => {
  it("sees the four shapes that opened the five tables (planted SQL, not production)", () => {
    expect(memberWriteTargets("GRANT INSERT, UPDATE, DELETE ON public.profile_bio TO authenticated;")).toEqual(["profile_bio"])
    expect(memberWriteTargets("grant all on table public.a, public.b to anon, service_role;")).toEqual(["a", "b"])
    expect(memberWriteTargets("GRANT ALL ON ALL TABLES IN SCHEMA public TO authenticated;")).toEqual(["*"])
    expect(
      memberWriteTargets(
        `CREATE POLICY "Users can create their own challenges" ON public.wallet_verification_challenges FOR INSERT WITH CHECK ((SELECT auth.uid()) = user_id);`,
      ),
    ).toEqual(["wallet_verification_challenges"])
    expect(
      memberWriteTargets("CREATE POLICY p ON public.trophy_moments FOR UPDATE TO authenticated USING (user_id = auth.uid()) WITH CHECK (user_id = auth.uid());"),
    ).toEqual(["trophy_moments"])
    // No FOR clause means ALL; no TO clause means PUBLIC.
    expect(memberWriteTargets("CREATE POLICY p ON t USING (user_id = auth.uid());")).toEqual(["t"])
    expect(memberWriteTargets("CREATE POLICY p ON public.email_subscribers FOR INSERT TO anon WITH CHECK (length(email) <= 320);")).toEqual(["email_subscribers"])
  })

  it("does not flag reads, the service role, a deny-all policy, a function grant or a commented-out statement", () => {
    for (const sql of [
      "GRANT SELECT ON public.profile_bio TO anon, authenticated;",
      "GRANT ALL ON public.profile_bio TO service_role;",
      "GRANT EXECUTE ON FUNCTION public.f(uuid) TO authenticated;",
      "GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO authenticated;",
      "CREATE POLICY p ON public.t FOR SELECT USING (true);",
      "CREATE POLICY p ON public.t FOR ALL TO service_role USING (true) WITH CHECK (true);",
      "CREATE POLICY service_role_all ON public.t FOR ALL USING ((SELECT auth.role()) = 'service_role');",
      "CREATE POLICY deny_anon ON public.t FOR ALL TO anon USING (false);",
      "-- GRANT INSERT ON public.t TO authenticated;\nSELECT 1;",
      "REVOKE INSERT, UPDATE, DELETE ON public.t FROM PUBLIC, anon, authenticated;",
    ]) {
      expect(memberWriteTargets(sql), sql).toEqual([])
    }
  })

  it("a marker settles only the table it names, and only on one line", () => {
    const sql = [
      "-- member-write: intended (follows) — an own-row follow list nothing else trusts",
      "GRANT INSERT, DELETE ON public.follows TO authenticated;",
      "GRANT UPDATE ON public.saved_wallets TO authenticated;",
    ].join("\n")
    expect(undecidedMemberWrites(sql)).toEqual(["saved_wallets"])
    // A marker with no reason, or with the table on the next line, settles nothing.
    expect(undecidedMemberWrites("-- member-write: intended (follows)\nGRANT INSERT ON public.follows TO authenticated;")).toEqual(["follows"])
    expect(undecidedMemberWrites("-- member-write: intended\n-- (follows) — reason\nGRANT INSERT ON public.follows TO authenticated;")).toEqual(["follows"])
  })

  it("every migration after the floor states its decision", () => {
    const all = fs.readdirSync(MIGRATIONS_DIR).filter((f) => f.endsWith(".sql"))
    // The walk must have seen the directory: thousands of files, and the floor file itself.
    expect(all.length).toBeGreaterThan(3000)
    expect(all.some((f) => f.startsWith(`${FLOOR}_`))).toBe(true)

    const offenders: string[] = []
    for (const f of all) {
      const version = /^(\d{14})_/.exec(f)?.[1]
      if (!version || version <= FLOOR) continue
      const missing = undecidedMemberWrites(fs.readFileSync(path.join(MIGRATIONS_DIR, f), "utf8"))
      if (missing.length) offenders.push(`${f}: ${missing.join(", ")}`)
    }
    expect(
      offenders,
      "These migrations let anon / authenticated / PUBLIC write a table directly and do not say it is meant. " +
        "If the app writes the table with the service role, drop the grant or policy. If a member really should " +
        "write it (own-row data nothing else trusts), add one line per table: " +
        "`-- member-write: intended (<table>) — <reason>`.\n" + offenders.join("\n"),
    ).toEqual([])
  })
})
