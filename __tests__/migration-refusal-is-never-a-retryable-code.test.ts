import { readdirSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, it } from "vitest"

// PostgREST re-runs a transaction that fails with 40001 or 40P01, once a second and without end. A function that RAISES
// one of them for a refusal that can never succeed is retried until the API restarts: ingest_pinnacle_burns did, and one
// refused call on 2026-12-27 became 3,600 errors an hour for four days (20270101031727).
const DIR = join(process.cwd(), "supabase/migrations")
const SINCE = "20270101031727"
const RETRYABLE = /ERRCODE\s*=\s*'?(40001|40P01|serialization_failure|deadlock_detected)\b|RAISE\s+(EXCEPTION\s+)?(SQLSTATE\s+'(40001|40P01)'|serialization_failure|deadlock_detected)/i

const code = (sql: string) => sql.replace(/--[^\n]*/g, "")
const raisesRetryable = (sql: string) => RETRYABLE.test(code(sql))

describe("a migration never raises a code the API retries forever", () => {
  const files = readdirSync(DIR).filter((f) => /^\d{14}_.*\.sql$/.test(f) && f.slice(0, 14) >= SINCE)

  it("walks the migrations from the fix onward", () => {
    expect(files.length).toBeGreaterThan(0)
    expect(files.filter((f) => raisesRetryable(readFileSync(join(DIR, f), "utf8")))).toEqual([])
  })

  it("sees the original defect, and does not count a comment", () => {
    const before = readFileSync(join(DIR, "20261224162911_audit_20261224_pinnacle_burn_events.sql"), "utf8")
    expect(raisesRetryable(before)).toBe(true)
    expect(raisesRetryable("RAISE SQLSTATE '40P01';")).toBe(true)
    expect(raisesRetryable("-- ERRCODE = '40001'\nRAISE EXCEPTION 'x' USING ERRCODE = '55000';")).toBe(false)
  })
})
