// @vitest-environment jsdom
import { it, expect, vi, afterEach } from "vitest"
import { render, screen, fireEvent, cleanup, waitFor } from "@testing-library/react"
import PhysicalSealed from "@/components/physical/PhysicalSealed"

// 2026-12-24 "Sealed" on /cards. A failed read is never "none listed"; an unanswered save is read back, not guessed.
afterEach(() => { cleanup(); vi.unstubAllGlobals() })
type Reply = { status?: number; body: unknown } | "offline"
const product = (o: Record<string, unknown> = {}) => ({ product_id: "p1", game: "pokemon", set_name: "Black Bolt", name: "Black Bolt Booster Bundle", product_type: "booster_bundle", image_url: null, tcgplayer_url: "https://x.test", market_usd: 30, priced_on: "2026-12-24", ...o })
const holding = (o: Record<string, unknown> = {}, p: Record<string, unknown> = {}) => ({ product_id: (p.product_id as string) ?? "p1", quantity: 2, paid_each_usd: null, product: product(p), ...o })
const list = (holdings: unknown[], o: Record<string, unknown> = {}): Reply => ({ body: { holdings, complete: true, prices_unavailable: false, ...o } })
function serve(r: { list: Reply[]; find?: Reply[]; PUT?: Reply[]; DELETE?: Reply[] }) {
  const f = vi.fn(async (url: string, init?: RequestInit) => {
    const q = init?.method ? r[init.method as "PUT" | "DELETE"]! : url.includes("?q=") ? r.find! : r.list
    const a = q.length > 1 ? q.shift()! : q[0]
    if (a === "offline") throw new TypeError("Failed to fetch")
    return new Response(JSON.stringify(a.body), { status: a.status ?? 200 })
  })
  vi.stubGlobal("fetch", f)
  return f
}
const sent = (f: ReturnType<typeof serve>, m: string) => f.mock.calls.filter((c) => c[1]?.method === m).map((c) => JSON.parse(String(c[1]!.body)))

it("a failed read offers another try and never says none are listed", async () => {
  serve({ list: ["offline", list([])] })
  render(<PhysicalSealed />)
  await screen.findByTestId("sealed-error")
  expect(screen.queryByTestId("sealed-empty")).toBeNull()
  fireEvent.click(screen.getByRole("button", { name: "Try again" }))
  await screen.findByTestId("sealed-empty")
})

it("totals what is priced, and compares paid only over the boxes with both", async () => {
  serve({ list: [list([holding({ paid_each_usd: 20 }), holding({ quantity: 1 }, { product_id: "p2", name: "Tin", market_usd: null })])] })
  render(<PhysicalSealed />)
  expect((await screen.findByTestId("sealed-total")).textContent).toBe("$60.00 at TCGplayer market for 2 of 3, before any selling fees. You paid $40.00 for 2 of them, now $60.00: up $20.00.")
  expect(screen.getByTestId("sealed-list").textContent).toContain("No recent price")
  expect(document.body.textContent).toContain("This product uses TCGplayer data")
})

it("a failed price read is said, not shown as no price", async () => {
  serve({ list: [list([holding({}, { market_usd: null })], { prices_unavailable: true })] })
  render(<PhysicalSealed />)
  expect((await screen.findByTestId("sealed-total")).textContent).toContain("Prices couldn't be loaded just now.")
  expect(screen.getByTestId("sealed-list").textContent).toContain("Price unavailable")
})

