"use client"

// components/panini/PaniniCrafting.tsx
//
// The Crafting half of /panini-blockchain/challenges (2026-12-24): what burning a Common returns, which cards can still
// burn, and with a username, which of that collector's cards return more burned than sold. Rules: lib/panini/crafting.ts.
//
// HONESTY: read failed · never read · old · none running are four messages. The value is a pack's last sale divided by
// the cards it takes, said as such; with no measured rate or no priced pack there is no value and no verdict. Burning
// cannot be undone, and the page says so before it says what it pays.
//
// ⚠ THE PAGE IS CACHED FOR FIVE MINUTES WITH WHATEVER ITS SERVER READ RETURNED (2026-12-25). A cold crafting read ran
// past its 8 s bound at 10:27 PM PT on 12-24, and until the page was rebuilt every visitor was told "couldn't load"
// while the read itself had recovered. So with no server read the browser asks once itself, username or not, says it
// is loading while it does, and offers "Try again" if that fails too. A browser read carries its own age: the
// `stale` prop describes the server's read only.

import { useEffect, useState } from "react"
import { fmtCount, fmtUsd } from "@/components/entity/_shared"
import { PaniniCardTile } from "@/components/panini/PaniniTiles"
import PaniniUsernameCheck from "@/components/panini/PaniniUsernameCheck"
import { useSavedPaniniUsername } from "@/components/panini/saved-username"
import TrackedOutboundLink from "@/components/TrackedOutboundLink"
import Shelf from "@/components/ui/Shelf"
import { fetchJson } from "@/lib/analytics/fetch-json"
import { fmtEndsPt } from "@/lib/challenges/board"
import { challengesAreStale } from "@/lib/panini/challenges"
import { burnBeatsSelling, burnValue, toCraftingRead, type BurnValue, type PaniniCraftCard, type PaniniCraftEvent, type PaniniCraftingRead } from "@/lib/panini/crafting"

const muted = { fontFamily: "var(--font-mono)", fontSize: 12, lineHeight: 1.6, color: "var(--rpc-text-secondary)" } as const
const box = { ...muted, padding: 16, border: "1px solid var(--rpc-border)", borderRadius: 10 } as const
const strong = { color: "var(--rpc-text-primary)" } as const
const h2 = { fontFamily: "var(--font-display)", fontWeight: 800, fontSize: 18, letterSpacing: "0.02em", color: "var(--rpc-text-primary)", margin: "0 0 6px" } as const
const short = (name: string) => name.replace(/\bPanini (NFT|Blockchain) ?/i, "").replace(/ Packs$/i, "").trim()

