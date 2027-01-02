"use client"

// components/pinnacle/PinnacleSetLocksBoard.tsx
//
// The /insights/pinnacle-set-locks board (2026-12-24): one section per lock event, with the wallet overlay. The server
// hands over the board without a wallet; with one (pasted, or the signed-in profile's) the same payload is re-read from
// /api/public/insights/pinnacle-set-locks?wallet=. The wallet slot is the checklists' own, so a wallet tracked on a set
// page is tracked here.
//
// Honesty: a failed wallet read keeps the priced board and says so; a wallet RPC has not indexed reads "not indexed",
// never "holds none"; a set with an unlisted design never shows a price.

import WalletReadNote from "@/components/wallet/WalletReadNote"
import { useEffect, useState, useSyncExternalStore } from "react"
import Link from "next/link"
import ShowMoreRows from "@/components/ui/ShowMoreRows"
import { readSavedWallet, subscribeWallet, writeSavedWallet } from "@/components/pinnacle/PinnacleCharacterChecklist"
import { useSessionOwner } from "@/lib/hooks/useSessionOwner"
import { parseChecklistWallet } from "@/lib/entity/checklist-wallet"
import { fmtBoardUsd } from "@/lib/insights/pinnacle-board-format"
import { LOCK_REWARD_LABEL, lockTimePT, type LockReward, type SetLockEventView, type SetLockRow, type SetLocksPayload } from "@/lib/pinnacle/set-locks-view"

const mono: React.CSSProperties = { fontFamily: "var(--font-mono)", fontSize: 12, color: "var(--rpc-text-secondary)", lineHeight: 1.5 }
const cell: React.CSSProperties = { ...mono, color: "var(--rpc-text-primary)", padding: "8px 10px 8px 0", borderTop: "1px solid var(--rpc-border-subtle)", verticalAlign: "top", textAlign: "left" }
const head: React.CSSProperties = { ...cell, borderTop: "none", fontWeight: 600, fontSize: 11, color: "var(--rpc-text-muted)" }
const REWARD_ORDER: LockReward[] = ["early_access", "collector_pack", "collector_box", "background"]

/** "Open until Tue, Dec 29, 9 AM PT". */
export function eventWindowLine(e: Pick<SetLockEventView, "state" | "opens" | "closes">): string {
  if (e.state === "upcoming") return `Opens ${lockTimePT(e.opens)} · locks close ${lockTimePT(e.closes)}`
  if (e.state === "open") return `Open now · locks close ${lockTimePT(e.closes)}`
  return `Closed ${lockTimePT(e.closes)}`
}

/** What the set costs to buy whole, or why no price is given. */
export function costLine(r: SetLockRow): string {
  if (!r.checked) return "Not checked"
  if (r.buy_usd != null) return fmtBoardUsd(r.buy_usd)
  return r.listed === 0 ? "None listed" : `${r.listed} of ${r.designs} listed`
}

/** The wallet column: held whole, or what the missing designs cost. */
export function walletLine(r: SetLockRow): string {
  if (!r.checked || r.held == null) return "—"
  if ((r.sets_held ?? 0) > 0) return r.stacks && r.sets_held! > 1 ? `You hold ${r.sets_held} sets` : "You hold this set"
  const have = `${r.held} of ${r.designs} held`
  if (r.finish_usd != null) return `${have} · ${fmtBoardUsd(r.finish_usd)} to finish`
  return `${have} · ${r.missing_unlisted} missing ${r.missing_unlisted === 1 ? "pin isn't" : "pins aren't"} listed`
}

