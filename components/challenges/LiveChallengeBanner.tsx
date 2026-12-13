"use client"

// components/challenges/LiveChallengeBanner.tsx
//
// "Live now" banner for every open trophy challenge (2026-12-12, Trevor: "Make sure there's a clear
// CTA and visibility on the homepage and dashboard, driving towards this"). Mounted on the signed-out
// home page and across /dashboard. Reads /api/public/trophy-challenges/live; a failed or empty read
// renders NOTHING (never "no challenge running"). The button goes to the challenge board, which
// shows each visitor the right next step (enter, finish, sign up).

import { useEffect, useState } from "react"
import { track } from "@/lib/telemetry/track"

interface LiveChallenge {
  slug: string
  title: string
  rule: string | null
  showcase: string[]
  ends_at: string | null
  reward: boolean
}

export function parseLive(body: unknown): LiveChallenge[] {
  const list = (body as { challenges?: unknown } | null)?.challenges
  if (!Array.isArray(list)) return []
  return list.filter((c: any) => c && typeof c.slug === "string" && typeof c.title === "string") as LiveChallenge[]
}

export default function LiveChallengeBanner({ surface }: { surface: "home" | "dashboard" }) {
  const [live, setLive] = useState<LiveChallenge[]>([])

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
