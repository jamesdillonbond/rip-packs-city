"use client"

// Scan a stack (2026-12-24). The camera stays on and reads by itself: hold a card up, it is listed, hold up the next. Or
// pick several photos at once. Nothing is saved until "Add N cards". Only a clear answer counts as saved: a refusal says so
// and keeps the card, a lost connection says it cannot tell, and what did land is never sent twice.

import { useCallback, useEffect, useRef, useState } from "react"
import Link from "next/link"
import { cardFound, cardLine, type ScanGame } from "@/lib/physical/card-scan"
import { whichCard } from "@/lib/physical/card-tie"
import { refusal } from "@/lib/physical/refusal"
import { aboveGuide, frameUnderGuide, GUIDE, photoLooks, READER_LOADING, startReader, withPhoto } from "@/lib/physical/scan-picture"
import { addToStack, answerAll, leftToSave, look, NOTHING_SEEN, printingsToAsk, readStack, sameCard, toAsk, type Sight, type StackCard, type StackItem } from "@/lib/physical/scan-stack"
import type { TextReader } from "@/lib/physical/text-reader"
import { useRearCamera } from "@/components/physical/use-rear-camera"

const KEEP = "rpc-card-stack"
const SHOWN = 12
/** Photos taken in one go; more than this is a job for the camera. */
export const MOST_PHOTOS = 60
/** Reads of the card's name, when its number alone fits several cards. */
const NAME_LOOKS = 2
/** The camera is let go after this long with no new card, to spare the battery. */
const IDLE_MS = 90_000

