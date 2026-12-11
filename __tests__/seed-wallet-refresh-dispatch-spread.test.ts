// The wallet-backfill dispatch SPREAD — pinned at the value it ACTUALLY has, which
// is not the value the route's header comment promises.
//
// ── WHY THIS EXISTS ─────────────────────────────────────────────────────────
// `app/api/seed-wallet-refresh/route.ts` carries an incident-driven load-shed
// (2026-06-10): ~252 orchestrators, each fanning to 5 collection children, all
// dispatched within ~30s put ~1,260 child lambdas on the pool at once. allday and
// pinnacle threw 210/203 failures in 5 min, and child `elapsed_ms` went
// UNCORRELATED with wallet size (a 16-moment wallet logged 838s, a 5,208-moment
// wallet 604s) — the signature of pool saturation rather than work.
//
// The fix spreads dispatch starts over ~9 minutes, and the header comment has
// claimed that ever since. Measured 2026-09-13 (PT) it is FALSE: four cohort waves
// spread 28/23/29/31 orchestrators over 1.4/1.0/1.4/1.7 minutes. Nothing went red,
// because nothing asserted it — no test referenced any pacing constant.
//
// ⛔ THE CAUSE IS WHY THIS FILE ASSERTS A SPREAD AND NEVER A CONSTANT. The cohort
// split (`of: 4`) cut each invocation to ~28 tasks → 6 batches → 5 gaps → a computed
// pause of 108s, which the 20s MAX_PAUSE_MS clamps. Five 20s pauses is the ~100s
// observed. A change that REDUCED per-run load silently destroyed the pacing that
// WAS the load-shed — without touching one line of pacing code. A test pinning the
// constants would have stayed green straight through that regression.
//
// ✅ REPAIRED 2026-12-10 (Trevor: "Do what you think is best and figure it out"): MAX_PAUSE_MS
// 20 s → 120 s. Until then these bounds pinned the BROKEN spread on purpose, because the repair
// was held as a Vercel-spend decision. Two measurements changed it: a 12-hour gate cut the
// dispatching invocations from 28 a day to 8 (about 44 extra function-minutes a day, not 3.4
// hours), and the full pass was measured to BE the daily ~5 PM PT slow stretch
// (docs/reference/cron-and-schedulers.md, last section).
import { describe, it, expect } from "vitest"
import { dispatchPlan } from "@/app/api/seed-wallet-refresh/route"

/** Cohort sizes actually observed in production on 2026-09-13 (PT). */
const OBSERVED_COHORT_SIZES = [23, 28, 29, 31]

describe("wallet-backfill dispatch spread", () => {
  it("spreads a full-pass cohort (~60 wallets) over the 9 minutes the header promises", () => {
    // 2026-12-10 production: the UTC-hour-0 pass dispatches 58-62 wallets a cohort.
    // 10-11 batches, 9-10 gaps: the computed pause (54-60 s) is under the clamp, so the
    // TARGET binds and the spread is the target.
    for (const n of [58, 60, 62]) {
      const plan = dispatchPlan(n)
      expect(plan.spreadMs, `cohort ${n}`).toBeGreaterThanOrEqual(8 * 60 * 1000)
      expect(plan.spreadMs, `cohort ${n}`).toBeLessThanOrEqual(9 * 60 * 1000)
      expect(plan.pauseMs, `cohort ${n} is computed, not clamped`).toBeLessThan(120_000)
    }
  })

  it("spreads every cohort size seen in production over at least 4 minutes (it was 1 to 3)", () => {
    // 16-31: the UTC-hours-12-13 pass and the 2026-09-13 sizes. Before the repair these
    // spread 60-100 s (dispatchPlan(31) was 100_000 ms, the ~1.7 min measured in production).
    for (const n of [16, 20, 22, ...OBSERVED_COHORT_SIZES]) {
      const plan = dispatchPlan(n)
      expect(plan.spreadMs, `cohort ${n}`).toBeGreaterThanOrEqual(4 * 60 * 1000)
      expect(plan.spreadMs, `cohort ${n}`).toBeLessThanOrEqual(9 * 60 * 1000)
    }
    // The old broken value, stated so a revert to the 20 s clamp cannot pass quietly.
    expect(dispatchPlan(31).spreadMs).not.toBe(100_000)
  })

  it("a cohort never overlaps the next one (cohorts fire 14 minutes apart)", () => {
    for (const n of [1, 6, 7, 16, 20, ...OBSERVED_COHORT_SIZES, 60, 62, 163, 400, 2000]) {
      expect(dispatchPlan(n).spreadMs, `cohort ${n}`).toBeLessThan(14 * 60 * 1000)
    }
  })

  it("the target — not the clamp — binds once a cohort is large enough to reach it", () => {
    // 163 tasks = 28 batches = 27 gaps: 540 s / 27 = 20 s, far under the clamp.
    expect(dispatchPlan(163).pauseMs).toBe(20_000)
    expect(dispatchPlan(163).spreadMs).toBe(540_000)
  })

  it("never lets the spread outrun the lambda budget, at any cohort size", () => {
    // MAX_RUN_MS (720s) fires the tail unpaced past its threshold, and maxDuration
    // is 800s. This must hold before AND after the repair — it is the bound that
    // makes raising MAX_PAUSE_MS safe rather than reckless.
    for (const n of [1, 6, 7, ...OBSERVED_COHORT_SIZES, 60, 163, 400, 2000]) {
      expect(dispatchPlan(n).spreadMs, `cohort ${n}`).toBeLessThanOrEqual(720_000)
    }
  })

  it("charges no pause when there is nothing to pace", () => {
    expect(dispatchPlan(1).spreadMs).toBe(0)
    expect(dispatchPlan(6).spreadMs).toBe(0)
    expect(dispatchPlan(0).spreadMs).toBe(0)
  })
})
