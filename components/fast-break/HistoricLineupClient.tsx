"use client"
// components/fast-break/HistoricLineupClient.tsx
//
// Fast Break HISTORIC on RPC: tonight's best five legends under 350 Roster Points, from the pool the
// collector synced off their own Top Shot Historic page. Reads /api/fast-break/historic. Rules and
// scoring: lib/fast-break/historic.ts.

import { useEffect, useState } from "react"

type Legend = {
  name: string
  rp: number
  pts: number
  reb: number
  ast: number
  stl: number | null
  blk: number | null
  fbp: number
  projected: number
  fbpIsLowerBound: boolean
  locked: boolean
}
type Upgrade = { name: string; tier: string; pct: number; rpNow: number; rpAfter: number; gain: number }
type Resp = {
  dataStatus: "ok" | "not_synced" | "pool_too_small"
  date: string
  capturedAt?: string
  poolSize?: number
  startedKnown?: boolean
  startedCount?: number
  lineup?: { players: Legend[]; rpUsed: number; projectedPoints: number; projectedIsLowerBound: boolean } | null
  upgrades?: Upgrade[]
  keepChecks?: Array<{ name: string; gap: number; breakEvenStlBlk: number }>
  /** Set on arrival (never during render): the sync is over 30 min old. */
  stale?: boolean
  saved?: { players: Array<{ name: string; rp: number; projected: number; started: boolean }>; rpUsed: number; projected: number; isLowerBound: boolean } | null
  trackRecord?: Night[]
  trackRecordFailed?: boolean
  /** not_synced only: false = Top Shot's strip shows no Historic slate tonight; null = unknown. */
  slateTonight?: boolean | null
  nextSlate?: string | null
}
type Night = {
  date: string; rank: number | null; points: number | null; winnerPoints: number | null; bestPossible: number | null
  projected: number | null; projectedIsLowerBound: boolean
  legends: Array<{ name: string; points: number; projected: number | null }>
}

const CARD: React.CSSProperties = { background: "var(--rpc-surface)", border: "1px solid var(--rpc-border)", borderRadius: "var(--radius-lg)", padding: 20 }
const LABEL: React.CSSProperties = { fontFamily: "var(--font-mono)", fontSize: 10, letterSpacing: "0.12em", textTransform: "uppercase", color: "var(--rpc-text-muted)" }
const MONO: React.CSSProperties = { fontFamily: "var(--font-mono)", fontSize: 12, color: "var(--rpc-text-secondary)", lineHeight: 1.6 }

function syncedAt(iso?: string): string {
  if (!iso) return ""
  const d = new Date(iso)
  return Number.isNaN(d.getTime()) ? "" : d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: "America/Los_Angeles" }) + " PT"
}

/** "2026-12-06" → "Sun, Dec 6" (a calendar date; no zone shift). */
function slateDay(d: string): string {
  const t = new Date(`${d}T12:00:00Z`)
  return Number.isNaN(t.getTime()) ? d : t.toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" })
}

function ordinal(n: number): string {
  const s = n % 100 >= 11 && n % 100 <= 13 ? "th" : ({ 1: "st", 2: "nd", 3: "rd" } as Record<number, string>)[n % 10] ?? "th"
  return `${n}${s}`
}

/**
 * Finished nights (2026-11-28): what the collector scored, where he finished, the winner, and what
 * RPC had projected for the five he fielded — the calibration read for the Historic model.
 */
