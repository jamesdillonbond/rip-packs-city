"use client"

// Card scanner (2026-12-22). Three ways in, one way out:
//   live camera → capture the guide strip → read on the device
//   "Use a photo" (file input, the phone's own camera app) → read on the device
//   typing the line
// → /api/physical/scan-match → candidate cards to tap. "Add to my profile" saves the picked card as a
// self-reported raw claim (/api/physical/claims). The reader (lib/physical/text-reader.ts) loads from our own /ocr/ on first use
// (~7 MB, cached after) and only the card line it found is sent anywhere.
//
// States are explicit: idle · loading engine · reading · looking up · results · nothing found · error.
// A failed lookup says it failed (and why, in the route's own copy); it never shows as "no match".

import { useCallback, useEffect, useRef, useState } from "react"
import Link from "next/link"
import { cardLine, parseCardText, SCAN_GAMES, type ScanGame } from "@/lib/physical/card-scan"
import { certCandidates } from "@/lib/physical/psa"
import CertDispute from "@/components/physical/CertDispute"
import { cardDay } from "@/lib/physical/profile-section"
import { TCGPLAYER_CREDIT } from "@/lib/physical/price-credit"
import { refusal } from "@/lib/physical/refusal"
import { reloadIfAnotherPagesHeaders } from "@/lib/physical/scan-document"
import { underGuide } from "@/lib/physical/text-lines"
import type { TextReader } from "@/lib/physical/text-reader"

type Card = {
  single_id: string
  game: string
  set_name: string
  set_code: string | null
  name: string
  card_number: string | null
  rarity: string | null
  image_url: string | null
  tcgplayer_url: string | null
  market_usd: number | null
  priced_on: string | null
  set_match: boolean
  fuzzy?: boolean
  matched?: { number: string }
  /** The card's printings; null or absent when that read failed, and then the page does not ask. */
  printings?: string[] | null
}
type Claim =
  | { state: "idle" }
  | { state: "busy" }
  | { state: "done"; quantity: number }
  | { state: "error"; message: string }
type Slab =
  | { state: "idle" }
  | { state: "read"; candidates: string[] }
  | { state: "busy" }
  | { state: "done"; message: string }
  | { state: "error"; message: string; dispute?: string }
type Lookup =
  | { state: "idle" }
  | { state: "busy"; what: string }
  | { state: "done"; read: string; cards: Card[]; byName?: boolean; more?: boolean; tooMany?: boolean }
  | { state: "error"; message: string }

const GAME_LABEL: Record<ScanGame, string> = { pokemon: "Pokémon", one_piece: "One Piece", lorcana: "Lorcana", riftbound: "Riftbound" }
/** The guide box: the bottom strip of a card held to fill the frame. */
const GUIDE = { x: 0.06, y: 0.62, w: 0.88, h: 0.22 }
/** Slab mode: the label at the top of a PSA slab held to fill the frame. */
const GUIDE_SLAB = { x: 0.04, y: 0.05, w: 0.92, h: 0.28 }

const mono: React.CSSProperties = { fontFamily: "var(--font-mono)" }
const muted: React.CSSProperties = { ...mono, fontSize: 12, color: "var(--rpc-text-muted)" }
const btn = (primary = false): React.CSSProperties => ({
  ...mono, fontSize: 13, minHeight: 44, padding: "0 16px", borderRadius: 999, cursor: "pointer",
  border: `1px solid ${primary ? "var(--rpc-red)" : "var(--rpc-border)"}`,
  background: primary ? "var(--rpc-red-fill)" : "transparent",
  // brand-exception: white label on the red fill — theme-independent
  color: primary ? "#fff" : "var(--rpc-text-secondary)",
})

/** The route's own copy on a failed lookup (400 no card number, 429 capped…), or null when it sent none. */
async function routeError(res: Response): Promise<string | null> {
  try {
    const b = (await res.json()) as { error?: unknown }
    return typeof b?.error === "string" ? b.error : null
  } catch {
    return null
  }
}

