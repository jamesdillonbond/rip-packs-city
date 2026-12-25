// public.sales_market is what every price writer reads (known-issues #169). It leaves out two kinds of row that are
// not a market sale: an issuer buy-back, and (2026-12-24) a UFC Strike wallet transfer on Flow, listed at $0.05 or
// less. Before the second rule a UFC Moment whose last real sale was $3,075 published an FMV of $0.01.
//
// Re-creating the view is a full-body write, and one without WITH (...) drops security_invoker, so the NEWEST
// definition in supabase/migrations must carry all three. supabase/tests/sales_market_view.sql runs that same body.
import { readdirSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, it } from "vitest"

const DIR = "supabase/migrations"
const DEF = /CREATE\s+(?:OR\s+REPLACE\s+)?VIEW\s+public\.sales_market\b[\s\S]*?;/i
const squash = (s: string) => s.replace(/--[^\n]*/g, "").replace(/\s+/g, " ").trim()

const defs = readdirSync(DIR).filter((f) => f.endsWith(".sql")).sort()
  .flatMap((f) => { const m = DEF.exec(readFileSync(join(DIR, f), "utf8")); return m ? [{ f, sql: squash(m[0]) }] : [] })
const newest = defs[defs.length - 1]

describe("sales_market", () => {
  it("is defined in the migrations, and its newest definition keeps every exclusion", () => {
    expect(defs.length).toBeGreaterThanOrEqual(2)
    expect(newest.sql).toMatch(/WITH \(security_invoker = on\)/i)
    expect(newest.sql).toMatch(/NOT EXISTS \( SELECT 1 FROM public\.buyback_wallets/)
    expect(newest.sql).toMatch(/AND NOT \( s\.collection_id = '9b4824a8-736d-4a96-b450-8dcc0c46b023'::uuid AND s\.source IS DISTINCT FROM 'aptos_indexer_v1' AND COALESCE\(s\.price_usd, 1\) <= 0\.05 \)/)
  })
  it("the database test runs that definition, not a copy that drifted", () => {
    const pin = DEF.exec(readFileSync("supabase/tests/sales_market_view.sql", "utf8"))
    expect(pin && squash(pin[0])).toBe(newest.sql)
  })
})
