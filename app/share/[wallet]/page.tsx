import Link from "next/link"
import { countOrNull, formatCount } from "@/lib/format"
import type { Metadata } from "next"
import { cache } from "react"
import ShareButton from "./ShareButton"
import SaveToCollectionCTA from "./SaveToCollectionCTA"
import ShareSignUpLink from "./ShareSignUpLink"
import ShareHeroSignUp from "./ShareHeroSignUp"
import WalletSearch from "@/components/WalletSearch"
import ShareEmptyState from "./ShareEmptyState"
import ShareStillReading from "./ShareStillReading"
import { LOCKED_ALL_DAY_NOTE } from "@/lib/share/name-list"
import DealWatchCapture from "@/components/DealWatchCapture"
import FunnelTracker from "@/components/FunnelTracker"
import { proxyIpfsImageUrl } from "@/lib/ipfs-media"
import { formatClosedOn } from "@/lib/market-closed"
import { fmvBasis } from "@/lib/fmv-basis"
import { buildSeriesBarsFrom, compactSeriesLabel, shareHeadline, fullCollectionHref, shareCollectionFmvLabel, shareMomentFmvLabel } from "@/lib/share-card-view"
import { OG_INHERITED } from "@/lib/seo"
import { normalizeAddress, truncateAddressForDisplay } from "@/lib/address"
import { snapshotWithin } from "@/lib/share/snapshot-within"
import type { UnfinishedCollection } from "@/lib/wallet-search/account-read"
import { momentSubjectName } from "@/lib/entity-href"
import { accentText } from "@/lib/accent-text"
import { resolveUsernames, nameKey } from "@/lib/flowty-username"
import { scrollRegion } from "@/lib/a11y/scroll-region"
import { shareWalletTotalUsd, walletTotalCaption, sealedPacksIncludedCaption, type HeldPacksTotal } from "@/lib/dashboard/held-packs"

interface SnapshotData {
  wallet: string
  /** Collections these totals leave out, because no finished read covers them (2027-01-01). Absent = none known. */
  unfinished?: UnfinishedCollection[]
  /** Every collection is read, but Dapper would not show this wallet's locked All Day Moments. */
  locked_all_day_unread?: boolean
  totalMoments: number
  totalFmv: number
  staleFmv?: number
  staleCount?: number
  topMoments: Array<{
    playerName: string
    setName: string
    tier: string
    serial: number
    fmv: number
    thumbnailUrl: string | null
  }>
  badgeCount: number
  seriesBreakdown: Record<string, number>
  // 2026-09-24: the bars are ONE collection's series (the wallet's largest),
  // ordered on-chain and named like every other page; the object above is the
  // legacy unordered shape kept for older snapshots.
  seriesBars?: Array<{ label: string; count: number; series_number: number | null }>
  seriesCollection?: { slug: string; name: string } | null
  perCollection: Array<{
    slug: string
    name: string
    moments: number
    fmv: number
    // 2026-09-06: the STALE share of `fmv`, same test as the headline's staleFmv,
    // so this tile can render total − stale on the same basis as the headline.
    stale_fmv?: number | null
    stale_count?: number | null
    // ISO date the market closed, or null/absent for a live market. When set,
    // this collection is counted, and since 2026-11-22 its FMV is IN the hero total too.
    market_closed_at?: string | null
  }>
  rarest: {
    playerName: string
    setName: string
    tier: string | null
    serial: number | null
    mintCount: number | null
    // 0 when unpriced (the RPC COALESCEs) — render through shareMomentFmvLabel, never as dollars.
    fmv: number
    thumbnailUrl: string | null
  } | null
  generatedAt: string
}

function siteUrl() {
  return (
    process.env.NEXT_PUBLIC_SITE_URL ||
    (process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : "https://www.rippackscity.com")
  )
}

// ⚠ Returns `ok` alongside the data (deep-audit R12). This used to return a
// bare `null` for BOTH "the read failed" and "this wallet holds nothing", and
// the caller rendered the second: *"We haven't indexed this wallet yet"* — a
// claim about OUR INDEX manufactured from a transient failure, on the page a
// collector deliberately shares. Worse, that empty state QUEUES the wallet for
// indexing and polls, so an outage spent real ingest work re-indexing wallets
// that were already fine. `ok` answers "did the READ succeed", never "were
// there moments" — see the honesty table in CLAUDE.md.
// `cache` so generateMetadata and the page body share ONE read per request
// (2026-11-07: metadata now needs the indexed state too).
const fetchSnapshot = cache(async function fetchSnapshot(wallet: string): Promise<{ data: SnapshotData | null; ok: boolean }> {
  try {
    // no-store (not ISR): collection-snapshot returns 200 with totalMoments=0
    // for an un-indexed wallet, and the empty-state queues + polls for indexing
    // to finish. If we cached that 0-snapshot for 300s, the post-index reload
    // would keep showing the empty card for up to 5 minutes. The API itself is
    // still CDN-cached (s-maxage=300) for direct browser hits.
    const res = await fetch(`${siteUrl()}/api/collection-snapshot?wallet=${encodeURIComponent(wallet)}`, {
      cache: "no-store",
    })
    if (!res.ok) return { data: null, ok: false }
    return { data: await res.json(), ok: true }
  } catch {
    return { data: null, ok: false }
  }
})

