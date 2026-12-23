// __tests__/scripts-candy-wallet-auto-review.test.ts
//
// scripts/candy-wallet-auto-review.mjs (2026-12-23) writes a `collector` verdict to candy_wallet_reviews with
// nobody watching, and a reviewed wallet is skipped by the house-wallet detector for good. So the rule that
// decides is pinned here: every condition must hold, each one on its own is enough to leave the wallet for a
// person, a missing number is never a pass, and a control run (--wallets) can never write.

import { describe, expect, it } from "vitest"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { parse } from "yaml"
import {
  AUTO_SAMPLE, CANDY_MINT_FEE_PAYER, MAX_WALLETS, MIN_SAMPLED, RULE, autoVerdict, parseArgs, reviewRow, summarize,
} from "../scripts/candy-wallet-auto-review.mjs"

const W = "HVYyDNCJnsbBtsnMMsPzufEPuWkaeEddBNpBVmXpAhfY"
const OTHER = "7wixESoEJgGaR7tVNtCUfRHyQD7dfVq3s7Qme7oMpvA1"

/** The shape every hand-reviewed migration wallet traced to, at the unattended sample size. */
const clean = (over: Record<string, unknown> = {}) => ({
  wallet: W, signatures: 494, listing_complete: true, listing_rpc: "https://solana-rpc.publicnode.com", empty_on: [],
  first_pt: "12/22/2026, 8:46:26 AM", last_pt: "12/22/2026, 8:51:40 AM", span_min: 5,
  sampled: AUTO_SAMPLE, fetch_errors: 0, create_txs: AUTO_SAMPLE, transfer_txs: 0, wallet_signed_txs: 0,
  fee_payers: { [CANDY_MINT_FEE_PAYER]: AUTO_SAMPLE }, instructions: { CreateV2: AUTO_SAMPLE },
  ...over,
})

