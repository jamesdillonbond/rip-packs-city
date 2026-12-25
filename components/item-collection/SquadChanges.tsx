"use client"

// components/item-collection/SquadChanges.tsx
//
// "Changed this week" in the MFL Binder (2026-12-24): the Players here whose rating moved and the Clubs that
// changed division, seen in the last 7 days. Three states: the read failed, nothing changed, the changes.

import Link from "next/link"
import ShowMoreItems from "@/components/ui/ShowMoreItems"
import { changeIsGood, changeMove, changeTitle, squadAlertMore, squadChangeSummary } from "@/lib/alerts/mfl-squad-format"
import { itemHref } from "@/lib/flow-items/format"
import type { MflItemChanges } from "@/lib/flow-items/mfl-changes"

const muted: React.CSSProperties = { color: "var(--rpc-text-secondary)", fontFamily: "var(--font-mono)", fontSize: 13, lineHeight: 1.6 }

export default function SquadChanges({ changes, children }: { changes: MflItemChanges | null; children?: React.ReactNode }) {
  const rows = changes ? [...changes.clubs.map((c) => ({ kind: "club" as const, c })), ...changes.players.map((c) => ({ kind: "player" as const, c }))] : []
  const more = changes ? squadAlertMore(changes) : null
  return (
    <div data-squad-changes={changes === null ? "failed" : rows.length === 0 ? "none" : "changes"} style={{ margin: "12px 0" }}>
      <h3 style={{ fontFamily: "var(--font-display)", fontWeight: 700, fontSize: 15, letterSpacing: "0.04em", textTransform: "uppercase", margin: "0 0 4px" }}>Changed this week</h3>
      {changes === null ? <p style={muted} data-state="read-failed">{"Couldn't check for rating changes right now. Try again in a minute."}</p>
        : rows.length === 0 ? <p style={muted}>{"No Player here changed rating and no Club changed division in the last 7 days."}</p> : (
          <>
            <p style={muted}>{`${squadChangeSummary(changes)}.`}</p>
            <div style={{ display: "grid" }}>
              <ShowMoreItems initial={5} noun="changes">
                {rows.map(({ kind, c }) => (
                  <div key={`${kind}:${c.id}`} style={{ ...muted, display: "flex", justifyContent: "space-between", gap: 12, borderTop: "1px solid var(--rpc-border)", padding: "6px 0" }}>
                    <span style={{ minWidth: 0 }}><Link href={itemHref("mfl", kind, c.id)} prefetch={false}>{changeTitle(kind, c)}</Link>{kind === "player" && c.positions?.length ? ` · ${c.positions.join("/")}` : ""}</span>
                    <span style={{ textAlign: "right", whiteSpace: kind === "player" ? "nowrap" : undefined, color: changeIsGood(kind, c) ? "var(--rpc-success-text)" : "var(--rpc-danger-text)" }}>{changeMove(kind, c)}</span>
                  </div>
                ))}
              </ShowMoreItems>
            </div>
            <p style={{ ...muted, fontSize: 12, marginTop: 4 }}>{`${more ? `${more}. ` : ""}RPC reads each Player again once a week, so a change can be a few days old when it shows here.`}</p>
          </>
        )}
      {children}
    </div>
  )
}