function TrackRecord({ nights, failed }: { nights?: Night[]; failed?: boolean }) {
  if (failed) return <div style={CARD}><div style={MONO}>Your finished Historic nights couldn&apos;t be loaded right now.</div></div>
  if (!nights || nights.length === 0) return null
  const scored = nights.filter(n => n.points != null && n.projected != null)
  const diff = scored.length ? scored.reduce((a, n) => a + ((n.points as number) - (n.projected as number)), 0) / scored.length : null
  return (
    <div style={CARD}>
      <div style={LABEL}>Your finished Historic nights</div>
      {diff != null && (
        <div style={{ ...MONO, marginTop: 8 }}>
          Over {scored.length} night{scored.length === 1 ? "" : "s"} your lineup scored {Math.abs(diff).toFixed(1)} {diff >= 0 ? "more" : "fewer"} Fast Break Points than RPC projected for it, on average{scored.some(n => n.projectedIsLowerBound) ? " (some projections are floors — a legend's steals and blocks weren't on his card)" : ""}.
        </div>
      )}
      <div style={{ display: "flex", flexDirection: "column", gap: 8, marginTop: 12 }}>
        {nights.map(n => (
          <div key={n.date} style={{ borderTop: "1px solid var(--rpc-border)", paddingTop: 8 }}>
            <div style={{ fontFamily: "var(--font-display)", fontWeight: 700, fontSize: 15, color: "var(--rpc-text-primary)" }}>
              {n.date} · {n.points != null ? `${n.points} pts` : "score not read"}{n.rank != null ? ` · ${ordinal(n.rank)}` : ""}
            </div>
            <div style={MONO}>
              {n.projected != null ? `RPC projected ${n.projectedIsLowerBound ? "at least " : "about "}${n.projected}` : "No synced cards for that night to project from"}
              {n.winnerPoints != null ? ` · winner ${n.winnerPoints}` : ""}{n.bestPossible != null ? ` · best possible ${n.bestPossible}` : ""}
            </div>
            {n.legends.length > 0 && (
              <div style={{ ...MONO, fontSize: 11 }}>
                {n.legends.map(l => `${l.name} ${l.points}${l.projected != null ? ` (proj ${l.projected})` : ""}`).join(" · ")}
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  )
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
        // hydration-safe: post-mount only, inside useEffect's fetch callback — never during render.
        const stale = !!json.capturedAt && Date.now() - Date.parse(json.capturedAt) > 30 * 60_000
        if (live) setData({ ...json, stale })
      } catch {
        if (live) setFailed(true)
      }
    })()
    return () => { live = false }
  }, [])

  if (failed) return <div style={CARD}><div style={MONO}>Couldn&apos;t load tonight&apos;s Historic lineup. This is a problem on our side — reload in a moment.</div></div>
  if (!data) return <div style={CARD}><div style={MONO}>Building tonight&apos;s Historic lineup…</div></div>
  const track = <TrackRecord nights={data.trackRecord} failed={data.trackRecordFailed} />
  if (data.dataStatus === "not_synced") {
    return (
      <div style={{ display: "flex", flexDirection: "column", gap: 20 }}>
      <div style={CARD}>
        <div style={LABEL}>Historic · Tonight · {data.date}</div>
        <div style={{ ...MONO, marginTop: 8 }}>
          {data.slateTonight === false
            ? `Top Shot has no Historic slate tonight${data.nextSlate ? ` — the next one is ${slateDay(data.nextSlate)}` : ""}. There's nothing to sync until then.`
            : "RPC hasn't read tonight's Historic pool yet. Your Roster Points depend on the Moments you own, so it comes from your own Top Shot page: open Historic there and use Sync from Top Shot below."}
        </div>
      </div>
      {track}
      </div>
    )
  }
  if (data.dataStatus !== "ok" || !data.lineup) {
    return (
      <div style={{ display: "flex", flexDirection: "column", gap: 20 }}>
      <div style={CARD}>
        <div style={MONO}>
          Fewer than five legends are still open for tonight in the synced pool{data.startedCount ? ` (${data.startedCount} games already started)` : ""}. Run Sync from Top Shot again before the next game locks.
        </div>
      </div>
      {track}
      </div>
    )
  }
  const L = data.lineup
  const lockedCount = L.players.filter(p => p.locked).length
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 20 }}>
      <div style={CARD}>
        <div style={LABEL}>Historic · Tonight · {data.date}</div>
        <div style={{ fontFamily: "var(--font-display)", fontWeight: 900, fontSize: 22, color: "var(--rpc-text-primary)", margin: "6px 0 4px" }}>
          {L.projectedIsLowerBound ? "At least " : "About "}{L.projectedPoints} Fast Break Points
        </div>
        <div style={MONO}>
          Best five of {data.poolSize} legends tonight · {L.rpUsed} / 350 Roster Points (your collector discounts applied){data.capturedAt ? ` · synced ${syncedAt(data.capturedAt)}` : ""}
        </div>
        {data.startedKnown && (data.startedCount ?? 0) > 0 && (
          <div style={{ ...MONO, marginTop: 4 }}>
            {data.startedCount} legend{data.startedCount === 1 ? "'s game has" : "s' games have"} started — left out{lockedCount ? `, except ${lockedCount === 1 ? "the one" : `the ${lockedCount}`} already in your lineup, who stay${lockedCount === 1 ? "s" : ""}` : ""}.
          </div>
        )}
        {data.stale && (
          <div style={{ ...MONO, marginTop: 4 }}>
            Synced {syncedAt(data.capturedAt)} — a game that has started since then isn&apos;t reflected. Sync again before the next game locks.
          </div>
        )}
        {data.startedKnown === false && (
          <div style={{ ...MONO, marginTop: 4 }}>This sync predates RPC reading which games have started — sync again so it can leave those legends out.</div>
        )}
        <div style={{ display: "flex", flexDirection: "column", gap: 10, marginTop: 16 }}>
          {L.players.map(p => (
            <div key={p.name} style={{ display: "flex", justifyContent: "space-between", gap: 12, borderTop: "1px solid var(--rpc-border)", paddingTop: 10 }}>
              <div>
                <div style={{ fontFamily: "var(--font-display)", fontWeight: 700, fontSize: 16, color: "var(--rpc-text-primary)" }}>
                  {p.name}{p.locked ? " · locked in" : ""}
                </div>
                <div style={MONO}>
                  {p.rp} RP · {p.pts} PTS · {p.reb} REB · {p.ast} AST{p.stl != null ? ` · ${p.stl} STL` : ""}{p.blk != null ? ` · ${p.blk} BLK` : ""}
                </div>
              </div>
              <div style={{ textAlign: "right" }}>
                <div style={{ fontFamily: "var(--font-mono)", fontWeight: 700, fontSize: 16, color: "var(--rpc-text-primary)" }}>
                  {p.fbpIsLowerBound ? "≥ " : ""}{p.projected}
                </div>
                <div style={{ ...MONO, fontSize: 10 }}>card avg {p.fbp}</div>
              </div>
            </div>
          ))}
        </div>
      </div>
      {data.keepChecks && data.keepChecks.length > 0 && (
        <div style={{ ...CARD, padding: 16 }}>
          <div style={LABEL}>Before you swap out a legend from your lineup</div>
          <div style={{ ...MONO, marginTop: 6 }}>
            Top Shot doesn&apos;t show steals or blocks for legends in your lineup, so RPC counts them as zero for these — the pick above may be wrong about them. Keeping each one is only worse if he averages fewer steals + blocks than:
          </div>
          <div style={{ display: "flex", flexDirection: "column", gap: 4, marginTop: 6 }}>
            {data.keepChecks.map(k => (
              <div key={k.name} style={MONO}>
                {k.name}: {k.breakEvenStlBlk} a game (RPC&apos;s pick is {k.gap} points ahead without them)
              </div>
            ))}
          </div>
        </div>
      )}
      {data.upgrades && data.upgrades.length > 0 && (
        <div style={{ ...CARD, padding: 16 }}>
          <div style={LABEL}>Collector discount — what one Moment would change</div>
          <div style={{ display: "flex", flexDirection: "column", gap: 6, marginTop: 8 }}>
            {data.upgrades.map(u => (
              <div key={u.name} style={MONO}>
                Own {/^[AEIOU]/.test(u.tier) ? "an" : "a"} {u.tier} {u.name} Moment (−{u.pct} %): {u.rpNow} → {u.rpAfter} RP, and tonight&apos;s best lineup gains about {u.gain} points.
              </div>
            ))}
          </div>
          <div style={{ ...MONO, fontSize: 11, marginTop: 6, color: "var(--rpc-text-muted)" }}>
            Top Shot sets a legend&apos;s discount by the best tier you own of him — any Moment of that player counts, not only historic ones.
          </div>
        </div>
      )}
      {data.saved && (
        <div style={{ ...CARD, padding: 16 }}>
          <div style={LABEL}>Your saved lineup on Top Shot</div>
          <div style={{ ...MONO, marginTop: 6 }}>
            {data.saved.players.map(p => `${p.name}${p.started ? " (started)" : ""}`).join(", ")} · {data.saved.rpUsed} RP · {data.saved.isLowerBound ? "at least " : "about "}{data.saved.projected} points.
            {data.saved.isLowerBound ? " Top Shot's lineup panel shows only points, rebounds and assists, so steals and blocks aren't counted for those legends — any gap to RPC's pick above is overstated by them (a steal is worth 3). To compare fully, take a legend out of your lineup on Top Shot and sync again: his card then shows every stat." : ""}
          </div>
        </div>
      )}
      {track}
      <div style={{ fontFamily: "var(--font-mono)", fontSize: 11, color: "var(--rpc-text-muted)", lineHeight: 1.6 }}>
        Top Shot scores Point +1, Rebound +1, Assist +2, Steal +3, Block +3, Turnover −1, Three-pointer +0.5, Double-double +5, Triple-double +10. RPC projects from each legend&apos;s card averages plus his chance of a double- or triple-double, less 4.3 points a legend: the cards don&apos;t show turnovers or threes, and across 130 finished legend-nights the simulation paid that much less than cards and bonus alone predicted. Games are simulated and lock one by one — set your lineup on Top Shot; RPC doesn&apos;t submit it.
      </div>
    </div>
  )
}