function usd(v: number | null): string {
  return v == null ? "—" : `$${v.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
}

type Crop = { x: number; y: number; w: number; h: number }
/** The widest picture worth reading; a phone photo is three times that and the reader works from this size anyway. */
const WIDEST = 1600

/** Cut the part to read out of the camera frame or photo. */
function cut(source: CanvasImageSource, sw: number, sh: number, crop: Crop): HTMLCanvasElement {
  const x = Math.max(0, crop.x * sw), y = Math.max(0, crop.y * sh)
  const w = Math.min(sw - x, crop.w * sw), h = Math.min(sh - y, crop.h * sh)
  const k = Math.min(1, WIDEST / Math.max(1, w))
  const c = document.createElement("canvas")
  c.width = Math.max(1, Math.round(w * k))
  c.height = Math.max(1, Math.round(h * k))
  c.getContext("2d")!.drawImage(source, x, y, w, h, 0, 0, c.width, c.height)
  return c
}
/** A browser that refuses the engine can leave it waiting for good instead of failing, so the wait has an end. */
function withinTwoMinutes<T>(work: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout>
  return Promise.race([work, new Promise<never>((_, no) => { timer = setTimeout(() => no(new Error("reader did not start")), 120_000) })]).finally(() => clearTimeout(timer))
}
/** A hand is never exact: read a little past the drawn guide, above, below and to the sides. */
const around = (g: Crop): Crop => ({ x: 0, y: Math.max(0, g.y - 0.06), w: 1, h: Math.min(1, g.h + 0.12) })

export default function CardScanner() {
  const [game, setGame] = useState<ScanGame | null>(null)
  const [typed, setTyped] = useState("")
  const [lookup, setLookup] = useState<Lookup>({ state: "idle" })
  const [picked, setPicked] = useState<string | null>(null)
  const [printing, setPrinting] = useState<string | null>(null)
  const [via, setVia] = useState<"scan" | "typed">("typed")
  const [claim, setClaim] = useState<Claim>({ state: "idle" })
  const [camera, setCamera] = useState<"off" | "starting" | "on" | "denied">("off")
  const [mode, setMode] = useState<"card" | "slab">("card")
  const [cert, setCert] = useState("")
  const [slab, setSlab] = useState<Slab>({ state: "idle" })
  const videoRef = useRef<HTMLVideoElement>(null)
  const streamRef = useRef<MediaStream | null>(null)
  const readerRef = useRef<TextReader | null>(null)

  const stopCamera = useCallback(() => {
    streamRef.current?.getTracks().forEach((t) => t.stop())
    streamRef.current = null
    setCamera((c) => (c === "denied" ? c : "off"))
  }, [])

  // False once the reader has left: a permission prompt or an engine load answered after that must be let go at once,
  // because the cleanup below has already run and nothing else would ever stop it.
  const mountedRef = useRef(true)
  useEffect(() => { mountedRef.current = true; return () => {
    mountedRef.current = false
    streamRef.current?.getTracks().forEach((t) => t.stop())
    readerRef.current?.close()
  } }, [])

  const pick = useCallback((id: string) => {
    setPicked(id)
    setPrinting(null)
    setClaim({ state: "idle" })
  }, [])

  const find = useCallback(async (text: string, from: "scan" | "typed" = "typed") => {
    setPicked(null)
    setPrinting(null)
    setVia(from)
    setClaim({ state: "idle" })
    setLookup({ state: "busy", what: "Looking it up…" })
    try {
      // Typed words with no card number in them are a name ("charizard ex"); a camera read is always a card line.
      const byName = from === "typed" && parseCardText(text, game).length === 0
      const res = await fetch(`/api/physical/${byName ? "search" : "scan-match"}?q=${encodeURIComponent(text)}${game ? `&game=${game}` : ""}`, { cache: "no-store" })
      if (!res.ok) {
        setLookup({ state: "error", message: (await routeError(res)) ?? "Card lookup failed. Try again." })
        return
      }
      // A 2xx must carry ok:true and a cards array; anything else is a failed read (the catch below), never "no match".
      const body = (await res.json()) as { ok?: boolean; cards?: unknown; more?: unknown; too_many?: unknown }
      if (body?.ok !== true || !Array.isArray(body.cards)) throw new Error("unexpected scan-match body")
      setLookup({ state: "done", read: text, cards: body.cards as Card[], byName, more: body.more === true, tooMany: body.too_many === true })
    } catch {
      setLookup({ state: "error", message: "Card lookup failed — check your connection and try again." })
    }
  }, [game])

  const addClaim = useCallback(async (singleId: string) => {
    setClaim({ state: "busy" })
    try {
      const res = await fetch("/api/physical/claims", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ kind: "raw", singleId, via, ...(printing ? { printing } : {}) }),
      })
      if (!res.ok) {
        setClaim({ state: "error", message: (await routeError(res)) ?? "Couldn't add it. Try again." })
        return
      }
      // A 2xx must carry a quantity; anything else did not land as far as we can tell — never "Added".
      const body = (await res.json()) as { quantity?: unknown }
      if (typeof body?.quantity !== "number") throw new Error("unexpected claims body")
      setClaim({ state: "done", quantity: body.quantity })
    } catch {
      setClaim({ state: "error", message: "Couldn't add it — check your connection and try again." })
    }
  }, [via, printing])

  /** Reads each picture in turn until one holds a card line; the later ones are wider looks at the same photo. */
  const readText = useCallback(async (pictures: Array<() => HTMLCanvasElement>) => {
    try {
      if (!readerRef.current) {
        setLookup({ state: "busy", what: "Loading the card reader (about 7 MB the first time)…" })
        const { createTextReader } = await import("@/lib/physical/text-reader")
        const r = await withinTwoMinutes(createTextReader())
        if (!mountedRef.current) {
          r.close()
          return
        }
        readerRef.current = r
      }
      setLookup({ state: "busy", what: mode === "slab" ? "Reading the label…" : "Reading the card…" })
      let text = "", line = ""
      for (const picture of pictures) {
        text = await readerRef.current.read(picture())
        if (!mountedRef.current) return
        line = cardLine(text, game)
        if (mode === "slab" || line) break
      }
      if (mode === "slab") {
        // A slab: pull the cert number off the label; PSA itself says what the card and grade are.
        const found = certCandidates(text)
        setLookup({ state: "idle" })
        if (found.length === 0) {
          setSlab({ state: "error", message: "Couldn't find a cert number on that label. Fill the box with the label and try again — or type the number below." })
          return
        }
        setCert(found[0])
        setSlab({ state: "read", candidates: found })
        return
      }
      if (!line) {
        setLookup({ state: "error", message: "Couldn't find a card number. Hold the card flat with its bottom line in the box and try again, or type the card's name below." })
        return
      }
      setTyped(line)
      await find(line, "scan")
    } catch {
      setLookup({ state: "error", message: "The card reader couldn't start on this device. You can type the line below instead." })
    }
  }, [find, mode, game])

  const addSlab = useCallback(async (certNumber: string) => {
    setSlab({ state: "busy" })
    try {
      const res = await fetch("/api/physical/claims", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ kind: "graded", grader: "psa", certNumber }) })
      if (!res.ok) {
        const r = await refusal(res, "Couldn't add that slab. Try again.")
        setSlab({ state: "error", message: r.message, dispute: r.disputable ? certNumber : undefined })
        return
      }
      // A 2xx must carry PSA's grade; anything else is not shown as added.
      const b = (await res.json()) as { slab?: { grade?: unknown; subject?: unknown } }
      if (!b?.slab || typeof b.slab.grade !== "string") throw new Error("unexpected slab body")
      setSlab({ state: "done", message: `PSA confirms ${typeof b.slab.subject === "string" ? b.slab.subject : "the card"}, ${b.slab.grade}. Added.` })
    } catch {
      setSlab({ state: "error", message: "Couldn't add that slab — check your connection and try again." })
    }
  }, [])

  // Arrived by an in-app link: the camera is still under the previous page's rules until a full load.
  useEffect(() => {
    reloadIfAnotherPagesHeaders()
  }, [])

  const startCamera = useCallback(async () => {
    setCamera("starting")
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: "environment" }, width: { ideal: 1920 } }, audio: false })
      if (!mountedRef.current) {
        stream.getTracks().forEach((t) => t.stop())
        return
      }
      streamRef.current = stream
      if (videoRef.current) {
        videoRef.current.srcObject = stream
        await videoRef.current.play().catch(() => undefined)
      }
      setCamera("on")
    } catch {
      setCamera("denied")
    }
  }, [])

  const capture = useCallback(async () => {
    const v = videoRef.current
    if (!v || !v.videoWidth) return
    // The preview hides the edges of the frame, so the guide is mapped from what is on screen to the frame itself.
    const box = { w: v.clientWidth, h: v.clientHeight }
    const part = underGuide({ w: v.videoWidth, h: v.videoHeight }, box, around(mode === "slab" ? GUIDE_SLAB : GUIDE))
    await readText([() => cut(v, v.videoWidth, v.videoHeight, part)])
  }, [readText, mode])

  const fromPhoto = useCallback(async (file: File | undefined) => {
    if (!file) return
    const url = URL.createObjectURL(file)
    try {
      const img = new Image()
      img.src = url
      await img.decode()
      // Every covered game prints its line at the foot of the card, so the lower half first. A close-up of the line, or a
      // card high in the picture, is found by the second look at all of it. A slab photo is read whole.
      const whole = () => cut(img, img.naturalWidth, img.naturalHeight, { x: 0, y: 0, w: 1, h: 1 })
      await readText(mode === "slab" ? [whole] : [() => cut(img, img.naturalWidth, img.naturalHeight, { x: 0, y: 0.5, w: 1, h: 0.5 }), whole])
    } catch {
      setLookup({ state: "error", message: "Couldn't open that photo. Try another, or type the line below." })
    } finally {
      URL.revokeObjectURL(url)
    }
  }, [readText, mode])

  const busy = lookup.state === "busy"
  const pickedUrl = (lookup.state === "done" ? lookup.cards.find((c) => c.single_id === picked)?.tcgplayer_url : null) ?? null
  const pickedPrintings = (lookup.state === "done" ? lookup.cards.find((c) => c.single_id === picked)?.printings : null) ?? []

  return (
    <div data-testid="card-scanner">
      <div role="group" aria-label="What are you scanning" style={{ display: "flex", gap: 6, marginBottom: 10 }}>
        <button type="button" aria-pressed={mode === "card"} onClick={() => { setMode("card"); setSlab({ state: "idle" }) }} style={btn(mode === "card")}>Card</button>
        <button type="button" aria-pressed={mode === "slab"} onClick={() => { setMode("slab"); setLookup({ state: "idle" }) }} style={btn(mode === "slab")}>PSA slab</button>
      </div>
      {mode === "card" ? <nav aria-label="Game" style={{ display: "flex", gap: 6, overflowX: "auto", marginBottom: 14, paddingBottom: 2 }}>
        {[null, ...SCAN_GAMES].map((g) => (
          <button key={g ?? "any"} type="button" aria-pressed={game === g} onClick={() => setGame(g)} style={{ ...btn(game === g), flexShrink: 0, whiteSpace: "nowrap" }}>
            {g ? GAME_LABEL[g] : "Any game"}
          </button>
        ))}
      </nav> : <p style={{ ...muted, marginBottom: 12 }}>Point the camera at the slab&apos;s label, or type the cert number. PSA&apos;s own record says which card and grade it is.</p>}

      <div style={{ position: "relative", background: "var(--rpc-black)", borderRadius: 10, overflow: "hidden", aspectRatio: "3 / 4", maxHeight: 460, display: camera === "on" ? "block" : "none", marginBottom: 10 }}>
        <video ref={videoRef} playsInline muted style={{ width: "100%", height: "100%", objectFit: "cover" }} />
        <div aria-hidden style={{ position: "absolute", left: `${(mode === "slab" ? GUIDE_SLAB : GUIDE).x * 100}%`, top: `${(mode === "slab" ? GUIDE_SLAB : GUIDE).y * 100}%`, width: `${(mode === "slab" ? GUIDE_SLAB : GUIDE).w * 100}%`, height: `${(mode === "slab" ? GUIDE_SLAB : GUIDE).h * 100}%`, border: "2px solid var(--rpc-red)", borderRadius: 6, boxShadow: "0 0 0 9999px rgba(0,0,0,0.35)" }} />
        <div style={{ position: "absolute", left: 0, right: 0, bottom: 8, textAlign: "center", ...mono, fontSize: 12, color: "#fff" /* brand-exception: caption over live video */ }}>{mode === "slab" ? "Fit the slab’s label in the box" : "Fit the card’s bottom line in the box"}</div>
      </div>

      <div style={{ display: "flex", flexWrap: "wrap", gap: 8, marginBottom: 12 }}>
        {camera === "on" ? (
          <>
            <button type="button" onClick={capture} disabled={busy} style={btn(true)}>{mode === "slab" ? "Read label" : "Read card"}</button>
            <button type="button" onClick={stopCamera} style={btn()}>Stop camera</button>
          </>
        ) : (
          <button type="button" onClick={startCamera} disabled={camera === "starting"} style={btn(true)}>{camera === "starting" ? "Starting camera…" : "Use camera"}</button>
        )}
        <label style={{ ...btn(), display: "inline-flex", alignItems: "center" }}>
          Use a photo
          <input type="file" accept="image/*" capture="environment" onChange={(e) => void fromPhoto(e.target.files?.[0])} style={{ display: "none" }} />
        </label>
      </div>
      {camera === "denied" ? <p style={{ ...muted, marginBottom: 12 }}>Camera access was blocked. Use a photo or type the line instead.</p> : null}

      {mode === "slab" ? (
        <div data-testid="slab-panel" aria-live="polite" style={{ marginBottom: 16 }}>
          <form
            onSubmit={(e) => {
              e.preventDefault()
              if (cert.trim()) void addSlab(cert.trim())
            }}
            style={{ display: "flex", gap: 8, marginBottom: 8 }}
          >
            <label htmlFor="slab-cert" style={{ position: "absolute", left: -9999 }}>Cert number</label>
            <input id="slab-cert" inputMode="numeric" autoComplete="off" value={cert} onChange={(e) => setCert(e.target.value)} placeholder="Cert number, e.g. 84704893" style={{ flex: 1, minWidth: 0, minHeight: 44, ...mono, fontSize: 16, padding: "0 12px", borderRadius: 8, border: "1px solid var(--rpc-border)", background: "var(--rpc-surface)", color: "var(--rpc-text-primary)" }} />
            <button type="submit" disabled={slab.state === "busy" || busy || !cert.trim()} style={btn(true)}>{slab.state === "busy" ? "Checking…" : "Check with PSA"}</button>
          </form>
          {lookup.state === "busy" ? <p data-testid="scan-busy" style={muted}>{lookup.what}</p> : null}
          {lookup.state === "error" ? <p data-testid="scan-error" style={{ ...muted, color: "var(--rpc-text-secondary)" }}>{lookup.message}</p> : null}
          {slab.state === "read" ? (
            <p data-testid="slab-read" style={muted}>
              Read cert {slab.candidates[0]} — check it matches the label, then tap Check with PSA.
              {slab.candidates.length > 1 ? (
                <span style={{ display: "flex", flexWrap: "wrap", gap: 6, marginTop: 6 }}>
                  {slab.candidates.map((c) => (
                    <button key={c} type="button" aria-pressed={cert === c} onClick={() => setCert(c)} style={{ ...btn(cert === c), minHeight: 36, fontSize: 12 }}>{c}</button>
                  ))}
                </span>
              ) : null}
            </p>
          ) : null}
          {slab.state === "done" ? (
            <p data-testid="slab-done" style={{ ...muted, color: "var(--rpc-text-secondary)" }}>
              {slab.message} <Link href="/cards" style={{ color: "var(--rpc-red-text)" }}>My physical cards</Link>
            </p>
          ) : null}
          {slab.state === "error" ? <p data-testid="slab-error" style={{ ...muted, color: "var(--rpc-text-secondary)" }}>{slab.message}</p> : null}
          {slab.state === "error" && slab.dispute ? <CertDispute key={slab.dispute} cert={slab.dispute} /> : null}
        </div>
      ) : null}
      {mode === "card" ? <>
      <form
        onSubmit={(e) => {
          e.preventDefault()
          if (typed.trim()) void find(typed.trim())
        }}
        style={{ display: "flex", gap: 8, marginBottom: 16 }}
      >
        <label htmlFor="card-line" style={{ position: "absolute", left: -9999 }}>Card line</label>
        <input id="card-line" value={typed} onChange={(e) => setTyped(e.target.value)} placeholder="Card name, or SSP EN 122/191" autoCapitalize="off" style={{ flex: 1, minWidth: 0, minHeight: 44, ...mono, fontSize: 16, padding: "0 12px", borderRadius: 8, border: "1px solid var(--rpc-border)", background: "var(--rpc-surface)", color: "var(--rpc-text-primary)" }} />
        <button type="submit" disabled={busy || !typed.trim()} style={btn(true)}>Find</button>
      </form>

      <div aria-live="polite">
        {lookup.state === "busy" ? <p data-testid="scan-busy" style={muted}>{lookup.what}</p> : null}
        {lookup.state === "error" ? <p data-testid="scan-error" style={{ ...muted, color: "var(--rpc-text-secondary)" }}>{lookup.message}</p> : null}
        {lookup.state === "done" && lookup.cards.length === 0 ? (
          <p data-testid="scan-none" style={muted}>
            {lookup.byName ? <>No card in our catalogue matches &ldquo;{lookup.read}&rdquo;{game ? ` in ${GAME_LABEL[game]}` : ""}. Try fewer words, or the number at the bottom of the card.</> : <>
            Read &ldquo;{lookup.read}&rdquo;, but no card in our catalogue has that number{game ? ` in ${GAME_LABEL[game]}` : ""}. Check the
            number, or pick the game above.</>}
          </p>
        ) : null}
        {lookup.state === "done" && lookup.cards.length > 0 ? (
          <>
            {lookup.cards.some((c) => c.fuzzy) ? (
              <p data-testid="scan-fuzzy" style={{ ...muted, marginBottom: 8, color: "var(--rpc-text-secondary)" }}>
                We read &ldquo;{lookup.cards[0].matched?.number}&rdquo;, which matches no card exactly. These are the closest — check the picture is your card.
              </p>
            ) : (
              <p style={{ ...muted, marginBottom: 8 }}>
                {lookup.cards.length === 1 ? "This card matches."
                  : lookup.tooMany ? "That matches a lot of cards. Here are some of them — add a word like the set name to find yours."
                  : lookup.byName ? (lookup.more ? `The top ${lookup.cards.length} matches — tap yours, or add a word like the set name.` : `${lookup.cards.length} cards match — tap yours.`)
                  : `${lookup.cards.length} cards carry that number — tap yours.`}
              </p>
            )}
            <ul data-testid="scan-cards" style={{ listStyle: "none", margin: 0, padding: 0, display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(130px, 1fr))", gap: 10 }}>
              {lookup.cards.map((c) => (
                <li key={c.single_id}>
                  <button type="button" aria-pressed={picked === c.single_id} onClick={() => pick(c.single_id)} style={{ width: "100%", textAlign: "left", padding: 8, borderRadius: 10, cursor: "pointer", background: "var(--rpc-surface)", border: `2px solid ${picked === c.single_id ? "var(--rpc-red)" : "var(--rpc-border-subtle)"}`, color: "var(--rpc-text-secondary)" }}>
                    <span style={{ display: "flex", justifyContent: "center", background: "var(--rpc-black)", borderRadius: 6, aspectRatio: "5 / 7", overflow: "hidden", marginBottom: 6 }}>
                      {c.image_url ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img src={c.image_url} alt="" loading="lazy" style={{ width: "100%", objectFit: "contain" }} />
                      ) : null}
                    </span>
                    <span style={{ display: "block", color: "var(--rpc-text-primary)", fontSize: 13, lineHeight: 1.25 }}>{c.name}</span>
                    <span style={{ ...muted, fontSize: 11, display: "block" }}>{c.set_name}{c.card_number ? ` · ${c.card_number}` : ""}{c.rarity ? ` · ${c.rarity}` : ""}</span>
                    {c.set_match ? <span style={{ ...muted, fontSize: 11, display: "block", color: "var(--rpc-red-text)" }}>Exact set match</span> : null}
                    <span style={{ ...mono, fontSize: 13, display: "block", marginTop: 4, color: "var(--rpc-text-primary)" }}>{usd(c.market_usd)}</span>
                    <span style={{ ...muted, fontSize: 10 }}>{c.market_usd != null ? `TCGplayer market${cardDay(c.priced_on) ? ` · ${cardDay(c.priced_on)}` : ""}` : "No market price"}</span>
                  </button>
                </li>
              ))}
            </ul>
            {pickedPrintings.length > 1 ? (
              <div data-testid="scan-printings" role="group" aria-label="Which printing is it" style={{ marginTop: 14, display: "flex", flexWrap: "wrap", gap: 6, alignItems: "center" }}>
                <span style={muted}>Which printing?</span>
                {[...pickedPrintings, null].map((p) => (
                  <button key={p ?? "unsaid"} type="button" aria-pressed={printing === p} onClick={() => setPrinting(p)} style={{ ...btn(printing === p), fontSize: 12, padding: "0 12px" }}>{p ?? "Not sure"}</button>
                ))}
              </div>
            ) : null}
            <div style={{ marginTop: 14, display: "flex", flexWrap: "wrap", gap: 10, alignItems: "center" }}>
              <button
                type="button"
                data-testid="scan-claim"
                disabled={!picked || claim.state === "busy"}
                onClick={() => picked && void addClaim(picked)}
                style={{ ...btn(true), opacity: picked && claim.state !== "busy" ? 1 : 0.5, cursor: picked ? "pointer" : "not-allowed" }}
              >
                {claim.state === "busy" ? "Adding…" : "Add to my profile"}
              </button>
              {claim.state === "idle" ? <span style={muted}>{picked ? "Added as “In my collection” — your own record, not verified." : "Tap your card first."}</span> : null}
              {claim.state === "done" ? (
                <span data-testid="scan-claim-done" style={{ ...muted, color: "var(--rpc-text-secondary)" }}>
                  Added{claim.quantity > 1 ? ` — you now have ${claim.quantity}` : ""}. <Link href="/cards" style={{ color: "var(--rpc-red-text)" }}>My physical cards</Link>
                </span>
              ) : null}
              {pickedUrl ? <a href={pickedUrl} target="_blank" rel="noopener noreferrer nofollow" style={{ ...muted, color: "var(--rpc-red-text)", display: "inline-flex", alignItems: "center", minHeight: 44 }}>See it on TCGplayer ↗</a> : null}
              {claim.state === "error" ? <span data-testid="scan-claim-error" style={{ ...muted, color: "var(--rpc-text-secondary)" }}>{claim.message}</span> : null}
            </div>
          </>
        ) : null}
      </div>
      </> : null}
      <p style={{ ...muted, fontSize: 11, marginTop: 18 }}>
        Prices are TCGplayer&apos;s market price for the card in general (via TCGCSV), not a value for your copy — condition
        and grading change what a card is worth. Not advice to buy or sell. {TCGPLAYER_CREDIT}
      </p>
    </div>
  )
}
