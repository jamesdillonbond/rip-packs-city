// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { StrictMode } from "react"
import { render, screen, fireEvent, waitFor, cleanup } from "@testing-library/react"

// 2026-12-22: the two ways in that component-CardScanner.test.tsx leaves out, camera and photo. Both read text on the
// device and end in the same lookup. The OCR engine, the camera and the canvas do not exist in jsdom, so those three
// are stubbed; what is asserted is what the reader sees, what is sent (text only) and that the camera is let go.

const ocr = vi.hoisted(() => ({
  text: "SSP EN 122/191",
  startFails: false,
  created: 0,
  terminated: 0,
  params: [] as Array<Record<string, string>>,
  read: [] as unknown[],
  hold: null as Promise<void> | null,
}))
vi.mock("tesseract.js", () => ({
  createWorker: async () => {
    if (ocr.startFails) throw new Error("no wasm")
    ocr.created++
    return {
      setParameters: async (p: Record<string, string>) => { ocr.params.push(p); await ocr.hold },
      recognize: async (img: unknown) => { ocr.read.push(img); return { data: { text: ocr.text } } },
      terminate: async () => { ocr.terminated++ },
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
const click = (name: string) => fireEvent.click(screen.getByRole("button", { name }))
const choosePhoto = (container: HTMLElement, files: File[] = [new File(["x"], "card.jpg", { type: "image/jpeg" })]) =>
  fireEvent.change(container.querySelector('input[type="file"]')!, { target: { files } })

beforeEach(() => {
  Object.assign(ocr, { text: "SSP EN 122/191", startFails: false, created: 0, terminated: 0, params: [], read: [], hold: null })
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
  delete (HTMLVideoElement.prototype as unknown as { videoHeight?: unknown }).videoHeight
})

describe("CardScanner — camera", () => {
  it("reads only the guide box, then looks the text up; no picture leaves the device", async () => {
    render(<CardScanner />)
    click("Use camera")
    await waitFor(() => expect(screen.getByRole("button", { name: "Read card" })).toBeTruthy())
    click("Read card")
    await waitFor(() => expect(screen.getByTestId("scan-cards").textContent).toContain("Pikachu"))
    // The crop taken from a 1000 x 2000 frame: the box drawn over the card's bottom line.
    expect(drawImage.mock.calls[0].slice(1, 5).map((n: number) => Math.round(n))).toEqual([60, 1240, 880, 440])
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
    expect(ocr.params[0].tessedit_char_whitelist).toContain("0123456789/")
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
  it("reads the bottom third of the photo and frees it afterwards", async () => {
    const { container } = render(<CardScanner />)
    choosePhoto(container)
    await waitFor(() => expect(screen.getByTestId("scan-cards")).toBeTruthy())
    expect(drawImage.mock.calls[0].slice(1, 5).map((n: number) => Math.round(n))).toEqual([0, 792, 900, 408])
    await waitFor(() => expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:card"))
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
  it("no readable text is its own message, and nothing is looked up", async () => {
    ocr.text = "  \n "
    const { container } = render(<CardScanner />)
    choosePhoto(container)
    await waitFor(() => expect(screen.getByTestId("scan-error").textContent).toContain("Couldn't read any text"))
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
