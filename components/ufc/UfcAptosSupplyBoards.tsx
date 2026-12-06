// components/ufc/UfcAptosSupplyBoards.tsx
//
// UFC Strike overview: two short supply lists from the Aptos holder census (2026-12-06).
// Presentational only; the data and its three states come from lib/ufc-aptos-supply-boards.ts.

import Link from "next/link"
import { editionHref } from "@/lib/entity-href"
import type { UfcAptosSupplyBoardRow, UfcAptosSupplyBoards as Boards } from "@/lib/ufc-aptos"

const n = (v: number) => v.toLocaleString("en-US")

function Row({ r, lead, sub }: { r: UfcAptosSupplyBoardRow; lead: string; sub: string }) {
  const title = (r.fighter ?? "").trim() || "Unnamed Moment"
  const body = (
    <>
      <span style={{ minWidth: 0, flex: 1 }}>
        <span className="rpc-heading" style={{ display: "block", fontSize: "var(--text-sm)", color: "var(--rpc-text-primary)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{title}</span>
        <span className="rpc-mono" style={{ display: "block", fontSize: "var(--text-xs)", color: "var(--rpc-text-muted)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{r.setName ?? ""}</span>
      </span>
      <span style={{ textAlign: "right", flexShrink: 0 }}>
        <span className="rpc-mono" style={{ display: "block", fontSize: "var(--text-sm)", color: "var(--rpc-text-primary)" }}>{lead}</span>
        <span className="rpc-mono" style={{ display: "block", fontSize: "var(--text-xs)", color: "var(--rpc-text-muted)" }}>{sub}</span>
      </span>
    </>
  )
  const style = { display: "flex", alignItems: "center", gap: 12, padding: "8px 0", textDecoration: "none", borderTop: "1px solid var(--rpc-border)" } as const
  return r.editionKey
    ? <Link href={editionHref("ufc", r.editionKey, r.editionId)} prefetch={false} style={style}>{body}</Link>
    : <div style={style}>{body}</div>
}

function List({ label, note, empty, rows, lead, sub, accent, testId }: {
  label: string; note: string; empty: string; rows: UfcAptosSupplyBoardRow[]
  lead: (r: UfcAptosSupplyBoardRow) => string; sub: (r: UfcAptosSupplyBoardRow) => string; accent: string; testId: string
}) {
  return (
    <section className="rpc-card" style={{ padding: "16px 20px" }} data-testid={testId}>
      <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 4 }}>
        <div style={{ width: 6, height: 6, borderRadius: "50%", background: accent }} />
        <span className="rpc-label">{label}</span>
      </div>
      <p className="rpc-mono" style={{ margin: "0 0 8px", fontSize: "var(--text-xs)", color: "var(--rpc-text-muted)", lineHeight: 1.5 }}>{note}</p>
      {rows.length === 0
        ? <div className="rpc-mono" style={{ color: "var(--rpc-text-muted)", padding: "12px 0", fontSize: "var(--text-xs)" }}>{empty}</div>
        : rows.map((r) => <Row key={r.editionId} r={r} lead={lead(r)} sub={sub(r)} />)}
    </section>
  )
}

export default function UfcAptosSupplyBoards({ boards, failed, accent }: { boards: Boards | null | undefined; failed: boolean; accent: string }) {
  if (!boards) {
    if (!failed) return null
    return (
      <p className="rpc-mono" data-testid="ufc-supply-boards-unavailable" style={{ margin: "0 0 12px", fontSize: "var(--text-xs)", color: "var(--rpc-text-muted)" }}>
        Couldn{"’"}t load the per-edition Aptos supply lists right now.
      </p>
    )
  }
  return (
    <div className="rpc-ov-2col">
      <List
        testId="ufc-supply-scarcest"
        label="Fewest on Aptos"
        note="Editions with the fewest Moments in collectors' wallets on Aptos while more of the mint is still on Flow. More can arrive: any of those can be migrated."
        empty="Every edition with Moments on Aptos has its whole mint there."
        rows={boards.scarcest}
        lead={(r) => `${n(r.float)} on Aptos`}
        sub={(r) => `of ${n(r.minted)} minted · ${n(r.holders)} ${r.holders === 1 ? "holder" : "holders"}`}
        accent={accent}
      />
      <List
        testId="ufc-supply-store"
        label="Still Held by UFC Strike"
        note="Editions UFC Strike's own wallets hold the most of on Aptos: stock that has not reached a collector."
        empty="UFC Strike's own wallets hold none right now."
        rows={boards.storeStock}
        lead={(r) => `${n(r.issuerHeld)} held`}
        sub={(r) => `of ${n(r.onAptos)} on Aptos`}
        accent={accent}
      />
    </div>
  )
}