describe("autoVerdict — collector only when every condition holds", () => {
  it("every sampled transaction a Candy-paid mint into the wallet, none signed by it → collector", () => {
    expect(autoVerdict(clean())).toEqual({ auto: true, verdict: "collector", why: [] })
  })

  it("a wallet with fewer transactions than the sample is judged on all of them", () => {
    const t = clean({ signatures: 31, sampled: 31, create_txs: 31, fee_payers: { [CANDY_MINT_FEE_PAYER]: 31 } })
    expect(autoVerdict(t).auto).toBe(true)
  })

  // Each row breaks ONE condition of an otherwise clean trace. None may come back as a verdict.
  const broken: [string, Record<string, unknown>, RegExp][] = [
    ["one transfer in", { create_txs: AUTO_SAMPLE - 1, transfer_txs: 1 }, /transfers in/],
    ["one transaction signed by the wallet", { wallet_signed_txs: 1 }, /signed by the wallet/],
    ["one sampled transaction that is not a mint", { create_txs: AUTO_SAMPLE - 1 }, /are mints into the wallet/],
    ["one transaction that could not be read", { sampled: AUTO_SAMPLE - 1, create_txs: AUTO_SAMPLE - 1, fetch_errors: 1, fee_payers: { [CANDY_MINT_FEE_PAYER]: AUTO_SAMPLE - 1 } }, /could not be read/],
    ["a listing that did not finish", { listing_complete: false }, /listing is not complete/],
    ["a listing no node would serve", { signatures: 0, sampled: 0, create_txs: 0, fee_payers: {} }, /no transactions were listed/],
    ["too few transactions to judge", { signatures: MIN_SAMPLED - 1, sampled: MIN_SAMPLED - 1, create_txs: MIN_SAMPLED - 1, fee_payers: { [CANDY_MINT_FEE_PAYER]: MIN_SAMPLED - 1 } }, /only \d+ transactions were read/],
    ["fewer read than sampled, with no fetch error reported", { sampled: 40, create_txs: 40, fee_payers: { [CANDY_MINT_FEE_PAYER]: 40 } }, /read 40 of the 48/],
    ["another fee payer on every transaction", { fee_payers: { [OTHER]: AUTO_SAMPLE } }, /fee payer/],
    ["a second fee payer on one transaction", { fee_payers: { [CANDY_MINT_FEE_PAYER]: AUTO_SAMPLE - 1, [OTHER]: 1 } }, /fee payer/],
    ["Candy's fee payer on fewer transactions than were read", { fee_payers: { [CANDY_MINT_FEE_PAYER]: AUTO_SAMPLE - 1 } }, /fee payer/],
    ["no fee payers at all", { fee_payers: {} }, /fee payer/],
  ]
  it.each(broken)("%s → left for a person", (_name, over, reason) => {
    const v = autoVerdict(clean(over))
    expect(v.auto).toBe(false)
    expect(v).not.toHaveProperty("verdict")
    expect(v.why.join("; ")).toMatch(reason)
  })

  it("a missing, null or text count is a reason, never a pass", () => {
    for (const k of ["sampled", "create_txs", "transfer_txs", "wallet_signed_txs", "fetch_errors"]) {
      for (const bad of [undefined, null, "0", "48", NaN, -1, 1.5]) {
        const v = autoVerdict(clean({ [k]: bad }))
        expect(v.auto, `${k}=${String(bad)}`).toBe(false)
      }
    }
    expect(autoVerdict(clean({ listing_complete: "true" })).auto).toBe(false)
    expect(autoVerdict(clean({ listing_complete: undefined })).auto).toBe(false)
    expect(autoVerdict(clean({ signatures: undefined })).auto).toBe(false)
  })

  it("a trace that failed is not a verdict", () => {
    expect(autoVerdict({ wallet: W, error: "getSignaturesForAddress: 429" })).toEqual({ auto: false, why: ["the trace failed: getSignaturesForAddress: 429"] })
    expect(autoVerdict(null).auto).toBe(false)
    expect(autoVerdict(undefined).auto).toBe(false)
  })

  it("a buyback wallet's shape (transfers in from other owners, Candy paying) is left for a person, with no verdict of any kind", () => {
    const v = autoVerdict(clean({ signatures: 4463, create_txs: 0, transfer_txs: AUTO_SAMPLE }))
    expect(v.auto).toBe(false)
    expect(JSON.stringify(v)).not.toMatch(/candy_house|collector/)
  })

  it("the sample is larger than a hand trace's 24 and the floor is not trivially low", () => {
    expect(AUTO_SAMPLE).toBeGreaterThanOrEqual(48)
    expect(MIN_SAMPLED).toBeGreaterThanOrEqual(20)
  })
})

describe("reviewRow — what gets written", () => {
  const row = reviewRow(clean(), { wallet_address: W, new_rows_7d: 866, total_rows: 876 }, { source: "GHA run 1", measured_at: "2026-12-23" })
  it("is a collector verdict for the traced wallet, marked as automatic", () => {
    expect(row.wallet_address).toBe(W)
    expect(row.verdict).toBe("collector")
    expect(row.reviewed_by).toMatch(/^auto: candy-wallet-auto-review \(GHA run 1\)$/)
    expect(row.reason).toContain(`rule ${RULE}`)
    expect(row.reason).toContain("48 of 48")
  })
  it("carries the numbers the verdict rests on", () => {
    expect(row.evidence).toMatchObject({
      rule: RULE, measured_at: "2026-12-23", candidate_rows: 866, wmc_rows: 876, chain_signatures: 494, listing_complete: true,
      sampled: 48, create_v2: 48, transfer: 0, wallet_signed: 0, fetch_errors: 0,
    })
    expect(row.evidence.fee_payer).toContain(CANDY_MINT_FEE_PAYER)
  })
  it("an unknown census count stays unknown, never 0", () => {
    const r = reviewRow(clean(), undefined, { source: "manual run", measured_at: "2026-12-23" })
    expect(r.evidence.candidate_rows).toBeNull()
    expect(r.evidence.wmc_rows).toBeNull()
  })
})

