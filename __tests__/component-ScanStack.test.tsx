// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach, beforeEach } from "vitest"
import { render, screen, fireEvent, waitFor, cleanup, within } from "@testing-library/react"

// 2026-12-24: a pile of cards, by camera or by photos. Nothing saves before the button; a refusal keeps the card and says
// why; no answer is "may or may not", and what did save is never sent twice.

const reads = vi.hoisted(() => ({ next: (() => "") as () => string, fails: false, closed: 0 }))
vi.mock("@/lib/physical/scan-picture", async (orig) => ({
  ...(await orig<typeof import("@/lib/physical/scan-picture")>()),
  frameUnderGuide: () => ({}),
  aboveGuide: () => "top of frame",
  photoLooks: (img: { name: string }) => ({ lower: () => img.name, whole: () => `whole ${img.name}`, upper: () => `top ${img.name}` }),
  withPhoto: async (f: File, work: (img: unknown) => Promise<string>) => { if (f.name.startsWith("broken")) throw new Error("not an image"); return work({ name: f.name }) },
  startReader: async () => {
    if (reads.fails) throw new Error("no wasm")
    return { read: async (p: unknown) => (typeof p === "string" ? (p.startsWith("whole") ? "" : (PHOTO[p] ?? "")) : reads.next()), close: () => { reads.closed++ } }
  },
}))
import ScanStack from "@/components/physical/ScanStack"

const PHOTO: Record<string, string> = { "a.jpg": "x OP01-002 y", "b.jpg": "SSP EN 122/191", "c.jpg": "OP99-999", "blur.jpg": "retreat cost", "a2.jpg": "OP01-002", "flo.jpg": "017/159", "top flo.jpg": "Floragato Magical Leaf", "dim.jpg": "017/159", "r.jpg": "OP02-001", "r2.jpg": "OP02-001", "s.jpg": "OP02-002", "h.jpg": "OP02-003", "top of frame": "BASIC Floragato HP90" }
const shared = (id: string, name: string, set_code: string, set_name: string, released_on: string) => ({ single_id: id, game: "pokemon", name, set_name, set_code, released_on, card_number: "017/159", image_url: null, market_usd: null, set_match: false, printings: ["Normal"] })
const card = (id: string, name: string, o = {}) => ({ single_id: id, game: "one_piece", name, set_name: "Romance Dawn", card_number: "OP01-002", image_url: null, market_usd: 2, set_match: false, printings: ["Normal"], ...o })
const CATALOGUE: Record<string, unknown[]> = { "OP01-002": [card("law", "Trafalgar Law")], "SSP EN 122/191": [card("p1", "Pikachu"), card("p2", "Pikachu (Alt)")], "OP99-999": [], "OP02-001": [card("two", "Emolga", { printings: ["Normal", "Reverse Holofoil"] })], "OP02-002": [card("two2", "Beldum", { printings: ["Normal", "Reverse Holofoil"] })], "OP02-003": [card("holo", "Deoxys", { printings: ["Holofoil", "Reverse Holofoil"] })], "017/159": [shared("flo", "Floragato", "JTG", "Journey Together", "2025-03-28"), shared("cal", "Calyrex", "CRZ", "Crown Zenith", "2023-01-20")] }
let posts: Array<Record<string, unknown>> = []
let onPost: (n: number) => Response | Promise<Response>
let lookups = 0
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status })
beforeEach(() => {
  posts = []; lookups = 0; reads.next = () => ""; reads.fails = false; reads.closed = 0
  onPost = () => json({ id: "c", quantity: 1 }, 201)
  sessionStorage.clear()
  vi.stubGlobal("fetch", vi.fn(async (u: string, i?: RequestInit) => {
    if (i?.method === "POST") { posts.push(JSON.parse(String(i.body))); return onPost(posts.length) }
    lookups++
    return json({ ok: true, cards: CATALOGUE[new URL(u, "http://x").searchParams.get("q")!] ?? [] })
  }))
})
afterEach(() => { cleanup(); vi.unstubAllGlobals(); delete (navigator as unknown as { mediaDevices?: unknown }).mediaDevices; delete (HTMLVideoElement.prototype as unknown as { videoWidth?: unknown }).videoWidth })
const pickPhotos = (c: HTMLElement, ...names: string[]) => fireEvent.change(c.querySelector('input[type="file"]')!, { target: { files: names.map((n) => new File(["x"], n, { type: "image/jpeg" })) } })

