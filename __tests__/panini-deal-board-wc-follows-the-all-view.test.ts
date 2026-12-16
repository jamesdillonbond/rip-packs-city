import { describe, it, expect } from "vitest"
import fs from "node:fs"
import path from "node:path"
import { stripSqlComments } from "../scripts/lib/strip-sql-comments.mjs"

// ─────────────────────────────────────────────────────────────────────────────
// panini_deal_board (the World Cup deals board) carries its OWN COPY of
// panini_deal_board_all's body since 2026-12-16 (20261216175911).
//
// Before that it was `SELECT … FROM panini_deal_board_all WHERE product_set_id = 2332`,
// one body for both boards. But the all-view's `ef` CTE is MATERIALIZED, so the
// filter could not reach it, and every WC read resolved FMV for all ~70k Panini
// editions to keep ~1.5k: 294k buffers against 34k with the filter inside `ef`. The
// hourly warm paid the whole view twice and hit the 30 s cap.
//
// The price of the copy is DRIFT: a later migration that changes the deal rules
// in panini_deal_board_all (its FMV floor, the 0.85 discount, the sales median,
// the premium multiplier) would leave the WC board on the old rules, and nothing
// else would notice — both views keep returning plausible rows.
//
// The rule: any migration AFTER 20261216175911 that redefines panini_deal_board_all
// must restate panini_deal_board in the same file. And the newest file that defines
// panini_deal_board must still filter INSIDE `ef` (otherwise it has quietly gone
// back to the slow shape, or lost its product filter).
// ─────────────────────────────────────────────────────────────────────────────

const MIGRATIONS_DIR = path.join(process.cwd(), "supabase", "migrations")
const COPY_SINCE = "20261216175911"

const DEFINES_ALL = /create\s+(?:or\s+replace\s+)?view\s+(?:public\.)?panini_deal_board_all\b/i
const DEFINES_WC = /create\s+(?:or\s+replace\s+)?view\s+(?:public\.)?panini_deal_board\b(?!_)/i

export function driftViolations(files: Array<{ name: string; sql: string }>): string[] {
  return files
    .filter((f) => f.name.slice(0, 14) > COPY_SINCE)
    .filter((f) => DEFINES_ALL.test(f.sql) && !DEFINES_WC.test(f.sql))
    .map((f) => f.name)
}

/** The WC body's ef CTE: the text between `ef AS MATERIALIZED (` and the main SELECT. */
export function wcFiltersInsideEf(sql: string): boolean {
  const m = DEFINES_WC.exec(sql)
  if (!m) return false
  const rest = sql.slice(m.index)
  const ef = /\bef\s+as\s+materialized\s*\(([\s\S]*?)\)\s*select\b/i.exec(rest)
  return !!ef && /product_set_id\s*=\s*2332/.test(ef[1])
}

function loadMigrations() {
  return fs
    .readdirSync(MIGRATIONS_DIR)
    .filter((n) => n.endsWith(".sql"))
    .sort()
    .map((name) => ({ name, sql: stripSqlComments(fs.readFileSync(path.join(MIGRATIONS_DIR, name), "utf8")) }))
}

describe("panini_deal_board (WC) follows every redefinition of panini_deal_board_all", () => {
  const files = loadMigrations()

  it("inspects a real population: the copy migration exists and both views are found", () => {
    expect(files.length).toBeGreaterThan(100)
    const copy = files.find((f) => f.name.startsWith(COPY_SINCE))
    expect(copy, "the 12-16 copy migration").toBeDefined()
    expect(files.filter((f) => DEFINES_ALL.test(f.sql)).length).toBeGreaterThanOrEqual(2)
  })

  it("no migration after the copy redefines the all-view without restating the WC view", () => {
    expect(driftViolations(files)).toEqual([])
  })

  it("the newest WC definition filters product 2332 INSIDE the ef CTE", () => {
    const newest = files.filter((f) => DEFINES_WC.test(f.sql)).at(-1)!
    expect(newest.name.slice(0, 14) >= COPY_SINCE).toBe(true)
    expect(wcFiltersInsideEf(newest.sql)).toBe(true)
  })

  // Planted defects: the checks must be able to fail.
  it("flags a later all-view redefinition that forgets the WC view", () => {
    const planted = [{ name: "20270101000000_x.sql", sql: "CREATE OR REPLACE VIEW public.panini_deal_board_all AS SELECT 1;" }]
    expect(driftViolations(planted)).toEqual(["20270101000000_x.sql"])
    const ok = [{ name: "20270101000000_x.sql", sql: planted[0].sql + "\nCREATE OR REPLACE VIEW public.panini_deal_board AS SELECT 1;" }]
    expect(driftViolations(ok)).toEqual([])
  })

  it("rejects the old wrapper shape and a filter that sits outside ef", () => {
    expect(wcFiltersInsideEf("CREATE OR REPLACE VIEW public.panini_deal_board AS SELECT * FROM panini_deal_board_all WHERE product_set_id = 2332;")).toBe(false)
    expect(
      wcFiltersInsideEf(
        "CREATE VIEW panini_deal_board AS WITH ef AS MATERIALIZED (SELECT 1 FROM panini_editions e_1 WHERE e_1.tier = 'x') SELECT * FROM ef WHERE product_set_id = 2332",
      ),
    ).toBe(false)
  })
})
