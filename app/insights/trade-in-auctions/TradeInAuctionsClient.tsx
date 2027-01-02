"use client"

// app/insights/trade-in-auctions/TradeInAuctionsClient.tsx
//
// Client interactivity for /insights/trade-in-auctions. Renders the server's initialRows (most bid value per $1 of
// ask, bid ≥ $1) immediately for crawlers, then refetches /api/public/insights/trade-in-auctions when the reader types
// a player, switches sort, league or the minimum bid. The second arm reads a wallet's Moments at their bid value.
// `?player=` / `?league=` / `?wallet=` in the page URL pre-run either arm.
//
// FACTS + one labelled estimate: the bid value is RPC's reconstruction of Top Shot's published rule
// (lib/insights/trade-in-bid-board.ts); the ask is Top Shot's lowest listing. No FMV and no confidence.
// A failed read is a banner, never "no editions" or "no Moments".

import WalletReadNote from "@/components/wallet/WalletReadNote"
import { askWalletRead } from "@/lib/wallet-search/ask-wallet-read"
import ShowMoreRows from "@/components/ui/ShowMoreRows"
import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react"
import Link from "next/link"
import {
  DEFAULT_MIN_BID,
  MIN_BID_CHOICES,
  bidEditionHref,
  parseBidLeague,
  type BidLeague,
  type BidRow,
  type BidSort,
  type BidWallet,
} from "@/lib/insights/trade-in-bid-board"
import { fmtUsdCents, type OpenAuctionWallet, type OpenAuctionWalletView } from "@/lib/insights/trade-in-open-auctions"
import { TRADE_IN_MOMENT_RULE } from "@/lib/insights/trade-in-moment-rule"
import { fetchJson } from "@/lib/analytics/fetch-json"
import HideAfter from "@/components/ui/HideAfter"
import { shortSeriesLabel } from "@/lib/series-label"
import { onTablistKeyDown } from "@/lib/a11y/tablist-keys"
import ClampOnPhone from "@/components/ui/ClampOnPhone"