describe("photos", () => {
  it("lists each card, names the photos it could not use, and saves nothing yet", async () => {
    const { container } = render(<ScanStack game={null} />)
    pickPhotos(container, "a.jpg", "b.jpg", "blur.jpg", "c.jpg", "broken.jpg", "a2.jpg")
    await waitFor(() => expect(screen.getByTestId("stack-photos").textContent).toMatch(/Found 3 of 6 photos\./))
    const said = screen.getByTestId("stack-photos").textContent!
    expect(said).toContain("No card number we could read: blur.jpg, broken.jpg")
    expect(said).toContain("Not in our catalogue: c.jpg (read OP99-999)")
    const rows = within(screen.getByTestId("stack-items")).getAllByRole("listitem")
    expect(rows).toHaveLength(2)
    expect(rows[0].textContent).toContain("Trafalgar Law")
    expect(rows[0].textContent).toContain("2")
    expect(screen.getByTestId("stack-ask").textContent).toMatch(/^1 needs you to pick/)
    expect(posts).toEqual([])
    expect(lookups).toBe(3)
  })
  it("adds one request per copy, only for cards that are settled, then has nothing left", async () => {
    const { container } = render(<ScanStack game={null} />)
    pickPhotos(container, "a.jpg", "b.jpg", "a2.jpg")
    fireEvent.click(await screen.findByRole("button", { name: "Add 2 cards to my profile" }))
    expect((await screen.findByTestId("stack-saved")).textContent).toMatch(/^Added 2 cards\./)
    expect(posts).toEqual([1, 2].map(() => ({ kind: "raw", singleId: "law", via: "scan", printing: "Normal" })))
    expect(screen.getByTestId("stack-save")).toHaveProperty("disabled", true)
    fireEvent.click(screen.getByRole("button", { name: "Pikachu (Alt), Romance Dawn" }))
    fireEvent.click(await screen.findByRole("button", { name: "Add 1 card to my profile" }))
    await waitFor(() => expect(posts).toHaveLength(3))
    expect(posts[2]).toMatchObject({ singleId: "p2" })
  })
  it("settles a number two sets share by the card's name, asks when it cannot, and lets the pick be undone", async () => {
    const { container } = render(<ScanStack game={null} />)
    pickPhotos(container, "flo.jpg", "dim.jpg")
    await waitFor(() => expect(screen.getByTestId("stack-photos").textContent).toMatch(/Found 2 of 2 photos\./))
    expect(screen.getByTestId("stack-ask").textContent).toMatch(/^1 needs you to pick/)
    expect(screen.getByRole("button", { name: "Add 1 card to my profile" })).toBeTruthy()
    expect(screen.getByTestId("stack-items").textContent).toContain("Journey Together · 017/159")
    fireEvent.click(screen.getByRole("button", { name: "Floragato is not my card" }))
    expect(screen.getByTestId("stack-ask").textContent).toMatch(/^2 need you to pick/)
  })
  it("a refusal keeps the card with its reason; the copies that saved are not sent again", async () => {
    onPost = (n) => (n === 2 ? json({ error: "You can add up to 5000 physical cards." }, 409) : json({ id: "c", quantity: n }, 201))
    const { container } = render(<ScanStack game={null} />)
    pickPhotos(container, "a.jpg", "a2.jpg")
    fireEvent.click(await screen.findByRole("button", { name: "Add 2 cards to my profile" }))
    expect((await screen.findByTestId("stack-saved")).textContent).toContain("Added 1 card; 1 card below couldn't be added")
    expect(screen.getByTestId("stack-items").textContent).toContain("You can add up to 5000")
    fireEvent.click(screen.getByRole("button", { name: "Add 1 card to my profile" }))
    await waitFor(() => expect(posts).toHaveLength(3))
  })
  it.each([["no connection", () => { throw new TypeError("offline") }], ["a server error", () => json({ error: "x" }, 500)], ["a 2xx with no count", () => json({})]])("%s: stops, and says it cannot tell", async (_n, reply) => {
    onPost = reply as () => Response
    const { container } = render(<ScanStack game={null} />)
    pickPhotos(container, "a.jpg", "a2.jpg")
    fireEvent.click(await screen.findByRole("button", { name: "Add 2 cards to my profile" }))
    expect((await screen.findByTestId("stack-problem")).textContent).toMatch(/may or may not be on your profile/)
    expect(posts).toHaveLength(1)
    expect(screen.queryByTestId("stack-saved")).toBeNull()
  })
  it("a failed lookup stops there and says which photo, never that the card is unknown", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => json({ error: "Card lookup failed. Try again." }, 500)))
    const { container } = render(<ScanStack game={null} />)
    pickPhotos(container, "blur.jpg", "a.jpg", "b.jpg")
    expect((await screen.findByTestId("stack-problem")).textContent).toMatch(/Stopped at photo 2 of 3 \(a\.jpg\)/)
    expect(screen.getByTestId("stack-photos").textContent).toBe("Found 0 of 1 photo.No card number we could read: blur.jpg")
  })
  it("a card that comes several ways is not saved until its printing is answered; one tap answers the rest (2026-12-26)", async () => {
    const { container } = render(<ScanStack game={null} />)
    pickPhotos(container, "a.jpg", "r.jpg", "r2.jpg", "s.jpg", "h.jpg")
    const save = (await screen.findByRole("button", { name: "Add 5 cards to my profile" })) as HTMLButtonElement
    expect(save.disabled).toBe(true)
    fireEvent.click(save)
    expect(posts).toEqual([])
    expect(screen.getByTestId("stack-printings").textContent).toContain("4 cards come in more than one printing")
    // Two copies are two lines: one of them can be the reverse holo.
    const emolga = screen.getAllByLabelText("Printing of Emolga") as HTMLSelectElement[]
    expect(emolga.map((s) => s.value)).toEqual(["", ""])
    fireEvent.change(emolga[0], { target: { value: "Reverse Holofoil" } })
    fireEvent.click(screen.getByRole("button", { name: "All Normal" }))
    // The Holofoil card does not come in Normal, so it still waits.
    expect(screen.getByTestId("stack-printings").textContent).toContain("1 card comes in more than one printing. Which is it?")
    expect(save.disabled).toBe(true)
    fireEvent.click(screen.getByRole("button", { name: "Not sure" }))
    expect(screen.queryByTestId("stack-printings")).toBeNull()
    fireEvent.click(save)
    await waitFor(() => expect(posts).toHaveLength(5))
    expect(posts.map((p) => `${p.singleId}:${p.printing ?? "unsaid"}`).sort()).toEqual(["holo:unsaid", "law:Normal", "two2:Normal", "two:Normal", "two:Reverse Holofoil"])
  })
  it("a printings read that failed is not asked about and does not hold the save", async () => {
    vi.stubGlobal("fetch", vi.fn(async (_u: string, i?: RequestInit) => (i?.method === "POST" ? json({ id: "c", quantity: 1 }, 201) : json({ ok: true, cards: [card("law", "Trafalgar Law", { printings: null })] }))))
    const { container } = render(<ScanStack game={null} />)
    pickPhotos(container, "a.jpg")
    expect(await screen.findByRole("button", { name: "Add 1 card to my profile" })).toHaveProperty("disabled", false)
    expect(screen.queryByTestId("stack-printings")).toBeNull()
  })
  it("the stack is still there after the page reloads", async () => {
    const { container, unmount } = render(<ScanStack game={null} />)
    pickPhotos(container, "a.jpg")
    await screen.findByRole("button", { name: "Add 1 card to my profile" })
    unmount()
    expect(reads.closed).toBe(1)
    render(<ScanStack game={null} />)
    expect((await screen.findByTestId("stack-items")).textContent).toContain("Trafalgar Law")
  })
})

