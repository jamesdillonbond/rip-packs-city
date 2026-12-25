"use client"

// "On your public profile" on /cards (2026-12-24): private, the cards, or the cards with prices. The choice shown is
// always the SAVED one: a save that fails leaves the old choice selected and says so.

import { useCallback, useEffect, useState } from "react"
import Link from "next/link"
import { isVisibility, type PhysicalVisibility } from "@/lib/physical/profile-section"

type State = { state: "loading" } | { state: "error" } | { state: "ok"; visibility: PhysicalVisibility; username: string | null }

const mono: React.CSSProperties = { fontFamily: "var(--font-mono)" }
const muted: React.CSSProperties = { ...mono, fontSize: 12, color: "var(--rpc-text-muted)", lineHeight: 1.5 }
const CHOICES: Array<{ id: PhysicalVisibility; label: string; note: string }> = [
  { id: "off", label: "Private", note: "Only you see your physical cards." },
  { id: "cards", label: "Show my cards", note: "Anyone can see which cards you have. No prices." },
  { id: "value", label: "Show my cards and prices", note: "Adds TCGplayer market prices and the total." },
]

export default function PhysicalProfileChoice() {
  const [s, setS] = useState<State>({ state: "loading" })
  const [saving, setSaving] = useState<PhysicalVisibility | null>(null)
  const [message, setMessage] = useState<string | null>(null)

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/physical/profile-section", { cache: "no-store" })
      const b = res.ok ? ((await res.json()) as { visibility?: unknown; username?: unknown }) : null
      if (!b || !isVisibility(b.visibility)) throw new Error("setting read failed")
      setS({ state: "ok", visibility: b.visibility, username: typeof b.username === "string" ? b.username : null })
    } catch {
      setS({ state: "error" })
    }
  }, [])
  useEffect(() => { void load() }, [load])

  const choose = useCallback(async (visibility: PhysicalVisibility) => {
    setSaving(visibility)
    setMessage(null)
    try {
      const res = await fetch("/api/physical/profile-section", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ visibility }) })
      const b = res.ok ? ((await res.json()) as { visibility?: unknown }) : null
      if (b?.visibility !== visibility) throw new Error("not saved")
      setS((p) => (p.state === "ok" ? { ...p, visibility } : p))
      setMessage(visibility === "off" ? "Saved. Your cards leave your profile within a minute." : "Saved. Your profile updates within a minute.")
    } catch {
      // The save may have landed before the connection dropped, so read it back rather than guess.
      setMessage("Couldn't confirm that change. The choice marked below is what's saved.")
      await load()
    } finally {
      setSaving(null)
    }
  }, [load])

  return (
    <section aria-labelledby="physical-profile-h" style={{ border: "1px solid var(--rpc-border-subtle)", borderRadius: 12, padding: 14, marginTop: 28, background: "var(--rpc-surface)" }}>
      <h2 id="physical-profile-h" style={{ ...mono, fontSize: 13, margin: "0 0 8px", color: "var(--rpc-text-primary)", textTransform: "uppercase", letterSpacing: "0.08em" }}>On your public profile</h2>
      {s.state === "loading" ? <p style={{ ...muted, margin: 0 }}>Loading…</p> : null}
      {s.state === "error" ? (
        <p data-testid="profile-choice-error" style={{ ...muted, color: "var(--rpc-text-secondary)", margin: 0 }}>
          Couldn&apos;t load this setting.{" "}
          <button type="button" onClick={() => void load()} style={{ ...mono, fontSize: 12, minHeight: 44, background: "none", border: 0, padding: "0 6px", color: "var(--rpc-red-text)", cursor: "pointer", textDecoration: "underline" }}>Try again</button>
        </p>
      ) : null}
      {s.state === "ok" ? (
        <>
          <div role="radiogroup" aria-labelledby="physical-profile-h" style={{ display: "grid", gap: 4 }}>
            {CHOICES.map((c) => (
              <div key={c.id} style={{ padding: "2px 0 6px" }}>
                <label style={{ display: "flex", gap: 10, alignItems: "center", minHeight: 44, fontSize: 14, color: "var(--rpc-text-primary)", cursor: saving ? "wait" : "pointer" }}>
                  <input type="radio" name="physical-visibility" value={c.id} checked={s.visibility === c.id} disabled={saving != null} aria-describedby={`pv-${c.id}`} onChange={() => void choose(c.id)} style={{ width: 20, height: 20, flexShrink: 0, accentColor: "var(--rpc-red)" }} />
                  {c.label}
                </label>
                <span id={`pv-${c.id}`} style={{ ...muted, display: "block", paddingLeft: 30 }}>{c.note}</span>
              </div>
            ))}
          </div>
          <p style={{ ...muted, margin: "8px 0 0" }}>PSA cert numbers and sealed products are never shown.</p>
          {message ? <p role="status" data-testid="profile-choice-message" style={{ ...muted, color: "var(--rpc-text-secondary)", margin: "8px 0 0" }}>{message}</p> : null}
          {s.visibility !== "off" ? (
            <p style={{ ...muted, margin: "8px 0 0" }}>
              {s.username ? (
                <Link href={`/profile/${encodeURIComponent(s.username)}#physical-cards`} style={{ color: "var(--rpc-red-text)" }}>See it on your profile</Link>
              ) : (
                <>You need a username before you have a public profile. <Link href="/profile/edit" style={{ color: "var(--rpc-red-text)" }}>Pick one</Link></>
              )}
            </p>
          ) : null}
        </>
      ) : null}
    </section>
  )
}
