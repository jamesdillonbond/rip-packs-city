"use client"

// components/challenges/LiveChallengeBanner.tsx
//
// "Live now" banner for every open trophy challenge (2026-12-12, Trevor: "Make sure there's a clear
// CTA and visibility on the homepage and dashboard, driving towards this"). Mounted on the signed-out
// home page and across /dashboard. Reads /api/public/trophy-challenges/live; a failed or empty read
// renders NOTHING (never "no challenge running"). The button goes to the challenge board, which
// shows each visitor the right next step (enter, finish, sign up).
//
// 2026-12-20 (Trevor picked all four usage-backed feature ideas; this is idea 3): the banner also says what
// finishing costs. Everyone gets the cheapest full set (the live route's `cost`); on the dashboard a signed-in
// collector gets what THEY still need beyond what they hold (/api/profile/trophy-challenges/needs). A failed
// or missing price read shows no price line — never "$0" and never "you need all 6".

import { useEffect, useState } from "react"
import { track } from "@/lib/telemetry/track"

interface LiveChallenge {
  slug: string
  title: string
  rule: string | null
  showcase: string[]
  ends_at: string | null
  reward: boolean
  cost?: { usd: number; short: number } | null
}

export interface ChallengeNeeds {
  held: number
  need: number
  teamNeed: number
  teamLabel: string | null
  costUsd: number | null
  short: number
  wallets: number
}

function num(v: unknown): number | null {
  return typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : null
}

export function parseNeeds(body: unknown): ChallengeNeeds | null {
  const b = (body && typeof body === "object" ? body : null) as Record<string, unknown> | null
  if (!b) return null
  const held = num(b.held), need = num(b.need), teamNeed = num(b.teamNeed), short = num(b.short), wallets = num(b.wallets)
  if (held == null || need == null || teamNeed == null || short == null || wallets == null) return null
  return { held, need, teamNeed, short, wallets, costUsd: num(b.costUsd), teamLabel: typeof b.teamLabel === "string" ? b.teamLabel : null }
}

const ASKS = "at today's lowest Top Shot asks"

/** "$1.36", "$12.50", "$1,240" — cents only under $100. */
export function fmtCost(usd: number): string {
  if (usd < 100) return `$${usd.toFixed(2)}`
  return `$${Math.round(usd).toLocaleString("en-US")}`
}

/** The signed-out line: the cheapest full set. */
export function fullSetLine(cost: LiveChallenge["cost"]): string | null {
  if (!cost || !(cost.usd > 0)) return null
  if (cost.short > 0) {
    return `${6 - cost.short} of the 6 cost about ${fmtCost(cost.usd)} ${ASKS}; ${cost.short} more ${cost.short === 1 ? "has" : "have"} no listing right now.`
  }
  return `Finish it for about ${fmtCost(cost.usd)} ${ASKS}.`
}

/** The signed-in line: what this collector still needs, and its cost. null → fall back to the full set. */
export function needsLine(n: ChallengeNeeds | null): string | null {
  if (!n || n.wallets === 0) return null
  if (n.need === 0) return "You already hold enough to finish. Pin them on the board."
  const team = n.teamNeed > 0 && n.teamLabel ? ` (${n.teamNeed} from ${n.teamLabel})` : ""
  const head = `You hold ${n.held} of 6. You need ${n.need} more${team}`
  if (n.costUsd == null) return `${head}.`
  const priced = n.need - n.short
  if (n.short > 0) {
    return `${head}: ${priced} cost about ${fmtCost(n.costUsd)} ${ASKS}, and ${n.short} ${n.short === 1 ? "has" : "have"} no listing right now.`
  }
  return `${head}, about ${fmtCost(n.costUsd)} ${ASKS}.`
}

export function parseLive(body: unknown): LiveChallenge[] {
  const list = (body as { challenges?: unknown } | null)?.challenges
  if (!Array.isArray(list)) return []
  return list.filter((c: any) => c && typeof c.slug === "string" && typeof c.title === "string") as LiveChallenge[]
}

