// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from "vitest"
import { render, cleanup } from "@testing-library/react"
import WalletProfile from "@/components/analytics/WalletProfile"

// 2026-12-15 monthly deep audit D-6: /analytics/sales links its top BUYERS to the Flowty loan
// profile. 0xb12c1ea9a21cd875 (0 loans either side) rendered a "BORROWER" role badge because
// classifyRole(0, 0) fell through to "Borrower". A wallet with no loans is neither role.

vi.mock("@/components/analytics/WalletIdenticon", () => ({ default: () => <div /> }))
vi.mock("@/lib/analytics/username-resolver", async (orig) => {
  const real = (await orig()) as any
  return { ...real, useResolveUsernames: () => ({}) }
})
vi.mock("next/link", () => ({ default: ({ children, ...p }: any) => <a {...p}>{children}</a> }))
afterEach(() => cleanup())

const side = { loan_count: 0, total_principal_usd: 0, total_repayment_usd: 0, active_count: 0, repaid_count: 0, settled_count: 0, default_rate_pct: null, avg_loan_size_usd: 0, first_seen_at: null, last_seen_at: null }
const limbo = { loan_count: 0, repaid_count: 0, settled_count: 0, first_terminal: null, last_terminal: null }
const noLoans: any = {
  addr: "0xb12c1ea9a21cd875",
  as_borrower: side,
  as_lender: { ...side, avg_apr: 0 },
  limbo_as_borrower: limbo,
  limbo_as_lender: limbo,
  recent_as_borrower: [],
  recent_as_lender: [],
}

describe("a wallet with no loans carries no loan role", () => {
  it("does not claim the wallet is a Borrower (or any role)", () => {
    const { container } = render(<WalletProfile data={noLoans} />)
    const t = container.textContent ?? ""
    expect(t).not.toMatch(/Borrower/)
    expect(t).not.toMatch(/\bLender\b/)
    expect(t).not.toMatch(/\bMixed\b/)
  })

  it("a real borrower still shows the Borrower badge (no-change control)", () => {
    const b = { ...noLoans, as_borrower: { ...side, loan_count: 2, total_principal_usd: 100 } }
    const { container } = render(<WalletProfile data={b} />)
    expect(container.textContent).toMatch(/Borrower/)
  })
})
