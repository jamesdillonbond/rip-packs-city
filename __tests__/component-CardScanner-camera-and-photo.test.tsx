// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { StrictMode } from "react"
import { render, screen, fireEvent, waitFor, cleanup } from "@testing-library/react"

// 2026-12-22: the two ways in that component-CardScanner.test.tsx leaves out, camera and photo. Both read text on the
// device and end in the same lookup. The OCR engine, the camera and the canvas do not exist in jsdom, so those three
// are stubbed; what is asserted is what the reader sees, what is sent (text only) and that the camera is let go.

const ocr = vi.hoisted(() => ({
  text: "SSP EN 122/191" as string | string[],
  startFails: false,
  created: 0,
  terminated: 0,
  read: [] as unknown[],
  hold: null as Promise<void> | null,
}))
vi.mock("@/lib/physical/text-reader", () => ({
  createTextReader: async () => {
    if (ocr.startFails) throw new Error("no wasm")
    ocr.created++
    await ocr.hold
    return {
      read: async (img: unknown) => { ocr.read.push(img); return Array.isArray(ocr.text) ? (ocr.text[ocr.read.length - 1] ?? "") : ocr.text },
      close: () => { ocr.terminated++ },
    }
  },
}))

import CardScanner from "@/components/physical/CardScanner"

const card = (o: Record<string, unknown> = {}) => ({
  single_id: "a", game: "pokemon", set_name: "SV: Surging Sparks", set_code: "SSP", name: "Pikachu", card_number: "122/191",
  rarity: "Rare", image_url: "https://img.test/a.png", tcgplayer_url: null, market_usd: null, priced_on: null, set_match: true, ...o,
})
const drawImage = vi.fn()
const stopTrack = vi.fn()
let lookups: Array<{ url: string; init?: RequestInit }>
let decodeFails: boolean

const stubCamera = (getUserMedia: () => Promise<unknown>) =>
  Object.defineProperty(navigator, "mediaDevices", { value: { getUserMedia }, configurable: true })
const videoSize = (w: number, h: number) => {
  Object.defineProperty(HTMLVideoElement.prototype, "videoWidth", { get: () => w, configurable: true })
  Object.defineProperty(HTMLVideoElement.prototype, "videoHeight", { get: () => h, configurable: true })
}
const previewSize = (w: number, h: number) => {
  Object.defineProperty(HTMLVideoElement.prototype, "clientWidth", { get: () => w, configurable: true })
  Object.defineProperty(HTMLVideoElement.prototype, "clientHeight", { get: () => h, configurable: true })
}
const cropped = (n = 0) => drawImage.mock.calls[n].slice(1, 5).map((v: number) => Math.round(v))
const click = (name: string) => fireEvent.click(screen.getByRole("button", { name }))
const choosePhoto = (container: HTMLElement, files: File[] = [new File(["x"], "card.jpg", { type: "image/jpeg" })]) =>
  fireEvent.change(container.querySelector('input[type="file"]')!, { target: { files } })

beforeEach(() => {
  Object.assign(ocr, { text: "SSP EN 122/191", startFails: false, created: 0, terminated: 0, read: [], hold: null })
  drawImage.mockClear(); stopTrack.mockClear()
  lookups = []
  decodeFails = false
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    lookups.push({ url: String(url), init })
    return new Response(JSON.stringify({ ok: true, cards: [card()] }), { status: 200 })
  }))
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({ drawImage } as unknown as never)
  vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue(undefined)
  stubCamera(async () => ({ getTracks: () => [{ stop: stopTrack }] }))
  videoSize(1000, 2000)
  vi.stubGlobal("Image", class { src = ""; naturalWidth = 900; naturalHeight = 1200; async decode() { if (decodeFails) throw new Error("bad image") } })
  URL.createObjectURL = vi.fn(() => "blob:card")
  URL.revokeObjectURL = vi.fn()
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  delete (navigator as unknown as { mediaDevices?: unknown }).mediaDevices
  delete (HTMLVideoElement.prototype as unknown as { videoWidth?: unknown }).videoWidth
  for (const k of ["videoHeight", "clientWidth", "clientHeight"]) delete (HTMLVideoElement.prototype as unknown as Record<string, unknown>)[k]
})

