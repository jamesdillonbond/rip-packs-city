import { describe, it, expect } from "vitest"
import fs from "node:fs"
import path from "node:path"
import { stripSqlComments } from "../scripts/lib/strip-sql-comments.mjs"

// ─────────────────────────────────────────────────────────────────────────────
// BAN AT ZERO (new migrations only): the body of a function, a view or a materialized
// view must not name one YEAR's partition (`sales_2026`, `fmv_snapshots_2026`,
// `price_snapshots_2026`, …).
//
// ⚠ WHY: A PARTITION'S NAME IN CODE IS A DATE BUG WITH A FUSE. `sales`, `fmv_snapshots`
// and `price_snapshots` are partitioned by year. On 2026-12-23 a census found 14
// functions and one materialized view reading a 2026 partition by name. From
// 2027-01-01 00:00 UTC every new row lands in the 2027 partition, and each of those
// objects goes quiet with EVERY RUN GREEN: the hourly price-history writer would have
// found no sales, written no bucket and reported nothing missing; platform stats would
// have read $0 within a day; wallet totals would have been priced from the last 2026
// snapshot for good. Nothing fails, so nothing alarms.
//
// The name is usually put there for COST (a per-row probe with no time bound visits
// every partition). The fix that keeps the cost is the parent table plus a time bound
// on the partition key, which lets the planner drop the other partitions:
// docs/reference/database.md → "Year rollover".
//
// WHAT IS NOT BANNED: DDL that is ABOUT one partition (CREATE INDEX … ON sales_2027,
// ALTER TABLE … SET, a VACUUM schedule). Those sit outside a function or view body and
// are not inspected. A comment that names a partition is not code and is ignored.
//
// ESCAPE HATCH: a maintenance function that must address one partition says so on a
// line of its own anywhere in the file:
//   -- year-partition: intentional (sales_2027) — <why>
// naming the identifier on the same line. A marker without the name suppresses nothing.
//
// POPULATION: every migration newer than CUTOFF. Older files are history and were
// applied; the objects they define are fixed by a NEW migration, which this inspects.
// Satisfiable at zero: an empty population passes.
// ─────────────────────────────────────────────────────────────────────────────

const MIG_DIR = path.join(__dirname, "..", "supabase", "migrations")
const CUTOFF = "20261224035137" // just before the first migration that moved functions to the parent table

const YEAR_NAME = /\b([a-z][a-z0-9_]*_20\d\d)\b(?!\d)/gi
const FUNCTION_BODY = /\bCREATE\s+(?:OR\s+REPLACE\s+)?FUNCTION\b[\s\S]*?\bAS\s+(\$[A-Za-z_]*\$)([\s\S]*?)\1/gi
const VIEW_BODY = /\bCREATE\s+(?:OR\s+REPLACE\s+)?(?:MATERIALIZED\s+)?VIEW\b[\s\S]*?;/gi

/** Year-suffixed identifiers named inside a function / view body, minus the ones the file marks intentional. */
function yearPartitionsInBodies(src: string): string[] {
  const code = stripSqlComments(src)
  const hit = new Set<string>()
  for (const m of code.matchAll(FUNCTION_BODY)) for (const y of m[2].matchAll(YEAR_NAME)) hit.add(y[1].toLowerCase())
  for (const m of code.matchAll(VIEW_BODY)) for (const y of m[0].matchAll(YEAR_NAME)) hit.add(y[1].toLowerCase())
  const allowed = new Set<string>()
  for (const line of src.split("\n")) {
    if (!/year-partition:\s*intentional/i.test(line)) continue
    for (const y of line.matchAll(YEAR_NAME)) allowed.add(y[1].toLowerCase())
  }
  return [...hit].filter((n) => !allowed.has(n)).sort()
}

function newMigrations() {
  return fs
    .readdirSync(MIG_DIR)
    .filter((f) => /^\d{14}_.*\.sql$/.test(f) && f.slice(0, 14) > CUTOFF)
    .sort()
}

describe("a function or view body names no year's partition", () => {
  it("finds a year's partition read inside a function body and inside a materialized view (planted defects)", () => {
    const fn = `
      CREATE OR REPLACE FUNCTION public.x() RETURNS numeric LANGUAGE sql AS $function$
        SELECT sum(price_usd) FROM sales_2026 WHERE sold_at > now() - interval '24 hours'
      $function$;`
    expect(yearPartitionsInBodies(fn)).toEqual(["sales_2026"])
    const mv = `CREATE MATERIALIZED VIEW public.y AS SELECT edition_id FROM public.fmv_snapshots_2026 s WHERE s.fmv_usd > 0;`
    expect(yearPartitionsInBodies(mv)).toEqual(["fmv_snapshots_2026"])
    const write = `
      CREATE FUNCTION public.z() RETURNS void LANGUAGE plpgsql AS $$
      BEGIN INSERT INTO price_snapshots_2026 (edition_id) SELECT edition_id FROM sales; END $$;`
    expect(yearPartitionsInBodies(write)).toEqual(["price_snapshots_2026"])
  })

  it("flags the real migration whose get_collection_stats read sales_2026 (positive control on a real file)", () => {
    const real = fs.readdirSync(MIG_DIR).find((f) => f.startsWith("20261206195446_"))
    expect(real).toBeTruthy()
    expect(yearPartitionsInBodies(fs.readFileSync(path.join(MIG_DIR, real as string), "utf8"))).toContain("sales_2026")
  })

  it("accepts the parent table, a comment, DDL about one partition, and a named marker", () => {
    expect(
      yearPartitionsInBodies(`
        CREATE OR REPLACE FUNCTION public.x() RETURNS numeric LANGUAGE sql AS $function$
          -- this used to read sales_2026 by name
          SELECT sum(price_usd) FROM sales WHERE sold_at > now() - interval '24 hours'
        $function$;`),
    ).toEqual([])
    expect(
      yearPartitionsInBodies(
        "CREATE INDEX idx_sales_2027_x ON public.sales_2027 (sold_at);\nALTER TABLE public.sales_2027 SET (autovacuum_vacuum_scale_factor = 0.05);",
      ),
    ).toEqual([])
    // a migration name's 8-digit date is not a year suffix
    expect(
      yearPartitionsInBodies("CREATE FUNCTION public.q() RETURNS text LANGUAGE sql AS $$ SELECT 'audit_20261223_x' $$;"),
    ).toEqual([])
    const maint = `
      -- year-partition: intentional (sales_2027) — this function exists to analyze that one partition
      CREATE FUNCTION public.m() RETURNS void LANGUAGE plpgsql AS $$ BEGIN ANALYZE public.sales_2027; END $$;`
    expect(yearPartitionsInBodies(maint)).toEqual([])
    // a marker that does not name the identifier suppresses nothing
    expect(yearPartitionsInBodies(maint.replace("(sales_2027)", "(the partition)"))).toEqual(["sales_2027"])
  })

  it("every migration newer than the cutoff complies", () => {
    const files = newMigrations()
    const offenders = files
      .map((f) => ({ f, names: yearPartitionsInBodies(fs.readFileSync(path.join(MIG_DIR, f), "utf8")) }))
      .filter((x) => x.names.length > 0)
      .map((x) => `${x.f}: ${x.names.join(", ")}`)
    expect(
      offenders,
      `read the parent table with a time bound on the partition key (docs/reference/database.md, "Year rollover"), ` +
        `or mark a deliberate use with "-- year-partition: intentional (<name>) — <why>"; ` +
        `inspected ${files.length} migration(s) newer than ${CUTOFF}`,
    ).toEqual([])
  })
})
