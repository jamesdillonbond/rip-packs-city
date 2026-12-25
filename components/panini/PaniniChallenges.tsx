"use client"

// components/panini/PaniniChallenges.tsx
//
// /panini-blockchain/challenges (2026-12-24): every live Panini challenge with what finishing it costs at today's
// lowest asks, and with a username, what that collector still needs. The list is in the server HTML; the username
// check is the one client read.
//
// HONESTY (rules in lib/panini/challenges.ts): four states, not two. The read failed · RPC has never read Panini's
// challenges · the last read is old, so "none live" is not claimed · none live. A challenge with a card nobody is
// selling says so beside its cost, and one whose card list was not read whole shows no cost.

import { useEffect, useState } from "react"
import { fmtCount, fmtUsd } from "@/components/entity/_shared"
import { PaniniCardTile } from "@/components/panini/PaniniTiles"
import { savePaniniUsername, useSavedPaniniUsername } from "@/components/panini/saved-username"
import TrackedOutboundLink from "@/components/TrackedOutboundLink"
import Shelf from "@/components/ui/Shelf"
import { fetchJson } from "@/lib/analytics/fetch-json"
import { fmtEndsPt } from "@/lib/challenges/board"
import { challengeCost, challengeNames, toChallengesRead, type PaniniChallenge, type PaniniChallengesRead } from "@/lib/panini/challenges"
import { normalizePaniniUsernameClient } from "@/lib/panini/username-storage"

const muted = { fontFamily: "var(--font-mono)", fontSize: 12, lineHeight: 1.6, color: "var(--rpc-text-secondary)" } as const
const box = { ...muted, padding: 16, border: "1px solid var(--rpc-border)", borderRadius: 10 } as const

