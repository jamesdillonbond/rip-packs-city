import { readFileSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, it } from "vitest"
import { PAYMENT_MEDIAN_MULTIPLE, PAYMENT_MIN_USD, isPaymentSale } from "@/lib/flow-items/registry"
import { stripComments } from "../scripts/lib/strip-comments.mjs"

const MIGRATION = "supabase/migrations/20261206233321_audit_20261206_mfl_payments_out_of_prices.sql"
const FRESH_REWRITE = "supabase/migrations/20261206234601_audit_20261206_mfl_fresh_ladder_group_once.sql"

describe("MFL payments are not prices (20261206233321)", () => {
  it("isPaymentSale: an $800 sale of a Player whose group sells for $1 is a payment; a real high-rated price is not", () => {
    expect(isPaymentSale(800, 1)).toBe(true)
    expect(isPaymentSale(50, 1)).toBe(true)
    // 80 FWD sold for $430 against a $27.80 median (15x): a price, kept.
    expect(isPaymentSale(430, 27.8)).toBe(false)
    // 50x the median but under $50 — cheap Players' noise, kept.
    expect(isPaymentSale(49, 0.5)).toBe(false)
    expect(isPaymentSale(Number.NaN, 1)).toBe(false)
    expect(isPaymentSale(800, null)).toBe(false)
  })

  it("both comparable ladders leave payments out, with the same thresholds as the registry", () => {
    const sql = stripComments(readFileSync(join(process.cwd(), MIGRATION), "utf8"))
    const bodies = sql.split(/create or replace function public\./i).slice(1)
    expect(bodies.map((b) => b.slice(0, b.indexOf("(")))).toEqual(["get_mfl_comp_ladder", "get_mfl_comp_ladder_fresh"])
    for (const body of bodies) {
      expect(body).toContain(`price_usd >= ${PAYMENT_MIN_USD} and`)
      expect(body).toContain(`>= ${PAYMENT_MEDIAN_MULTIPLE} * m.med`)
      expect(body).toMatch(/where not \(/)
      // Transfers stay out too.
      expect(body).toContain("price_usd > 0.02")
    }
  })

  it("the fresh ladder's later rewrite (20261206234601, group computed once) keeps the payment rule", () => {
    const sql = stripComments(readFileSync(join(process.cwd(), FRESH_REWRITE), "utf8"))
    const bodies = sql.split(/create or replace function public\./i).slice(1)
    expect(bodies.map((b) => b.slice(0, b.indexOf("(")))).toEqual(["get_mfl_comp_ladder_fresh"])
    expect(bodies[0]).toContain(`price_usd >= ${PAYMENT_MIN_USD} and`)
    expect(bodies[0]).toContain(`>= ${PAYMENT_MEDIAN_MULTIPLE} * m.med`)
    expect(bodies[0]).toContain("price_usd > 0.02")
    // The cost fix: the group is computed once in the first CTE, not per row in the payment join.
    expect(bodies[0]).toMatch(/m\.pg is not distinct from s\.pg/)
  })
})