function fmtUsd(n: number | null): string {
  if (n == null) return "—"
  const v = Number(n)
  if (v >= 100) return `$${Math.round(v).toLocaleString("en-US")}`
  return `$${v.toFixed(2)}`
}
function fmtMult(n: number | null): string {
  if (n == null) return "—"
  const v = Number(n)
  return v >= 10 ? `${Math.round(v).toLocaleString("en-US")}×` : `${v.toFixed(2)}×`
}
function fmtPt(iso: string | null): string {
  if (!iso) return "—"
  return new Date(iso).toLocaleString("en-US", { timeZone: "America/Los_Angeles", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) + " PT"
}

const SORTS: { key: BidSort; label: string; blurb: string }[] = [
  { key: "ratio", label: "Most bid per $1", blurb: "Editions whose bid value is the largest multiple of their lowest ask — the cheapest bid power to buy." },
  { key: "edge", label: "Bid above ask", blurb: "Editions whose bid value sits the most dollars above the cheapest copy's price." },
  { key: "bid", label: "Highest bid value", blurb: "Editions that add the most to a bid per Moment." },
]

const LEAGUES: { key: BidLeague; label: string; blurb: string }[] = [
  { key: "all", label: "All", blurb: "" },
  { key: "nba", label: "NBA", blurb: " NBA Moments only." },
  { key: "wnba", label: "WNBA", blurb: " WNBA Moments only \u2014 WNBA Vault Pack trade-in auctions take WNBA Moments." },
]

/** `open` = the wallet against the auctions open on Top Shot now; null when that panel's read did not answer. */
type WalletState = { kind: "idle" } | { kind: "loading" } | { kind: "error" } | { kind: "ok"; w: BidWallet; open: OpenAuctionWalletView | null }

/** A malformed `open_auctions` is that panel's failed read, never an empty one. */
function readOpenAuctionsView(v: unknown): OpenAuctionWalletView | null {
  if (!v || typeof v !== "object") return null
  const o = v as { ok?: unknown; wallet_has_moments?: unknown; auctions?: unknown }
  if (o.ok === false) return { ok: false }
  if (o.ok !== true || typeof o.wallet_has_moments !== "boolean" || !Array.isArray(o.auctions)) return null
  return { ok: true, wallet_has_moments: o.wallet_has_moments, auctions: o.auctions as OpenAuctionWallet[] }
}

export default function TradeInAuctionsClient({
  initialRows,
  initialFailed = false,
  initialFetchedAt,
  openAuctionsSlot = null,
}: {
  /** Server-rendered "Open on Top Shot now" panel (OpenAuctionsPanel); null renders nothing. */
  openAuctionsSlot?: ReactNode
  initialRows: BidRow[]
  /** TRUE when the SERVER read failed, so `initialRows`'s `[]` is an absence of data, not "no editions". */
  initialFailed?: boolean
  /** `null` when the server read FAILED — the stamp then renders "—", never a clock. */
  initialFetchedAt: string | null
}) {
  const [rows, setRows] = useState<BidRow[]>(initialRows)
  const [fetchedAt, setFetchedAt] = useState<string | null>(initialFetchedAt)
  const [sort, setSort] = useState<BidSort>("ratio")
  const [minBid, setMinBid] = useState<number>(DEFAULT_MIN_BID)
  const [league, setLeague] = useState<BidLeague>("all")
  const [player, setPlayer] = useState("")
  const [applied, setApplied] = useState("")
  const [loading, setLoading] = useState(false)
  const [loadFailed, setLoadFailed] = useState(initialFailed)
  const ctrlRef = useRef<AbortController | null>(null)
  const [wallet, setWallet] = useState("")
  const [walletState, setWalletState] = useState<WalletState>({ kind: "idle" })

  function load(nextPlayer: string, nextSort: BidSort, nextMin: number, nextLeague: BidLeague) {
    ctrlRef.current?.abort()
    const ctrl = new AbortController()
    ctrlRef.current = ctrl
    setLoading(true)
    setLoadFailed(false)
    const qs = new URLSearchParams({ sort: nextSort, limit: "200" })
    if (nextMin > 0) qs.set("min_bid", String(nextMin))
    if (nextPlayer) qs.set("player", nextPlayer)
    if (nextLeague !== "all") qs.set("league", nextLeague)
    fetchJson<{ rows?: BidRow[]; meta?: { fetched_at?: string } }>(`/api/public/insights/trade-in-auctions?${qs.toString()}`, { signal: ctrl.signal })
      .then((res) => {
        if (ctrl.signal.aborted) return
        if (!res.ok || !Array.isArray(res.json?.rows)) {
          // Clear rather than keep: stale rows would answer the PREVIOUS view.
          setLoadFailed(true)
          setRows([])
          return
        }
        setRows(res.json.rows as BidRow[])
        if (res.json.meta?.fetched_at) setFetchedAt(res.json.meta.fetched_at)
      })
      .finally(() => {
        if (!ctrl.signal.aborted) setLoading(false)
      })
  }
  useEffect(() => () => ctrlRef.current?.abort(), [])

  function pickSort(k: BidSort) {
    if (k === sort) return
    setSort(k)
    load(applied, k, minBid, league)
  }
  function pickLeague(l: BidLeague) {
    if (l === league) return
    setLeague(l)
    load(applied, sort, minBid, l)
  }
  function pickMin(n: number) {
    if (n === minBid) return
    setMinBid(n)
    load(applied, sort, n, league)
  }
  function search(e: React.FormEvent) {
    e.preventDefault()
    const p = player.trim()
    setApplied(p)
    load(p, sort, minBid, league)
  }
  function clearPlayer() {
    setPlayer("")
    setApplied("")
    load("", sort, minBid, league)
  }

  /** `quiet`: more of the wallet landed. Keep what is shown until the new answer is in, or if it fails. */
  function readWallet(w: string, quiet = false) {
    if (!quiet) {
      setWalletState({ kind: "loading" })
      askWalletRead(w)
    }
    fetchJson<{ wallet?: BidWallet; open_auctions?: unknown }>(`/api/public/insights/trade-in-auctions?wallet=${encodeURIComponent(w)}`).then((res) => {
      const body = res.json?.wallet
      if (!res.ok || !body || typeof body.moments !== "number") return quiet ? undefined : setWalletState({ kind: "error" })
      setWalletState({ kind: "ok", w: body, open: readOpenAuctionsView(res.json?.open_auctions) })
    })
  }
  function submitWallet(e: React.FormEvent) {
    e.preventDefault()
    const w = wallet.trim()
    if (w) readWallet(w)
  }

  useEffect(() => {
    const sp = new URLSearchParams(window.location.search)
    const p = sp.get("player")?.trim() ?? ""
    const w = sp.get("wallet")?.trim() ?? ""
    const l = parseBidLeague(sp.get("league"))
    const t = setTimeout(() => {
      if (l !== "all") setLeague(l)
      if (p) {
        setPlayer(p)
        setApplied(p)
      }
      if (p || l !== "all") load(p, "ratio", DEFAULT_MIN_BID, l)
      if (w) {
        setWallet(w)
        readWallet(w)
      }
    }, 0)
    return () => clearTimeout(t)
    // mount only: the URL is read once, by design
  }, [])

  const sortBlurb = SORTS.find((s) => s.key === sort)?.blurb ?? ""
  const leagueBlurb = LEAGUES.find((x) => x.key === league)?.blurb ?? ""

  return (
    <main style={{ maxWidth: 1080, margin: "0 auto", padding: "32px 16px 80px" }}>
      <header style={{ marginBottom: 20 }}>
        <div className="rpc-label" style={{ color: "var(--rpc-red-text)", letterSpacing: "0.12em", fontSize: 11 }}>
          SURFACE · LIVE
        </div>
        <h1 style={{ fontFamily: "var(--font-display)", fontWeight: 800, fontSize: "clamp(28px, 5vw, 44px)", letterSpacing: "0.5px", textTransform: "uppercase", margin: "6px 0 10px", lineHeight: 1.02 }}>
          Top Shot Trade-In Auction Values
        </h1>
        {/* 2026-12-26 (phone design pass): the intro was 115 words in two paragraphs, 279px on a
            phone. The description is shorter and folds to three lines there; the caution is its
            own line OUTSIDE the fold, so it is never behind a button (RPC_DESIGN_SYSTEM.md §9). */}
        <ClampOnPhone testId="trade-in-auctions-intro">
          <p style={{ color: "var(--rpc-text-secondary)", maxWidth: 760, fontSize: 15, lineHeight: 1.5 }}>
            In a Top Shot trade-in auction your bid is the total bid value of the Moments you commit. Top Shot now sets an
            edition&apos;s bid value as the median of its recent sales, so a Moment can add more to a bid than it costs to buy. This
            ranks each edition&apos;s bid value, rebuilt from RPC&apos;s own sales record, against its lowest ask.
          </p>
        </ClampOnPhone>
        <p data-testid="trade-in-auctions-caution" style={{ color: "var(--rpc-text-secondary)", maxWidth: 760, fontSize: 15, lineHeight: 1.5, margin: "8px 0 0" }}>
          Each auction lists which Moments it accepts. Check it in the Top Shot app before you commit.
        </p>
        <p style={{ color: "var(--rpc-text-muted)", maxWidth: 760, fontSize: 12, lineHeight: 1.5, margin: "8px 0 0" }}>
          Top Shot This packs use a different number: see the{" "}
          <Link href="/insights/trade-in">Top Shot This trade-in finder</Link>.
        </p>
      </header>

      {openAuctionsSlot}

      <form onSubmit={search} style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 10 }}>
        <input value={player} onChange={(e) => setPlayer(e.target.value)} placeholder="Player, e.g. Cooper Flagg" aria-label="Player" className="rpc-mono" style={input} />
        <button type="submit" style={chipBtn(true)}>Find</button>
        {applied ? (
          <button type="button" onClick={clearPlayer} style={chipBtn(false)}>
            Clear
          </button>
        ) : null}
      </form>
      <div role="tablist" onKeyDown={onTablistKeyDown} tabIndex={-1} aria-label="Sort" style={{ display: "flex", flexWrap: "wrap", gap: 8, marginBottom: 8 }}>
        {SORTS.map((s) => (
          <Chip key={s.key} active={sort === s.key} onClick={() => pickSort(s.key)} label={s.label} />
        ))}
      </div>
      <div role="group" aria-label="League" style={{ display: "flex", flexWrap: "wrap", gap: 8, marginBottom: 8, alignItems: "center" }}>
        <span style={{ fontSize: 11, color: "var(--rpc-text-muted)" }}>League</span>
        {LEAGUES.map((x) => (
          <button key={x.key} type="button" aria-pressed={league === x.key} onClick={() => pickLeague(x.key)} className="rpc-mono" style={chipBtn(league === x.key)}>
            {x.label}
          </button>
        ))}
      </div>
      <div role="group" aria-label="Minimum bid value" style={{ display: "flex", flexWrap: "wrap", gap: 8, marginBottom: 8, alignItems: "center" }}>
        <span style={{ fontSize: 11, color: "var(--rpc-text-muted)" }}>Bid value at least</span>
        {MIN_BID_CHOICES.map((n) => (
          <button key={n} type="button" aria-pressed={minBid === n} onClick={() => pickMin(n)} className="rpc-mono" style={chipBtn(minBid === n)}>
            {n === 0 ? "any" : `$${n}`}
          </button>
        ))}
      </div>
      <p style={{ fontSize: 12, color: "var(--rpc-text-muted)", margin: "0 0 16px" }}>
        {sortBlurb}
        {leagueBlurb}
        {applied ? ` Showing ${applied}.` : ""}
      </p>

      <div style={{ overflowX: "auto", opacity: loading ? 0.6 : 1, transition: "opacity 120ms" }}>
        <table style={{ width: "100%", borderCollapse: "collapse", fontFamily: "var(--font-mono)", fontSize: 12 }}>
          <thead>
            <tr style={{ textAlign: "left", color: "var(--rpc-text-muted)", fontSize: 10, textTransform: "uppercase", letterSpacing: "0.06em" }}>
              <th scope="col" style={th}>Player</th>
              <th scope="col" style={th}>Edition</th>
              <th scope="col" style={{ ...th, textAlign: "right" }}>Bid value (est.)</th>
              <th scope="col" style={{ ...th, textAlign: "right" }}>Sales used</th>
              <th scope="col" style={{ ...th, textAlign: "right" }}>Lowest ask</th>
              <th scope="col" style={{ ...th, textAlign: "right" }}>Bid ÷ ask</th>
              <th scope="col" style={{ ...th, textAlign: "right" }}>Bid − ask</th>
            </tr>
          </thead>
          <ShowMoreRows initial={25} mobileOnly>
            {rows.map((r) => (
              <tr key={r.edition_id} style={{ borderTop: "1px solid var(--rpc-border)" }}>
                <td style={td}>
                  <Link href={bidEditionHref(r.external_id)} style={{ color: "var(--rpc-text-primary)", textDecoration: "none", fontWeight: 600 }}>
                    {r.player_name ?? "—"}
                  </Link>
                  <div style={{ fontSize: 10, color: "var(--rpc-text-muted)" }}>{r.team_name ?? ""}</div>
                </td>
                <td style={td}>
                  <div style={{ color: "var(--rpc-text-secondary)" }}>
                    {r.set_name ?? "—"}
                    {r.series != null ? ` · ${shortSeriesLabel(r.series, "nba-top-shot")}` : ""}
                  </div>
                  <div style={{ fontSize: 10, color: r.printing === "Standard" ? "var(--rpc-text-muted)" : "var(--rpc-red-text)", fontWeight: r.printing === "Standard" ? 400 : 700 }}>
                    {r.printing}
                    {r.tier ? ` · ${r.tier.toLowerCase()}` : ""}
                  </div>
                </td>
                <td style={{ ...td, textAlign: "right", color: "var(--rpc-text-primary)", fontWeight: 700 }}>
                  {fmtUsd(r.bid_value)}
                  {r.official_value != null && r.official_value > 0 ? (
                    <HideAfter until={r.official_closes_at}>
                      <div
                        data-testid="official-value"
                        title={r.official_auction ? `Top Shot's own bid value in its trade-in auction "${r.official_auction}"` : "Top Shot's own bid value in a trade-in auction"}
                        style={{ fontSize: 10, fontWeight: 700, color: "var(--rpc-red-text)", whiteSpace: "nowrap" }}
                      >
                        Top Shot: {fmtUsdCents(r.official_value)}
                      </div>
                    </HideAfter>
                  ) : null}
                </td>
                <td style={{ ...td, textAlign: "right", color: "var(--rpc-text-muted)" }}>{r.bid_sales}</td>
                <td style={{ ...td, textAlign: "right", color: "var(--rpc-text-secondary)" }}>{fmtUsd(r.low_ask)}</td>
                <td style={{ ...td, textAlign: "right", color: "var(--rpc-red-text)", fontWeight: 800 }}>{fmtMult(r.bid_to_ask)}</td>
                <td style={{ ...td, textAlign: "right", color: "var(--rpc-text-secondary)" }}>{r.bid_minus_ask == null ? "—" : fmtUsd(r.bid_minus_ask)}</td>
              </tr>
            ))}
          </ShowMoreRows>
        </table>
        {loadFailed ? (
          <div style={{ textAlign: "center", padding: 40, color: "var(--rpc-text-muted)" }}>
            Couldn&apos;t load this view just now &mdash; this says nothing about bid values.
          </div>
        ) : rows.length === 0 ? (
          <div style={{ textAlign: "center", padding: 40, color: "var(--rpc-text-muted)" }}>
            {applied ? `No ${applied} edition with a bid value and a live ask matches this view right now.` : "No edition with a bid value and a live ask matches this view right now."}
          </div>
        ) : null}
      </div>

      <section style={{ marginTop: 32, borderTop: "1px solid var(--rpc-border)", paddingTop: 20 }}>
        <h2 style={{ fontFamily: "var(--font-display)", fontWeight: 800, fontSize: 22, textTransform: "uppercase", margin: "0 0 6px" }}>What are my Moments worth in a trade-in auction?</h2>
        <p style={{ color: "var(--rpc-text-secondary)", fontSize: 14, maxWidth: 760, margin: "0 0 10px", lineHeight: 1.5 }}>
          Paste a Top Shot wallet address. RPC adds up the estimated bid value of every Moment it has indexed for it, by tier, and lists
          the editions that add the most. Moments whose edition has no qualifying sale have no bid value and cannot be committed.{" "}
          <Link href="/insights/trade-in-or-sell" style={{ color: "var(--rpc-text-primary)" }}>Which are worth more traded in than sold? →</Link>
        </p>
        <form onSubmit={submitWallet} style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 12 }}>
          <input value={wallet} onChange={(e) => setWallet(e.target.value)} placeholder="0x…" aria-label="Top Shot wallet address" className="rpc-mono" style={input} />
          <button type="submit" style={chipBtn(true)} disabled={walletState.kind === "loading"}>
            {walletState.kind === "loading" ? "Reading…" : "Value my Moments"}
          </button>
        </form>
        {walletState.kind === "error" ? (
          <p style={{ color: "var(--rpc-text-muted)", fontSize: 13 }}>Couldn&apos;t read that wallet just now &mdash; this says nothing about what it holds. Check the address and try again.</p>
        ) : walletState.kind === "ok" ? (
          walletState.w.moments === 0 ? (
            <p style={{ color: "var(--rpc-text-muted)", fontSize: 13 }}>
              RPC hasn&apos;t indexed any Top Shot Moments for {walletState.w.wallet}. Add it on your <Link href="/dashboard">dashboard</Link> and it will be walked.
            </p>
          ) : (
            <>
              <WalletReadNote wallet={walletState.w.wallet} collections={["nba_top_shot"]} onChange={() => readWallet(walletState.w.wallet, true)} />
              <OpenAuctionWalletBlock open={walletState.open} />
              <WalletResult w={walletState.w} />
            </>
          )
        ) : null}
      </section>

      <p style={{ marginTop: 18, fontSize: 11, color: "var(--rpc-text-muted)", lineHeight: 1.5 }}>
        Bid value (est.) = RPC&apos;s rebuild of Top Shot&apos;s published rule: the median price of the edition&apos;s sales in the last 30 days, or
        its last 10 sales if that is more, ignoring sales over a year old, counting each buyer&apos;s latest purchase once and leaving out
        sell-backs to Top Shot. Every serial in an edition shares it. Top Shot calls the rule a trial and computes its own figure when
        an auction opens, so the number in the app decides. Lowest ask = Top Shot&apos;s lowest listing at the last read: one Moment at
        that price is confirmed, the next may cost more. Bid values refresh every 10 minutes.{" "}
        {fetchedAt ? `Board read ${fmtPt(fetchedAt)}.` : "Board read — (the read did not complete, so there is no data time to show)."}
      </p>
    </main>
  )
}