// RPC's Top Shot intelligence lens for the wallet — the differentiator Top
// Shot's own profile doesn't show. TS-scoped (do not imply it covers all 5
// collections). Backed by the service-role /api/public/wallet-intel route.
interface WalletIntelHighlight {
  external_id: string
  player_name: string | null
  set_name: string | null
  tier: string | null
  serial_number: number | null
  circulation: number | null
  squeeze_pct: number | null
  is_rookie: boolean
  is_trophy: boolean
  fmv_usd: number | null
  confidence: string | null
  /** #215: ASK_ONLY price capped at the edition's sales. null/absent = not checked. */
  fmv_capped?: boolean | "comparables" | "offers" | null
  thumbnail_url: string | null
}

interface WalletIntel {
  wallet: string
  // null = the API did not return the count. Never coerced to 0: "0 squeezed" is a claim.
  ts_moments: number | null
  ts_fmv: number | null
  squeezed_count: number | null
  rookie_count: number | null
  trophy_count: number | null
  highlights: WalletIntelHighlight[]
}

async function fetchWalletIntel(wallet: string): Promise<WalletIntel | null> {
  try {
    // no-store here, CDN-cached there (s-maxage=300): the route alone knows when its counts are of a part-read wallet.
    const res = await fetch(`${siteUrl()}/api/public/wallet-intel?wallet=${encodeURIComponent(wallet)}`, {
      cache: "no-store",
    })
    if (!res.ok) return null
    const data = await res.json()
    if (!data || typeof data !== "object" || data.error) return null
    return {
      wallet: data.wallet ?? wallet,
      ts_moments: countOrNull(data.ts_moments),
      ts_fmv: countOrNull(data.ts_fmv),
      squeezed_count: countOrNull(data.squeezed_count),
      rookie_count: countOrNull(data.rookie_count),
      trophy_count: countOrNull(data.trophy_count),
      highlights: Array.isArray(data.highlights) ? data.highlights : [],
    }
  } catch {
    return null
  }
}

/**
 * Sealed packs this wallet holds, at the lowest live ask (2026-11-21). `failed`
 * is a read that did not answer — rendered as "couldn't load", never as $0.
 */
async function fetchWalletPacks(wallet: string): Promise<{ total: HeldPacksTotal | null; failed: boolean }> {
  if (!/^0x[0-9a-fA-F]{16}$/.test(wallet)) return { total: null, failed: false }
  try {
    const res = await fetch(`${siteUrl()}/api/public/wallet-packs?wallet=${encodeURIComponent(wallet)}`, {
      next: { revalidate: 600 },
    })
    if (!res.ok) return { total: null, failed: true }
    const d = await res.json()
    return {
      total: { held: Number(d?.held) || 0, listed: Number(d?.listed) || 0, lowAskUsd: Number(d?.low_ask_usd) || 0, unpriced: Number(d?.unpriced) || 0, walletsFailed: 0 },
      failed: false,
    }
  } catch {
    return { total: null, failed: true }
  }
}

/** "@handle" when the wallet resolves to a username, else the address itself. */
async function shareOwnerLabel(wallet: string): Promise<string> {
  try {
    const names = await resolveUsernames([wallet])
    const handle = names.get(nameKey(wallet))
    return handle ? `@${handle.replace(/^@/, "")}` : wallet
  } catch {
    return wallet
  }
}