export default function PaniniCrafting({ collection, initial, stale }: { collection: string; initial: PaniniCraftingRead | null; stale: boolean }) {
  const username = useSavedPaniniUsername()
  const [nonce, setNonce] = useState(0)
  const [answer, setAnswer] = useState<{ key: string; read: PaniniCraftingRead | null; stale: boolean } | null>(null)
  // A username always asks. With none, the browser asks only when the server handed it no read.
  const key = username ? `${username}|${nonce}` : initial === null ? `|${nonce}` : ""
  useEffect(() => {
    if (!key) return
    let live = true
    const name = key.split("|")[0]
    void fetchJson<unknown>(name ? `/api/panini-crafting?username=${encodeURIComponent(name)}` : "/api/panini-crafting").then((r) => {
      const got = r.ok ? toCraftingRead(r.json) : null
      // hydration-safe: post-mount only — this runs in the answer to a fetch an effect started, never during a render
      if (live) setAnswer({ key, read: got, stale: !!got?.read_at && challengesAreStale(got.read_at, Date.now()) })
    })
    return () => { live = false }
  }, [key])
  const answered = key && answer?.key === key ? answer : null
  const fetched = answered?.read ?? null
  const checked = username ? fetched : null
  const checking = !!key && !answered
  const checkFailed = !!username && !!answered && answered.read === null
  const read = fetched ?? initial
  const isStale = fetched && answered ? answered.stale : stale
  const value = read ? burnValue(read) : null

  return (
    <div data-testid="panini-crafting" style={{ padding: "8px 0 40px" }}>
      <header style={{ marginBottom: 16 }}>
        <h1 style={{ fontFamily: "var(--font-display)", fontWeight: 900, fontSize: 26, letterSpacing: "0.04em", textTransform: "uppercase", color: "var(--rpc-text-primary)", margin: 0 }}>
          Panini Crafting
        </h1>
        <p style={{ ...muted, fontSize: 13, margin: "8px 0 0", maxWidth: 760 }}>
          Burn a Common card on Panini and it pays Block Points, which buy packs. A burned card is gone for good. Panini
          stops at half of each card&rsquo;s print run, so many can no longer be burned.
        </p>
      </header>
      {!read ? (
        checking ? (
          <div role="status" data-testid="panini-crafting-loading" style={box}>Loading Panini&rsquo;s crafting events…</div>
        ) : (
          <div role="alert" data-testid="panini-crafting-failed" style={box}>Couldn&rsquo;t load Panini&rsquo;s crafting events right now. <button type="button" className="rpc-pill" onClick={() => setNonce((n) => n + 1)}>Try again</button></div>
        )
      ) : read.read_at === null ? (
        <div data-testid="panini-crafting-unread" style={box}>RPC hasn&rsquo;t read Panini&rsquo;s crafting events yet. The first read is on its way.</div>
      ) : (
        <>
          <Worth read={read} value={value} />
          <PaniniUsernameCheck username={username} label="See which of your cards can burn:" id="pcr-username" />
          <div role="status" data-testid="panini-crafting-status" style={{ ...muted, marginBottom: 12 }}>
            {checking ? "Checking your cards…" : null}
            {checkFailed ? <>Your cards couldn&rsquo;t be checked. <button type="button" className="rpc-pill" onClick={() => setNonce((n) => n + 1)}>Try again</button></> : null}
            {checked && checked.username_seen === false ? "RPC has never seen that username on Panini’s marketplace, so it can’t tell which cards you hold." : null}
            {checked && checked.username_seen && checked.source === "seen" ? "Counts only cards RPC has seen under your name, so you may hold more." : null}
          </div>
          {checked?.mine && checked.username_seen ? <Mine collection={collection} mine={checked.mine} value={value} /> : null}
          {isStale ? <div role="status" data-testid="panini-crafting-stale" style={{ ...box, marginBottom: 14 }}>RPC last read Panini&rsquo;s crafting page {fmtEndsPt(read.read_at)}. Events may have changed since.</div> : null}
          {read.events.length === 0 ? (
            !isStale ? <div data-testid="panini-crafting-none" style={box}>Panini has no crafting event running right now.</div> : null
          ) : (
            <section>
              <h2 style={h2}>Cards that can still burn</h2>
              <div style={{ display: "grid", gap: 8 }}>{read.events.map((e) => <EventRow key={e.cid} collection={collection} event={e} value={value} />)}</div>
            </section>
          )}
          <p style={{ ...muted, fontSize: 11, marginTop: 16 }}>
            Read from Panini {fmtEndsPt(read.read_at)}. Whether a card has room left comes from RPC&rsquo;s last look at it, so check on Panini before you plan around one.{" "}
            <TrackedOutboundLink href="https://nft.paniniamerica.net/game-on/burn.html" payload={{ surface: "crafting", collection: "panini_blockchain", destination: "panini_crafting" }} style={strong}>See crafting on Panini</TrackedOutboundLink>
          </p>
        </>
      )}
    </div>
  )
}

function Worth({ read, value }: { read: PaniniCraftingRead; value: BurnValue | null }) {
  const asks = read.events.map((e) => e.low_ask_usd).filter((n): n is number => n !== null && n > 0)
  const cheapest = asks.length ? Math.min(...asks) : null
  return (
    <section className="rpc-card" data-testid="panini-crafting-worth" style={{ padding: 14, marginBottom: 14, minWidth: 0 }}>
      {value ? (
        <>
          <h2 style={h2}>A burned card returns about {fmtUsd(value.perCard)}</h2>
          <div style={muted}>
            Each card pays {fmtCount(value.pointsPerCard)} points. {fmtCount(value.cardsPerPack)} cards buy a {short(value.pack.name)} pack, which last sold for {fmtUsd(value.pack.last_sale_usd)}, before any selling fee.
          </div>
          <div style={{ ...muted, marginTop: 6 }}>
            <b style={strong}>If you already hold it:</b> burning beats selling when the card&rsquo;s FMV is under {fmtUsd(value.perCard)}.
            {cheapest !== null ? (
              <><br /><b style={strong}>If you&rsquo;d buy it to burn:</b> the cheapest one that can still burn asks {fmtUsd(cheapest)}, {cheapest >= value.perCard ? "so you would pay more than you get back." : "less than it returns."}</>
            ) : null}
          </div>
        </>
      ) : (
        <div style={muted}>RPC can&rsquo;t say what a burned card is worth right now: it needs the points a card pays and a points pack with a recent sale.</div>
      )}
      {read.packs.length ? (
        <details style={{ marginTop: 8 }}>
          <summary style={{ ...muted, cursor: "pointer", minHeight: 32, display: "list-item" }}>{fmtCount(read.packs.length)} packs you can buy with points</summary>
          <ul style={{ ...muted, margin: 0, paddingLeft: 18 }}>
            {read.packs.map((p) => (
              <li key={p.pack_id} style={{ marginBottom: 4 }}>
                <b style={strong}>{short(p.name)}</b>: {fmtCount(p.price_points)} points
                {p.last_sale_usd ? `, last sold ${fmtUsd(p.last_sale_usd)}` : ", no recent sale"}
                {p.low_ask_usd ? `, listed from ${fmtUsd(p.low_ask_usd)}` : ""}
                {p.remaining !== null ? `, ${fmtCount(p.remaining)} left` : ""}
              </li>
            ))}
          </ul>
        </details>
      ) : null}
    </section>
  )
}

