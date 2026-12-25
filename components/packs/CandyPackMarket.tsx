"use client"

// CandyPackMarket — the Candy MLB Packs body (standalone /candy-mlb/packs and
// the Market tab's Packs sub-section, via PackMarketView). Reads
// /api/candy-pack-market, which serves Candy's native pack plane — one sealed
// product on Magic Eden and OpenSea, none of it in the Flow `pack_distributions` board.
//
// Honesty rules this component keeps (see the route header for the why):
//   · the headline floor is the CONFIRMED floor; unconfirmed asks are counted and
//     shown last, labelled, never as "the price"
//   · each panel has three states — failed, empty, rows — and a failed read
//     renders as "couldn't load", never as "none"
//   · "Typical pull" leads the EV block; the chase-inclusive mean is secondary

import { useEffect, useState } from "react"
import Link from "next/link"
import { getOwnerKeyForChain, ownerKeyMatchesChain } from "@/lib/owner-key"
import MomentMedia from "@/components/MomentMedia"
import CandyPackSniper from "@/components/packs/CandyPackSniper"
import CandySealedPacks from "@/components/candy/CandySealedPacks"
import CandyDcPackValues from "@/components/candy/CandyDcPackValues"
import type { DcPackList } from "@/lib/candy/dc-pack-rows"
import CandyPackPull from "@/components/candy/CandyPackPull"
import type { CandyPackPullView } from "@/lib/candy/pack-pull-model"
import { GOLD_AUCTIONS_READ_ON, GOLD_AUCTIONS_SOURCE, GOLD_LAUNCH_FINAL, GOLD_PACK_AUCTIONS } from "@/lib/candy/gold-pack-auctions"

interface PackMarketResponse {
  product: { name: string; imageUrl: string | null; retailUsd: number | null; declaredSupply: number | null }
  supply: {
    indexed: number | null
    duplicateSerials: number | null
    treasuryHeld: number | null
    collectorHeld: number | null
    collectorWallets: number | null
    burnt: number | null
    refreshedAt: string | null
  }
  market: {
    confirmedFloorUsd: number | null
    confirmedFloorSol: number | null
    confirmedAsks: number | null
    unconfirmedAsks: number | null
    /** Asks excluded because their pack is back in the treasury or burnt. */
    staleAsks?: number | null
    confirmedWithinHours: number
    salesAll: number | null
    sales7d: number | null
    median7dUsd: number | null
    lastSaleAt: string | null
    lastSaleUsd: number | null
  }
  ev: {
    iconSlots: number | null
    rainbowChance: number | null
    packCostUsd: number | null
    typicalPullUsd: number | null
    actualEvUsd: number | null
    rainbowPriced: number | null
    rainbowTotal: number | null
    commonPriced: number | null
    commonTotal: number | null
    note: string | null
  } | null
  ev_error: boolean
  asks: { priceUsd: number | null; priceSol: number | null; lastSeenAt: string | null; confirmed: boolean; url?: string | null; venue?: string | null }[] | null
  asks_error: boolean
  sales: { serial: number | null; priceUsd: number | null; priceSol: number | null; marketplace: string | null; soldAt: string | null }[] | null
  /** Sealed packs of Candy's other products with recorded sales (2026-12-06). null = the read failed. */
  other_products?: { name: string; brandSlug: string | null; salesAll: number | null; sales30d: number | null; median30dUsd: number | null; lastSaleAt: string | null; lastSaleUsd: number | null; asks?: number | null; lowestAskUsd?: number | null; lowestAskUrl?: string | null; asksCheckedAt?: string | null; /** Sealed packs outside Candy's own wallets (an opened pack's token goes back there); null = not counted (yet). */ sealed?: number | null }[] | null
  other_products_asks_error?: boolean
  /** Recorded pack sales not matched to a product yet; null = that count could not be read. */
  other_products_pending?: number | null
  /** Packs of other sets whose contents Candy published (2026-12-24); null = the read failed. */
  pack_pulls?: CandyPackPullView[] | null
  /** null = the read failed. */
  dc_packs?: DcPackList | null
  sales_error: boolean
  owned: { wallet: string; count: number; listed?: number; serials: number[] } | null
  owned_error: string | null
}

const mono = "var(--font-mono)"
const display = "var(--font-display)"

function usd(n: number | null | undefined): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return "—"
  return "$" + n.toFixed(2)
}

