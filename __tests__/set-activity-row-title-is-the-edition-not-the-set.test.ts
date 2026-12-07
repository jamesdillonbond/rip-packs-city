import { describe, it, expect } from "vitest"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { stripComments } from "../scripts/lib/strip-comments.mjs"

// 2026-12-06 — every Recent Sales row on a Candy set page was titled with the SET's
// name: TeamActivity fed tileSubject's `name` from set_name, and get_set_activity
// never returned the edition's own name. 11,866 Candy editions have no player, team
// or pin, so the set name was all every row could say. The RPC now returns
// edition_name in both branches and the row prefers it to the set name.

describe("set activity rows are titled by the edition, not the set", () => {
  it("TeamActivity feeds tileSubject the edition name before the set name", () => {
    const src = stripComments(readFileSync(join(process.cwd(), "components", "entity", "TeamActivity.tsx"), "utf8"))
    expect(src).toMatch(/name: row\.edition_name \?\? row\.set_name/)
    expect(src).not.toMatch(/name: row\.set_name \}/)
  })
  it("get_set_activity returns edition_name in BOTH output branches", () => {
    const mig = readFileSync(join(process.cwd(), "supabase", "migrations", "20261207030826_audit_20261206_set_activity_rows_carry_the_edition_name.sql"), "utf8")
    const body = mig.slice(mig.indexOf("CREATE OR REPLACE FUNCTION public.get_set_activity"))
    expect(body.match(/e\.name\s+AS edition_name,/g) ?? []).toHaveLength(2)
    expect(mig).toMatch(/has_function_privilege\('anon', 'public\.get_set_activity/)
  })
})
