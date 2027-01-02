"use client"

// components/pinnacle/PinnacleSpares.tsx
//
// "Your spares" on /insights/pinnacle-burns (2026-12-24): the extra copies in a wallet that The Forge's rules allow,
// cheapest to lose first, or most valuable first (the ones to keep out of the fire). The wallet slot is the checklists'
// own, so a wallet checked on a set page is checked here.
//
// Honesty: a wallet RPC has not indexed reads "hasn't indexed", never "no spares"; a failed read says so.

import WalletReadNote from "@/components/wallet/WalletReadNote"
import { useEffect, useState, useSyncExternalStore } from "react"
import Link from "next/link"
import ShowMoreRows from "@/components/ui/ShowMoreRows"
import { readSavedWallet, subscribeWallet, writeSavedWallet } from "@/components/pinnacle/PinnacleCharacterChecklist"
import { useSessionOwner } from "@/lib/hooks/useSessionOwner"
import { parseChecklistWallet } from "@/lib/entity/checklist-wallet"
import { fmtBoardDay, fmtBoardUsd } from "@/lib/insights/pinnacle-board-format"
import type { PinnacleSpares as Spares, WalletBurns } from "@/lib/pinnacle/spares"

const mono: React.CSSProperties = { fontFamily: "var(--font-mono)", fontSize: 12, color: "var(--rpc-text-secondary)", lineHeight: 1.6 }
const text: React.CSSProperties = { ...mono, fontSize: 13, margin: 0, maxWidth: 760 }
const cell: React.CSSProperties = { ...mono, color: "var(--rpc-text-primary)", padding: "8px 10px", textAlign: "right", whiteSpace: "nowrap" }
const head: React.CSSProperties = { ...cell, fontWeight: 600, color: "var(--rpc-text-muted)" }
const n = (v: number) => v.toLocaleString("en-US")
const pins = (v: number) => `${n(v)} ${v === 1 ? "pin" : "pins"}`

