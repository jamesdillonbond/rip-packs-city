// deep-audit 2026-12-15 D-5: /analytics/wallets rendered "$0" volume beside 1–8
// loans for 21 of 70 wallets — limbo loans carry no principal, and the DB function
// COALESCEs the missing sum to 0. Loans with no recorded principal = UNKNOWN volume.
import { describe, expect, it } from "vitest"
import { directoryVolume } from "@/lib/analytics/wallet-directory"

const row = (b: number, l: number, busd: unknown, lusd: unknown) => ({
  borrower_loan_count: b,
  lender_loan_count: l,
  borrower_principal_usd: busd,
  lender_principal_usd: lusd,
})

describe("directoryVolume — a wallet with loans and no recorded principal is unknown, not $0", () => {
  it("does NOT claim $0 for a wallet whose loans carry no principal (limbo only)", () => {
    const v = directoryVolume(row(3, 0, 0, 0))
    expect(v).not.toBe(0)
    expect(v).toBeNull()
  })

  it("treats a non-numeric principal on a lender with loans as unknown", () => {
    expect(directoryVolume(row(0, 8, null, "n/a"))).toBeNull()
  })

  it("a wallet with no loans genuinely has $0", () => {
    expect(directoryVolume(row(0, 0, 0, 0))).toBe(0)
  })

  it("sums the recorded principal on both sides when there is any", () => {
    expect(directoryVolume(row(2, 1, "120.50", 79.5))).toBe(200)
  })
})