const mono: React.CSSProperties = { fontFamily: "var(--font-mono)" }
const muted: React.CSSProperties = { ...mono, fontSize: 12, color: "var(--rpc-text-muted)" }
const btn = (primary = false): React.CSSProperties => ({
  ...mono, fontSize: 13, minHeight: 44, padding: "0 16px", borderRadius: 999, cursor: "pointer",
  border: `1px solid ${primary ? "var(--rpc-red)" : "var(--rpc-border)"}`,
  background: primary ? "var(--rpc-red-fill)" : "transparent",
  // brand-exception: white label on the red fill — theme-independent
  color: primary ? "#fff" : "var(--rpc-text-secondary)",
})
/** Never a TCGplayer printing: those are words such as "Reverse Holofoil". */
const UNSURE = "?"
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`

type Found = { ok: true; cards: StackCard[] } | { ok: false; message: string }

export default function ScanStack({ game }: { game: ScanGame | null }) {
  const { camera, videoRef, mountedRef, startCamera, stopCamera } = useRearCamera()
  const [items, setItems] = useState<StackItem[]>([])
  const [status, setStatus] = useState("")
  const [problem, setProblem] = useState<string | null>(null)
  const [photos, setPhotos] = useState<{ total: number; done: number; unread: string[]; unmatched: string[] } | null>(null)
  const [saving, setSaving] = useState(false)
  const [savedNote, setSavedNote] = useState<string | null>(null)
  const [all, setAll] = useState(false)
  const readerRef = useRef<TextReader | null>(null)
  const viewRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (camera === "on") viewRef.current?.scrollIntoView?.({ block: "start", behavior: "smooth" })
  }, [camera])
  const gameRef = useRef(game)
  /** Lookups already answered: a stack repeats itself, and so does a card held still. */
  const known = useRef(new Map<string, StackCard[]>())
  useEffect(() => { gameRef.current = game }, [game])
  useEffect(() => () => readerRef.current?.close(), [])

  // The stack survives a reload of this tab. Storage can be refused (private mode); the stack then lives until the page goes.
  const loaded = useRef(false)
  useEffect(() => {
    try { setItems(readStack(sessionStorage.getItem(KEEP))) } catch { /* no storage */ }
    loaded.current = true
  }, [])
  useEffect(() => {
    if (!loaded.current) return
    try { sessionStorage.setItem(KEEP, JSON.stringify(items)) } catch { /* no storage */ }
  }, [items])

  const reader = useCallback(async (): Promise<TextReader | null> => {
    if (readerRef.current) return readerRef.current
    setStatus(READER_LOADING)
    const r = await startReader()
    if (!mountedRef.current) {
      r.close()
      return null
    }
    readerRef.current = r
    return r
  }, [mountedRef])

  const lookUp = useCallback(async (line: string): Promise<Found> => {
    const g = gameRef.current
    const id = `${g ?? ""}|${line}`
    const have = known.current.get(id)
    if (have) return { ok: true, cards: have }
    try {
      const res = await fetch(`/api/physical/scan-match?q=${encodeURIComponent(line)}${g ? `&game=${g}` : ""}`, { cache: "no-store" })
      if (!res.ok) return { ok: false, message: (await refusal(res, "Card lookup failed.")).message }
      const b = (await res.json()) as { ok?: boolean; cards?: unknown }
      if (b?.ok !== true || !Array.isArray(b.cards)) throw new Error("unexpected scan-match body")
      known.current.set(id, b.cards as StackCard[])
      return { ok: true, cards: b.cards as StackCard[] }
    } catch {
      return { ok: false, message: "Card lookup failed — check your connection." }
    }
  }, [])

  const add = useCallback((line: string, cards: StackCard[], picked: string | null) => {
    const key = crypto.randomUUID()
    setSavedNote(null)
    setItems((now) => addToStack(now, line, cards, key, picked))
    const it = cards.find((c) => c.single_id === picked)
    setStatus(it ? `Got ${it.name}, ${it.set_name}. Next card.` : `Got ${line}, but ${cards.length === 1 ? "check it's yours" : "more than one card fits"} below. Next card.`)
    try { navigator.vibrate?.(40) } catch { /* not on this device */ }
  }, [])

  // The camera reads on its own while it is on. One read at a time, a breath between them, nothing while the tab is hidden.
  useEffect(() => {
    if (camera !== "on") return
    let going = true
    let sight: Sight = NOTHING_SEEN
    /** Everything read off the card in view, over the reads that agreed on its number. */
    let foot = ""
    let last = performance.now()
    void (async () => {
      try {
        const r = await reader()
        if (!r || !going) return
        setStatus("Hold a card's bottom line in the box.")
        while (going) {
          const v = videoRef.current
          if (v && v.videoWidth && !document.hidden) {
            const top = aboveGuide(v)
            const text = await r.read(frameUnderGuide(v, GUIDE), cardFound(gameRef.current))
            const line = cardLine(text, gameRef.current)
            if (!going) return
            foot = line && sight.seen && sameCard(sight.seen, line) ? `${foot} ${text}` : text
            const next = look(sight, line)
            sight = next.sight
            if (next.found) {
              last = performance.now()
              setStatus(`Read ${next.found}…`)
              const hit = await lookUp(next.found)
              if (!going) return
              if (!hit.ok) {
                // Let the same card be tried again: it was read, only the lookup failed.
                sight = NOTHING_SEEN
                setStatus(`${hit.message} Hold the card there to try again.`)
                await new Promise((ok) => setTimeout(ok, 1500))
              } else if (hit.cards.length === 0) setStatus(`Read ${next.found}, but no card in our catalogue has that number. Try it again, or the next one.`)
              else {
                // The frame the number was read from first, then what the camera sees now.
                let picked: string | null = null
                for (let n = 0, upper = ""; n < NAME_LOOKS && going && !picked; n++) {
                  picked = await whichCard(hit.cards, foot, async () => (upper += ` ${await r.read(n === 0 ? top : aboveGuide(v))}`))
                }
                if (!going) return
                add(next.found, hit.cards, picked)
                last = performance.now()
              }
            }
          }
          if (performance.now() - last > IDLE_MS) {
            stopCamera()
            setStatus("Camera off: no new card for a while. Tap Start camera to carry on.")
            return
          }
          await new Promise((ok) => setTimeout(ok, 120))
        }
      } catch {
        if (!going) return
        stopCamera()
        setStatus("")
        setProblem("The card reader couldn't start on this device. You can type cards in under Card instead.")
      }
    })()
    return () => { going = false }
  }, [camera, reader, lookUp, add, stopCamera, videoRef])

  const fromPhotos = useCallback(async (files: File[]) => {
    if (files.length === 0) return
    setProblem(files.length > MOST_PHOTOS ? `That's ${files.length} photos. Reading the first ${MOST_PHOTOS}; pick the rest after.` : null)
    const batch = files.slice(0, MOST_PHOTOS)
    const unread: string[] = [], unmatched: string[] = []
    const tell = (done: number) => setPhotos({ total: batch.length, done, unread: [...unread], unmatched: [...unmatched] })
    tell(0)
    try {
      const r = await reader()
      if (!r) return
      for (const [i, file] of batch.entries()) {
        setStatus(`Reading photo ${i + 1} of ${batch.length}…`)
        let line = "", foot = ""
        let top: HTMLCanvasElement | null = null
        try {
          await withPhoto(file, async (img) => {
            const { lower, whole, upper } = photoLooks(img)
            for (const picture of [lower, whole]) {
              foot = await r.read(picture(), cardFound(gameRef.current))
              line = cardLine(foot, gameRef.current)
              if (line) break
            }
            if (line) top = upper()
          })
        } catch { /* a file that will not open is one we could not read */ }
        if (!mountedRef.current) return
        if (!line) unread.push(file.name)
        else {
          const hit = await lookUp(line)
          if (!mountedRef.current) return
          if (!hit.ok) {
            tell(i)
            setStatus("")
            setProblem(`${hit.message} Stopped at photo ${i + 1} of ${batch.length} (${file.name}). Pick that one and the ones after it again.`)
            return
          }
          if (hit.cards.length === 0) unmatched.push(`${file.name} (read ${line})`)
          else {
            const picked = await whichCard(hit.cards, foot, async () => (top ? r.read(top) : ""))
            if (!mountedRef.current) return
            add(line, hit.cards, picked)
          }
        }
        tell(i + 1)
      }
      setStatus("")
    } catch {
      if (!mountedRef.current) return
      setStatus("")
      setPhotos(null)
      setProblem("The card reader couldn't start on this device. You can type cards in under Card instead.")
    }
  }, [reader, lookUp, add, mountedRef])

  const change = (key: string, to: Partial<StackItem>) => setItems((now) => now.map((i) => (i.key === key ? { ...i, ...to } : i)))

  const save = useCallback(async () => {
    setSaving(true)
    setSavedNote(null)
    setProblem(null)
    let added = 0, refused = 0
    for (const it of items) {
      for (let n = leftToSave(it), saved = it.saved; n > 0; n--) {
        let answer: "saved" | "refused" | "unknown" = "unknown"
        let message = ""
        try {
          const res = await fetch("/api/physical/claims", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ kind: "raw", singleId: it.picked, via: "scan", ...(it.printing ? { printing: it.printing } : {}) }) })
          if (!res.ok && res.status < 500) {
            answer = "refused"
            message = (await refusal(res, "Couldn't add this one.")).message
          } else if (res.ok && typeof ((await res.json()) as { quantity?: unknown })?.quantity === "number") answer = "saved"
        } catch { /* no answer: unknown */ }
        if (!mountedRef.current) return
        if (answer === "saved") {
          saved++
          added++
          change(it.key, { saved, error: undefined })
          continue
        }
        if (answer === "refused") {
          refused++
          change(it.key, { error: message })
          break
        }
        setSaving(false)
        setSavedNote(added > 0 ? `Added ${plural(added, "card")}.` : null)
        setProblem(`Lost touch while adding ${it.cards.find((c) => c.single_id === it.picked)?.name ?? "a card"}, so that copy may or may not be on your profile. Check My physical cards before you add the rest.`)
        return
      }
    }
    setSaving(false)
    setSavedNote(`Added ${plural(added, "card")}${refused > 0 ? `; ${plural(refused, "card")} below couldn't be added` : ""}.`)
  }, [items, mountedRef])

  const copies = items.reduce((n, i) => n + i.quantity, 0)
  const left = items.reduce((n, i) => n + leftToSave(i), 0)
  const ask = toAsk(items)
  // Nothing saves with an unanswered printing: "Not sure" is an answer, silence is not (2026-12-26).
  const unsaid = items.map(printingsToAsk).filter((p) => p.length > 0)
  const ways = [...new Set(unsaid.flat())].sort()
  const busyPhotos = photos != null && photos.done < photos.total && status !== ""
  const doneItems = items.some((i) => i.picked && leftToSave(i) === 0)

  return (
    <div data-testid="scan-stack">
      <p style={{ ...muted, margin: "0 0 12px", lineHeight: 1.5 }}>
        Hold up one card after another and each is listed by itself, or pick several photos, one card in each. Two of the same? Tap + on it. Nothing is saved until you add them.
      </p>
      <div ref={viewRef} style={{ position: "relative", background: "var(--rpc-black)", borderRadius: 10, overflow: "hidden", height: 380, maxWidth: 420, display: camera === "on" ? "block" : "none", marginBottom: 10, scrollMarginTop: 70 }}>
        <video ref={videoRef} playsInline muted style={{ width: "100%", height: "100%", objectFit: "cover" }} />
        <div aria-hidden style={{ position: "absolute", left: `${GUIDE.x * 100}%`, top: `${GUIDE.y * 100}%`, width: `${GUIDE.w * 100}%`, height: `${GUIDE.h * 100}%`, border: "2px solid var(--rpc-red)", borderRadius: 6, boxShadow: "0 0 0 9999px rgba(0,0,0,0.35)" }} />
        {/* On the picture, because that is where the eyes are while a card is held up. */}
        {/* brand-exception: caption over live video, white on a dark strip in both themes */}
        <p data-testid="stack-status" role="status" style={{ position: "absolute", left: 0, right: 0, top: 0, margin: 0, padding: "10px 12px", ...mono, fontSize: 14, lineHeight: 1.35, color: "#fff", background: "rgba(0,0,0,0.72)" }}>
          {copies > 0 ? <strong style={{ marginRight: 8 }}>{copies}</strong> : null}{camera === "on" ? status : ""}
        </p>
      </div>
      {camera !== "on" && status ? <p data-testid="stack-status-below" role="status" style={{ ...muted, color: "var(--rpc-text-primary)", fontSize: 13, margin: "0 0 10px" }}>{status}</p> : null}
      <div style={{ display: "flex", flexWrap: "wrap", gap: 8, marginBottom: 12 }}>
        <button type="button" onClick={() => { setProblem(null); if (camera === "on") { stopCamera(); setStatus("") } else void startCamera() }} disabled={camera === "starting" || busyPhotos} style={btn(camera !== "on" && left === 0)}>
          {camera === "on" ? "Stop camera" : camera === "starting" ? "Starting camera…" : "Start camera"}
        </button>
        <label style={{ ...btn(), display: "inline-flex", alignItems: "center", opacity: busyPhotos ? 0.5 : 1 }}>
          Pick photos
          <input type="file" accept="image/*" multiple disabled={busyPhotos} onChange={(e) => { const f = [...(e.target.files ?? [])]; e.target.value = ""; stopCamera(); void fromPhotos(f) }} style={{ display: "none" }} />
        </label>
      </div>
      {camera === "denied" ? <p style={{ ...muted, marginBottom: 12 }}>Camera access was blocked. Pick photos instead.</p> : null}
      {problem ? <p role="alert" data-testid="stack-problem" style={{ ...muted, color: "var(--rpc-text-secondary)", marginBottom: 12, lineHeight: 1.5 }}>{problem}</p> : null}
      {photos && photos.done > 0 ? (
        <div data-testid="stack-photos" style={{ ...muted, marginBottom: 12, lineHeight: 1.5 }}>
          Found {photos.done - photos.unread.length - photos.unmatched.length} of {plural(photos.done, "photo")}.
          {photos.unread.length > 0 ? <span style={{ display: "block", overflowWrap: "anywhere" }}>No card number we could read: {photos.unread.join(", ")}</span> : null}
          {photos.unmatched.length > 0 ? <span style={{ display: "block", overflowWrap: "anywhere" }}>Not in our catalogue: {photos.unmatched.join(", ")}</span> : null}
        </div>
      ) : null}

      {items.length > 0 ? (
        <div style={{ display: "flex", flexWrap: "wrap", gap: 10, alignItems: "center", marginBottom: 10 }}>
          <button type="button" data-testid="stack-save" onClick={() => void save()} disabled={saving || left === 0 || unsaid.length > 0} style={{ ...btn(true), opacity: saving || left === 0 || unsaid.length > 0 ? 0.5 : 1 }}>{saving ? "Adding…" : left > 0 ? `Add ${plural(left, "card")} to my profile` : "Nothing left to add"}</button>
          {doneItems && !saving ? <button type="button" onClick={() => setItems((now) => now.filter((i) => !i.picked || leftToSave(i) > 0))} style={btn()}>Clear added</button> : null}
          {ask > 0 ? <span data-testid="stack-ask" style={muted}>{ask === 1 ? "1 needs you to pick which card it is." : `${ask} need you to pick which card it is.`}</span> : null}
        </div>
      ) : null}
      {unsaid.length > 0 && !saving ? (
        <div data-testid="stack-printings" role="group" aria-label="Which printing are they" style={{ border: "1px solid var(--rpc-border)", borderRadius: 10, padding: 12, marginBottom: 10 }}>
          <p style={{ ...muted, color: "var(--rpc-text-primary)", fontSize: 13, margin: "0 0 4px", lineHeight: 1.4 }}>
            {unsaid.length === 1 ? "1 card comes in more than one printing. Which is it?" : `${unsaid.length} cards come in more than one printing. Which are they?`}
          </p>
          <p style={{ ...muted, margin: "0 0 8px", lineHeight: 1.5 }}>
            {ways.includes("Reverse Holofoil") ? "A reverse holo shines around the picture. " : ""}{unsaid.length === 1 ? "The price depends on it." : "The price depends on it. Set the odd ones on their own line first, then the rest here."}
          </p>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
            {[...ways, null].map((p) => (
              <button key={p ?? "unsure"} type="button" onClick={() => setItems((now) => answerAll(now, p))} style={{ ...btn(), fontSize: 12, padding: "0 12px" }}>{unsaid.length === 1 ? "" : p ? "All " : ""}{p ?? "Not sure"}</button>
            ))}
          </div>
        </div>
      ) : null}
      {savedNote ? <p data-testid="stack-saved" role="status" style={{ ...muted, color: "var(--rpc-text-secondary)" }}>{savedNote} <Link href="/cards" style={{ color: "var(--rpc-red-text)" }}>My physical cards</Link></p> : null}

      <ul data-testid="stack-items" style={{ listStyle: "none", margin: 0, padding: 0 }}>
        {(all ? items : items.slice(0, SHOWN)).map((it) => {
          const c = it.cards.find((x) => x.single_id === it.picked)
          const done = it.picked != null && leftToSave(it) === 0
          const name = c?.name ?? it.line
          return (
            <li key={it.key} style={{ borderTop: "1px solid var(--rpc-border-subtle)", padding: "10px 0" }}>
              <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                <span style={{ width: 40, height: 56, flexShrink: 0, borderRadius: 4, overflow: "hidden", background: "var(--rpc-black)" }}>
                  {c?.image_url ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={c.image_url} alt="" width={40} height={56} style={{ width: 40, height: 56, objectFit: "contain" }} />
                  ) : null}
                </span>
                <span style={{ flex: 1, minWidth: 0 }}>
                  <span style={{ display: "block", color: "var(--rpc-text-primary)", fontSize: 13, lineHeight: 1.3, overflowWrap: "anywhere" }}>{name}</span>
                  <span style={{ ...muted, fontSize: 11 }}>{c ? [c.set_name, c.card_number].filter(Boolean).join(" · ") : it.cards.length === 1 ? "Is this your card? Tap it if so." : "Which one is it? Tap yours."}</span>
                  {it.error ? <span role="alert" style={{ ...muted, fontSize: 11, display: "block", color: "var(--rpc-text-secondary)" }}>{it.error}</span> : null}
                </span>
                {done ? <span style={{ ...mono, fontSize: 12, color: "var(--rpc-text-primary)", flexShrink: 0 }}>Added{it.quantity > 1 ? ` ×${it.quantity}` : ""}</span> : (
                  <span style={{ display: "flex", alignItems: "center", gap: 4, flexShrink: 0 }}>
                    <button type="button" aria-label={it.quantity > Math.max(1, it.saved) ? `One fewer ${name}` : `Remove ${name}`} disabled={saving} onClick={() => (it.quantity > Math.max(1, it.saved) ? change(it.key, { quantity: it.quantity - 1 }) : setItems((now) => now.filter((x) => x.key !== it.key)))} style={{ ...btn(), padding: 0, width: 44 }}>{it.quantity > Math.max(1, it.saved) ? "−" : "✕"}</button>
                    <span style={{ ...mono, fontSize: 13, minWidth: 18, textAlign: "center", color: "var(--rpc-text-primary)" }}>{it.quantity}</span>
                    <button type="button" aria-label={`One more ${name}`} disabled={saving || it.quantity >= 999} onClick={() => change(it.key, { quantity: it.quantity + 1 })} style={{ ...btn(), padding: 0, width: 44 }}>+</button>
                  </span>
                )}
              </div>
              {c && !done && it.saved === 0 && it.cards.length > 1 ? (
                <button type="button" aria-label={`${name} is not my card`} disabled={saving} onClick={() => change(it.key, { picked: null, printing: null, unsure: false })} style={{ ...muted, fontSize: 11, minHeight: 44, padding: 0, border: 0, background: "none", cursor: "pointer", textDecoration: "underline" }}>Not this one?</button>
              ) : null}
              {!it.picked ? (
                <div role="group" aria-label={`Which card is ${it.line}`} style={{ display: "flex", gap: 8, overflowX: "auto", padding: "10px 0 4px" }}>
                  {it.cards.map((x) => (
                    <button key={x.single_id} type="button" aria-label={`${x.name}, ${x.set_name}`} onClick={() => change(it.key, { picked: x.single_id, printing: x.printings?.length === 1 ? x.printings[0] : null, unsure: false })} style={{ width: 92, flexShrink: 0, padding: 4, borderRadius: 8, cursor: "pointer", textAlign: "left", background: "var(--rpc-surface)", border: "1px solid var(--rpc-border)", color: "var(--rpc-text-secondary)" }}>
                      <span style={{ display: "block", height: 116, background: "var(--rpc-black)", borderRadius: 5, overflow: "hidden" }}>
                        {x.image_url ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img src={x.image_url} alt="" loading="lazy" style={{ width: "100%", height: "100%", objectFit: "contain" }} />
                        ) : null}
                      </span>
                      <span style={{ ...muted, fontSize: 10, display: "block", lineHeight: 1.25, marginTop: 4, overflowWrap: "anywhere" }}>{x.name} · {x.set_name}</span>
                    </button>
                  ))}
                </div>
              ) : null}
              {c && !done && it.saved === 0 && (c.printings?.length ?? 0) > 1 ? (
                <label style={{ ...muted, fontSize: 11, display: "flex", alignItems: "center", gap: 8, marginTop: 6 }}>
                  Printing
                  <select aria-label={`Printing of ${name}`} value={it.printing ?? (it.unsure ? UNSURE : "")} onChange={(e) => change(it.key, { printing: e.target.value === UNSURE ? null : e.target.value || null, unsure: e.target.value === UNSURE })} style={{ ...mono, fontSize: 16, minHeight: 44, borderRadius: 8, padding: "0 8px", border: "1px solid var(--rpc-border)", background: "var(--rpc-surface)", color: "var(--rpc-text-primary)" }}>
                    <option value="">Pick one</option>
                    {c.printings!.map((p) => <option key={p} value={p}>{p}</option>)}
                    <option value={UNSURE}>Not sure</option>
                  </select>
                </label>
              ) : null}
            </li>
          )
        })}
      </ul>
      {items.length > SHOWN && !all ? <button type="button" onClick={() => setAll(true)} style={btn()}>Show all {items.length}</button> : null}
    </div>
  )
}
