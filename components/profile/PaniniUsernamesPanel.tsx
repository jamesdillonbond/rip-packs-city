"use client"

// components/profile/PaniniUsernamesPanel.tsx
//
// Link a Panini username to your RPC profile (2026-09-25). A Panini owner is a
// USERNAME, not a wallet address, so it has its own field and its own route
// (/api/profile/collector-identities). ⚠ It must never share the dashboard's
// one-field add: that field sends any non-address string to the Top Shot
// resolver, where a Panini handle matching a Top Shot handle would attach
// someone else's Flow wallet.
//
// Two things RPC can show per username (2026-09-28):
//   · the PROFILE READ — the whole public Panini profile, read on a schedule for
//     every linked username. Until it has run the card says "not read yet",
//     never "0 cards"; a private profile says it cannot be read.
//   · cards seen in RPC's World Cup serial index (a subset, not holdings).
// Linking is never refused for having no cards seen: linking is what schedules
// the profile read.
//
// Three states for the list: failed to load (says so), none linked, linked.

import { useCallback, useEffect, useState } from "react"
import { fetchJson } from "@/lib/analytics/fetch-json"
import { formatCount } from "@/lib/format"

interface Summary {
  username: string
  cards_seen: number
  listed_now: number
  special_serials: number
  editions: number
  last_seen_at: string | null
  profile?: {
    walked: boolean
    profile_state: string | null
    last_complete_at: string | null
    cards_held: number | null
    /** Newest recorded collection value (2026-11-25); null = none recorded yet or the read failed. */
    value?: { day: string; cards: number; priced_cards: number; fmv_usd: number | null } | null
  }
}

export interface PaniniIdentity {
  collection: string
  username: string
  created_at: string
  summary: Summary | null
  summary_failed: boolean
}

const monoFont = "var(--font-mono)"
const condensedFont = "var(--font-display)"

