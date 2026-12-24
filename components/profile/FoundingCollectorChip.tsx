"use client"

// components/profile/FoundingCollectorChip.tsx
//
// "NFL All Day Founding Collector" on a public profile (2026-12-24), shown only when RPC can prove the collector held an
// All Day Moment on May 13, 2026. No proof, a failed read and a read in flight all render NOTHING: a missing chip makes no
// claim, a "not a founding collector" would.

import { useEffect, useState } from "react"
import { fetchJson } from "@/lib/analytics/fetch-json"
import { foundingSince, parseFounding, type Founding } from "@/lib/allday/founding-collector"

export default function FoundingCollectorChip({ username }: { username: string }) {
  const [answer, setAnswer] = useState<{ username: string; founding: Founding } | null>(null)
  useEffect(() => {
    if (!username) return
    const ctrl = new AbortController()
    fetchJson<{ founding?: unknown }>(`/api/public/profile/${encodeURIComponent(username)}/founding`, { signal: ctrl.signal }).then((res) => {
      if (ctrl.signal.aborted || !res.ok) return
      const founding = parseFounding(res.json?.founding)
      if (founding) setAnswer({ username, founding })
    })
    return () => ctrl.abort()
  }, [username])

  // Keyed on the username: a chip read for one profile never shows on the next.
  if (!answer || answer.username !== username || !answer.founding.proven) return null
  const since = foundingSince(answer.founding.since)
  return (
    <div style={{ display: "flex", justifyContent: "center", marginBottom: 8 }}>
      <span
        data-testid="founding-collector-chip"
        className="rpc-mono"
        title={`Held an NFL All Day Moment on May 13, 2026, the day new Moments stopped being issued. Shown from verified records.${since ? ` First NFL All Day Moment on record: ${since}.` : ""}`}
        style={{
          display: "inline-flex",
          alignItems: "center",
          gap: 6,
          padding: "4px 10px",
          borderRadius: 999,
          fontSize: 11,
          letterSpacing: "0.04em",
          color: "var(--rpc-text-primary)",
          background: "var(--rpc-surface)",
          border: "1px solid var(--rpc-border)",
          textAlign: "center",
        }}
      >
        <span aria-hidden>🏈</span>
        NFL All Day Founding Collector{since ? ` · since ${since}` : ""}
      </span>
    </div>
  )
}