const flagFor = (c: PaniniCraftCard, value: BurnValue | null): string | null =>
  burnBeatsSelling(c, value) ? `FMV ${fmtUsd(c.fmv_usd)} · burn pays more` : null

function Mine({ collection, mine, value }: { collection: string; mine: { copies: number; cards: PaniniCraftCard[] }; value: BurnValue | null }) {
  const better = mine.cards.filter((c) => burnBeatsSelling(c, value))
  return (
    <section className="rpc-card" data-testid="panini-crafting-mine" style={{ padding: 14, marginBottom: 14, minWidth: 0 }}>
      <h2 style={h2}>{mine.copies === 0 ? "None of your cards can burn right now" : `${fmtCount(mine.copies)} of your cards can still burn`}</h2>
      {mine.copies > 0 ? (
        <>
          <div style={muted}>
            {value ? `That is ${fmtCount(mine.copies * value.pointsPerCard)} points. ${better.length ? `${fmtCount(better.length)} of the cards below ${better.length === 1 ? "returns" : "return"} more burned than sold.` : "All of them sell for more than burning returns."}` : null}
          </div>
          <Shelf label="Your cards that can still burn" testId="panini-crafting-mine-cards">
            {mine.cards.map((c) => <PaniniCardTile key={c.external_id} collection={collection} card={c} flag={flagFor(c, value)} />)}
          </Shelf>
        </>
      ) : null}
    </section>
  )
}

function EventRow({ collection, event: e, value }: { collection: string; event: PaniniCraftEvent; value: BurnValue | null }) {
  const line = [`${fmtCount(e.remaining)} burns left`, e.low_ask_usd ? `cheapest ${fmtUsd(e.low_ask_usd)}` : null, `ends ${fmtEndsPt(e.ends_at)}`].filter(Boolean).join(" · ")
  return (
    <details className="rpc-card" data-testid={`panini-craft-event-${e.cid}`} style={{ padding: 12, minWidth: 0 }}>
      <summary style={{ cursor: "pointer", minHeight: 40 }}>
        <span style={{ fontFamily: "var(--font-display)", fontWeight: 800, fontSize: 16, color: "var(--rpc-text-primary)" }}>{short(e.name)}</span>
        <span style={{ ...muted, display: "block", fontSize: 11 }}>{line}</span>
      </summary>
      {e.cards.length ? (
        <>
          <div style={{ ...muted, margin: "6px 0" }}>
            {e.cards_known > e.cards.length ? `${fmtCount(e.cards_known)} cards have room; the ${fmtCount(e.cards.length)} with the lowest FMV:` : `${fmtCount(e.cards_known)} ${e.cards_known === 1 ? "card has" : "cards have"} room:`}
          </div>
          <Shelf label={`${short(e.name)} cards that can still burn`} testId={`panini-craft-cards-${e.cid}`}>
            {e.cards.map((c) => <PaniniCardTile key={c.external_id} collection={collection} card={c} flag={flagFor(c, value)} />)}
          </Shelf>
        </>
      ) : (
        <div style={{ ...muted, marginTop: 6 }}>RPC doesn&rsquo;t have this product&rsquo;s card list, so it can&rsquo;t say which cards have room.</div>
      )}
    </details>
  )
}
