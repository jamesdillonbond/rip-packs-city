// app/(collections)/[collection]/challenges/page.tsx
//
// "Challenges" — the Top Shot challenges running now: what each asks for, what finishing costs at today's lowest asks,
// what the next finisher earns, and (with a wallet) what that wallet still needs. Server component: the cards are in the
// HTML; components/challenges/ChallengesBoard adds the wallet check and the per-challenge list of Moments
// (/api/topshot/challenges, /api/topshot/challenge-plan). Ordered by reward value less cost where RPC can value the
// reward, then by closing time.

import Link from "next/link"
import { getCollection } from "@/lib/collections"
import { fetchActiveChallenges, fetchChallengeFeed } from "@/lib/challenges/hub-fetchers"
import { accentText } from "@/lib/accent-text"
import ChallengesBoard from "@/components/challenges/ChallengesBoard"
import PaniniChallenges from "@/components/panini/PaniniChallenges"
import PaniniCrafting from "@/components/panini/PaniniCrafting"
import PaniniGameOn from "@/components/panini/PaniniGameOn"
import { challengesAreStale } from "@/lib/panini/challenges"
import { fetchPaniniChallenges } from "@/lib/panini/challenges-read"
import { fetchPaniniCrafting } from "@/lib/panini/crafting-read"

export const revalidate = 300


export default async function ChallengesPage(props: { params: Promise<{ collection: string }> }) {
  const { collection: collectionId } = await props.params
  const collection = getCollection(collectionId)
  const accent = collection?.accent ?? "var(--rpc-red)"

  // Panini (2026-12-24): its own challenges, read by the residential runner (get_panini_challenges).
  if (collectionId === "panini-blockchain") {
    const [read, craft] = await Promise.all([fetchPaniniChallenges(), fetchPaniniCrafting()])
    const now = new Date().getTime()
    const old = (at: string | null | undefined) => !!at && challengesAreStale(at, now)
    return (
      <PaniniGameOn
        challenges={<PaniniChallenges collection={collectionId} initial={read} stale={old(read?.read_at)} />}
        crafting={<PaniniCrafting collection={collectionId} initial={craft} stale={old(craft?.read_at)} />}
      />
    )
  }

  if (collectionId !== "nba-top-shot") {
    return (
      <div style={{ padding: "48px 8px", color: "var(--rpc-text-secondary)", fontFamily: "var(--font-mono)", fontSize: 14 }}>
        Challenges is a Top Shot feature. <Link href="/nba-top-shot/challenges" style={{ color: accentText(accent) }}>View Top Shot Challenges →</Link>
      </div>
    )
  }

  // ⚠ The read lives in lib/ so it is BOUNDED and TESTABLE — see that module's
  // header. The `errored` distinction below is unchanged; what changed is that a
  // read which merely HANGS can now reach it.
  const { challenges, ok } = await fetchActiveChallenges()
  const errored = !ok
  // ⚠ Only read the feed's health when we are actually about to claim there are
  // none. A page that HAS challenges makes no promise about future ones, so the
  // probe would be a read taken for a caption nobody sees.
  const feed = !errored && challenges.length === 0 ? await fetchChallengeFeed() : null

  return (
    <div style={{ padding: "8px 0 40px" }}>
      <header style={{ marginBottom: 20 }}>
        <h1 style={{ fontFamily: "var(--font-display)", fontWeight: 900, fontSize: 26, letterSpacing: "0.04em", textTransform: "uppercase", color: "var(--rpc-text-primary)", margin: 0 }}>
          Challenges
        </h1>
        <p style={{ fontFamily: "var(--font-mono)", fontSize: 13, color: "var(--rpc-text-secondary)", lineHeight: 1.6, margin: "8px 0 0", maxWidth: 760 }}>
          The Top Shot challenges running now: the Moments each one asks for, what finishing costs at today&rsquo;s lowest
          asks, and what the next finisher earns. Enter a username or wallet to see what it still needs.
        </p>
      </header>

      {errored && (
        <div style={{ color: accentText("#fecaca"), fontFamily: "var(--font-mono)", fontSize: 13, padding: 16 }}>
          Couldn&rsquo;t load challenges right now. Try again shortly.
        </div>
      )}

      {/*
        THREE empty states, not one. The read succeeding and returning nothing
        does NOT license the promise that a new challenge will appear here —
        that depends on the INGEST, which is a different question and has been
        answering HTTP 530 since 2026-08-29. See `fetchChallengeFeed`.
          • current  — the feed is working, so the promise is keepable.
          • stale    — the feed is down; say so instead of promising.
          • unknown  — we could not check; state the fact, make no promise.
      */}
      {!errored && challenges.length === 0 && (
        <div style={{ color: "var(--rpc-text-muted)", fontFamily: "var(--font-mono)", fontSize: 13, padding: 16, border: "1px solid var(--rpc-border)", borderRadius: 10 }}>
          {feed?.state === "current" ? (
            <>No active challenges are being tracked right now. When Top Shot runs a Set-Locking or Crafting Challenge, it&rsquo;ll show up here with its cost-to-complete and whether finishing is +EV.</>
          ) : feed?.state === "stale" ? (
            <>
              No active challenges are being tracked right now — but our challenge feed is behind
              {feed.lastOkDay ? <> (last updated {feed.lastOkDay})</> : null}, so a challenge Top Shot
              has started since then would <strong style={{ color: "var(--rpc-text-primary)" }}>not</strong> be
              listed here yet. We&rsquo;re working on the connection. Check Top Shot directly if you&rsquo;re mid-challenge.
            </>
          ) : (
            <>No active challenges are being tracked right now.</>
          )}
        </div>
      )}

      {challenges.length > 0 && <ChallengesBoard challenges={challenges} />}

      <p style={{ fontFamily: "var(--font-mono)", fontSize: 11, color: "var(--rpc-text-muted)", margin: "14px 2px 0", lineHeight: 1.6, maxWidth: 760 }}>
        A cost adds up the cheapest eligible Moment for every step (an RPC estimate where none is listed). It shows a dash
        when any step has no price, never a part of the total. Buying one Moment can raise the next lowest ask, so the real
        cost may be higher. Bidding instead? See <Link href="/insights/trade-in-auctions" style={{ color: accentText(accent) }}>trade-in auction values</Link>. Data from NBA Top Shot.
      </p>
    </div>
  )
}