export default function PinnacleSpares() {
  const session = useSessionOwner()
  const pasted = useSyncExternalStore(subscribeWallet, readSavedWallet, () => null)
  const [draft, setDraft] = useState("")
  const [inputError, setInputError] = useState<string | null>(null)
  const [nonce, setNonce] = useState(0)
  const [order, setOrder] = useState<"cheapest" | "most_valuable">("cheapest")
  const [result, setResult] = useState<{ key: string; data: Spares | null } | null>(null)

  const profile = !session.loading && !session.degraded ? parseChecklistWallet(session.walletAddr, "flow") : null
  const wallet = pasted ?? (profile && profile.ok ? profile.wallet : null)
  const key = `${wallet ?? ""}|${nonce}`
  useEffect(() => {
    if (!wallet) return
    let live = true
    void fetch(`/api/public/insights/pinnacle-spares?wallet=${encodeURIComponent(wallet)}`)
      .then(async (r) => (r.ok ? ((await r.json()) as Spares) : null))
      .catch(() => null)
      .then((d) => { if (live) setResult({ key, data: d && Array.isArray(d.cheapest) ? d : null }) })
    return () => { live = false }
  }, [wallet, key])

  const mine = wallet && result?.key === key ? result : null
  const d = mine?.data ?? null

  const check = () => {
    const p = parseChecklistWallet(draft, "flow")
    if (!p.ok || !p.wallet) {
      setInputError("Enter a Dapper wallet address (0x followed by 16 characters).")
      return
    }
    setInputError(null)
    writeSavedWallet(p.wallet)
  }

  return (
    <section id="your-spares" data-testid="pinnacle-spares" style={{ scrollMarginTop: 72, background: "var(--rpc-surface)", border: "1px solid var(--rpc-border-subtle)", borderRadius: 8, padding: 14, display: "flex", flexDirection: "column", gap: 12 }}>
      <h2 style={{ margin: 0, fontFamily: "var(--font-display)", fontWeight: 800, fontSize: 18, textTransform: "uppercase", color: "var(--rpc-text-primary)" }}>Your spares</h2>
      <p style={text}>Thinking of using The Forge? See which pins you hold more than one of, and what each extra copy is worth.</p>
      <div style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center" }}>
        {wallet ? (
          <>
            <span style={mono}>{pasted ? <>Checking <code>{wallet.slice(0, 6)}…{wallet.slice(-4)}</code></> : "Checking your wallet"}</span>
            {pasted ? <button type="button" className="rpc-btn-ghost" style={{ fontSize: 12 }} onClick={() => { setDraft(""); writeSavedWallet(null) }}>Clear</button> : null}
          </>
        ) : (
          <>
            <label htmlFor="pspares-wallet" style={mono}>Your Dapper wallet:</label>
            <input
              id="pspares-wallet" value={draft} onChange={(e) => setDraft(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") check() }}
              placeholder="0x…" autoComplete="off" spellCheck={false}
              style={{ flex: "1 1 180px", minWidth: 0, maxWidth: 260, padding: "6px 8px", background: "var(--rpc-surface)", color: "var(--rpc-text-primary)", border: "1px solid var(--rpc-border)", borderRadius: 6, fontFamily: "var(--font-mono)", fontSize: 12 }}
            />
            <button type="button" className="rpc-btn-primary" style={{ fontSize: 12 }} onClick={check}>Check</button>
          </>
        )}
      </div>
      {/* Outside the loading states, so a re-read does not restart it. */}
      {wallet ? <WalletReadNote wallet={wallet} collections={["disney_pinnacle"]} onChange={() => setNonce((x) => x + 1)} style={{ margin: 0 }} /> : null}
      {inputError ? <div role="alert" style={{ ...mono, color: "var(--rpc-red-text)" }}>{inputError}</div> : null}
      {wallet && !mine ? <div style={mono}>Counting this wallet&rsquo;s pins…</div> : null}
      {mine && !d ? (
        <div style={mono}>
          This wallet couldn&rsquo;t be checked right now.{" "}
          <button type="button" className="rpc-btn-ghost" style={{ fontSize: 12 }} onClick={() => setNonce((x) => x + 1)}>Retry</button>
        </div>
      ) : null}
      {d?.burned && d.burned.pins > 0 ? <p data-testid="wallet-burns" style={text}>{burnedLine(d.burned)}</p> : null}
      {d && !d.wallet_indexed ? <div style={mono}>RPC hasn&rsquo;t indexed any Pinnacle pins for this wallet yet, so it can&rsquo;t say what it holds.</div> : null}
      {d?.wallet_indexed ? <Answer d={d} order={order} setOrder={setOrder} /> : null}
    </section>
  )
}

/** What this wallet has already burned. The purchase part appears only when RPC has one: a pulled or traded pin has no price paid. */
export function burnedLine(b: WalletBurns): string {
  const one = b.pins === 1
  const since = b.first_at ? ` since ${fmtBoardDay(b.first_at).replace(/, \d{4}$/, "")}` : ""
  const worth = b.unpriced < b.pins ? `, worth about ${fmtBoardUsd(b.fmv_usd)} at today’s FMV` : ""
  const paid = b.bought > 0 ? ` RPC has a purchase by this wallet for ${b.bought === b.pins ? (one ? "it" : "all of them") : `${n(b.bought)} of them`}: ${fmtBoardUsd(b.spent_usd)} in all.` : ""
  return `This wallet has burned ${pins(b.pins)}${since}${worth}.${paid}`
}

function Answer({ d, order, setOrder }: { d: Spares; order: "cheapest" | "most_valuable"; setOrder: (o: "cheapest" | "most_valuable") => void }) {
  const unnamed = d.pins_unnamed > 0 ? ` RPC hasn’t identified ${pins(d.pins_unnamed)} in this wallet yet, so ${d.pins_unnamed === 1 ? "it isn’t" : "they aren’t"} counted.` : ""
  if (d.spares === 0) {
    return <p style={text}>No spares: of the {pins(d.pins_held)} RPC has indexed here, {n(d.pins_allowed)} can be recast under The Forge&rsquo;s rules and none is a second copy.{unnamed}</p>
  }
  const rows = d[order]
  const strong: React.CSSProperties = { color: "var(--rpc-text-primary)" }
  return (
    <>
      <p style={text}>
        <strong style={strong}>{n(d.spares)} {d.spares === 1 ? "spare" : "spares"}</strong> across {n(d.spare_designs)} {d.spare_designs === 1 ? "design" : "designs"}, out of {pins(d.pins_held)}.{" "}
        Together they&rsquo;re worth about <strong style={strong}>{fmtBoardUsd(d.spares_fmv_usd)}</strong> at today&rsquo;s FMV, though selling many copies of one pin at once would bring less.
        {d.spares_at_2_or_less > 0 ? ` ${n(d.spares_at_2_or_less)} of them are worth $2 or less.` : ""}
        {d.spares_unpriced > 0 ? ` ${n(d.spares_unpriced)} ${d.spares_unpriced === 1 ? "has" : "have"} no FMV and ${d.spares_unpriced === 1 ? "isn’t" : "aren’t"} in that total.` : ""}
        {unnamed}
      </p>
      <div role="group" aria-label="Order" style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
        {([["cheapest", "Cheapest to give up"], ["most_valuable", "Most valuable"]] as const).map(([k, label]) => (
          <button key={k} type="button" aria-pressed={order === k} className={order === k ? "rpc-btn-primary" : "rpc-btn-ghost"} style={{ fontSize: 12 }} onClick={() => setOrder(k)}>{label}</button>
        ))}
      </div>
      <div style={{ overflowX: "auto" }}>
        <table style={{ width: "100%", borderCollapse: "collapse" }}>
          <thead>
            <tr>
              <th scope="col" style={{ ...head, textAlign: "left" }}>Pin</th>
              <th scope="col" style={head}>Spares</th>
              <th scope="col" style={head}>Lowest ask</th>
              <th scope="col" style={head}>FMV</th>
            </tr>
          </thead>
          <ShowMoreRows key={order} initial={8}>
            {rows.map((r) => (
              <tr key={r.render_id} style={{ borderTop: "1px solid var(--rpc-border-subtle)" }}>
                <td style={{ ...cell, textAlign: "left", whiteSpace: "normal", minWidth: 150 }}>
                  <Link prefetch={false} href={`/pinnacle/moment/${encodeURIComponent(r.render_id)}`} style={{ color: "var(--rpc-text-primary)", textDecoration: "none" }}>{r.character_name ?? r.render_id}</Link>
                  <div style={{ color: "var(--rpc-text-muted)", fontSize: 10, marginTop: 2 }}>{[r.variant, r.edition_type, r.set_name].filter(Boolean).join(" · ")}</div>
                </td>
                <td style={{ ...cell, fontWeight: 700 }}>{n(r.spares)}</td>
                <td style={cell}>{r.ask_usd == null ? "none listed" : fmtBoardUsd(r.ask_usd)}</td>
                <td style={cell}>{fmtBoardUsd(r.fmv_usd)}</td>
              </tr>
            ))}
          </ShowMoreRows>
        </table>
      </div>
      {d.spare_designs > rows.length ? <p style={{ ...mono, fontSize: 11, margin: 0 }}>Showing {n(rows.length)} of {n(d.spare_designs)} designs.</p> : null}
      <p style={{ ...mono, fontSize: 11, margin: 0 }}>
        Recasting a pin destroys it for good. RPC can&rsquo;t see which of your pins are locked, and a low serial can be worth far more than
        the FMV here, so check both before you give one up. Counted from the pins RPC has indexed for this wallet, one copy of each kept back.
      </p>
    </>
  )
}
