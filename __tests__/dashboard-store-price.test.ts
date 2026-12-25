import { describe, expect, it } from "vitest"
import { storePriceText } from "@/lib/dashboard/store-price"

describe("what a rewards store purchase was paid with", () => {
  it("is a count of tickets or points, never dollars", () => {
    expect(storePriceText({ method: "store_purchase", store_price: 63, store_currency: "tickets" })).toBe("63 tickets")
    expect(storePriceText({ method: "store_purchase", store_price: "1", store_currency: "tickets" })).toBe("1 ticket")
    expect(storePriceText({ method: "store_purchase", store_price: 3700, store_currency: "points" })).toBe("3,700 points")
  })
  it("says nothing it does not know, and nothing about other rows", () => {
    expect(storePriceText({ method: "store_purchase", store_price: null, store_currency: "tickets" })).toBeNull()
    expect(storePriceText({ method: "store_purchase", store_price: 5, store_currency: "gold" })).toBeNull()
    expect(storePriceText({ method: "marketplace", store_price: 5, store_currency: "tickets" })).toBeNull()
  })
})