describe("camera", () => {
  const track = { stop: vi.fn() }
  beforeEach(() => {
    track.stop.mockReset()
    Object.defineProperty(navigator, "mediaDevices", { value: { getUserMedia: async () => ({ getTracks: () => [track] }) }, configurable: true })
    Object.defineProperty(HTMLVideoElement.prototype, "videoWidth", { get: () => 1080, configurable: true })
    HTMLVideoElement.prototype.play = async () => undefined
  })
  it("reads by itself: a card held still is one, the next one follows without a tap", async () => {
    const line = ["OP01-002", "OP01-002", "OP01-002", "SSP EN 122/191", "SSP EN 122/191", "SSP EN 122/191"]
    reads.next = () => line.shift() ?? ""
    render(<ScanStack game={null} />)
    fireEvent.click(screen.getByRole("button", { name: "Start camera" }))
    await waitFor(() => expect(within(screen.getByTestId("stack-items")).getAllByRole("listitem")).toHaveLength(2), { timeout: 4000 })
    expect(screen.getByTestId("stack-items").textContent).toContain("Trafalgar Law")
    expect(posts).toEqual([])
    fireEvent.click(screen.getByRole("button", { name: "Stop camera" }))
    expect(track.stop).toHaveBeenCalled()
  })
  it("reads the name off the same frame when the number fits two cards", async () => {
    const line = ["017/159", "017/159"]
    reads.next = () => line.shift() ?? ""
    render(<ScanStack game={null} />)
    fireEvent.click(screen.getByRole("button", { name: "Start camera" }))
    expect(await screen.findByRole("button", { name: "Add 1 card to my profile" }, { timeout: 4000 })).toBeTruthy()
    expect(screen.getByTestId("stack-items").textContent).toContain("Floragato")
    expect(screen.queryByTestId("stack-ask")).toBeNull()
  })
  it("a reader that will not start lets the camera go and says so", async () => {
    reads.fails = true
    render(<ScanStack game={null} />)
    fireEvent.click(screen.getByRole("button", { name: "Start camera" }))
    expect((await screen.findByTestId("stack-problem")).textContent).toMatch(/couldn't start on this device/)
    expect(track.stop).toHaveBeenCalled()
  })
})