it("finds a product and adds it; adding again sends the next count", async () => {
  const f = serve({ list: [list([])], find: [{ body: { products: [product()], too_many: false, prices_unavailable: false } }], PUT: [{ body: { quantity: 1, paid_each_usd: null } }, { body: { quantity: 2, paid_each_usd: null } }] })
  render(<PhysicalSealed />)
  fireEvent.click(await screen.findByRole("button", { name: "Add a sealed product" }))
  fireEvent.change(screen.getByLabelText("Find a sealed product"), { target: { value: "bolt bundle" } })
  fireEvent.submit(screen.getByLabelText("Find a sealed product").closest("form")!)
  const add = await screen.findByRole("button", { name: "Add Black Bolt Booster Bundle" })
  fireEvent.click(add)
  await waitFor(() => expect(screen.getByTestId("sealed-qty").textContent).toBe("1"))
  fireEvent.click(add)
  await waitFor(() => expect(screen.getByTestId("sealed-qty").textContent).toBe("2"))
  expect(sent(f, "PUT")).toEqual([{ productId: "p1", quantity: 1 }, { productId: "p1", quantity: 2 }])
})

it("a search that failed is not a search that found nothing", async () => {
  serve({ list: [list([])], find: [{ status: 500, body: {} }, { body: { products: [], too_many: false } }] })
  render(<PhysicalSealed />)
  fireEvent.click(await screen.findByRole("button", { name: "Add a sealed product" }))
  const box = screen.getByLabelText("Find a sealed product")
  fireEvent.change(box, { target: { value: "bolt" } })
  fireEvent.submit(box.closest("form")!)
  expect((await screen.findByTestId("sealed-find-error")).textContent).toBe("Search failed. Try again.")
  expect(screen.queryByTestId("sealed-find-none")).toBeNull()
  fireEvent.submit(box.closest("form")!)
  await screen.findByTestId("sealed-find-none")
})

it("saves what was paid, and refuses words", async () => {
  const f = serve({ list: [list([holding()])], PUT: [{ body: { quantity: 2, paid_each_usd: 24.5 } }] })
  render(<PhysicalSealed />)
  fireEvent.click(await screen.findByRole("button", { name: "Add what you paid" }))
  const box = screen.getByLabelText("Paid for each Black Bolt Booster Bundle")
  fireEvent.change(box, { target: { value: "lots" } })
  fireEvent.submit(box.closest("form")!)
  expect((await screen.findByTestId("sealed-save-error")).textContent).toBe("Type what you paid as dollars, like 49.99.")
  fireEvent.change(box, { target: { value: "$24.50" } })
  fireEvent.submit(box.closest("form")!)
  await screen.findByText(/paid \$24\.50 each/)
  expect(sent(f, "PUT")).toEqual([{ productId: "p1", quantity: 2, paidEach: 24.5 }])
})

it("an unanswered save reads the list back; a refused one keeps the count and shows the reason", async () => {
  serve({ list: [list([holding()]), list([holding({ quantity: 3 })])], PUT: ["offline", { status: 409, body: { error: "You can list up to 500 different sealed products." } }] })
  render(<PhysicalSealed />)
  fireEvent.click(await screen.findByRole("button", { name: "One more Black Bolt Booster Bundle" }))
  await waitFor(() => expect(screen.getByTestId("sealed-qty").textContent).toBe("3"))
  expect(screen.getByTestId("sealed-save-error").textContent).toBe("Couldn't confirm that. The list below is what's saved.")
  fireEvent.click(screen.getByRole("button", { name: "One fewer Black Bolt Booster Bundle" }))
  await screen.findByText("You can list up to 500 different sealed products.")
  expect(screen.getByTestId("sealed-qty").textContent).toBe("3")
})

it("remove asks first, naming how many go", async () => {
  const f = serve({ list: [list([holding()]), list([])], DELETE: [{ body: { ok: true } }] })
  render(<PhysicalSealed />)
  fireEvent.click(await screen.findByRole("button", { name: "Remove Black Bolt Booster Bundle" }))
  expect(sent(f, "DELETE")).toEqual([])
  fireEvent.click(screen.getByRole("button", { name: "Yes, remove all 2" }))
  await screen.findByTestId("sealed-empty")
  expect(sent(f, "DELETE")).toEqual([{ productId: "p1" }])
})