export default function LiveChallengeBanner({ surface }: { surface: "home" | "dashboard" }) {
  const [live, setLive] = useState<LiveChallenge[]>([])
  const [needs, setNeeds] = useState<Record<string, ChallengeNeeds>>({})

  useEffect(() => {
    let active = true
    if (typeof fetch !== "function") return
    fetch("/api/public/trophy-challenges/live")
      .then(async (r) => {
        // A failed read renders nothing (a promotion, not a claim about the reader) — never "no challenge".
        if (!r.ok || !active) return
        const l = parseLive(await r.json())
        setLive(l)
        if (l.length) track("live-challenge-banner-shown", { surface, challenges: l.map((c) => c.slug).join(",") })
        // Signed-in surface only: the home banner is the signed-out page, where this would only 401.
        if (surface !== "dashboard") return
        for (const c of l) {
          fetch(`/api/profile/trophy-challenges/needs?slug=${encodeURIComponent(c.slug)}`)
            .then(async (r) => {
              if (!r.ok || !active) return
              const n = parseNeeds(await r.json())
              if (n && active) setNeeds((prev) => ({ ...prev, [c.slug]: n }))
            })
            .catch(() => {})
        }
      })
      .catch(() => {})
    return () => {
      active = false
    }
  }, [surface])

  if (live.length === 0) return null
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 12, maxWidth: 1200, margin: "16px auto 0", padding: "0 16px", boxSizing: "border-box", width: "100%" }}>
      {live.map((c) => (
        <section
          key={c.slug}
          data-rpc-live-challenge
          aria-label={`${c.title} — live Trophy Case Challenge`}
          className="rpc-card"
          style={{
            display: "flex",
            flexWrap: "wrap",
            alignItems: "center",
            gap: 16,
            padding: "16px 18px",
            minWidth: 0,
            border: "1px solid var(--rpc-red-border)",
            background: "linear-gradient(135deg, rgba(224,58,47,0.14) 0%, transparent 60%)",
          }}
        >
          {c.showcase.length > 0 && (
            // A grid whose columns can shrink: six 44px thumbnails plus padding overflowed a 320px
            // phone by 9px (e2e mobile-layout, 12-12). Each column is at most 44px, never wider than its share.
            <div aria-hidden style={{ display: "grid", gridTemplateColumns: `repeat(${Math.min(6, c.showcase.length)}, minmax(0, 44px))`, gap: 6, flex: "0 1 auto", minWidth: 0, maxWidth: "100%" }}>
              {c.showcase.slice(0, 6).map((src, i) => (
                // eslint-disable-next-line @next/next/no-img-element
                <img key={i} src={src} alt="" width={44} height={58} loading="lazy" style={{ width: "100%", height: "auto", aspectRatio: "44 / 58", objectFit: "cover", borderRadius: 6, border: "1px solid var(--rpc-border)", background: "#111" }} />
              ))}
            </div>
          )}
          <div style={{ display: "flex", flexDirection: "column", gap: 4, minWidth: 0, flex: "1 1 260px" }}>
            <span style={{ fontFamily: "var(--font-mono)", fontSize: 11, letterSpacing: "0.16em", color: "var(--rpc-red-text)", textTransform: "uppercase" }}>
              Live now · Trophy Case Challenge
            </span>
            <span style={{ fontFamily: "var(--font-display)", fontWeight: 800, fontSize: "var(--text-xl)", letterSpacing: "0.03em", textTransform: "uppercase", color: "var(--rpc-text-primary)", lineHeight: 1.1 }}>
              {c.title}
            </span>
            <span style={{ fontFamily: "var(--font-mono)", fontSize: "var(--text-sm)", color: "var(--rpc-text-secondary)", lineHeight: 1.5 }}>
              {c.rule ? `${c.rule}. ` : ""}Top Shot Moments and Panini cards both count.
              {c.reward ? " Every finisher gets a reward pack." : ""}
            </span>
            {(() => {
              const line = needsLine(needs[c.slug] ?? null) ?? fullSetLine(c.cost)
              return line ? (
                <span data-rpc-challenge-cost style={{ fontFamily: "var(--font-mono)", fontSize: "var(--text-sm)", color: "var(--rpc-text-primary)", lineHeight: 1.5, overflowWrap: "anywhere" }}>
                  {line}
                </span>
              ) : null
            })()}
          </div>
          <a
            href={`/trophy-challenges/${encodeURIComponent(c.slug)}`}
            onClick={() => track("live-challenge-banner-click", { surface, challenge: c.slug })}
            // brand-exception: white label on the red CTA button — theme-independent
            style={{ padding: "12px 20px", background: "var(--rpc-red-fill)", borderRadius: 8, color: "#fff", fontFamily: "var(--font-display)", fontWeight: 800, fontSize: 13, letterSpacing: "0.08em", textTransform: "uppercase", textDecoration: "none", whiteSpace: "nowrap" }}
          >
            {surface === "home" ? "Enter free →" : "Go to the challenge →"}
          </a>
        </section>
      ))}
    </div>
  )
}
