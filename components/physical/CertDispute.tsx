"use client"

// "This is my slab" (2026-12-24), shown when a cert is already on another collector's profile. Gives a code for one photo
// and says where to send it. Says what happens next and no more: nothing here moves the slab.

import { useCallback, useState } from "react"
import { SENDER_MAILBOX as CONTACT_EMAIL } from "@/lib/emails/sender-identity"

type State = { state: "idle" | "busy" } | { state: "error"; message: string } | { state: "done"; code: string }
const mono: React.CSSProperties = { fontFamily: "var(--font-mono)" }
const muted: React.CSSProperties = { ...mono, fontSize: 12, color: "var(--rpc-text-secondary)", lineHeight: 1.6 }

export default function CertDispute({ cert }: { cert: string }) {
  const [s, setS] = useState<State>({ state: "idle" })
  const ask = useCallback(async () => {
    setS({ state: "busy" })
    try {
      const res = await fetch("/api/physical/cert-dispute", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ certNumber: cert }) })
      const b = (await res.json().catch(() => ({}))) as { code?: unknown; error?: unknown }
      if (res.ok && typeof b.code === "string") return setS({ state: "done", code: b.code })
      setS({ state: "error", message: typeof b.error === "string" ? b.error : "Couldn't send that just now. Try again." })
    } catch {
      setS({ state: "error", message: "Couldn't send that — check your connection and try again." })
    }
  }, [cert])

  if (s.state === "done") {
    const digits = cert.replace(/[^0-9]/g, "")
    return (
      <div data-testid="cert-dispute-done" role="status" style={{ border: "1px solid var(--rpc-border)", borderRadius: 10, padding: 12, marginTop: 10 }}>
        <p style={{ ...mono, fontSize: 20, margin: "0 0 6px", color: "var(--rpc-text-primary)", letterSpacing: "0.06em" }}>{s.code}</p>
        <p style={{ ...muted, margin: 0 }}>
          Write this code on a piece of paper, put it next to your slab and take one photo that shows both. Email it to{" "}
          <a href={`mailto:${CONTACT_EMAIL}?subject=${encodeURIComponent(`PSA slab ${digits}, ${s.code}`)}`} style={{ color: "var(--rpc-red-text)" }}>{CONTACT_EMAIL}</a>.
          We&apos;ll check with the collector who has it listed, and email you what we decide.
        </p>
      </div>
    )
  }
  return (
    <div style={{ marginTop: 10 }}>
      <button type="button" disabled={s.state === "busy"} onClick={() => void ask()} style={{ ...mono, fontSize: 13, minHeight: 44, padding: "0 16px", borderRadius: 999, border: "1px solid var(--rpc-border)", background: "transparent", color: "var(--rpc-text-secondary)", cursor: "pointer", opacity: s.state === "busy" ? 0.5 : 1 }}>
        {s.state === "busy" ? "Sending…" : "This is my slab"}
      </button>
      {s.state === "error" ? <p role="alert" data-testid="cert-dispute-error" style={{ ...muted, margin: "8px 0 0" }}>{s.message}</p> : null}
    </div>
  )
}
