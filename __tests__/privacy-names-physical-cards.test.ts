// 2026-12-24: physical cards could not open to everyone while the policy was silent about them. These pin what it says to
// what the code does: the photo stays on the device, only the cert number goes to PSA, nothing is public by default.
import { describe, it, expect } from "vitest"
import fs from "node:fs"

const page = fs.readFileSync("app/privacy/page.tsx", "utf8").replace(/\s+/g, " ")

describe("/privacy names physical cards", () => {
  it("says what is stored, that photos stay on the device, and that it is private by default", () => {
    expect(page).toMatch(/If you add physical cards to your account, we store what you save/)
    expect(page).toMatch(/the photo never leaves it; we receive only the text it read/)
    expect(page).toMatch(/private unless you choose to show them on your public profile, and a cert number is never shown there/)
    expect(page).toMatch(/the sealed products you list and what you say you paid for them/)
    expect(page).toMatch(/Sealed products and what you paid are never shown to anyone else/)
    expect(page).toMatch(/its cert number, and nothing about you, is sent to PSA/)
  })
  it("the code still matches: the scanner posts text only, and PSA is asked by cert number alone", () => {
    const scanner = fs.readFileSync("components/physical/CardScanner.tsx", "utf8")
    expect(scanner).not.toMatch(/FormData|multipart/)
    const psa = fs.readFileSync("lib/physical/psa.ts", "utf8")
    expect(psa.match(/await f\(/g)).toHaveLength(1)
    expect(psa).toMatch(/GetByCertNumber\/\$\{/)
  })
})

// The page said "no wallet connection anywhere on the site" for eight weeks after the trade room opened (10-31).
describe("/privacy and wallet connections", () => {
  it("names the places a collector can connect one, and no longer denies there are any", () => {
    expect(fs.readFileSync("lib/trade-room/trade-wallet.ts", "utf8")).toMatch(/flow-wallet-connect/)
    expect(fs.readFileSync("lib/giveaways/claim-wallet.ts", "utf8")).toMatch(/flow-wallet-connect/)
    expect(page).not.toMatch(/no wallet connection/i)
    expect(page).toMatch(/claiming a giveaway pack.*finishing a trade.*WalletConnect/)
  })
})