export async function generateMetadata(
  props: { params: Promise<{ wallet: string }> }
): Promise<Metadata> {
  const params = await props.params
  // OG image is served by the /api/og/share route handler — NOT the
  // opengraph-image.tsx file convention, which renders 0 bytes on edge / 500 on
  // node in this Next 16 setup (see app/api/og/share/route.tsx header).
  const ogImage = `${siteUrl()}/api/og/share?wallet=${encodeURIComponent(params.wallet)}`
  // Flow addresses are hex and case-insensitive in practice, so /share/0xABC
  // and /share/0xabc are the SAME card at two indexable URLs (deep-audit R12).
  // Canonicalise so the duplicate does not split ranking signals — this page is
  // shared by hand, so both spellings really do occur.
  //
  // ⛔ 2026-09-19 — THIS WAS `.toLowerCase()`, WHICH IS ONLY TRUE FOR HEX. A
  // Solana/Candy address is base58 and CASE-SENSITIVE, so folding it produced a
  // canonical pointing at a DIFFERENT key that resolves to nothing. Verified on
  // the live page: the card for 12J1uhKQcBYauomKvXDP2MA6msT3k8wx8oHHhV8gENAK
  // rendered `<link rel="canonical" href=".../share/12j1uhkqcbyauomkvxdp...">`
  // — i.e. it told Google the authoritative URL for a working page was a broken
  // one. `normalizeAddress` folds hex and leaves base58 verbatim, so the R12
  // de-duplication is preserved exactly for the chain it was written for.
  const canonical = `${siteUrl()}/share/${encodeURIComponent(normalizeAddress(params.wallet))}`
  // 2026-10-25: name the collector, not the wallet, wherever a handle is known
  // (standing rule: usernames, never wallets, in user-facing text). Bounded and
  // never throws — no handle falls back to the address, as before.
  // 2026-12-11: the head waits a bounded time for the snapshot (it decides only
  // the noindex below). A snapshot that has not answered is "the read did not
  // answer", which stays indexable — see lib/share/snapshot-within.ts.
  const [who, snapshot] = await Promise.all([shareOwnerLabel(params.wallet), snapshotWithin(fetchSnapshot(params.wallet))])
  // 2026-11-07: an address we have NOT indexed (or that holds nothing) renders
  // "Analyzing your wallet…" — a page about nothing on an UNBOUNDED URL space
  // (any 16-hex string is a Flow address), and it was `index, follow`. Only a
  // card with indexed moments is indexable. A FAILED read keeps a real card
  // indexable (deindexing over a transient is worse than the missing figures) —
  // the same rule the profile layout follows.
  const unindexed = snapshot.ok && (!snapshot.data || (Number(snapshot.data.totalMoments) || 0) === 0)
  return {
    title: `Collection Card — ${who}`,
    alternates: { canonical },
    ...(unindexed ? { robots: { index: false, follow: true } } : {}),
    // ⛔ Named "NBA Top Shot" until 2026-09-19 while the card itself is
    // cross-collection (see the per-collection rollup below) — so a Candy MLB
    // wallet's card described itself, in its own <meta> and in every social
    // unfurl, as a Top Shot collection. The snapshot is not fetched here, so the
    // honest form is the collection-neutral one rather than a guess.
    description: `View ${who}'s collection on Rip Packs City.`,
    openGraph: {
      ...OG_INHERITED,
      title: `Collection Card — ${who}`,
      description: `Collection snapshot for ${who}`,
      type: "website",
      url: `${siteUrl()}/share/${encodeURIComponent(params.wallet)}`,
      siteName: "Rip Packs City",
      images: [{ url: ogImage, width: 1200, height: 630, alt: "Collection Card — Rip Packs City" }],
    },
    twitter: {
      card: "summary_large_image",
      // Restated because Next REPLACES `twitter` wholesale when a route
      // redefines it. `description` was simply absent here, so the X card had a
      // title and a picture and no line of copy under it.
      site: "@RipPacksCity",
      creator: "@RipPacksCity",
      title: `Collection Card — ${who}`,
      description: `Collection snapshot for ${who}`,
      images: [{ url: ogImage, alt: "Collection Card — Rip Packs City" }],
    },
  }
}

// Tokenised 2026-08-02 (was a sixth divergent hex palette: rare #A855F7 vs
// --tier-rare #818CF8, fandom #3B82F6 vs #34D399, ultimate #EF4444 vs #FF6B35).
// All three consumers below use the value as a plain text colour.
const TIER_COLORS: Record<string, string> = {
  legendary: "var(--tier-legendary)",
  rare: "var(--tier-rare)",
  uncommon: "var(--tier-uncommon)",
  fandom: "var(--tier-fandom)",
  common: "var(--tier-common)",
  ultimate: "var(--tier-ultimate)",
}

// Shown when the snapshot READ failed — distinct from ShareEmptyState, which
// makes a claim about our index and starts a queue+poll cycle. This one claims
// only that we couldn't load it, and offers a reload rather than re-indexing.
function ShareUnavailable({ wallet }: { wallet: string }) {
  return (
    <main style={{ maxWidth: 720, margin: "0 auto", padding: "48px 20px", textAlign: "center" }}>
      <h1 style={{ fontFamily: "var(--font-display)", textTransform: "uppercase", letterSpacing: "0.04em", color: "var(--rpc-text-primary)" }}>
        {"Couldn’t load this collection card"}
      </h1>
      <p className="rpc-mono" style={{ color: "var(--rpc-text-muted)", fontSize: "var(--text-sm)", marginTop: 12 }}>
        {"Something went wrong on our side — this wallet may well be indexed. Reload in a moment."}
      </p>
      <p className="rpc-mono" style={{ color: "var(--rpc-text-muted)", fontSize: "var(--text-xs)", marginTop: 16 }}>{wallet}</p>
    </main>
  )
}