export default function PinnacleSetLocksBoard({ initial }: { initial: SetLocksPayload }) {
  const session = useSessionOwner()
  const pasted = useSyncExternalStore(subscribeWallet, readSavedWallet, () => null)
  const [draft, setDraft] = useState("")
  const [inputError, setInputError] = useState<string | null>(null)
  const [nonce, setNonce] = useState(0)
  const [result, setResult] = useState<{ key: string; data: SetLocksPayload | null } | null>(null)

  const profile = !session.loading && !session.degraded ? parseChecklistWallet(session.walletAddr, "flow") : null
  const wallet = pasted ?? (profile && profile.ok ? profile.wallet : null)
  const key = `${wallet ?? ""}|${nonce}`
  useEffect(() => {
    if (!wallet) return
    let live = true
    void fetch(`/api/public/insights/pinnacle-set-locks?wallet=${encodeURIComponent(wallet)}`)
      .then(async (r) => (r.ok ? ((await r.json()) as SetLocksPayload) : null))
      .catch(() => null)
      .then((d) => { if (live) setResult({ key, data: d && Array.isArray(d.events) ? d : null }) })
    return () => { live = false }
  }, [wallet, key])

  const mine = wallet && result?.key === key ? result : null
  const loading = !!wallet && !mine
  const failed = !!mine && mine.data === null
  const data = mine?.data ?? initial
  const tracking = !!wallet && data.wallet_indexed === true

  const track = () => {
    const p = parseChecklistWallet(draft, "flow")
    if (!p.ok || !p.wallet) {
      setInputError("Enter a Dapper wallet address (0x followed by 16 characters).")
      return
    }
    setInputError(null)
    writeSavedWallet(p.wallet)
  }

  return (
    <div data-testid="pinnacle-set-locks" style={{ display: "flex", flexDirection: "column", gap: 20 }}>
      <div style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center" }}>
        {wallet ? (
          <>
            <span style={mono}>{pasted ? <>Checking <code>{wallet.slice(0, 6)}…{wallet.slice(-4)}</code></> : "Checking your wallet"}</span>
            {pasted ? <button type="button" className="rpc-btn-ghost" style={{ fontSize: 12 }} onClick={() => { setDraft(""); writeSavedWallet(null) }}>Clear</button> : null}
          </>
        ) : (
          <>
            <label htmlFor="psl-wallet" style={mono}>See which sets you hold:</label>
            <input
              id="psl-wallet" value={draft} onChange={(e) => setDraft(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") track() }}
              placeholder="0x… Dapper wallet" autoComplete="off" spellCheck={false}
              style={{ flex: "1 1 180px", minWidth: 0, maxWidth: 260, padding: "6px 8px", background: "var(--rpc-surface)", color: "var(--rpc-text-primary)", border: "1px solid var(--rpc-border)", borderRadius: 6, fontFamily: "var(--font-mono)", fontSize: 12 }}
            />
            <button type="button" className="rpc-btn-primary" style={{ fontSize: 12 }} onClick={track}>Check</button>
          </>
        )}
      </div>
      {/* Outside the loading states, so a re-read does not restart it. */}
      {wallet ? <WalletReadNote wallet={wallet} collections={["disney_pinnacle"]} onChange={() => setNonce((x) => x + 1)} style={{ margin: 0 }} /> : null}
      {inputError ? <div role="alert" style={{ ...mono, color: "var(--rpc-red-text)" }}>{inputError}</div> : null}
      {loading ? <div style={mono}>Checking this wallet&rsquo;s sets…</div> : null}
      {failed ? (
        <div style={mono}>
          This wallet couldn&rsquo;t be checked right now. The prices below still stand.{" "}
          <button type="button" className="rpc-btn-ghost" style={{ fontSize: 12 }} onClick={() => setNonce((n) => n + 1)}>Retry</button>
        </div>
      ) : null}
      {mine?.data && mine.data.wallet_indexed === false ? (
        <div style={mono}>RPC hasn&rsquo;t indexed any Pinnacle pins for this wallet yet, so it can&rsquo;t say what it holds.</div>
      ) : null}

      <div style={{ ...mono, fontSize: 11, color: "var(--rpc-text-muted)" }}>
        Listings as of {data.listings_seen_at ? lockTimePT(data.listings_seen_at) : "an unknown time"}
        {data.locked_seen_at ? <> · Locked counts as of {lockTimePT(data.locked_seen_at)}</> : null}
      </div>

      {data.events.map((e) => <EventSection key={e.id} e={e} tracking={tracking} />)}
      {data.events.length === 0 ? <p style={mono}>No lock event is open or announced right now.</p> : null}
    </div>
  )
}

function EventSection({ e, tracking }: { e: SetLockEventView; tracking: boolean }) {
  const rewards = REWARD_ORDER.filter((w) => e.rewards[w])
  return (
    <section id={e.id} style={{ background: "var(--rpc-surface)", border: "1px solid var(--rpc-border-subtle)", borderRadius: 8, padding: 14 }}>
      <h2 style={{ margin: 0, fontFamily: "var(--font-display)", fontWeight: 800, fontSize: 22, textTransform: "uppercase", color: "var(--rpc-text-primary)" }}>{e.title}</h2>
      <div style={{ ...mono, marginTop: 2, color: e.state === "open" ? "var(--rpc-text-primary)" : "var(--rpc-text-muted)" }}>{eventWindowLine(e)}</div>

      <dl style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(210px, 1fr))", gap: 12, margin: "12px 0" }}>
        {rewards.map((w) => {
          const c = e.cheapest[w]
          return (
            <div key={w}>
              <dt style={{ ...mono, fontWeight: 700, color: "var(--rpc-text-primary)" }}>{LOCK_REWARD_LABEL[w]}</dt>
              <dd style={{ ...mono, margin: 0 }}>
                {e.rewards[w]}
                {e.state !== "closed" ? (
                  <div style={{ marginTop: 4, color: "var(--rpc-text-primary)" }}>
                    {c ? <>Lowest cost: <strong>{fmtBoardUsd(c.buy_usd)}</strong>, {c.set} in {c.variant}</> : "No qualifying set is fully listed right now"}
                  </div>
                ) : null}
              </dd>
            </div>
          )
        })}
      </dl>

      <div style={{ overflowX: "auto" }}>
        <table style={{ width: "100%", borderCollapse: "collapse" }}>
          <thead>
            <tr>
              <th scope="col" style={head}>Set and finish</th>
              <th scope="col" style={head}>Cost now</th>
              {tracking ? <th scope="col" style={head}>Your wallet</th> : null}
              <th scope="col" style={head}>Sets locked</th>
              {rewards.length > 1 ? <th scope="col" style={head}>Earns</th> : null}
            </tr>
          </thead>
          <ShowMoreRows initial={8}>
            {e.rows.map((r) => (
              <tr key={`${r.set}|${r.variant}`}>
                <td style={cell}>
                  {r.set_href ? <Link prefetch={false} href={r.set_href} style={{ color: "var(--rpc-text-primary)" }}>{r.set}</Link> : r.set}
                  <div style={{ fontSize: 11, color: "var(--rpc-text-muted)" }}>{r.variant} · {r.designs} designs</div>
                </td>
                <td style={{ ...cell, fontWeight: r.buy_usd != null ? 700 : 400 }}>{costLine(r)}</td>
                {tracking ? <td style={{ ...cell, fontWeight: (r.sets_held ?? 0) > 0 ? 700 : 400 }}>{walletLine(r)}</td> : null}
                <td style={cell}>{r.locked_max == null ? "—" : r.locked_max === 0 ? "None yet" : `Up to ${r.locked_max.toLocaleString("en-US")}`}</td>
                {rewards.length > 1 ? (
                  <td style={{ ...cell, fontSize: 11 }}>
                    {REWARD_ORDER.filter((w) => r.earns.includes(w)).map((w) => LOCK_REWARD_LABEL[w]).join(" · ")}
                    {r.stacks ? <div style={{ color: "var(--rpc-text-muted)" }}>{e.stacks_note ?? "Each complete set adds an Early Access and a Collector Pack entry"}</div> : null}
                  </td>
                ) : null}
              </tr>
            ))}
          </ShowMoreRows>
        </table>
      </div>
      <a href={e.source} target="_blank" rel="noopener noreferrer" style={{ ...mono, fontSize: 11, display: "inline-block", marginTop: 10 }}>Official rules on Disney Pinnacle ↗</a>
    </section>
  )
}