function count(n: number | null | undefined): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return "—"
  return n.toLocaleString("en-US")
}

/** Absolute PT date — the reader's clock never enters render. */
// "dc" → "DC", "mlb" → "MLB", "getty-images" → "Getty Images".
function brandLabel(slug: string): string {
  return slug.length <= 3 ? slug.toUpperCase() : slug.split("-").map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(" ")
}

function ptDate(iso: string | null): string {
  if (!iso) return "—"
  const t = Date.parse(iso)
  if (Number.isNaN(t)) return "—"
  return new Date(t).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "America/Los_Angeles" })
}

function Tile({ label, value, sub, lead }: { label: string; value: string; sub?: string; lead?: boolean }) {
  return (
    <div
      style={{
        background: "var(--rpc-surface)",
        border: `1px solid ${lead ? "var(--rpc-red-border)" : "var(--rpc-border)"}`,
        borderRadius: 8,
        padding: "12px 14px",
        minWidth: 150,
        flex: "1 1 150px",
      }}
    >
      <div style={{ fontFamily: mono, fontSize: 10, letterSpacing: "0.12em", textTransform: "uppercase", color: "var(--rpc-text-muted)" }}>{label}</div>
      <div style={{ fontFamily: display, fontWeight: 800, fontSize: 22, color: "var(--rpc-text-primary)", marginTop: 4 }}>{value}</div>
      {sub ? <div style={{ fontFamily: mono, fontSize: 11, color: "var(--rpc-text-muted)", marginTop: 2 }}>{sub}</div> : null}
    </div>
  )
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section style={{ marginTop: 24 }}>
      <h2 style={{ fontFamily: display, fontWeight: 800, fontSize: 16, letterSpacing: "0.06em", textTransform: "uppercase", color: "var(--rpc-text-primary)", margin: "0 0 10px" }}>
        {title}
      </h2>
      {children}
    </section>
  )
}

function Note({ children }: { children: React.ReactNode }) {
  return <div style={{ fontFamily: mono, fontSize: 12, lineHeight: 1.6, color: "var(--rpc-text-muted)" }}>{children}</div>
}

const th: React.CSSProperties = { textAlign: "left", padding: "6px 8px", fontFamily: mono, fontSize: 10, letterSpacing: "0.1em", textTransform: "uppercase", color: "var(--rpc-text-muted)", borderBottom: "1px solid var(--rpc-border)" }
const td: React.CSSProperties = { padding: "6px 8px", fontFamily: mono, fontSize: 12, color: "var(--rpc-text-secondary)", borderBottom: "1px solid var(--rpc-border-subtle)" }

