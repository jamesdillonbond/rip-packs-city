// components/ufc/UfcFighterFights.tsx — UFC fighter page "UFC Fights" (2026-12-11).
//
// The UFC counterpart of Recent Games: the fighter's UFC record, the next bout when ESPN lists one, and the
// last completed UFC bouts (lib/ufc-fighter-fights.ts, get_ufc_fighter_fights).
//
// States (honesty canon): read failed → SectionUnavailable; not matched to one ESPN athlete, or nothing to
// show → nothing; otherwise the record and the rows. Server-rendered, no clock: dates are ESPN's card dates.

import { Section, SectionUnavailable } from "@/components/entity/_shared"
import {
  ufcFightDate,
  ufcFinishLine,
  ufcNextFightDate,
  ufcRecordLine,
  type UfcFighterFightsParse,
  type UfcFightResult,
} from "@/lib/ufc-fighter-fights"
import { ufcNameKey } from "@/lib/ufc-fight-card"
import Link from "next/link"
import { editionHref } from "@/lib/entity-href"

const RESULT_STYLE: Record<UfcFightResult, { color: string; border: string; label: string }> = {
  W: { color: "var(--rpc-success)", border: "var(--rpc-success)", label: "Won" },
  L: { color: "var(--rpc-red-text)", border: "var(--rpc-red-border)", label: "Lost" },
  "D/NC": { color: "var(--rpc-text-muted)", border: "var(--rpc-border)", label: "Draw or no contest" },
}