export default function PaniniChallenges({ collection, initial, stale }: { collection: string; initial: PaniniChallengesRead | null; stale: boolean }) {
  const username = useSavedPaniniUsername()
  const [draft, setDraft] = useState("")
  const [inputError, setInputError] = useState<string | null>(null)
  const [nonce, setNonce] = useState(0)
  const [answer, setAnswer] = useState<{ key: string; read: PaniniChallengesRead | null } | null>(null)

  const key = username ? `${username}|${nonce}` : ""
  useEffect(() => {
    if (!key) return
    let live = true
    void fetchJson<unknown>(`/api/panini-challenges?username=${encodeURIComponent(key.split("|")[0])}`).then((r) => {
      if (live) setAnswer({ key, read: r.ok ? toChallengesRead(r.json) : null })
    })
    return () => { live = false }
  }, [key])

  const mine = key && answer?.key === key ? answer.read : null
  const checking = !!key && answer?.key !== key
  const checkFailed = !!key && answer?.key === key && answer.read === null
  const read = mine ?? initial

  const submit = () => {
    const u = normalizePaniniUsernameClient(draft)
    if (!u) return setInputError("That doesn't look like a Panini username (2–16 letters, numbers, . _ -).")
    setInputError(null)
    savePaniniUsername(u)
  }

  return (
    <div data-testid="panini-challenges" style={{ padding: "8px 0 40px" }}>
      <header style={{ marginBottom: 16 }}>
        <h1 style={{ fontFamily: "var(--font-display)", fontWeight: 900, fontSize: 26, letterSpacing: "0.04em", textTransform: "uppercase", color: "var(--rpc-text-primary)", margin: 0 }}>
          Panini Challenges
        </h1>
        <p style={{ ...muted, fontSize: 13, margin: "8px 0 0", maxWidth: 760 }}>
          Hold one of each card when the timer ends and Panini sends you the reward card. Each cost is the lowest ask
          RPC has confirmed in the last 7 days on every card you still need.
        </p>
      </header>

      {!read ? (
        <div role="alert" style={box}>Couldn&rsquo;t load Panini&rsquo;s challenges right now. Try again shortly.</div>
      ) : read.read_at === null ? (
        <div data-testid="panini-challenges-unread" style={box}>RPC hasn&rsquo;t read Panini&rsquo;s challenges yet. The first read is on its way.</div>
      ) : (
        <>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center", marginBottom: 8 }}>
            {username ? (
              <>
                <span style={muted}>Checking Panini username <b style={{ color: "var(--rpc-text-primary)" }}>{username}</b></span>
                <button type="button" className="rpc-pill" onClick={() => { setDraft(""); savePaniniUsername(null) }}>Clear</button>
              </>
            ) : (
              <form onSubmit={(e) => { e.preventDefault(); submit() }} style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center" }}>
                <label htmlFor="pch-username" style={muted}>See what you still need:</label>
                <input
                  id="pch-username" value={draft} onChange={(e) => setDraft(e.target.value)} placeholder="Panini username" autoComplete="off" spellCheck={false}
                  style={{ flex: "1 1 160px", minWidth: 0, maxWidth: 220, minHeight: 40, padding: "6px 10px", background: "var(--rpc-surface)", color: "var(--rpc-text-primary)", border: "1px solid var(--rpc-border)", borderRadius: 6, fontFamily: "var(--font-mono)", fontSize: 16 }}
                />
                <button type="submit" className="rpc-pill">Check</button>
              </form>
            )}
          </div>
          {inputError ? <div role="alert" style={{ ...muted, color: "var(--rpc-red-text)", marginBottom: 8 }}>{inputError}</div> : null}
          <div role="status" data-testid="panini-challenges-status" style={{ ...muted, marginBottom: 12 }}>
            {checking ? "Checking your cards…" : null}
            {checkFailed ? <>Your cards couldn&rsquo;t be checked, so these are full costs. <button type="button" className="rpc-pill" onClick={() => setNonce((n) => n + 1)}>Try again</button></> : null}
            {mine && mine.username_seen === false ? "RPC has never seen that username on Panini’s marketplace, so it can’t tell which cards you hold. These are full costs." : null}
            {mine && mine.username_seen && mine.source === "seen" ? "Counts only cards RPC has seen under your name, so you may hold more." : null}
          </div>

          {stale ? (
            <div role="status" data-testid="panini-challenges-stale" style={{ ...box, marginBottom: 14 }}>
              RPC last read Panini&rsquo;s challenges {fmtEndsPt(read.read_at)}. Newer ones may be missing here.
            </div>
          ) : null}
          {read.challenges.length === 0 ? (
            !stale ? <div data-testid="panini-challenges-none" style={box}>Panini has no challenge running right now.</div> : null
          ) : (
            <div style={{ display: "grid", gap: 12 }}>
              {groupSteps(read.challenges).map((g) => <ChallengeGroup key={g[0].id} collection={collection} steps={g} />)}
            </div>
          )}
          <p style={{ ...muted, fontSize: 11, marginTop: 16 }}>
            Read from Panini {fmtEndsPt(read.read_at)}. End times come from Panini&rsquo;s countdown.{" "}
            <TrackedOutboundLink href="https://nft.paniniamerica.net/game-on/challenges.html" payload={{ surface: "challenges", collection: "panini_blockchain", destination: "panini_challenges" }} style={{ color: "var(--rpc-text-primary)" }}>See them on Panini</TrackedOutboundLink>
          </p>
        </>
      )}
    </div>
  )
}

/**
 * Steps of one series sit together, first step first: same product, same number of steps, same end. Panini does not
 * always repeat the subject on its own ("Ronnie Wood #8 Vertical Disco", "… Red Mojo"), so the subject only splits a
 * product that runs two series at once, which shows as the same step number twice.
 */
export function groupSteps(list: PaniniChallenge[]): PaniniChallenge[][] {
  const by = (cs: PaniniChallenge[], key: (c: PaniniChallenge) => string) => {
    const m = new Map<string, PaniniChallenge[]>()
    for (const c of cs) m.set(key(c), [...(m.get(key(c)) ?? []), c])
    return [...m.values()]
  }
  const parts = (c: PaniniChallenge) => c.title.split(" - ")
  return by(list, (c) => (c.steps ? [parts(c)[0], c.steps, c.ends_at].join("|") : `one|${c.id}`))
    .flatMap((g) => (new Set(g.map((c) => c.step)).size === g.length ? [g] : by(g, (c) => parts(c)[parts(c).length - 1])))
    .map((g) => g.sort((a, b) => (a.step ?? 0) - (b.step ?? 0)))
}