/**
 * The wallet against the auctions open on Top Shot now, at Top Shot's OWN values. Its own panel: a failed read
 * says so and claims nothing about the wallet; nothing open renders nothing; values not read yet says that.
 */
function OpenAuctionWalletBlock({ open }: { open: OpenAuctionWalletView | null }) {
  if (!open || !open.ok) {
    return (
      <p data-testid="open-auction-wallet-failed" style={{ color: "var(--rpc-text-muted)", fontSize: 13, margin: "0 0 12px" }}>
        Couldn&apos;t read the auction open on Top Shot for this wallet just now &mdash; this says nothing about what it holds. The estimates below are
        unaffected.
      </p>
    )
  }
  if (open.auctions.length === 0) return null
  return (
    <div data-testid="open-auction-wallet" style={{ margin: "0 0 16px", padding: "12px 14px", border: "1px solid var(--rpc-border)", borderRadius: 8 }}>
      <div style={{ fontSize: 11, fontWeight: 800, letterSpacing: "0.08em", textTransform: "uppercase", color: "var(--rpc-red-text)", marginBottom: 6 }}>
        Open on Top Shot now
      </div>
      {open.auctions.map((a) => (
        <div key={a.auction_id} style={{ marginBottom: 6 }}>
          <div style={{ fontWeight: 700, color: "var(--rpc-text-primary)", fontSize: 14 }}>{a.title}</div>
          {a.values_read_at == null ? (
            <p style={{ color: "var(--rpc-text-muted)", fontSize: 13, margin: "4px 0 0" }}>
              Top Shot&apos;s values for this auction have not been read yet, so nothing can be said about this wallet&apos;s eligible Moments.
            </p>
          ) : a.eligible_moments > 0 ? (
            <>
              <p style={{ color: "var(--rpc-text-secondary)", fontSize: 14, margin: "4px 0 6px", lineHeight: 1.5 }}>
                <strong style={{ color: "var(--rpc-text-primary)" }}>{fmtUsdCents(a.total_official_value)}</strong> at Top Shot&apos;s own bid values across{" "}
                {a.eligible_moments.toLocaleString("en-US")} indexed {a.eligible_moments === 1 ? "Moment" : "Moments"} in{" "}
                {a.eligible_editions.toLocaleString("en-US")} eligible {a.eligible_editions === 1 ? "edition" : "editions"}.
                {a.closes_at ? ` Closes ${fmtPt(a.closes_at)}.` : ""}
              </p>
              <details>
                <summary style={{ cursor: "pointer", fontSize: 13, color: "var(--rpc-text-secondary)" }}>
                  {a.top.length === 1 ? "Show the edition that adds the most" : `Show the ${a.top.length} editions that add the most`}
                </summary>
                <div style={{ overflowX: "auto" }}>
                  <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13, marginTop: 6 }}>
                    <thead>
                      <tr>
                        <th scope="col" style={th}>Player</th>
                        <th scope="col" style={th}>Edition</th>
                        <th scope="col" style={{ ...th, textAlign: "right" }}>Moments</th>
                        <th scope="col" style={{ ...th, textAlign: "right" }}>Top Shot value each</th>
                        <th scope="col" style={{ ...th, textAlign: "right" }}>Total</th>
                      </tr>
                    </thead>
                    <tbody>
                      {a.top.map((t) => (
                        <tr key={t.edition_key} style={{ borderTop: "1px solid var(--rpc-border)" }}>
                          <td style={td}>
                            <Link href={bidEditionHref(t.edition_key)} prefetch={false} style={{ color: "var(--rpc-text-primary)", fontWeight: 600 }}>
                              {t.player_name ?? "—"}
                            </Link>
                          </td>
                          <td style={{ ...td, color: "var(--rpc-text-secondary)" }}>
                            {t.set_name ?? "—"} · {t.printing}
                            {t.tier ? ` · ${t.tier.toLowerCase()}` : ""}
                          </td>
                          <td style={{ ...td, textAlign: "right", color: "var(--rpc-text-muted)" }}>{t.moments}</td>
                          <td style={{ ...td, textAlign: "right", color: "var(--rpc-text-secondary)" }}>{fmtUsdCents(t.official_value)}</td>
                          <td style={{ ...td, textAlign: "right", color: "var(--rpc-text-primary)", fontWeight: 700 }}>{fmtUsdCents(t.total)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </details>
            </>
          ) : open.wallet_has_moments ? (
            <p style={{ color: "var(--rpc-text-muted)", fontSize: 13, margin: "4px 0 0" }}>
              None of the Moments RPC has indexed for this wallet are in an edition eligible for this auction.
            </p>
          ) : null}
        </div>
      ))}
      <p style={{ fontSize: 11, color: "var(--rpc-text-muted)", margin: "6px 0 0", lineHeight: 1.5 }}>
        Eligibility is by edition. {TRADE_IN_MOMENT_RULE} Data from NBA Top Shot.
      </p>
    </div>
  )
}

function WalletResult({ w }: { w: BidWallet }) {
  const missing = w.moments - w.moments_with_value
  return (
    <div style={{ overflowX: "auto" }}>
      <p style={{ fontSize: 13, color: "var(--rpc-text-secondary)", margin: "0 0 8px" }}>
        <strong style={{ color: "var(--rpc-text-primary)" }}>{fmtUsd(w.total_bid_value)}</strong> of estimated bid value across{" "}
        {w.moments_with_value.toLocaleString("en-US")} of {w.moments.toLocaleString("en-US")} Moments.
        {missing > 0 ? ` ${missing.toLocaleString("en-US")} have no bid value${w.moments_not_yet_computed > 0 ? ` (${w.moments_not_yet_computed.toLocaleString("en-US")} not yet computed)` : ""}.` : ""}
        {w.oldest_value_at ? ` Oldest value computed ${fmtPt(w.oldest_value_at)}.` : ""}
      </p>
      {w.by_tier.length > 0 ? (
        <table style={{ width: "100%", maxWidth: 520, borderCollapse: "collapse", fontFamily: "var(--font-mono)", fontSize: 12, marginBottom: 16 }}>
          <thead>
            <tr style={{ textAlign: "left", color: "var(--rpc-text-muted)", fontSize: 10, textTransform: "uppercase", letterSpacing: "0.06em" }}>
              <th scope="col" style={th}>Tier</th>
              <th scope="col" style={{ ...th, textAlign: "right" }}>Moments</th>
              <th scope="col" style={{ ...th, textAlign: "right" }}>With value</th>
              <th scope="col" style={{ ...th, textAlign: "right" }}>Bid value</th>
            </tr>
          </thead>
          <tbody>
            {w.by_tier.map((t) => (
              <tr key={t.tier} style={{ borderTop: "1px solid var(--rpc-border)" }}>
                <td style={td}>{t.tier.toLowerCase()}</td>
                <td style={{ ...td, textAlign: "right", color: "var(--rpc-text-secondary)" }}>{t.moments.toLocaleString("en-US")}</td>
                <td style={{ ...td, textAlign: "right", color: "var(--rpc-text-muted)" }}>{t.with_value.toLocaleString("en-US")}</td>
                <td style={{ ...td, textAlign: "right", color: "var(--rpc-text-primary)", fontWeight: 700 }}>{fmtUsd(t.total)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : null}
      {w.top.length > 0 ? (
        <table style={{ width: "100%", borderCollapse: "collapse", fontFamily: "var(--font-mono)", fontSize: 12 }}>
          <thead>
            <tr style={{ textAlign: "left", color: "var(--rpc-text-muted)", fontSize: 10, textTransform: "uppercase", letterSpacing: "0.06em" }}>
              <th scope="col" style={th}>Player</th>
              <th scope="col" style={th}>Edition</th>
              <th scope="col" style={{ ...th, textAlign: "right" }}>Held</th>
              <th scope="col" style={{ ...th, textAlign: "right" }}>Each</th>
              <th scope="col" style={{ ...th, textAlign: "right" }}>Total</th>
            </tr>
          </thead>
          <ShowMoreRows initial={25} mobileOnly>
            {w.top.map((t) => (
              <tr key={t.edition_key} style={{ borderTop: "1px solid var(--rpc-border)" }}>
                <td style={td}>
                  <Link href={bidEditionHref(t.edition_key)} style={{ color: "var(--rpc-text-primary)", textDecoration: "none", fontWeight: 600 }}>
                    {t.player_name ?? "—"}
                  </Link>
                </td>
                <td style={td}>
                  <div style={{ color: "var(--rpc-text-secondary)" }}>
                    {t.set_name ?? "—"}
                    {t.series != null ? ` · ${shortSeriesLabel(t.series, "nba-top-shot")}` : ""}
                  </div>
                  <div style={{ fontSize: 10, color: "var(--rpc-text-muted)" }}>
                    {t.printing}
                    {t.tier ? ` · ${t.tier.toLowerCase()}` : ""}
                  </div>
                </td>
                <td style={{ ...td, textAlign: "right", color: "var(--rpc-text-secondary)" }}>{t.moments}</td>
                <td style={{ ...td, textAlign: "right", color: "var(--rpc-text-secondary)" }}>{fmtUsd(t.bid_value)}</td>
                <td style={{ ...td, textAlign: "right", color: "var(--rpc-red-text)", fontWeight: 800 }}>{fmtUsd(t.total)}</td>
              </tr>
            ))}
          </ShowMoreRows>
        </table>
      ) : null}
    </div>
  )
}

const th: CSSProperties = { padding: "8px 10px", fontWeight: 600 }
const td: CSSProperties = { padding: "10px" }
const input: CSSProperties = {
  flex: 1,
  minWidth: 220,
  padding: "6px 10px",
  borderRadius: 999,
  border: "1px solid var(--rpc-border)",
  background: "var(--rpc-bg)",
  color: "var(--rpc-text-primary)",
  fontSize: 12,
}

function chipBtn(active: boolean): CSSProperties {
  return {
    padding: "6px 12px",
    borderRadius: 999,
    fontSize: 12,
    cursor: "pointer",
    fontFamily: "var(--font-mono)",
    border: `1px solid ${active ? "var(--rpc-red)" : "var(--rpc-border)"}`,
    background: active ? "var(--rpc-red-fill)" : "transparent",
    color: active ? "#fff" : "var(--rpc-text-secondary)",
  }
}

function Chip({ active, onClick, label }: { active: boolean; onClick: () => void; label: string }) {
  return (
    <button role="tab" aria-selected={active} onClick={onClick} className="rpc-mono" style={chipBtn(active)}>
      {label}
    </button>
  )
}