export default function UfcFighterFights({ parsed, fighterName }: { parsed: UfcFighterFightsParse; fighterName: string }) {
  if (!parsed.ok) {
    return (
      <Section title="UFC Fights">
        <SectionUnavailable noun={`${fighterName}’s UFC fights`} />
      </Section>
    )
  }
  if (parsed.status !== "ok") return null
  const d = parsed.data
  if (d.fights === 0 && d.next == null) return null

  const espnName = d.athleteName && ufcNameKey(d.athleteName) !== ufcNameKey(fighterName) ? d.athleteName : null

  return (
    <Section
      title="UFC Fights"
      action={
        <span className="rpc-mono" data-testid="ufc-fights-source" style={{ fontSize: 10, color: "var(--rpc-text-muted)", letterSpacing: "0.06em" }}>
          ESPN{espnName ? ` · listed as ${espnName}` : ""}
        </span>
      }
    >
      {d.fights > 0 && (
        <div data-testid="ufc-fights-record" style={{ display: "flex", alignItems: "baseline", gap: 10, flexWrap: "wrap", marginBottom: 12 }}>
          <span style={{ fontFamily: "var(--font-display)", fontWeight: 800, fontSize: 26, color: "var(--rpc-text-primary)" }}>{ufcRecordLine(d)}</span>
          <span className="rpc-mono" style={{ fontSize: 11, color: "var(--rpc-text-muted)" }}>
            UFC record · {d.fights.toLocaleString("en-US")} {d.fights === 1 ? "fight" : "fights"}
            {d.fights - d.wins - d.losses > 0 ? " · the third number is draws and no contests" : ""}
          </span>
        </div>
      )}

      {d.next && (
        <div
          data-testid="ufc-fights-next"
          style={{ border: "1px solid var(--rpc-border)", borderRadius: 6, padding: "10px 12px", marginBottom: 12, background: "var(--rpc-surface)" }}
        >
          <div className="rpc-mono" style={{ fontSize: 10, letterSpacing: "0.08em", textTransform: "uppercase", color: "var(--rpc-red-text)" }}>
            Next fight · {ufcNextFightDate(d.next.eventAt)}
          </div>
          <div style={{ marginTop: 4, fontSize: 14, color: "var(--rpc-text-primary)" }}>
            {d.next.opponentName ? <>vs <strong>{d.next.opponentName}</strong></> : "Opponent not yet listed"}
          </div>
          <div className="rpc-mono" style={{ marginTop: 2, fontSize: 11, color: "var(--rpc-text-muted)" }}>
            {[d.next.eventName, d.next.weightClass, d.next.rounds ? `${d.next.rounds} rounds` : null].filter(Boolean).join(" · ")}
          </div>
        </div>
      )}

      {d.recent.length > 0 && (
        <ol data-testid="ufc-fights-recent" style={{ listStyle: "none", margin: 0, padding: 0, display: "grid", gap: 8 }}>
          {d.recent.map((f, i) => {
            const s = RESULT_STYLE[f.result]
            const finish = ufcFinishLine(f)
            return (
              <li key={`${f.eventDate}-${i}`} style={{ display: "flex", gap: 10, alignItems: "flex-start" }}>
                <span
                  aria-label={s.label}
                  title={s.label}
                  className="rpc-mono"
                  style={{ flex: "0 0 auto", minWidth: 34, textAlign: "center", fontSize: 11, fontWeight: 700, padding: "2px 4px", borderRadius: 4, border: `1px solid ${s.border}`, color: s.color }}
                >
                  {f.result}
                </span>
                <div style={{ minWidth: 0 }}>
                  <div style={{ fontSize: 13, color: "var(--rpc-text-primary)", overflowWrap: "anywhere" }}>
                    {f.opponentName ? <>vs {f.opponentName}</> : f.eventName}
                  </div>
                  <div className="rpc-mono" style={{ fontSize: 11, color: "var(--rpc-text-muted)", overflowWrap: "anywhere" }}>
                    {[ufcFightDate(f.eventDate), f.eventName, f.weightClass, finish].filter(Boolean).join(" · ")}
                  </div>
                  {f.momentEditionKey && (
                    <Link
                      href={editionHref("ufc", f.momentEditionKey, f.momentEditionKey)}
                      prefetch={false}
                      className="rpc-mono"
                      data-testid="ufc-fights-moment-link"
                      style={{ fontSize: 11, color: "var(--rpc-red-text)", textDecoration: "none" }}
                    >
                      UFC Strike Moment from this fight →
                    </Link>
                  )}
                </div>
              </li>
            )
          })}
        </ol>
      )}

      {d.momentFights.length > 0 && (
        <div data-testid="ufc-fights-moment-fights" style={{ marginTop: 16 }}>
          <div className="rpc-mono" style={{ fontSize: 10, letterSpacing: "0.08em", textTransform: "uppercase", color: "var(--rpc-text-muted)", marginBottom: 8 }}>
            Fights with a UFC Strike Moment · {d.momentFights.length}
            {d.fights > 0 ? ` of ${d.fights.toLocaleString("en-US")}` : ""}
          </div>
          <ul style={{ listStyle: "none", margin: 0, padding: 0, display: "grid", gap: 6 }}>
            {d.momentFights.map((f) => {
              const s = RESULT_STYLE[f.result]
              return (
                <li key={`${f.eventDate}-${f.momentEditionKey}`} style={{ display: "flex", gap: 10, alignItems: "baseline", minWidth: 0 }}>
                  <span className="rpc-mono" aria-label={s.label} title={s.label} style={{ flex: "0 0 auto", minWidth: 34, textAlign: "center", fontSize: 11, fontWeight: 700, color: s.color }}>
                    {f.result}
                  </span>
                  <Link
                    href={editionHref("ufc", f.momentEditionKey, f.momentEditionKey)}
                    prefetch={false}
                    style={{ fontSize: 13, color: "var(--rpc-text-primary)", textDecoration: "none", overflowWrap: "anywhere", minWidth: 0 }}
                  >
                    {f.opponentName ? `vs ${f.opponentName}` : f.eventName}
                    <span className="rpc-mono" style={{ fontSize: 11, color: "var(--rpc-text-muted)" }}>
                      {" "}· {ufcFightDate(f.eventDate)} · {f.momentSetName ?? f.eventName}
                      {f.moments > 1 ? ` · ${f.moments} Moments` : ""}
                    </span>
                  </Link>
                </li>
              )
            })}
          </ul>
        </div>
      )}
    </Section>
  )
}