describe("CardScanner — camera", () => {
  it("reads what is under the drawn guide, not the same fraction of a frame the preview crops; no picture leaves the device", async () => {
    // A 1000 x 2000 frame in a 300 x 400 preview shows at 300 x 600, so 100 px hang over above and below. The guide's
    // rows (0.56 to 0.90 of the preview, a little past the drawn box) are 324 to 460 px of that picture: 1080 to 1533.
    previewSize(300, 400)
    ocr.text = "Illus. danciao retreat SSP EN 122/191 ©2024 Pokémon/Nintendo"
    render(<CardScanner />)
    click("Use camera")
    await waitFor(() => expect(screen.getByRole("button", { name: "Read card" })).toBeTruthy())
    click("Read card")
    await waitFor(() => expect(screen.getByTestId("scan-cards").textContent).toContain("Pikachu"))
    expect(cropped()).toEqual([0, 1080, 1000, 453])
    // Only the card line is shown and sent, not everything printed around it.
    expect((screen.getByLabelText("Card line") as HTMLInputElement).value).toBe("SSP EN 122/191")
    expect(lookups.map((l) => l.url)).toEqual(["/api/physical/scan-match?q=SSP%20EN%20122%2F191"])
    expect(lookups[0].init?.body).toBeUndefined()
  })

  it("loads the reader once for two reads, and lets it go on leaving", async () => {
    const { unmount } = render(<CardScanner />)
    click("Use camera")
    await waitFor(() => screen.getByRole("button", { name: "Read card" }))
    click("Read card")
    await waitFor(() => expect(lookups).toHaveLength(1))
    await waitFor(() => expect((screen.getByRole("button", { name: "Read card" }) as HTMLButtonElement).disabled).toBe(false))
    click("Read card")
    await waitFor(() => expect(lookups).toHaveLength(2))
    expect(ocr.created).toBe(1)
    expect(ocr.read).toHaveLength(2)
    unmount()
    expect(ocr.terminated).toBe(1)
    expect(stopTrack).toHaveBeenCalledTimes(1)
  })

  it("Stop camera releases the camera and offers it again", async () => {
    render(<CardScanner />)
    click("Use camera")
    await waitFor(() => screen.getByRole("button", { name: "Stop camera" }))
    click("Stop camera")
    expect(stopTrack).toHaveBeenCalledTimes(1)
    expect(screen.getByRole("button", { name: "Use camera" })).toBeTruthy()
  })

  it("Allow tapped after leaving the page turns the camera straight off", async () => {
    let allow = (_: unknown) => {}
    stubCamera(() => new Promise((r) => { allow = r }))
    const { unmount } = render(<CardScanner />)
    click("Use camera")
    unmount()
    expect(stopTrack).not.toHaveBeenCalled()
    allow({ getTracks: () => [{ stop: stopTrack }] })
    await waitFor(() => expect(stopTrack).toHaveBeenCalledTimes(1))
  })

  it("the camera still works under React's double mount", async () => {
    render(<StrictMode><CardScanner /></StrictMode>)
    click("Use camera")
    await waitFor(() => expect(screen.getByRole("button", { name: "Read card" })).toBeTruthy())
    expect(stopTrack).not.toHaveBeenCalled()
  })

  it("a blocked camera says so and leaves the other two ways in", async () => {
    stubCamera(async () => { throw new Error("NotAllowedError") })
    render(<CardScanner />)
    click("Use camera")
    await waitFor(() => expect(screen.getByText(/Camera access was blocked/)).toBeTruthy())
    expect(screen.getByText("Use a photo")).toBeTruthy()
    expect(screen.getByLabelText("Card line")).toBeTruthy()
    expect(screen.queryByRole("button", { name: "Read card" })).toBeNull()
  })

  it("does nothing while the camera has no picture yet", async () => {
    videoSize(0, 0)
    render(<CardScanner />)
    click("Use camera")
    await waitFor(() => screen.getByRole("button", { name: "Read card" }))
    click("Read card")
    await new Promise((r) => setTimeout(r, 20))
    expect(ocr.created).toBe(0)
    expect(lookups).toHaveLength(0)
    expect(screen.queryByTestId("scan-error")).toBeNull()
  })
})

