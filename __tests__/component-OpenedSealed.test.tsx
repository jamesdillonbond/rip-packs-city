// @vitest-environment jsdom
import { it, expect, vi, afterEach } from "vitest"
import { render, screen, fireEvent, cleanup, waitFor } from "@testing-library/react"
import OpenedSealed from "@/components/physical/OpenedSealed"

// 2026-12-24: after packs are logged, offer to take the opened box off the sealed list. Offered, never done for them.
afterEach(() => { cleanup(); vi.unstubAllGlobals() })
const h = (id: string, quantity: number, group_id = 9) => ({ product_id: id, quantity, paid_each_usd: null, product: { product_id: id, group_id, name: `Box ${id}`, game: "pokemon", set_name: "S", product_type: "etb", image_url: null, tcgplayer_url: null, market_usd: null, priced_on: null } })
function serve(lists: (unknown[] | "offline")[], write: number | "offline" = 200) {
  const f = vi.fn(async (_u: string, init?: RequestInit) => {
    if (init?.method) { if (write === "offline") throw new TypeError("x"); return new Response("{}", { status: write }) }
    const l = lists.length > 1 ? lists.shift()! : lists[0]
    if (l === "offline") throw new TypeError("x")
    return new Response(JSON.stringify({ holdings: l }), { status: 200 })
  })
  vi.stubGlobal("fetch", f)
  return f
}
const writes = (f: ReturnType<typeof serve>) => f.mock.calls.filter((c) => c[1]?.method).map((c) => [c[1]!.method, JSON.parse(String(c[1]!.body))])

it("offers only products from the set that was opened, and changes nothing by itself", async () => {
  const f = serve([[h("a", 2), h("b", 1, 77)]])
  render(<OpenedSealed groupId={9} />)
  expect((await screen.findByTestId("opened-sealed")).textContent).toContain("2 × Box a")
  expect(screen.queryByText(/Box b/)).toBeNull()
  expect(writes(f)).toEqual([])
})
it("nothing from that set: nothing is shown", async () => {
  const f = serve([[h("b", 1, 77)]])
  const { container } = render(<OpenedSealed groupId={9} />)
  await waitFor(() => expect(f).toHaveBeenCalled())
  await new Promise((r) => setTimeout(r, 0))
  expect(container.textContent).toBe("")
})
it("a list that would not load says so", async () => {
  serve(["offline"])
  render(<OpenedSealed groupId={9} />)
  await screen.findByTestId("opened-sealed-error")
})
it("takes one off, and the last one off entirely", async () => {
  const f = serve([[h("a", 2)], [h("a", 1)], []])
  render(<OpenedSealed groupId={9} />)
  fireEvent.click(await screen.findByRole("button", { name: "Take one Box a off my sealed list" }))
  await waitFor(() => expect(screen.getByTestId("opened-sealed-note").textContent).toBe("Taken off. 1 left: Box a."))
  await screen.findByText("1 × Box a")
  await waitFor(() => expect((screen.getByRole("button") as HTMLButtonElement).disabled).toBe(false))
  fireEvent.click(screen.getByRole("button", { name: "Take one Box a off my sealed list" }))
  await waitFor(() => expect(screen.getByTestId("opened-sealed-note").textContent).toBe("Taken off. That was your last one: Box a."))
  expect(writes(f)).toEqual([["PUT", { productId: "a", quantity: 1 }], ["DELETE", { productId: "a" }]])
})
it.each<[string, number | "offline", string]>([["refused", 500, "Couldn't take that off. Try again."], ["unanswered", "offline", "Couldn't confirm that. The count here is what's saved."]])("%s is never 'taken off'", async (_n, write, words) => {
  serve([[h("a", 2)]], write)
  render(<OpenedSealed groupId={9} />)
  fireEvent.click(await screen.findByRole("button", { name: "Take one Box a off my sealed list" }))
  await waitFor(() => expect(screen.getByTestId("opened-sealed-note").textContent).toBe(words))
  expect(screen.getByText("2 × Box a")).toBeTruthy()
})
