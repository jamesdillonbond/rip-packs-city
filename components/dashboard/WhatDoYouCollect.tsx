"use client"

// components/dashboard/WhatDoYouCollect.tsx
//
// "What do you collect?" on a new member's first dashboard (2026-12-06 onboarding audit,
// finding 5). The first-visit form asked every new member for "your Dapper wallet address
// or Top Shot username". 5 of the 26 accounts created since 11-08 never saved a wallet, and
// three of those five arrived from Google on the rookie board or a Panini page: a Panini
// collector has a username, a Candy collector a Solana address, and someone with nothing
// yet has neither. One tap here says which identifier this person needs and where it goes.
//
// It CHANGES NO SAVE PATH. The box below still decides what a pasted value is; Panini
// usernames still link only through PaniniUsernamesPanel (a Panini handle typed into the
// wallet box would go to the Top Shot resolver). A pick only points and explains.
//
// It also measures what new members collect, which nothing did: `first-visit-collect-pick`.

import Link from "next/link"
import { useState } from "react"
import { getPublishedCollection } from "@/lib/collections"
import { track } from "@/lib/telemetry/track"

export type CollectKind = "dapper" | "ufc" | "panini" | "candy" | "none"

type Option = { kind: CollectKind; label: string; collection: string | null }

// One chip per identifier a person can hold, not per collection: Top Shot, All Day, Golazos
// and Pinnacle all sit in the same Dapper wallet, and asking four questions with one answer
// is the confusion this is here to remove.
const OPTIONS: Option[] = [
  { kind: "dapper", label: "Top Shot, All Day, Golazos or Pinnacle", collection: "nba-top-shot" },
  { kind: "ufc", label: "UFC Strike", collection: "ufc" },
  { kind: "panini", label: "Panini", collection: "panini-blockchain" },
  { kind: "candy", label: "Candy", collection: "candy-mlb" },
  { kind: "none", label: "Nothing yet", collection: null },
]

export function collectOptions(): Option[] {
  return OPTIONS.filter((o) => o.collection == null || !!getPublishedCollection(o.collection))
}

const mono = "var(--font-mono)"
const linkStyle = { color: "var(--rpc-red-text)", textDecoration: "underline" } as const

function focusById(id: string) {
  try {
    const el = document.getElementById(id)
    if (!el) return
    el.scrollIntoView({ block: "center", behavior: "smooth" })
    // The Panini target is a SECTION; the thing to type in is the first field inside it.
    const field = el.matches("input, textarea") ? el : el.querySelector("input, textarea")
    ;(field as HTMLElement | null)?.focus({ preventScroll: true })
  } catch {
    /* a failed scroll only means the person scrolls themselves */
  }
}

export default function WhatDoYouCollect({
  walletInputId,
  paniniInputId = "panini-username",
}: {
  /** id of the first-visit wallet box, focused after a pick that goes there. */
  walletInputId: string
  paniniInputId?: string
}) {
  const [picked, setPicked] = useState<CollectKind | null>(null)
  const options = collectOptions()

  function pick(kind: CollectKind) {
    setPicked(kind)
    track("first-visit-collect-pick", { kind })
    if (kind === "dapper" || kind === "ufc" || kind === "candy") focusById(walletInputId)
  }

  return (
    <div style={{ marginBottom: 16, maxWidth: 620 }}>
      <div
        id="rpc-collect-q"
        style={{ fontFamily: mono, fontSize: 11, color: "var(--rpc-text-secondary)", letterSpacing: "0.12em", textTransform: "uppercase", marginBottom: 8 }}
      >
        What do you collect?
      </div>
      <div role="group" aria-labelledby="rpc-collect-q" className="rpc-collect-chips" style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
        <style>{`.rpc-collect-chip{min-height:36px}@media (pointer: coarse){.rpc-collect-chip{min-height:44px}}`}</style>
        {options.map((o) => {
          const on = picked === o.kind
          return (
            <button
              key={o.kind}
              type="button"
              className="rpc-collect-chip"
              aria-pressed={on}
              onClick={() => pick(o.kind)}
              style={{
                padding: "6px 12px",
                borderRadius: 999,
                border: on ? "1.5px solid var(--rpc-red-text)" : "1px solid var(--rpc-border)",
                background: on ? "var(--rpc-surface-raised)" : "transparent",
                color: on ? "var(--rpc-text-primary)" : "var(--rpc-text-secondary)",
                fontFamily: mono,
                fontSize: 12,
                cursor: "pointer",
              }}
            >
              {o.label}
            </button>
          )
        })}
      </div>

      {picked ? (
        <div role="status" style={{ fontFamily: mono, fontSize: 12, color: "var(--rpc-text-secondary)", lineHeight: 1.6, marginTop: 10 }}>
          {picked === "dapper" ? (
            <>All four live in one Dapper wallet. Paste its address (0x…) or your Top Shot username in the box below.</>
          ) : picked === "ufc" ? (
            <>UFC Strike Moments sit in your Dapper wallet, or on Aptos if you moved them. Paste either address in the box below.</>
          ) : picked === "candy" ? (
            <>Candy cards sit in a Solana wallet. Paste that wallet&apos;s address in the box below, exactly as it is written.</>
          ) : picked === "panini" ? (
            <>
              Panini cards are linked by Panini username, not a wallet, and not in the box below.{" "}
              <a
                href={`#${paniniInputId}`}
                style={linkStyle}
                onClick={(e) => {
                  e.preventDefault()
                  focusById(paniniInputId)
                }}
              >
                Link your Panini username →
              </a>
            </>
          ) : (
            <>
              No collection needed to look around.{" "}
              <Link href="/help/new-to-collecting" style={linkStyle}>Read the beginner&apos;s guide →</Link>{" "}
              <Link href="/sniper" style={linkStyle}>See listings below fair value →</Link>{" "}
              <Link href="/teams" style={linkStyle}>Find your team →</Link>
            </>
          )}
        </div>
      ) : null}
    </div>
  )
}
