"use client"

// components/panini/PaniniUsernameCheck.tsx — the one-line "check my cards" form on the Challenges page's two halves.
// The username is shared with the checklists and the Collection tab (components/panini/saved-username.ts).

import { useState } from "react"
import { savePaniniUsername } from "@/components/panini/saved-username"
import { normalizePaniniUsernameClient } from "@/lib/panini/username-storage"

const muted = { fontFamily: "var(--font-mono)", fontSize: 12, lineHeight: 1.6, color: "var(--rpc-text-secondary)" } as const

export default function PaniniUsernameCheck({ username, label, id }: { username: string | null; label: string; id: string }) {
  const [draft, setDraft] = useState("")
  const [error, setError] = useState<string | null>(null)
  const submit = () => {
    const u = normalizePaniniUsernameClient(draft)
    if (!u) return setError("That doesn't look like a Panini username (2–16 letters, numbers, . _ -).")
    setError(null)
    savePaniniUsername(u)
  }
  return (
    <>
      <div style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center", marginBottom: 8 }}>
        {username ? (
          <>
            <span style={muted}>Checking Panini username <b style={{ color: "var(--rpc-text-primary)" }}>{username}</b></span>
            <button type="button" className="rpc-pill" onClick={() => { setDraft(""); savePaniniUsername(null) }}>Clear</button>
          </>
        ) : (
          <form onSubmit={(e) => { e.preventDefault(); submit() }} style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center" }}>
            <label htmlFor={id} style={muted}>{label}</label>
            <input
              id={id} value={draft} onChange={(e) => setDraft(e.target.value)} placeholder="Panini username" autoComplete="off" spellCheck={false}
              style={{ flex: "1 1 160px", minWidth: 0, maxWidth: 220, minHeight: 40, padding: "6px 10px", background: "var(--rpc-surface)", color: "var(--rpc-text-primary)", border: "1px solid var(--rpc-border)", borderRadius: 6, fontFamily: "var(--font-mono)", fontSize: 16 }}
            />
            <button type="submit" className="rpc-pill">Check</button>
          </form>
        )}
      </div>
      {error ? <div role="alert" style={{ ...muted, color: "var(--rpc-red-text)", marginBottom: 8 }}>{error}</div> : null}
    </>
  )
}
