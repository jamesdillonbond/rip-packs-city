// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from "vitest"
import { render, screen, fireEvent, waitFor, cleanup } from "@testing-library/react"
import CollectionImport from "@/components/physical/CollectionImport"

// 2026-12-24. Nothing is written before the collector taps Add; a failed match stops the import instead of showing the
// rest as "no match"; a save that stops part-way says how many landed.

afterEach(() => { cleanup(); vi.unstubAllGlobals() })
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status })
const HEAD = "Quantity,Name,Simple Name,Set,Card Number,Set Code,Printing,Condition,Language,Rarity,Product ID,SKU"
const file = (lines: string[]) => { const f = new File([[HEAD, ...lines].join("\n")], "cards.csv", { type: "text/csv" }); return Object.assign(f, { text: async () => [HEAD, ...lines].join("\n") }) }
const line = (id: number, q = 1) => `${q},Card ${id},Card ${id},Set,${id}/200,X,Normal,Near Mint,English,Common,${id},9${id}`
const choose = (f: File) => fireEvent.change(screen.getByTestId("import-file"), { target: { files: [f] } })
type Body = { action: string; rows?: { i?: number; product_id: number; name: string }[]; cards?: unknown[] }
const matched = (b: Body, o: (id: number) => Record<string, unknown> = () => ({})) => json({ ok: true, matches: b.rows!.map((r, i) => ({ i, candidates: 1, how: "product_id", set_match: true, single_id: `s${r.product_id}`, game: "pokemon", name: r.name, set_name: "Set", card_number: null, image_url: null, printing: "Normal", printing_known: true, ...o(r.product_id) })) })
const serve = (h: (b: Body) => Response | Promise<Response>) => { const f = vi.fn(async (_u: string, i?: RequestInit) => h(JSON.parse(String(i!.body)) as Body)); vi.stubGlobal("fetch", f); return f }

describe("CollectionImport", () => {
  it("matches in batches, shows what it will save, writes only on Add, and reports the database's counts", async () => {
    const f = serve((b) => (b.action === "match" ? matched(b) : json({ ok: true, added: b.cards!.length - 1, updated: 1, unchanged: 0, skipped: 0 })))
    render(<CollectionImport />)
    choose(file(Array.from({ length: 260 }, (_, i) => line(i + 1))))
    await screen.findByTestId("import-ready")
    expect(f).toHaveBeenCalledTimes(2)
    expect(screen.getByTestId("import-summary").textContent).toContain("TCGplayer app export, 260 lines. Nothing is saved yet.")
    fireEvent.click(screen.getByTestId("import-save"))
    expect((await screen.findByTestId("import-done")).textContent).toBe("259 added, 1 count updated.")
  })
  it("a set-name mismatch is saved only when ticked; an ambiguous line is listed, not guessed", async () => {
    const f = serve((b) => (b.action === "match" ? matched(b, (id) => (id === 2 ? { how: "text", set_match: false } : id === 3 ? { single_id: null, candidates: 2 } : {})) : json({ ok: true, added: b.cards!.length, updated: 0, unchanged: 0, skipped: 0 })))
    render(<CollectionImport />)
    choose(file([line(1), line(2), line(3)]))
    expect((await screen.findByTestId("import-save")).textContent).toBe("Add 1 card")
    expect(document.body.textContent).toContain("2 cards fit, so we didn't pick one")
    fireEvent.click(screen.getByRole("checkbox"))
    expect(screen.getByTestId("import-save").textContent).toBe("Add 2 cards")
    fireEvent.click(screen.getByTestId("import-save"))
    await screen.findByTestId("import-done")
    expect(JSON.parse(String(f.mock.calls.at(-1)![1]!.body)).cards.map((c: { single_id: string }) => c.single_id)).toEqual(["s1", "s2"])
  })
  it("a failed match batch stops the import and saves nothing", async () => {
    let n = 0
    serve((b) => (++n === 1 ? matched(b) : json({ error: "Couldn't match those cards. Try again." }, 503)))
    render(<CollectionImport />)
    choose(file(Array.from({ length: 251 }, (_, i) => line(i + 1))))
    expect((await screen.findByTestId("import-error")).textContent).toBe("Couldn't match those cards. Try again. Nothing was saved.")
    expect(screen.queryByTestId("import-unmatched")).toBeNull()
  })
  it("a save that stops part-way says how many landed", async () => {
    let saves = 0
    serve((b) => (b.action === "match" ? matched(b) : ++saves === 1 ? json({ ok: true, added: 500, updated: 0, unchanged: 0, skipped: 0 }) : json({ error: "Couldn't save those cards. Try again." }, 500)))
    render(<CollectionImport />)
    choose(file(Array.from({ length: 501 }, (_, i) => line(i + 1))))
    fireEvent.click(await screen.findByTestId("import-save"))
    await waitFor(() => expect(screen.getByTestId("import-error").textContent).toContain("The first 500 cards were saved, and we can't tell about the rest."))
  })
  it("says 'nothing was saved' only when the route refused; a dropped or unreadable save says it can't tell", async () => {
    for (const [reply, want, not] of [
      [() => json({ error: "A profile holds up to 5,000 physical cards." }, 409), "Nothing was saved.", "can't tell"],
      [() => json({ error: "Couldn't save those cards. Try again." }, 500), "We can't tell if any cards were saved.", "Nothing was saved"],
      [() => new Response("<html>", { status: 200 }), "We can't tell if any cards were saved.", "Nothing was saved"],
      [() => { throw new TypeError("Failed to fetch") }, "We can't tell if any cards were saved.", "Nothing was saved"],
    ] as [() => Response, string, string][]) {
      serve((b) => (b.action === "match" ? matched(b) : reply()))
      render(<CollectionImport />)
      choose(file([line(1)]))
      fireEvent.click(await screen.findByTestId("import-save"))
      const said = (await screen.findByTestId("import-error")).textContent ?? ""
      expect(said).toContain(want)
      expect(said).not.toContain(not)
      cleanup()
    }
  })
  it("a file it cannot read says why", async () => {
    const f = serve(() => json({}))
    render(<CollectionImport />)
    choose(Object.assign(new File(["x"], "x.csv"), { text: async () => "hello,there\n1,2" }))
    expect((await screen.findByTestId("import-error")).textContent).toContain("Couldn't find the columns")
    expect(f).not.toHaveBeenCalled()
  })
})