export default function CandyPackMarket() {
  const [data, setData] = useState<PackMarketResponse | null>(null)
  const [error, setError] = useState<string | null>(null)
  // Wallet: an explicit ?wallet= wins; else the Solana-scoped owner key, and only
  // if it really is a Solana key (a Flow key must never reach this read).
  // Resolved inside the fetch effect (no synchronous setState in an effect).
  useEffect(() => {
    const p = new URLSearchParams(window.location.search)
    const fromUrl = (p.get("wallet") || p.get("address") || "").trim()
    const k = fromUrl ? "" : getOwnerKeyForChain("solana")
    const wallet = fromUrl || (k && ownerKeyMatchesChain(k, "solana") ? k : "")
    let cancelled = false
    const url = "/api/candy-pack-market" + (wallet ? "?wallet=" + encodeURIComponent(wallet) : "")
    fetch(url)
      .then(async (r) => {
        let body: unknown = undefined
        try {
          body = await r.json()
        } catch {
          body = undefined
        }
        if (cancelled) return
        // An unparseable body is a FAILED read — never an empty board.
        if (!r.ok || !body || typeof body !== "object") {
          const e = body && typeof body === "object" ? (body as { error?: unknown }).error : undefined
          setError(typeof e === "string" ? e : "Pack market is unavailable right now.")
          return
        }
        setData(body as PackMarketResponse)
      })
      .catch(() => {
        if (!cancelled) setError("Pack market is unavailable right now.")
      })
    return () => {
      cancelled = true
    }
  }, [])

  if (error) {
    return (
      <div role="alert" style={{ padding: "16px 20px", background: "var(--rpc-red-bg)", border: "1px solid var(--rpc-red-border)", borderRadius: 8 }}>
        <div style={{ fontFamily: display, fontWeight: 700, fontSize: 14, color: "var(--rpc-text-primary)", textTransform: "uppercase" }}>Couldn&apos;t load packs</div>
        <Note>{error}</Note>
      </div>
    )
  }
  if (!data) {
    return (
      <div aria-busy="true" style={{ display: "flex", gap: 12, flexWrap: "wrap" }}>
        {[1, 2, 3, 4].map((i) => (
          <div key={i} className="rpc-skeleton" style={{ width: 150, height: 72, borderRadius: 8 }} />
        ))}
      </div>
    )
  }

  const { product, supply, market, ev } = data
  const soldOut7d = market.sales7d === 0
  // The column appears once RPC has counted a product's packs (three days after tracking began, 2026-12-24); no count, no column.
  const showSealed = (data.other_products ?? []).some((p) => p.sealed != null)

  return (
    <div>
      <div style={{ display: "flex", gap: 16, alignItems: "center", marginBottom: 16, flexWrap: "wrap" }}>
        {product.imageUrl ? (
          <div style={{ width: 72, height: 72, borderRadius: 8, overflow: "hidden", flex: "0 0 auto" }}>
            <MomentMedia thumbnailUrl={product.imageUrl} alt={`${product.name} pack`} size={72} rounded={8} />
          </div>
        ) : null}
        <div>
          {/* h2, not h1 (2026-11-23): the collection banner owns this page's h1 ("… — Packs"), and the Market tab's Packs section has its own; an h1 here made two (served HTML, 11-23). */}
          <h2 style={{ fontFamily: display, fontWeight: 900, fontSize: 24, letterSpacing: "0.04em", textTransform: "uppercase", color: "var(--rpc-text-primary)", margin: 0 }}>
            Candy — Pack Market
          </h2>
          <Note>
            {product.name} · {usd(product.retailUsd)} retail · {count(product.declaredSupply)} packs · sealed packs trade on Solana marketplaces
          </Note>
          {/* 2026-11-26: Candy covers nine leagues and brands; this tab is one product. Say which, so a DC or
              NASCAR collector does not read a missing filter as missing data. */}
          <div data-testid="candy-pack-brand">
            <Note>
              League: <Link prefetch={false} href="/candy-mlb/property/mlb" style={{ color: "var(--rpc-text-primary)" }}>MLB</Link>. The figures up here are the 2026 Base Series pack&apos;s. Pull values for the All-Star Game, Postseason and DC packs, and recorded sales of Candy&apos;s other sealed packs, are further down.
            </Note>
          </div>
        </div>
      </div>

      <div style={{ display: "flex", gap: 12, flexWrap: "wrap" }}>
        <Tile
          lead
          label="Lowest confirmed ask"
          value={usd(market.confirmedFloorUsd)}
          sub={
            market.confirmedAsks === null
              ? "asks couldn't load"
              : market.confirmedAsks === 0
                ? `no ask seen in the last ${market.confirmedWithinHours}h`
                : `${count(market.confirmedAsks)} ask${market.confirmedAsks === 1 ? "" : "s"} seen in the last ${market.confirmedWithinHours}h`
          }
        />
        <Tile label="Last sale" value={usd(market.lastSaleUsd)} sub={ptDate(market.lastSaleAt)} />
        <Tile
          label="Median sale, 7 days"
          value={soldOut7d ? "—" : usd(market.median7dUsd)}
          sub={soldOut7d ? "no pack sales in 7 days" : `${count(market.sales7d)} sales`}
        />
        <Tile label="Sales recorded" value={count(market.salesAll)} sub="all time" />
      </div>

      {/* 2026-12-21: the Pack Sniper, folded onto Candy's pack page (this tab is its one modeled pack). */}
      <CandyPackSniper
        confirmedFloorUsd={market.confirmedFloorUsd}
        confirmedWithinHours={market.confirmedWithinHours}
        asks={data.asks}
        asksError={data.asks_error}
        ev={ev ? { actualEvUsd: ev.actualEvUsd, typicalPullUsd: ev.typicalPullUsd } : null}
        evError={data.ev_error}
      />

      <Section title="Pull value">
        {ev ? (
          <>
            <div style={{ display: "flex", gap: 12, flexWrap: "wrap", marginBottom: 10 }}>
              <Tile lead label="Typical pull" value={usd(ev.typicalPullUsd)} sub="what the median pack holds" />
              <Tile label="Actual EV (mean)" value={usd(ev.actualEvUsd)} sub="includes the Rainbow chase" />
              <Tile label="Pack cost" value={usd(ev.packCostUsd)} />
            </div>
            <Note>
              A pack is {count(ev.iconSlots)} ICONs with a{" "}
              {ev.rainbowChance === null ? "—" : `${Math.round(ev.rainbowChance * 100)}%`} chance at a /15 Rainbow parallel. The median
              pack pulls no Rainbow, so read the typical pull first — the mean is dragged up by a card most packs never hold. Priced from
              RPC FMV (Rainbow {count(ev.rainbowPriced)}/{count(ev.rainbowTotal)}, commons {count(ev.commonPriced)}/{count(ev.commonTotal)});
              on a thin market that is indicative pull value, not what ten cards would sell for.
            </Note>
          </>
        ) : (
          <Note>{data.ev_error ? "The pull-value model couldn't load right now." : "No pull-value model is available."}</Note>
        )}
      </Section>

      <Section title="Supply">
        <div style={{ display: "flex", gap: 12, flexWrap: "wrap", marginBottom: 8 }}>
          <Tile label="Held by collectors" value={count(supply.collectorHeld)} sub={`${count(supply.collectorWallets)} wallets`} />
          <Tile label="In Candy's treasury wallet" value={count(supply.treasuryHeld)} sub="opened packs go back there too" />
          <Tile label="Pack assets indexed" value={count(supply.indexed)} sub={`${count(product.declaredSupply)} declared`} />
        </div>
        <Note>
          Counted from the chain, refreshed {ptDate(supply.refreshedAt)}.
          {supply.duplicateSerials ? ` ${count(supply.duplicateSerials)} pack serial number${supply.duplicateSerials === 1 ? " is" : "s are"} carried by more than one asset, which is why indexed can exceed declared.` : ""}
        </Note>
      </Section>

      <Section title="Asks">
        {data.asks === null ? (
          <Note>Asks couldn&apos;t load right now.</Note>
        ) : data.asks.length === 0 ? (
          <Note>
            No live pack asks are indexed.
            {data.market.staleAsks ? ` ${count(data.market.staleAsks)} older ask${data.market.staleAsks === 1 ? " is" : "s are"} excluded — the pack is back with Candy or burnt, so the listing cannot fill.` : ""}
          </Note>
        ) : (
          <>
            <div style={{ overflowX: "auto" }}>
              <table style={{ width: "100%", borderCollapse: "collapse", minWidth: 360 }}>
                <thead>
                  <tr>
                    <th scope="col" style={th}>Ask</th>
                    <th scope="col" style={th}>SOL</th>
                    <th scope="col" style={th}>Last seen</th>
                    <th scope="col" style={th}>Listing</th>
                  </tr>
                </thead>
                <tbody>
                  {data.asks.map((a, i) => (
                    // An unconfirmed ask is marked in words and set in the muted
                    // text colour — not dimmed with opacity, which took the row
                    // below 3:1 contrast in both themes (axe, 2026-10-24).
                    <tr key={i} style={a.confirmed ? undefined : { color: "var(--rpc-text-muted)", fontStyle: "italic" }}>
                      <td style={td}>{usd(a.priceUsd)}</td>
                      <td style={td}>{a.priceSol === null ? "—" : a.priceSol.toFixed(3)}</td>
                      <td style={td}>
                        {ptDate(a.lastSeenAt)}
                        {a.confirmed ? "" : " · unconfirmed"}
                      </td>
                      <td style={td}>
                        {a.url ? (
                          <a href={a.url} target="_blank" rel="noopener noreferrer" style={{ color: "var(--rpc-text-secondary)" }}>
                            {a.venue ?? "Listing"} ↗
                          </a>
                        ) : "—"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {data.market.unconfirmedAsks ? (
              <div style={{ marginTop: 8 }}>
                <Note>
                  {count(data.market.unconfirmedAsks)} ask{data.market.unconfirmedAsks === 1 ? "" : "s"} have not been seen in the last{" "}
                  {market.confirmedWithinHours}h — they may already be gone, so they are listed last and never used as the lowest ask.
                </Note>
              </div>
            ) : null}
            {data.market.staleAsks ? (
              <div style={{ marginTop: 8 }}>
                <Note>
                  {count(data.market.staleAsks)} older ask{data.market.staleAsks === 1 ? " is" : "s are"} not shown — the pack is back with Candy or burnt, so the listing cannot fill.
                </Note>
              </div>
            ) : null}
          </>
        )}
      </Section>

      <Section title="Recent pack sales">
        {data.sales === null ? (
          <Note>Sales couldn&apos;t load right now.</Note>
        ) : data.sales.length === 0 ? (
          <Note>No pack sales are recorded.</Note>
        ) : (
          <div style={{ overflowX: "auto" }}>
            <table style={{ width: "100%", borderCollapse: "collapse", minWidth: 360 }}>
              <thead>
                <tr>
                  <th scope="col" style={th}>Date</th>
                  <th scope="col" style={th}>Pack #</th>
                  <th scope="col" style={th}>Price</th>
                </tr>
              </thead>
              <tbody>
                {data.sales.map((s, i) => (
                  <tr key={i}>
                    <td style={td}>{ptDate(s.soldAt)}</td>
                    <td style={td}>{s.serial === null ? "—" : `#${s.serial}`}</td>
                    <td style={td}>{usd(s.priceUsd)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Section>

      {/* 2026-12-24: packs whose contents Candy published, so their pull value is a count over the minted cards. */}
      {data.pack_pulls === undefined ? null : data.pack_pulls === null ? (
        <Section title="Other packs' pull value">
          <Note>The pull value of the All-Star Game and Postseason packs couldn&apos;t load right now.</Note>
        </Section>
      ) : (
        data.pack_pulls
          .filter((p) => p.pull.status !== "mismatch")
          .map((p) => (
            <Section key={p.setSlug} title={`${p.name} pack`}>
              <CandyPackPull pack={p} />
              <div style={{ marginTop: 8 }}>
                <Note>
                  <Link prefetch={false} href={`/candy-mlb/set/${p.setSlug}`} style={{ color: "var(--rpc-text-primary)" }}>
                    See every card in the set
                  </Link>
                </Note>
              </div>
            </Section>
          ))
      )}
      {/* 2026-12-24: DC packs, three comics or one, from the copies minted. */}
      {data.dc_packs === undefined ? null : (
        <Section title="DC comic packs">
          {data.dc_packs === null ? (
            <Note>What a DC pack holds couldn&apos;t load right now.</Note>
          ) : (
            <CandyDcPackValues list={data.dc_packs} asksFailed={data.other_products_asks_error === true} />
          )}
        </Section>
      )}

      {/* 2026-12-06: Candy sells sealed packs for many products (DC comics, All-Star Game, older MLB sets).
          RPC records their sales and their confirmed asks but models only the Base pack above — no EV. */}
      <Section title="Other sealed Candy packs">
        {data.other_products === undefined ? null : data.other_products === null ? (
          <Note>Sales of other Candy packs couldn&apos;t load right now.</Note>
        ) : data.other_products.length === 0 ? (
          <Note>
            {data.other_products_pending
              ? `${count(data.other_products_pending)} recorded pack sales are still being matched to their product.`
              : data.other_products_pending === null
                ? "No other pack product is matched to a sale yet, and the count of unmatched sales couldn't load."
                : "No sales of other sealed Candy packs are recorded."}
          </Note>
        ) : (
          <>
            <div style={{ overflowX: "auto" }} data-testid="candy-other-packs">
              <table style={{ width: "100%", borderCollapse: "collapse", minWidth: 560 }}>
                <thead>
                  <tr>
                    <th scope="col" style={th}>Pack</th>
                    <th scope="col" style={th}>Brand</th>
                    <th scope="col" style={th}>Lowest ask</th>
                    <th scope="col" style={th}>Last sale</th>
                    <th scope="col" style={th}>Median, 30 days</th>
                    <th scope="col" style={th}>Sales recorded</th>
                    {showSealed ? <th scope="col" style={th}>Held sealed</th> : null}
                  </tr>
                </thead>
                <tbody>
                  {data.other_products.map((p, i) => (
                    <tr key={i}>
                      <td style={{ ...td, color: "var(--rpc-text-primary)" }}>{p.name}</td>
                      <td style={td}>
                        {p.brandSlug ? (
                          <Link prefetch={false} href={`/candy-mlb/property/${p.brandSlug}`} style={{ color: "var(--rpc-text-secondary)" }}>
                            {brandLabel(p.brandSlug)}
                          </Link>
                        ) : "—"}
                      </td>
                      <td style={td} data-testid="candy-other-pack-ask">
                        {/* Three states: not judged / judged with none standing / a confirmed ask. */}
                        {p.asks == null
                          ? "—"
                          : p.asks === 0
                            ? "none confirmed"
                            : p.lowestAskUsd == null
                              ? `${count(p.asks)} listed`
                              : (
                                  <>
                                    {p.lowestAskUrl ? (
                                      <a href={p.lowestAskUrl} target="_blank" rel="noopener noreferrer" style={{ color: "var(--rpc-text-secondary)" }}>{usd(p.lowestAskUsd)}</a>
                                    ) : usd(p.lowestAskUsd)}
                                    {` · ${count(p.asks)} listed`}
                                  </>
                                )}
                      </td>
                      <td style={td}>{usd(p.lastSaleUsd)} · {ptDate(p.lastSaleAt)}</td>
                      <td style={td}>{p.sales30d ? `${usd(p.median30dUsd)} · ${count(p.sales30d)} sale${p.sales30d === 1 ? "" : "s"}` : "no sale in 30 days"}</td>
                      <td style={td}>{count(p.salesAll)}</td>
                      {showSealed ? <td style={td}>{p.sealed == null ? "—" : count(p.sealed)}</td> : null}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {showSealed ? <Note>Held sealed counts packs outside Candy&apos;s own wallets. An opened pack goes back to Candy.</Note> : null}
            <div style={{ marginTop: 8 }}>
              <Note>
                Sales RPC has recorded on Magic Eden and OpenSea, newest first. Most have no pull value because Candy has not published what is in them; the ones that do are above.
                {data.other_products_asks_error
                  ? " Asks couldn't load right now."
                  : " An ask counts only while Magic Eden or OpenSea holds the pack for sale, checked through the day; a dash means that pack hasn't been checked yet."}
                {data.other_products_pending ? ` ${count(data.other_products_pending)} more recorded pack sales are still being matched to their product.` : ""}
              </Note>
            </div>
          </>
        )}
      </Section>

      {/* 2026-12-24: Candy's own closed auctions, the only regular prices a sealed Gold Series pack has. */}
      <Section title="Gold Series packs at Candy's auctions">
        <div style={{ overflowX: "auto" }} data-testid="candy-gold-auctions">
          <table style={{ width: "100%", borderCollapse: "collapse", minWidth: 340 }}>
            <thead>
              <tr>
                <th scope="col" style={th}>Closed</th>
                <th scope="col" style={th}>Pack</th>
                <th scope="col" style={th}>Winning bid</th>
                <th scope="col" style={th}>Bids</th>
              </tr>
            </thead>
            <tbody>
              {GOLD_PACK_AUCTIONS.map((a) => (
                <tr key={`${a.theme}-${a.pack}`}>
                  <td style={td}>{ptDate(`${a.closed}T20:00:00Z`)}</td>
                  <td style={{ ...td, color: "var(--rpc-text-primary)" }}>{a.theme} {a.pack}</td>
                  <td style={td}>{usd(a.winningUsd)}</td>
                  <td style={td}>{count(a.bids)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div style={{ marginTop: 8 }}>
          <Note>
            From{" "}
            <a href={GOLD_AUCTIONS_SOURCE} target="_blank" rel="noopener noreferrer" style={{ color: "var(--rpc-text-primary)" }}>
              Candy&apos;s drops page
            </a>
            , read {ptDate(`${GOLD_AUCTIONS_READ_ON}T20:00:00Z`)}. At launch the last pack of each theme went for{" "}
            {GOLD_LAUNCH_FINAL.map((l) => `${l.theme} $${count(l.finalUsd)}`).join(", ")}. Too few of these cards have sold to put a value on a pack&apos;s contents.
          </Note>
        </div>
      </Section>

      <Section title="My sealed packs">
        {data.owned_error ? (
          <Note>{data.owned_error}</Note>
        ) : data.owned ? (
          // 2026-12-24: every Candy product. The read above covers the Base Series pack only, so its zero used to say
          // "holds no sealed Candy packs" to a wallet full of All-Star Game packs.
          <CandySealedPacks wallet={data.owned.wallet} />
        ) : (
          <Note>Load a Solana wallet on the Binder tab to see your sealed packs here.</Note>
        )}
      </Section>
    </div>
  )
}
