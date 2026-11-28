"use client"
// components/fast-break/HistoricLineupClient.tsx
//
// Fast Break HISTORIC on RPC: tonight's best five legends under 350 Roster Points, from the pool the
// collector synced off their own Top Shot Historic page. Reads /api/fast-break/historic.

import { useEffect, useState } from "react"

type Legend = { name: string; rp: number; pts: number; reb: number; ast: number; stl: number | null; blk: number | null; fbp: number; fbpIsLowerBound: boolean }
type Resp = {
  dataStatus: "ok" | "not_synced" | "pool_too_small"
  date: string
  capturedAt?: string
  poolSize?: number
  lineup?: { players: Legend[]; rpUsed: number; projectedPoints: number; projectedIsLowerBound: boolean } | null
  saved?: { players: Array<{ name: string; rp: number; fbpAtLeast: number }>; rpUsed: number; pointsAtLeast: number } | null
}

const CARD: React.CSSProperties = { background: "var(--rpc-surface)", border: "1px solid var(--rpc-border)", borderRadius: "var(--radius-lg)", padding: 20 }
const LABEL: React.CSSProperties = { fontFamily: "var(--font-mono)", fontSize: 10, letterSpacing: "0.12em", textTransform: "uppercase", color: "var(--rpc-text-muted)" }
const MONO: React.CSSProperties = { fontFamily: "var(--font-mono)", fontSize: 12, color: "var(--rpc-text-secondary)", lineHeight: 1.6 }

function syncedAt(iso?: string): string {
  if (!iso) return ""
  const d = new Date(iso)
  return Number.isNaN(d.getTime()) ? "" : d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: "America/Los_Angeles" }) + " PT"
}

export default function HistoricLineupClient() {
  const [data, setData] = useState<Resp | null>(null)
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    let live = true
    ;(async () => {
      try {
        const res = await fetch("/api/fast-break/historic", { cache: "no-store" })
        if (!res.ok) throw new Error(String(res.status))
        const json = (await res.json()) as Resp
        if (live) setData(json)
      } catch {
        if (live) setFailed(true)
      }
    })()
    return () => { live = false }
  }, [])

  if (failed) return <div style={CARD}><div style={MONO}>Couldn&apos;t load tonight&apos;s Historic lineup. This is a problem on our side — reload in a moment.</div></div>
  if (!data) return <div style={CARD}><div style={MONO}>Building tonight&apos;s Historic lineup…</div></div>
  if (data.dataStatus === "not_synced") {
    return (
      <div style={CARD}>
        <div style={LABEL}>Historic · Tonight · {data.date}</div>
        <div style={{ ...MONO, marginTop: 8 }}>
          RPC hasn&apos;t read tonight&apos;s Historic pool yet. Your Roster Points depend on the Moments you own, so it comes from your own Top Shot page: open Historic there and use Sync from Top Shot below.
        </div>
      </div>
    )
  }
  if (data.dataStatus !== "ok" || !data.lineup) {
    return <div style={CARD}><div style={MONO}>Fewer than five legends were synced for tonight — run Sync from Top Shot again.</div></div>
  }
  const L = data.lineup
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 20 }}>
      <div style={CARD}>
        <div style={LABEL}>Historic · Tonight · {data.date}</div>
        <div style={{ fontFamily: "var(--font-display)", fontWeight: 900, fontSize: 22, color: "var(--rpc-text-primary)", margin: "6px 0 4px" }}>
          {L.projectedIsLowerBound ? "At least " : ""}{L.projectedPoints} Fast Break Points
        </div>
        <div style={MONO}>
          Best five of {data.poolSize} legends tonight · {L.rpUsed} / 350 Roster Points (your collector discounts applied){data.capturedAt ? ` · synced ${syncedAt(data.capturedAt)}` : ""}
        </div>
        <div style={{ display: "flex", flexDirection: "column", gap: 10, marginTop: 16 }}>
          {L.players.map(p => (
            <div key={p.name} style={{ display: "flex", justifyContent: "space-between", gap: 12, borderTop: "1px solid var(--rpc-border)", paddingTop: 10 }}>
              <div>
                <div style={{ fontFamily: "var(--font-display)", fontWeight: 700, fontSize: 16, color: "var(--rpc-text-primary)" }}>{p.name}</div>
                <div style={MONO}>
                  {p.rp} RP · {p.pts} PTS · {p.reb} REB · {p.ast} AST{p.stl != null ? ` · ${p.stl} STL` : ""}{p.blk != null ? ` · ${p.blk} BLK` : ""}
                </div>
              </div>
              <div style={{ fontFamily: "var(--font-mono)", fontWeight: 700, fontSize: 16, color: "var(--rpc-text-primary)" }}>
                {p.fbpIsLowerBound ? "≥ " : ""}{p.fbp}
              </div>
            </div>
          ))}
        </div>
      </div>
      {data.saved && (
        <div style={{ ...CARD, padding: 16 }}>
          <div style={LABEL}>Your saved lineup on Top Shot</div>
          <div style={{ ...MONO, marginTop: 6 }}>
            {data.saved.players.map(p => p.name).join(", ")} · {data.saved.rpUsed} RP · at least {data.saved.pointsAtLeast} points.
            Top Shot hides steals and blocks for legends already in your lineup, so RPC counts them at their points, rebounds and assists only.
          </div>
        </div>
      )}
      <div style={{ fontFamily: "var(--font-mono)", fontSize: 11, color: "var(--rpc-text-muted)", lineHeight: 1.6 }}>
        Fast Break Points = PTS + REB + 2×AST + 3×STL + 3×BLK, from each legend&apos;s card on Top Shot. The pool is the legends of tonight&apos;s NBA matchups. Set your lineup on Top Shot — RPC doesn&apos;t submit it.
      </div>
    </div>
  )
}