export default function PaniniUsernamesPanel({
  onIdentities,
}: {
  /** The dashboard's Saved Wallets Panini tile reads the same list (2026-11-25): null = failed. */
  onIdentities?: (ids: PaniniIdentity[] | null) => void
} = {}) {
  const [identities, setIdentities] = useState<PaniniIdentity[]>([])
  const [loadState, setLoadState] = useState<"loading" | "failed" | "ok">("loading")
  const [input, setInput] = useState("")
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(async () => {
    const r = await fetchJson<{ identities?: PaniniIdentity[] }>("/api/profile/collector-identities", { cache: "no-store" })
    if (!r.ok || !Array.isArray(r.json?.identities)) {
      setLoadState("failed")
      onIdentities?.(null)
      return
    }
    const mine = r.json!.identities!.filter((i) => i.collection === "panini-blockchain")
    setIdentities(mine)
    setLoadState("ok")
    onIdentities?.(mine)
  }, [onIdentities])

  useEffect(() => {
    void load()
  }, [load])

  const link = useCallback(async () => {
    const username = input.trim()
    if (!username) {
      setError("Enter your Panini username")
      return
    }
    setSaving(true)
    setError(null)
    try {
      const res = await fetch("/api/profile/collector-identities", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) {
        setError(
          typeof data?.message === "string"
            ? data.message
            : typeof data?.error === "string"
              ? data.error
              : `Couldn't link that username (HTTP ${res.status}).`,
        )
        return
      }
      setInput("")
      await load()
    } catch {
      setError("Couldn't reach RPC. Try again in a moment.")
    } finally {
      setSaving(false)
    }
  }, [input, load])

  const unlink = useCallback(
    async (username: string) => {
      const res = await fetch("/api/profile/collector-identities", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username }),
      }).catch(() => null)
      if (!res || !res.ok) {
        setError(`Couldn't unlink ${username}. Try again.`)
        return
      }
      await load()
    },
    [load],
  )

  return (
    <section className="rpc-section" id="panini-username" aria-labelledby="panini-usernames-title" style={{ scrollMarginTop: 80 }}>
      <div id="panini-usernames-title" className="rpc-section-title">Panini Username</div>
      {/* 2026-12-25: the explanation is for someone who has not linked a username yet. Once one is
          linked (a confirmed read, not a failed or pending one) it is 40 words above their own card. */}
      {loadState === "ok" && identities.length > 0 ? null : (
        <div data-testid="panini-username-explainer" style={{ fontFamily: monoFont, fontSize: 11, color: "var(--rpc-text-muted)", marginBottom: 10, lineHeight: 1.5 }}>
          Panini collectors are identified by username, not a wallet address. Link yours and RPC reads your public
          Panini profile on a schedule, so your cards can be pinned as trophies. Counts toward your 5 saved wallets.
        </div>
      )}

      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 10 }}>
        <input
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") void link()
          }}
          placeholder="Panini username"
          aria-label="Panini username"
          spellCheck={false}
          autoCapitalize="none"
          autoCorrect="off"
          maxLength={17}
          style={{
            flex: 1,
            minWidth: 200,
            padding: "10px 12px",
            background: "var(--rpc-surface)",
            border: "1px solid var(--rpc-border)",
            borderRadius: 6,
            color: "var(--rpc-text-primary)",
            fontFamily: monoFont,
            fontSize: 13,
          }}
        />
        <button onClick={() => void link()} disabled={saving} className="rpc-btn-primary">
          {saving ? "Linking…" : "Link username"}
        </button>
      </div>
      {error && (
        <div role="alert" style={{ color: "var(--rpc-danger-text)", fontFamily: monoFont, fontSize: 11, marginBottom: 10 }}>
          {error}
        </div>
      )}

      {loadState === "failed" ? (
        <div role="status" style={{ fontFamily: monoFont, fontSize: 12, color: "var(--rpc-text-secondary)" }}>
          Couldn&rsquo;t load your linked Panini usernames. This is a loading problem — nothing has been unlinked.
        </div>
      ) : loadState === "ok" && identities.length > 0 ? (
        <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          {identities.map((i) => (
            <div
              key={i.username}
              style={{
                display: "flex",
                alignItems: "center",
                gap: 12,
                flexWrap: "wrap",
                padding: "10px 12px",
                background: "var(--rpc-surface)",
                border: "1px solid var(--rpc-border)",
                borderRadius: 6,
              }}
            >
              <div style={{ fontFamily: condensedFont, fontWeight: 700, fontSize: 14, color: "var(--rpc-text-primary)" }}>
                {i.username}
              </div>
              <div style={{ flex: 1, minWidth: 200, fontFamily: monoFont, fontSize: 11, color: "var(--rpc-text-secondary)" }}>
                {i.summary ? (
                  <>
                    <ProfileLine profile={i.summary.profile} />
                    {i.summary.cards_seen > 0 && (
                      <div style={{ color: "var(--rpc-text-muted)", marginTop: 2 }}>
                        World Cup index: {formatCount(i.summary.cards_seen)} cards seen ·{" "}
                        {formatCount(i.summary.listed_now)} listed now · {formatCount(i.summary.special_serials)} special serials
                      </div>
                    )}
                  </>
                ) : i.summary_failed ? (
                  <>Couldn&rsquo;t load this username&rsquo;s cards right now.</>
                ) : null}
              </div>
              <button
                onClick={() => void unlink(i.username)}
                className="rpc-tap44"
                style={{
                  background: "transparent",
                  border: "none",
                  color: "var(--rpc-text-muted)",
                  fontFamily: monoFont,
                  fontSize: 11,
                  cursor: "pointer",
                  textDecoration: "underline",
                }}
              >
                Unlink
              </button>
            </div>
          ))}
        </div>
      ) : null}
    </section>
  )
}

/**
 * What the scheduled profile read has found. "Not read yet" and "private" are
 * said as such — never rendered as "0 cards".
 */
function ProfileLine({ profile }: { profile?: Summary["profile"] }) {
  if (!profile) return null
  if (!profile.walked) {
    return <>Linked. RPC hasn&rsquo;t read this Panini profile yet — it&rsquo;s read on a schedule, and your cards show up after the next read.</>
  }
  if (profile.profile_state === "private") {
    return <>This Panini profile is private, so RPC can&rsquo;t read its cards. Make it public on Panini to include them.</>
  }
  if (profile.profile_state === "not_found") {
    return <>Panini has no public profile under this username — check the spelling.</>
  }
  if (profile.cards_held == null) return null
  return (
    <>
      {formatCount(profile.cards_held)} cards on your Panini profile
      {profile.last_complete_at ? <> · read {new Date(profile.last_complete_at).toLocaleDateString()}</> : null}
    </>
  )
}
