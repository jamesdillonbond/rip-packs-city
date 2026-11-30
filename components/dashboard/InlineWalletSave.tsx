"use client"

// components/dashboard/InlineWalletSave.tsx
//
// One-field "add your wallet" form for a signed-in member who has none, shown IN PLACE on
// a page that needs one (2026-11-30). The 11-30 activity review: a new member opened
// /dashboard/packs 15 times over six days, never saved a wallet, and each time read
// "No saved wallets yet" with only a link back to /dashboard. The form here is the same
// write the dashboard makes (/api/profile/resolve-and-associate: a Top Shot / Dapper
// username or a 0x Flow address fans out across the Flow collections), so the member can
// finish the step where they already are.
//
// RPC asks only for a public identifier — it never connects or signs a wallet.

import { useState } from "react"
import { apiErrorMessage } from "@/lib/api-error-message"
import { detectAddressChain, normalizeAddress } from "@/lib/address"
import { track } from "@/lib/telemetry/track"

export default function InlineWalletSave({ surface, onSaved }: { surface: string; onSaved: () => void }) {
  const [value, setValue] = useState("")
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [done, setDone] = useState<string | null>(null)

  async function save(e: React.FormEvent) {
    e.preventDefault()
    const raw = value.trim()
    if (!raw) {
      setError("Enter your Top Shot username or a 0x wallet address.")
      return
    }
    const chain = detectAddressChain(raw)
    if (chain === "solana") {
      setError("That's a Solana (Candy) address — add it from your dashboard. This page reads Flow wallets.")
      return
    }
    setSaving(true)
    setError(null)
    track("inline-wallet-save-submit", { surface, input_kind: chain === "cadence" ? "address" : "username" })
    try {
      const res = await fetch("/api/profile/resolve-and-associate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(chain === "cadence" ? { address: normalizeAddress(raw) } : { username: raw }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(apiErrorMessage(data, res.status))
      track("inline-wallet-save-ok", { surface })
      setDone("Saved. Reading your wallet now — this usually takes 30–60 seconds.")
      setValue("")
      onSaved()
    } catch (err) {
      setError(err instanceof Error && err.message ? err.message : "Couldn't save that wallet. Try again.")
    } finally {
      setSaving(false)
    }
  }

  return (
    <form onSubmit={save} data-testid="inline-wallet-save" style={{ display: "flex", flexDirection: "column", gap: 8, alignItems: "center", marginTop: 4 }}>
      <label htmlFor={`inline-wallet-${surface}`} style={{ fontSize: 12, color: "var(--rpc-text-secondary)" }}>
        Your Top Shot username or Flow wallet address (0x…)
      </label>
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", justifyContent: "center", width: "100%", maxWidth: 420 }}>
        <input
          id={`inline-wallet-${surface}`}
          value={value}
          onChange={(e) => setValue(e.target.value)}
          placeholder="e.g. your Top Shot username"
          autoComplete="off"
          spellCheck={false}
          style={{ flex: "1 1 220px", minWidth: 0, padding: "8px 10px", borderRadius: 6, border: "1px solid var(--rpc-border)", background: "var(--rpc-surface)", color: "var(--rpc-text-primary)", fontSize: 14 }}
        />
        <button
          type="submit"
          disabled={saving}
          style={{ padding: "8px 16px", background: "var(--rpc-red-fill)", color: "#fff", border: "none", borderRadius: 6, fontWeight: 700, fontSize: 12, letterSpacing: "0.08em", textTransform: "uppercase", cursor: saving ? "wait" : "pointer" }}
        >
          {saving ? "Saving…" : "Add wallet"}
        </button>
      </div>
      {error ? <div role="alert" style={{ fontSize: 12, color: "var(--rpc-red-text, #ff6b5e)" }}>{error}</div> : null}
      {done ? <div role="status" style={{ fontSize: 12, color: "var(--rpc-text-secondary)" }}>{done}</div> : null}
    </form>
  )
}
