// app/insights/pinnacle-set-locks/page.tsx
//
// PUBLIC INSIGHTS — Disney Pinnacle Set Locks (2026-12-24). Pinnacle gates its limited draws behind locking a complete
// set in one finish for a year; its rules list the sets, RPC prices them at live listings and checks a wallet against
// them. Registry + read: lib/pinnacle/set-locks.ts. The table and wallet box are the client board.
//
// A failed read renders the degraded notice, never "no sets qualify". RPC cannot see a lock (they are not on chain),
// and the page says so. No FMV confidence, no buy call.

import Link from "next/link"
import DegradedDataNotice from "@/components/insights/DegradedDataNotice"
import PinnacleSetLocksBoard from "@/components/pinnacle/PinnacleSetLocksBoard"
import { boardStatus, summarizeDegraded } from "@/lib/insights/board-status"
import { fetchBoardForPage } from "@/lib/insights/board-page-fetch"
import { fetchSetLocks, type SetLocksPayload } from "@/lib/pinnacle/set-locks"

// An event's state flips at its open and close, so the page is never more than five minutes behind one.
export const revalidate = 300

const READ_BUDGET_MS = 25_000
const mono: React.CSSProperties = { fontFamily: "var(--font-mono)", fontSize: 12, color: "var(--rpc-text-secondary)", lineHeight: 1.6 }

export default async function PinnacleSetLocksPage() {
  const empty: SetLocksPayload = { listings_seen_at: null, locked_seen_at: null, wallet: null, wallet_indexed: null, events: [] }
  const res = await fetchBoardForPage("Pinnacle set locks", empty, (db) => fetchSetLocks(db), READ_BUDGET_MS)

  return (
    <div style={{ maxWidth: 1080, margin: "0 auto", padding: "28px 18px 64px", display: "flex", flexDirection: "column", gap: 18 }}>
      <header style={{ display: "flex", flexDirection: "column", gap: 10 }}>
        <span style={{ fontFamily: "var(--font-mono)", fontSize: 11, letterSpacing: "0.22em", textTransform: "uppercase", color: "var(--rpc-red-text)" }}>
          RPC Insights · Public
        </span>
        <h1 style={{ margin: 0, fontFamily: "var(--font-display)", fontWeight: 900, fontSize: 38, letterSpacing: "0.02em", color: "var(--rpc-text-primary)", textTransform: "uppercase", lineHeight: 1.05 }}>
          Disney Pinnacle Set Locks
        </h1>
        <p style={{ margin: 0, fontFamily: "var(--font-mono)", fontSize: 13, color: "var(--rpc-text-secondary)", lineHeight: 1.55, maxWidth: 760 }}>
          Every set you can lock right now, what the lock earns, and what the set costs at today&rsquo;s lowest
          listings. Add your wallet to see which ones you already hold.
        </p>
      </header>

      <DegradedDataNotice summary={summarizeDegraded([boardStatus("Pinnacle set locks", res.ok)])} />

      <section style={{ background: "var(--rpc-surface)", border: "1px solid var(--rpc-border-subtle)", borderRadius: 8, padding: "12px 14px" }}>
        <h2 style={{ margin: "0 0 6px", fontFamily: "var(--font-display)", fontWeight: 800, fontSize: 18, textTransform: "uppercase", color: "var(--rpc-text-primary)" }}>
          Before you lock
        </h2>
        <ul style={{ ...mono, margin: 0, paddingLeft: 18, listStyle: "disc", display: "grid", gap: 6 }}>
          <li>A locked pin stays locked for one year. You can&rsquo;t sell, list, trade or unlock it, even if the draw gives you nothing.</li>
          <li>A lock earns a draw entry, not a pack. You also have to submit a request in the Disney Pinnacle app before requests close, and you pay for any pack you&rsquo;re given.</li>
          <li>The set must be complete in one finish. Sets that mix finishes don&rsquo;t count, and neither do pins you locked before the event opened.</li>
          <li>RPC can&rsquo;t see which of your pins are locked: that isn&rsquo;t recorded on the blockchain. A set shown as held may include pins you already locked.</li>
        </ul>
      </section>

      {res.ok ? <PinnacleSetLocksBoard initial={res.data} /> : null}

      <footer style={{ fontFamily: "var(--font-mono)", fontSize: 10, color: "var(--rpc-text-muted)", lineHeight: 1.7 }}>
        <p style={{ margin: 0 }}>
          Method: qualifying sets, rewards and times are from Disney Pinnacle&rsquo;s official rules, linked on each event.
          <strong> Cost now</strong> is one of every design at its lowest listing in RPC&rsquo;s last complete marketplace
          sweep, which runs about five times a day, so listings may have changed since. A set with a design nobody is
          listing shows how many are listed instead of a price. Marketplace fees are not included.
          <strong> Sets locked</strong> comes from Disney Pinnacle&rsquo;s own count of locked copies per pin, read once a
          day. It is the most whole sets that could be locked, and it includes locks made for earlier events.
        </p>
        <div style={{ marginTop: 12, display: "flex", gap: 16, flexWrap: "wrap" }}>
          <Link href="/insights" style={{ color: "var(--rpc-text-secondary)", textDecoration: "none" }}>← All insights</Link>
          <Link href="/insights/drops" style={{ color: "var(--rpc-text-secondary)", textDecoration: "none" }}>Drops this week</Link>
          <Link href="/insights/pinnacle-pack-reality" style={{ color: "var(--rpc-text-secondary)", textDecoration: "none" }}>Pinnacle Pack Reality</Link>
        </div>
      </footer>
    </div>
  )
}
