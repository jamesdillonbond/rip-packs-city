// @vitest-environment jsdom
import { describe, it, expect, afterEach, vi } from "vitest"
import { render, cleanup } from "@testing-library/react"

/**
 * UFC Strike on Aptos (2026-11-25). UFC sales ingested from Aptos (source 'aptos_indexer_v1') carry
 * 64-hex Aptos addresses. Before this, the sales table linked them into RPC's FLOW wallet analyzer
 * (/ufc/collection?wallet=0x…64), a page that cannot describe an Aptos collector, and the rows carried
 * no venue, so Aptos sales read as Flow sales under a banner that said everything was historical Flow.
 */

vi.mock("next/link", () => ({
  default: ({ children, href, ...props }: any) => <a href={href} {...props}>{children}</a>,
}))
vi.mock("@/lib/analytics/username-resolver", () => ({ useResolveUsernames: () => ({}) }))

import SalesTablePaginated from "@/components/entity/SalesTablePaginated"
import { aptosWalletDisplay, aptosSaleVenue, isAptosAccountAddress, ufcSaleChain } from "@/lib/ufc-aptos"
import { bannerCopy } from "@/lib/marketplace-status-banner"

afterEach(cleanup)

const DEALER = "0x8a94446716e60160571b930bd1097b31c7788decbe4d375802bebfc79d928e7f"
const BUYER = "0x721f786f5728483d0ce359a7179332246622ed7999e514df19fe17bfc78f7f9b"
const FLOW = "0x4ecf6aaa3a6bfe3a"

function sale(o: Record<string, unknown> = {}): any {
  return {
    serial_number: 733, price_usd: 3, marketplace: "rarible", source: "aptos_indexer_v1",
    buyer_address: BUYER, seller_address: DEALER, nft_id: "0xc1bd", transaction_hash: "0x8713",
    sold_at: "2026-10-22T08:56:20Z", parallel: null, ...o,
  }
}
const props = (rows: any[]) => ({ collectionUrlSlug: "ufc", routeSlug: "GEOFF-NEAL-750", initial: rows, initialOffset: rows.length, pageSize: 30, isAllDay: false })

describe("Aptos sale rows", () => {
  it("never link an Aptos address into the Flow wallet analyzer — they go to the Aptos explorer", () => {
    const { container } = render(<SalesTablePaginated {...props([sale()])} />)
    const hrefs = [...container.querySelectorAll("a")].map((a) => a.getAttribute("href") ?? "")
    expect(hrefs.some((h) => h.includes("/collection?wallet="))).toBe(false)
    expect(hrefs).toContain(`https://explorer.aptoslabs.com/account/${BUYER}?network=mainnet`)
  })

  it("name UFC Strike's own account, and never call the big Rarible dealer UFC Strike's store", () => {
    const dealer = render(<SalesTablePaginated {...props([sale()])} />)
    expect(dealer.container.textContent).toContain("0x8a94…8e7f")
    expect(dealer.container.textContent).not.toContain("UFC Strike")
    cleanup()
    const own = render(<SalesTablePaginated {...props([sale({ seller_address: "0x80f686c7bba12a0fce839ff160cb69774715497288996b861528727ccd256cdb" })])} />)
    expect(own.container.textContent).toContain("UFC Strike")
  })

  it("mark the venue: Aptos · Rarible / Aptos · Tradeport", () => {
    const { container } = render(<SalesTablePaginated {...props([sale(), sale({ marketplace: "tradeport", transaction_hash: "0x2" })])} />)
    expect(container.textContent).toContain("Aptos · Rarible")
    expect(container.textContent).toContain("Aptos · Tradeport")
  })

  // 2026-11-26: a UFC Flow sale keeps its analyzer link and now carries a Flow tag, never an Aptos one.
  it("tag Flow rows Flow: analyzer link, no Aptos chip", () => {
    const { container } = render(<SalesTablePaginated {...props([sale({ source: "ufc_backfill", marketplace: "ufc", buyer_address: FLOW, seller_address: FLOW })])} />)
    const hrefs = [...container.querySelectorAll("a")].map((a) => a.getAttribute("href") ?? "")
    expect(hrefs).toContain(`/ufc/collection?wallet=${FLOW}`)
    expect(container.textContent).not.toContain("Aptos")
    expect([...container.querySelectorAll("[data-testid=\"chain-tag\"]")].map((n) => n.textContent)).toEqual(["Flow"])
  })

  it("every UFC sale row carries exactly one chain tag", () => {
    const { container } = render(<SalesTablePaginated {...props([sale(), sale({ source: "ufc_studio_history_v1", marketplace: "ufcstrike", buyer_address: FLOW, seller_address: FLOW, transaction_hash: "0x3" })])} />)
    expect([...container.querySelectorAll("[data-testid=\"chain-tag\"]")].map((n) => n.textContent)).toEqual(["Aptos · Rarible", "Flow"])
  })
})

describe("lib/ufc-aptos helpers", () => {
  it("recognise only full 64-hex Aptos accounts (not Flow 16-hex, not EVM 40-hex)", () => {
    expect(isAptosAccountAddress(BUYER)).toBe(true)
    expect(isAptosAccountAddress(FLOW)).toBe(false)
    expect(isAptosAccountAddress("0x" + "a".repeat(40))).toBe(false)
    expect(aptosWalletDisplay(FLOW)).toBeNull()
  })
  it("ufcSaleChain reads the chain from the row: source, Aptos venue, or a 64-hex account", () => {
    expect(ufcSaleChain({ source: "aptos_indexer_v1" })).toBe("aptos")
    expect(ufcSaleChain({ marketplace: "tradeport" })).toBe("aptos")
    expect(ufcSaleChain({ marketplace: null, buyer_address: BUYER })).toBe("aptos")
    expect(ufcSaleChain({ source: "flowty_chain_v1", marketplace: "flowty", buyer_address: FLOW })).toBe("flow")
  })
  it("venue is null for every non-Aptos sale", () => {
    expect(aptosSaleVenue("topshot", "topshot")).toBeNull()
    expect(aptosSaleVenue("aptos_indexer_v1", null)).toBe("Aptos")
  })
})

describe("UFC banner", () => {
  it("no longer claims everything below is historical Flow data", () => {
    const c = bannerCopy("ufc", "shutdown", null)
    expect(c?.title).toContain("UFC Strike")
    expect(c?.body).not.toMatch(/Everything below is historical Flow data/)
    expect(c?.body).toMatch(/Aptos/)
  })
})