describe("summarize — what the run reports", () => {
  const o = (outcome: string) => ({ wallet: W, outcome })
  it("no candidates is a clean run that wrote nothing", () => {
    expect(summarize([])).toMatchObject({ candidates: 0, written: 0, ok: true, error: null })
  })
  it("a wallet left for a person is not a failure, and is not counted as written", () => {
    const s = summarize([o("written"), o("left_for_person"), o("already_reviewed")])
    expect(s).toMatchObject({ candidates: 3, written: 1, left_for_person: 1, already_reviewed: 1, ok: true, error: null })
  })
  it("a wallet that could not be traced fails the run", () => {
    const s = summarize([o("written"), o("trace_error")])
    expect(s.ok).toBe(false)
    expect(s.error).toMatch(/1 of 2 candidates could not be traced/)
  })
  it("a review that failed to write fails the run and is not counted as written", () => {
    const s = summarize([o("write_error")])
    expect(s).toMatchObject({ written: 0, write_errors: 1, ok: false })
  })
  it("candidates past the per-run limit fail the run and are counted", () => {
    const s = summarize(Array.from({ length: MAX_WALLETS }, () => o("written")), 3)
    expect(s).toMatchObject({ candidates: MAX_WALLETS + 3, written: MAX_WALLETS, not_reached: 3, ok: false })
  })
  it("a dry run's would-be writes are not counted as written", () => {
    expect(summarize([o("would_write")])).toMatchObject({ written: 0, would_write: 1, ok: true })
  })
})

describe("parseArgs — a control run can never write", () => {
  it("--apply writes only when the wallets come from the candidate list", () => {
    expect(parseArgs(["--apply"])).toEqual({ explicit: null, apply: true })
    expect(parseArgs([])).toEqual({ explicit: null, apply: false })
  })
  it("--wallets never applies, wherever --apply sits", () => {
    expect(parseArgs(["--apply", "--wallets", W]).apply).toBe(false)
    expect(parseArgs(["--wallets", W, "--apply"])).toEqual({ explicit: [W], apply: false })
    expect(parseArgs(["--wallets"])).toEqual({ explicit: [], apply: false })
  })
})

describe("the script's writes and the workflow that runs it", () => {
  const src = readFileSync(join(__dirname, "..", "scripts", "candy-wallet-auto-review.mjs"), "utf8")
  const code = src.split("\n").filter((l) => !l.trim().startsWith("//")).join("\n")
  const wfPath = join(__dirname, "..", ".github", "workflows", "candy-wallet-auto-review.yml")
  const wf = parse(readFileSync(wfPath, "utf8"))
  const run: string = wf.jobs.review.steps.find((s: { name?: string }) => s.name === "Review the candidates").run

  it("writes one table and never the exclusions list", () => {
    const writes = [...code.matchAll(/\.from\("([a-z_]+)"\)\s*\.(insert|upsert|update|delete)\(/g)].map((m) => `${m[1]}.${m[2]}`)
    expect(writes).toEqual(["candy_wallet_reviews.insert"])
    expect(code).not.toContain("candy_holder_board_exclusions")
    expect(code).not.toMatch(/verdict:\s*"candy_house"/)
  })

  it("a failed candidates read throws instead of reading as an empty list", () => {
    expect(code).toMatch(/if \(error\) throw new Error\(`candidates read failed/)
  })

  it("runs after the detector's two daily runs (03:49 and 15:49 UTC), off the hour", () => {
    const crons = wf.on.schedule.map((s: { cron: string }) => s.cron)
    expect(crons).toHaveLength(1)
    const [minute, hours] = crons[0].split(" ")
    expect(hours.split(",").map(Number)).toEqual([4, 16])
    const m = Number(minute.split("-")[0])
    expect(m).toBeGreaterThan(0)
    expect(m).toBeLessThan(49) // still inside the hour after the detector's :49
  })

  it("a scheduled run and a plain manual run both write; wallets and dry_run never do", () => {
    expect(readFileSync(wfPath, "utf8")).not.toMatch(/github\.event_name\s*==/)
    const walletsArm = run.slice(run.indexOf('if [ -n "${WALLETS:-}" ]'), run.indexOf("exit 0"))
    expect(walletsArm).toContain("--wallets $WALLETS")
    expect(walletsArm).not.toContain("--apply")
    const dryArm = run.slice(run.indexOf('if [ "${DRY_RUN:-false}" = "true" ]'))
    expect(dryArm.split("else")[0]).not.toContain("--apply")
    expect(dryArm.split("else")[1]).toContain("candy-wallet-auto-review.mjs --apply")
  })
})