export default async function SharePage(props: { params: Promise<{ wallet: string }> }) {
  const params = await props.params
  const wallet = params.wallet
  const [snapshot, intel, owner, packs] = await Promise.all([
    fetchSnapshot(wallet),
    fetchWalletIntel(wallet),
    shareOwnerLabel(wallet),
    fetchWalletPacks(wallet),
  ])
  const data = snapshot.data

  // A FAILED READ is not an unindexed wallet (deep-audit R12). Say so, and do
  // NOT fall through to ShareEmptyState — that component queues the wallet for
  // indexing and polls, which on an outage burns ingest work re-indexing
  // wallets that were never the problem.
  if (!snapshot.ok) {
    return <ShareUnavailable wallet={wallet} />
  }

  // Treat "no snapshot" AND "indexed but zero moments" the same: the wallet
  // isn't ready yet (or holds nothing). ShareEmptyState queues it for indexing
  // and polls — far better than rendering a misleading $0.00 / 0-moment card.
  if (!data || (Number(data.totalMoments) || 0) === 0) {
    return <ShareEmptyState wallet={wallet} />
  }

  // 2027-01-01: a figure that leaves a collection out is never called the total. See lib/wallet-search/account-read.ts.
  const unfinished = Array.isArray(data.unfinished) ? data.unfinished : []
  const lockedNote = data.locked_all_day_unread === true
  const topShotUnfinished = unfinished.some((c) => c.slug === "nba_top_shot")

  // Series bars + closed-market note extracted to lib/share-card-view.ts (tested).
  const { entries: seriesEntries, max: maxSeries } = buildSeriesBarsFrom(data.seriesBars, data.seriesBreakdown)
  const seriesHeading = data.seriesCollection?.name ? `${data.seriesCollection.name} · Series Breakdown` : "Series Breakdown"

  return (
    <div style={{ minHeight: "100vh", background: "var(--rpc-black)", color: "var(--rpc-text-primary)", fontFamily: "var(--font-display)", padding: "40px 24px" }}>
      <FunnelTracker eventType="share_view" walletAddress={wallet} surface="share" />
      <div style={{ maxWidth: 900, margin: "0 auto" }}>
        {/* Header */}
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 32 }}>
          <div style={{ fontWeight: 900, fontSize: 28, letterSpacing: "0.08em", color: "var(--rpc-red-text)" }}>RIP PACKS CITY</div>
          {/* The collector's @handle when one resolves; the address is kept in
              the tooltip for anyone who needs it. No handle → the address. */}
          <div
            title={owner === wallet ? undefined : wallet}
            style={{ fontSize: owner === wallet ? 12 : 16, fontWeight: owner === wallet ? 400 : 700, fontFamily: "monospace", color: "var(--rpc-text-secondary)", letterSpacing: "0.05em", overflowWrap: "anywhere", textAlign: "right" }}
          >
            {owner}
          </div>
        </div>

        {/* Total FMV hero */}
        <div style={{ textAlign: "center", marginBottom: 40, padding: "40px 0", border: "1px solid var(--rpc-border)", borderRadius: 12, background: "linear-gradient(180deg, var(--rpc-surface) 0%, var(--rpc-black) 100%)" }}>
          <div style={{ fontSize: 14, letterSpacing: "0.15em", color: "var(--rpc-text-secondary)", marginBottom: 8, textTransform: "uppercase" }}>{unfinished.length > 0 ? "Collection FMV so far" : lockedNote ? "Collection FMV" : "Total Collection FMV"}</div>
          {(() => {
            // 2026-11-22 (Trevor: "one number that encompasses everything in the wallet"):
            // every Moment (stale-priced included) + sealed packs at capped low ask — same
            // single figure as the dashboard and profile.
            // UFC included (Trevor 2026-11-22: "We should have ufc") — same helper as the OG card.
            const value = shareWalletTotalUsd(data.perCollection, data.totalFmv, packs.total, packs.failed)
            // F-2 (2026-12-16): when the pack read succeeded, say what the packs added — the breakdown
            // below lists Moments only.
            const note = walletTotalCaption(packs.total, packs.failed) ?? sealedPacksIncludedCaption(packs.total, packs.failed)
            return (
              <>
                <div style={{ fontSize: 56, fontWeight: 900, color: "var(--rpc-red-text)", letterSpacing: "0.02em" }}>
                  ${value.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                </div>
                {note && (
                  <div style={{ fontSize: 12, fontFamily: "monospace", color: "var(--rpc-text-muted)", marginTop: 4, letterSpacing: "0.04em" }}>
                    {note}
                  </div>
                )}
              </>
            )
          })()}
          <div style={{ fontSize: 16, color: "var(--rpc-text-secondary)", marginTop: 8 }}>
            {formatCount((Number(data.totalMoments) || 0) + (!packs.failed && packs.total ? packs.total.held : 0))} assets &middot; {formatCount(data.badgeCount)} badges
          </div>
          {unfinished.length > 0 ? <ShareStillReading wallet={wallet} names={unfinished.map((c) => c.name)} /> : null}
          {unfinished.length === 0 && lockedNote ? (
            <div style={{ fontSize: 13, color: "var(--rpc-text-secondary)", lineHeight: 1.5, margin: "10px auto 0", maxWidth: 460, padding: "0 16px" }}>
              {LOCKED_ALL_DAY_NOTE}
            </div>
          ) : null}
        </div>

        {/* Account CTA at the value moment (2026-11-16). The bottom CTA below sits
            under the series chart; 3 of 42 signed-out viewers reached and clicked
            it in the 30 days to 11-16. Same destination, measured separately. */}
        <ShareHeroSignUp wallet={wallet} />

        {/* Own-collection lookup (2026-10-14). Shared cards drew 16 anonymous
            views across 8 collectors' links in 10-08..10-14 and none of those
            visitors went on to look up their own — this card had no input. Same
            canonical WalletSearch as the home and layout bands; distinct surface
            so its pastes are attributable. */}
        <div className="rpc-card" style={{ marginBottom: 32, padding: "18px 20px", display: "flex", flexDirection: "column", gap: 10 }}>
          <div style={{ fontSize: 14, letterSpacing: "0.15em", color: "var(--rpc-text-secondary)", textTransform: "uppercase" }}>
            See your own collection like this
          </div>
          <WalletSearch
            surface="share_own_lookup"
            variant="inline"
            destination="share"
            placeholder="Top Shot username or 0x wallet…"
            compactPlaceholder="Username/wallet"
            ariaLabel="Look up your own Top Shot username or Flow wallet address"
            submitLabel="Go →"
            pendingLabel="…"
          />
        </div>

        {/* Wallet-intel overlay — RPC's Top Shot intelligence lens (rookies /
            squeezed / trophies + ranked highlights) that Top Shot's own profile
            doesn't surface. TS-scoped, so framed explicitly as Top Shot (the
            rest of this card is cross-collection). Hidden entirely when the
            wallet holds no TS moments — never render "0 rookies". */}
        {intel && !topShotUnfinished && intel.ts_moments != null && intel.ts_moments > 0 ? (
          <div style={{ marginBottom: 32 }}>
            <div style={{ fontSize: 14, letterSpacing: "0.15em", color: "var(--rpc-text-secondary)", marginBottom: 12, textTransform: "uppercase" }}>
              Your Top Shot Intelligence
            </div>
            <div
              style={{
                display: "flex",
                flexWrap: "wrap",
                gap: 10,
                marginBottom: 16,
                fontFamily: "var(--font-mono, monospace)",
                fontSize: 14,
              }}
            >
              <span style={{ padding: "8px 14px", border: "1px solid var(--rpc-border)", borderRadius: 999, background: "var(--rpc-surface)", color: "var(--rpc-text-secondary)" }}>
                <strong style={{ color: "var(--rpc-red-text)" }}>{formatCount(intel.rookie_count)}</strong> rookies
              </span>
              <span style={{ padding: "8px 14px", border: "1px solid var(--rpc-border)", borderRadius: 999, background: "var(--rpc-surface)", color: "var(--rpc-text-secondary)" }}>
                <strong style={{ color: "var(--rpc-red-text)" }}>{formatCount(intel.squeezed_count)}</strong> squeezed
              </span>
              <span style={{ padding: "8px 14px", border: "1px solid var(--rpc-border)", borderRadius: 999, background: "var(--rpc-surface)", color: "var(--rpc-text-secondary)" }}>
                <strong style={{ color: "var(--rpc-red-text)" }}>{formatCount(intel.trophy_count)}</strong> trophies
              </span>
              <span style={{ padding: "8px 14px", borderRadius: 999, color: "var(--rpc-text-muted)", alignSelf: "center" }}>
                across {(function () {
                  // Reconcile to a single TS count: the "Across Flow Collections"
                  // card below uses the collection-snapshot per-collection moments,
                  // so source this caption from the same place rather than the
                  // wallet-intel count (the two drifted — 14,481 vs 14,523).
                  const ts = (data.perCollection ?? []).find(
                    (c) => /top.?shot/i.test(c.slug) || /top\s*shot/i.test(c.name)
                  )
                  return formatCount(ts ? ts.moments : intel.ts_moments)
                })()} Top Shot moments
              </span>
            </div>

            {intel.highlights.length > 0 ? (
              <div {...scrollRegion("Top Shot highlights")} style={{ display: "flex", gap: 12, overflowX: "auto", paddingBottom: 4 }}>
                {intel.highlights.map((h) => {
                  const tierColor = TIER_COLORS[(h.tier ?? "").toLowerCase()] ?? "var(--tier-common)"
                  const squeeze = h.squeeze_pct == null ? null : Math.max(0, Math.min(100, h.squeeze_pct))
                  return (
                    <a
                      key={h.external_id}
                      href={`/nba-top-shot/edition/${encodeURIComponent(h.external_id)}`}
                      style={{
                        flex: "0 0 168px",
                        border: "1px solid var(--rpc-border)",
                        borderRadius: 8,
                        background: "var(--rpc-surface)",
                        overflow: "hidden",
                        textDecoration: "none",
                        color: "inherit",
                        display: "block",
                      }}
                    >
                      {h.thumbnail_url ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img src={proxyIpfsImageUrl(h.thumbnail_url, 320) ?? undefined} alt={h.player_name ?? "moment"} style={{ width: "100%", height: 126, objectFit: "cover" }} />
                      ) : (
                        <div style={{ width: "100%", height: 126, background: "var(--rpc-surface)", display: "flex", alignItems: "center", justifyContent: "center", color: "var(--rpc-text-muted)", fontSize: 32 }}>?</div>
                      )}
                      <div style={{ padding: "10px 12px" }}>
                        <div style={{ display: "flex", gap: 4, marginBottom: 6, flexWrap: "wrap" }}>
                          {h.is_rookie ? (
                            // brand-exception: dark text on the gold ROOKIE badge — theme-independent
                            <span style={{ fontSize: 9, fontWeight: 800, letterSpacing: "0.06em", color: "#0A0A0A", background: "#FFD700", padding: "2px 6px", borderRadius: 4 }}>ROOKIE</span>
                          ) : null}
                          {h.is_trophy ? (
                            // brand-exception: white text on the red TROPHY badge — theme-independent
                            <span style={{ fontSize: 9, fontWeight: 800, letterSpacing: "0.06em", color: "#fff", background: "var(--rpc-red-fill)", padding: "2px 6px", borderRadius: 4 }}>TROPHY</span>
                          ) : null}
                        </div>
                        <div style={{ fontWeight: 700, fontSize: 14, color: "var(--rpc-text-primary)", marginBottom: 2, fontFamily: "var(--font-display)" }}>
                          {momentSubjectName(h.player_name, null, h.set_name)}
                        </div>
                        <div style={{ fontSize: 11, color: accentText(tierColor), fontFamily: "var(--font-mono, monospace)" }}>
                          {h.tier ?? ""}
                          {h.serial_number != null && h.circulation != null ? `  ·  #${h.serial_number} / ${h.circulation.toLocaleString("en-US")}` : ""}
                        </div>
                        <div style={{ fontSize: 11, color: "var(--rpc-text-secondary)", fontFamily: "var(--font-mono, monospace)", marginTop: 2, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                          {h.set_name ?? ""}
                        </div>
                        {squeeze != null ? (
                          <div style={{ marginTop: 8 }}>
                            <div style={{ display: "flex", justifyContent: "space-between", fontSize: 9, color: "var(--rpc-text-muted)", fontFamily: "var(--font-mono, monospace)", marginBottom: 2 }}>
                              <span>SQUEEZE</span>
                              <span>{squeeze.toFixed(0)}%</span>
                            </div>
                            <div style={{ width: "100%", height: 4, background: "var(--rpc-surface-hover)", borderRadius: 2, overflow: "hidden" }}>
                              <div style={{ width: `${squeeze}%`, height: "100%", background: "var(--rpc-red, #E03A2F)" }} />
                            </div>
                          </div>
                        ) : null}
                        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", marginTop: 8 }}>
                          <span style={{ fontSize: 16, fontWeight: 800, color: "var(--rpc-red-text)", fontFamily: "var(--font-mono, monospace)" }}>
                            {h.fmv_usd != null ? `$${Number(h.fmv_usd).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` : "—"}
                          </span>
                          {/* Confidence tier removed 2026-07-11 — build-time signal only.
                              The ONE sanctioned per-value marker (plain-words "from asks"
                              for ASK_ONLY) is allowed, added 2026-08-01. */}
                          {h.fmv_usd != null && (() => { const b = fmvBasis(h.confidence, h.fmv_capped ?? null); return b ? <span title={b.title} style={{ fontSize: 10, color: "var(--rpc-text-muted, #888)", fontFamily: "var(--font-mono, monospace)" }}>{b.label}</span> : null })()}
                        </div>
                      </div>
                    </a>
                  )
                })}
              </div>
            ) : null}

            {/* Conversion hook tied to the intel surface. 2026-12-06: was a bare
                /login — sign-in wording for a visitor with no account, and no way
                back to this wallet afterwards. Same destination as the two
                sign-up buttons on this page. */}
            <Link prefetch={false}
              href={`/login?intent=signup&next=${encodeURIComponent(`/share/${wallet}`)}`}
              style={{
                display: "inline-block",
                marginTop: 16,
                padding: "10px 22px",
                border: "1px solid var(--rpc-red, #E03A2F)",
                borderRadius: 8,
                color: "var(--rpc-red-text)",
                fontWeight: 700,
                fontSize: 13,
                textDecoration: "none",
                letterSpacing: "0.05em",
                fontFamily: "var(--font-mono, monospace)",
              }}
            >
              Track this wallet — get squeeze + deal alerts →
            </Link>
          </div>
        ) : null}

        {/* Per-collection rollup — RPC's cross-collection differentiator. Only
            shown when the wallet spans more than one Flow collection. */}
        {(data.perCollection ?? []).length > 1 ? (
          <div style={{ marginBottom: 32 }}>
            <div style={{ fontSize: 14, letterSpacing: "0.15em", color: "var(--rpc-text-secondary)", marginBottom: 16, textTransform: "uppercase" }}>Across Flow Collections</div>
            <div style={{ display: "grid", gridTemplateColumns: `repeat(${Math.min(data.perCollection.length, 5)}, minmax(0, 1fr))`, gap: 12 }}>
              {data.perCollection.map((c) => (
                <div key={c.slug} style={{ border: "1px solid var(--rpc-border)", borderRadius: 8, background: "var(--rpc-surface)", padding: "14px 12px", textAlign: "center" }}>
                  <div style={{ fontSize: 12, color: "var(--rpc-text-secondary)", fontFamily: "monospace", textTransform: "uppercase", letterSpacing: "0.04em", marginBottom: 8, minHeight: 30 }}>{c.name}</div>
                  <div style={{ fontSize: 22, fontWeight: 900, color: "var(--rpc-text-primary)" }}>{c.moments.toLocaleString("en-US")}</div>
                  <div style={{ fontSize: 11, color: "var(--rpc-text-secondary)", marginBottom: 6 }}>moments</div>
                  {c.market_closed_at ? (
                    <div style={{ fontSize: 11, fontWeight: 700, color: "var(--rpc-text-secondary)", fontFamily: "monospace", lineHeight: 1.3 }}>
                      market closed<br />
                      <span style={{ fontWeight: 400 }}>{formatClosedOn(String(c.market_closed_at).slice(0, 10))}</span>
                    </div>
                  ) : (
                    // Same basis as the headline: total − stale, with the stale
                    // share disclosed. The card printed Top Shot $87,785 (raw)
                    // under a $50,223 headline for the same wallet (2026-09-06).
                    (() => {
                      const h = shareHeadline({ totalFmv: c.fmv, staleFmv: c.stale_fmv, staleCount: c.stale_count })
                      return (
                        <>
                          <div style={{ fontSize: 13, fontWeight: 700, color: "var(--rpc-red-text)", fontFamily: "monospace" }}>
                            {shareCollectionFmvLabel(h.live, c.moments)}
                          </div>
                          {h.stale > 0 ? (
                            <div style={{ fontSize: 10, color: "var(--rpc-text-secondary)", fontFamily: "monospace", marginTop: 2 }}>
                              + {shareCollectionFmvLabel(h.stale, 1)} stale
                            </div>
                          ) : null}
                        </>
                      )
                    })()
                  )}
                </div>
              ))}
            </div>
          </div>
        ) : null}

        {/* Top 5 moments */}
        <div style={{ marginBottom: 32 }}>
          <div style={{ fontSize: 14, letterSpacing: "0.15em", color: "var(--rpc-text-secondary)", marginBottom: 16, textTransform: "uppercase" }}>Top Moments by FMV</div>
          <div {...scrollRegion("Top moments by FMV")} style={{ display: "flex", gap: 12, overflowX: "auto" }}>
            {data.topMoments.map((m, i) => (
              <div key={i} style={{ flex: "0 0 160px", border: "1px solid var(--rpc-border)", borderRadius: 8, background: "var(--rpc-surface)", overflow: "hidden" }}>
                {m.thumbnailUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={proxyIpfsImageUrl(m.thumbnailUrl, 320) ?? undefined} alt={m.playerName} style={{ width: "100%", height: 120, objectFit: "cover" }} />
                ) : (
                  <div style={{ width: "100%", height: 120, background: "var(--rpc-surface)", display: "flex", alignItems: "center", justifyContent: "center", color: "var(--rpc-text-muted)", fontSize: 32 }}>?</div>
                )}
                <div style={{ padding: "10px 12px" }}>
                  <div style={{ fontWeight: 700, fontSize: 14, color: "var(--rpc-text-primary)", marginBottom: 2 }}>{m.playerName}</div>
                  <div style={{ fontSize: 11, color: accentText(TIER_COLORS[m.tier?.toLowerCase()]) ?? "var(--tier-common-text)", fontFamily: "monospace" }}>{m.tier}</div>
                  <div style={{ fontSize: 11, color: "var(--rpc-text-secondary)", fontFamily: "monospace", marginTop: 2 }}>{m.setName}</div>
                  <div style={{ fontSize: 16, fontWeight: 800, color: "var(--rpc-red-text)", marginTop: 6 }}>${m.fmv.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</div>
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* Rarest moment highlight — lowest mint count in the bag. */}
        {data.rarest ? (
          <div style={{ marginBottom: 32 }}>
            <div style={{ fontSize: 14, letterSpacing: "0.15em", color: "var(--rpc-text-secondary)", marginBottom: 16, textTransform: "uppercase" }}>Rarest Moment</div>
            {/* flexWrap + minWidth 0: at 320px the price block drops to its own
                line instead of widening the page (mobile sweep, 2026-09-25). */}
            <div style={{ display: "flex", flexWrap: "wrap", gap: 16, alignItems: "center", border: "1px solid var(--rpc-border)", borderRadius: 10, background: "linear-gradient(180deg, rgba(255,215,0,0.06) 0%, var(--rpc-black) 100%)", padding: 16 }}>
              {data.rarest.thumbnailUrl ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={proxyIpfsImageUrl(data.rarest.thumbnailUrl, 320) ?? undefined} alt={data.rarest.playerName} style={{ width: 96, height: 96, objectFit: "cover", borderRadius: 8, flex: "0 0 96px" }} />
              ) : (
                <div style={{ width: 96, height: 96, background: "var(--rpc-surface)", borderRadius: 8, display: "flex", alignItems: "center", justifyContent: "center", color: "var(--rpc-text-muted)", fontSize: 28, flex: "0 0 96px" }}>?</div>
              )}
              <div style={{ flex: "1 1 140px", minWidth: 0 }}>
                <div style={{ fontWeight: 800, fontSize: 20, color: "var(--rpc-text-primary)" }}>{data.rarest.playerName}</div>
                <div style={{ fontSize: 13, color: "var(--rpc-text-secondary)", fontFamily: "monospace", marginTop: 2 }}>{data.rarest.setName}</div>
                <div style={{ fontSize: 13, color: accentText(TIER_COLORS[data.rarest.tier?.toLowerCase() ?? ""]) ?? "var(--tier-common-text)", fontFamily: "monospace", marginTop: 4 }}>
                  {data.rarest.tier ?? ""}
                  {data.rarest.serial != null && data.rarest.mintCount != null
                    ? `  ·  #${data.rarest.serial} / ${data.rarest.mintCount}`
                    : data.rarest.mintCount != null
                      ? `  ·  /${data.rarest.mintCount}`
                      : ""}
                </div>
              </div>
              <div style={{ textAlign: "right" }}>
                <div style={{ fontSize: 20, fontWeight: 800, color: "var(--rpc-red-text)", fontFamily: "monospace" }}>{shareMomentFmvLabel(data.rarest.fmv)}</div>
                <div style={{ fontSize: 11, color: "var(--rpc-text-secondary)" }}>FMV</div>
              </div>
            </div>
          </div>
        ) : null}

        {/* Series breakdown bar */}
        <div style={{ marginBottom: 32 }}>
          <div style={{ fontSize: 14, letterSpacing: "0.15em", color: "var(--rpc-text-secondary)", marginBottom: 12, textTransform: "uppercase" }}>{seriesHeading}</div>
          {/* overflowX auto + a 40px floor per bar: nine bars fill a desktop
              row and scroll on a phone instead of widening the page (the full
              labels pushed the layout viewport to 457px on 2026-09-25). */}
          <div {...scrollRegion("Series breakdown")} style={{ display: "flex", gap: 8, alignItems: "end", height: 80, overflowX: "auto", paddingBottom: 2 }}>
            {seriesEntries.map(([label, count]) => (
              <div key={label} title={label} style={{ flex: "1 0 40px", minWidth: 0, display: "flex", flexDirection: "column", alignItems: "center", gap: 4 }}>
                <div style={{ fontSize: 11, fontFamily: "monospace", color: "var(--rpc-text-secondary)" }}>{count}</div>
                <div style={{ width: "100%", height: Math.max(8, (count / maxSeries) * 60), background: "var(--rpc-red)", borderRadius: 3, opacity: 0.8 }} />
                <div style={{ fontSize: 10, fontFamily: "monospace", color: "var(--rpc-text-muted)", whiteSpace: "nowrap" }}>{compactSeriesLabel(label)}</div>
              </div>
            ))}
          </div>
        </div>

        {/* Conversion CTA — a free account, no paywall or "beta" framing (2026-11-16: "free during beta" implied a later paid tier) */}
        <div
          style={{
            marginBottom: 28,
            padding: "24px 20px",
            border: "1px solid var(--rpc-red)",
            borderRadius: 12,
            background: "linear-gradient(180deg, rgba(224,58,47,0.08) 0%, rgba(224,58,47,0.02) 100%)",
            textAlign: "center",
          }}
        >
          <div style={{ fontSize: 13, letterSpacing: "0.12em", color: "var(--rpc-red-text)", textTransform: "uppercase", fontWeight: 700, marginBottom: 8 }}>
            Free account
          </div>
          <div style={{ fontSize: 16, color: "var(--rpc-text-secondary)", lineHeight: 1.5, maxWidth: 540, margin: "0 auto 16px" }}>
            This is a snapshot. If it&apos;s your wallet, a free account saves it, tracks its FMV over time, badges and set completion, and sends price alerts on the moments you watch. A friend&apos;s? With a free account you can Follow it instead, to see their buys and sells without adding it to your collection.
          </div>
          <ShareSignUpLink wallet={wallet} />
        </div>

        {/* Action buttons */}
        <div style={{ display: "flex", gap: 12, justifyContent: "center", flexWrap: "wrap", marginBottom: 32 }}>
          <ShareButton wallet={wallet} />
          <a
            href={`/share/${encodeURIComponent(wallet)}/top9`}
            data-testid="share-top9-link"
            style={{ padding: "12px 24px", border: "1px solid var(--rpc-red)", borderRadius: 8, color: "var(--rpc-red-text)", fontWeight: 700, fontSize: 14, textDecoration: "none", letterSpacing: "0.04em" }}
          >
            Top 9 card
          </a>
          <SaveToCollectionCTA wallet={wallet} owner={owner.startsWith("@") ? owner : truncateAddressForDisplay(owner)} />
          <a
            href={`/insights/tc-report?wallet=${encodeURIComponent(wallet)}`}
            style={{ padding: "12px 24px", border: "1px solid var(--rpc-red)", borderRadius: 8, color: "var(--rpc-red-text)", fontWeight: 700, fontSize: 14, textDecoration: "none", letterSpacing: "0.04em" }}
          >
            Run the full report →
          </a>
          <a
            href={fullCollectionHref(data.perCollection, wallet)}
            style={{ padding: "12px 24px", border: "1px solid var(--rpc-border)", borderRadius: 8, color: "var(--rpc-text-secondary)", fontWeight: 700, fontSize: 14, textDecoration: "none", letterSpacing: "0.04em" }}
          >
            View Full Collection
          </a>
        </div>

        {/* Email capture, no account needed. 2026-12-06: moved here from the slot
            directly under the Total FMV. Up there it read "Deal alerts · coming
            soon" above this wallet's own numbers and above three offers of a free
            account that already sends alerts: 126 shows since 10-25, one tap into
            the field. Fires email_capture_submitted. */}
        <DealWatchCapture wallet={wallet} />

        {/* Footer */}
        <div style={{ textAlign: "center", borderTop: "1px solid var(--rpc-border)", paddingTop: 24 }}>
          <div style={{ fontSize: 12, fontFamily: "monospace", color: "var(--rpc-text-muted)", letterSpacing: "0.1em" }}>rippackscity.com</div>
        </div>
      </div>
    </div>
  )
}