function ChallengeGroup({ collection, steps }: { collection: string; steps: PaniniChallenge[] }) {
  const { product } = challengeNames(steps[0].title)
  return (
    <section className="rpc-card" data-testid={`panini-challenge-group-${steps[0].id}`} style={{ padding: 14, minWidth: 0 }}>
      <div style={{ ...muted, fontSize: 11 }}>
        {[product, `ends ${fmtEndsPt(steps[0].ends_at)}`, steps.length > 1 ? `${steps.length} rewards` : null].filter(Boolean).join(" · ")}
      </div>
      {steps.map((c, i) => <ChallengeStep key={c.id} collection={collection} challenge={c} first={i === 0} />)}
    </section>
  )
}

function ChallengeStep({ collection, challenge: c, first }: { collection: string; challenge: PaniniChallenge; first: boolean }) {
  const { reward } = challengeNames(c.title)
  const k = challengeCost(c)
  return (
    <div data-testid={`panini-challenge-${c.id}`} style={{ marginTop: first ? 6 : 14, paddingTop: first ? 0 : 14, borderTop: first ? "none" : "1px solid var(--rpc-border)" }}>
      {c.step && c.steps ? <div style={{ ...muted, fontSize: 11 }}>Challenge {c.step} of {c.steps}</div> : null}
      <h2 style={{ fontFamily: "var(--font-display)", fontWeight: 800, fontSize: 18, letterSpacing: "0.02em", color: "var(--rpc-text-primary)", margin: 0 }}>{reward}</h2>
      <div style={{ ...muted, marginTop: 4 }}>
        {!k.known ? (
          <>{fmtCount(c.cards_required)} cards. RPC couldn&rsquo;t read which ones, so there is no cost to show.</>
        ) : k.complete ? (
          <b style={{ color: "var(--rpc-text-primary)" }}>You have all {fmtCount(c.cards_required)} cards.</b>
        ) : (
          <>
            {k.have !== null ? `You have ${fmtCount(k.have)} of ${fmtCount(c.cards_required)}. ` : `${fmtCount(c.cards_required)} cards. `}
            {k.need > k.notForSale ? <><b style={{ color: "var(--rpc-text-primary)" }}>{fmtUsd(k.cost)}</b> for the {fmtCount(k.need - k.notForSale)} on sale. </> : null}
            {k.notForSale > 0 ? `${fmtCount(k.notForSale)} not for sale right now.` : null}
          </>
        )}
      </div>
      {k.known ? (
        <details style={{ marginTop: 8 }}>
          <summary style={{ ...muted, cursor: "pointer", minHeight: 32, display: "list-item" }}>See the {fmtCount(c.cards_required)} cards</summary>
          <Shelf label={`Cards for ${reward}`} testId={`panini-challenge-cards-${c.id}`}>
            {/* Cards still needed come first once a username is checked (stable sort: Panini's order otherwise). */}
            {[...c.cards].sort((a, b) => Number((a.owned ?? 0) > 0) - Number((b.owned ?? 0) > 0)).map((x) => <PaniniCardTile key={x.external_id} collection={collection} card={x} flag={x.owned !== null && x.owned > 0 ? "You have it" : null} />)}
          </Shelf>
        </details>
      ) : null}
      <div style={{ marginTop: 6 }}>
        <TrackedOutboundLink href={`https://nft.paniniamerica.net/challenge-details/${c.id}`} payload={{ surface: "challenges", collection: "panini_blockchain", destination: "panini_challenges" }} style={{ ...muted, fontSize: 11 }}>Open on Panini (sign-in needed)</TrackedOutboundLink>
      </div>
    </div>
  )
}