describe("CardScanner — photo", () => {
  it("reads the lower half of the photo and frees it afterwards", async () => {
    const { container } = render(<CardScanner />)
    choosePhoto(container)
    await waitFor(() => expect(screen.getByTestId("scan-cards")).toBeTruthy())
    expect(cropped()).toEqual([0, 600, 900, 600])
    expect(ocr.read).toHaveLength(1)
    await waitFor(() => expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:card"))
  })

  it("a number two sets share: reads the name, puts that card first and picks it; the other can still be tapped", async () => {
    ocr.text = ["x2 017/159", "STAGE1 Floragato 90 Magical Leaf"]
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ ok: true, cards: [
      card({ single_id: "cal", name: "Calyrex", set_name: "Crown Zenith", set_code: "CRZ", released_on: "2023-01-20", set_match: false }),
      card({ single_id: "flo", name: "Floragato", set_name: "Journey Together", set_code: "JTG", released_on: "2025-03-28", set_match: false }),
    ] }), { status: 200 })))
    const { container } = render(<CardScanner />)
    choosePhoto(container)
    await waitFor(() => expect(screen.getByText(/This is Floragato, Journey Together/)).toBeTruthy())
    expect(cropped(1)).toEqual([0, 0, 900, 600])
    const tiles = [...screen.getByTestId("scan-cards").querySelectorAll("button")]
    expect(tiles.map((t) => t.getAttribute("aria-pressed"))).toEqual(["true", "false"])
    expect(tiles[0].textContent).toContain("Floragato")
    expect((screen.getByTestId("scan-claim") as HTMLButtonElement).disabled).toBe(false)
    fireEvent.click(tiles[1])
    expect(tiles[1].getAttribute("aria-pressed")).toBe("true")
  })

  it("no card line in the lower half: looks once more at the whole photo", async () => {
    ocr.text = ["The Four Emperors", "Shanks OP01-120SEC"]
    const { container } = render(<CardScanner />)
    choosePhoto(container)
    await waitFor(() => expect(lookups.map((l) => l.url)).toEqual(["/api/physical/scan-match?q=OP01-120"]))
    expect(cropped(1)).toEqual([0, 0, 900, 1200])
  })

  it("a photo that cannot be opened says that, not 'no match', and is still freed", async () => {
    decodeFails = true
    const { container } = render(<CardScanner />)
    choosePhoto(container)
    await waitFor(() => expect(screen.getByTestId("scan-error").textContent).toContain("Couldn't open that photo"))
    expect(screen.queryByTestId("scan-none")).toBeNull()
    expect(lookups).toHaveLength(0)
    expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:card")
  })

  it("closing the photo picker without choosing changes nothing", async () => {
    const { container } = render(<CardScanner />)
    choosePhoto(container, [])
    await new Promise((r) => setTimeout(r, 20))
    expect(URL.createObjectURL).not.toHaveBeenCalled()
    expect(screen.queryByTestId("scan-busy")).toBeNull()
  })
})

describe("CardScanner — reading the text", () => {
  it.each(["  \n ", "weakness resistance retreat"])("no card number in it (%j) is its own message, and nothing is looked up", async (text) => {
    ocr.text = text
    const { container } = render(<CardScanner />)
    choosePhoto(container)
    await waitFor(() => expect(screen.getByTestId("scan-error").textContent).toContain("Couldn't find a card number"))
    expect(lookups).toHaveLength(0)
  })

  it("a reader that finishes loading after leaving is let go, and reads nothing", async () => {
    let ready = () => {}
    ocr.hold = new Promise<void>((r) => { ready = r })
    const { container, unmount } = render(<CardScanner />)
    choosePhoto(container)
    await waitFor(() => expect(ocr.created).toBe(1))
    unmount()
    ready()
    await waitFor(() => expect(ocr.terminated).toBe(1))
    expect(ocr.read).toHaveLength(0)
    expect(lookups).toHaveLength(0)
  })

  it("a reader that will not start points to typing", async () => {
    ocr.startFails = true
    const { container } = render(<CardScanner />)
    choosePhoto(container)
    await waitFor(() => expect(screen.getByTestId("scan-error").textContent).toContain("type the line below instead"))
    expect(lookups).toHaveLength(0)
  })
})

describe("CardScanner — a result", () => {
  const typeAndFind = (text: string) => {
    fireEvent.change(screen.getByLabelText("Card line"), { target: { value: text } })
    click("Find")
  }

  it("a card with no price says so, never $0, and a tap picks it", async () => {
    render(<CardScanner />)
    typeAndFind("SSP EN 122/191")
    await waitFor(() => expect(screen.getByTestId("scan-cards")).toBeTruthy())
    const list = screen.getByTestId("scan-cards")
    expect(list.textContent).toContain("No market price")
    expect(list.textContent).not.toContain("$")
    const tile = list.querySelector("button")!
    expect(tile.getAttribute("aria-pressed")).toBe("false")
    fireEvent.click(tile)
    expect(tile.getAttribute("aria-pressed")).toBe("true")
  })

  it.each([
    ["an error page with no message", () => new Response("<html>", { status: 502 }), "Card lookup failed. Try again."],
    ["a 200 with no card list", () => new Response(JSON.stringify({ ok: true }), { status: 200 }), "check your connection"],
  ])("%s is a failed lookup, not 'no match'", async (_name, answer, message) => {
    vi.stubGlobal("fetch", vi.fn(async () => answer()))
    render(<CardScanner />)
    typeAndFind("4/102")
    await waitFor(() => expect(screen.getByTestId("scan-error").textContent).toContain(message))
    expect(screen.queryByTestId("scan-none")).toBeNull()
  })
})
