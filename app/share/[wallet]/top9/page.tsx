import Link from "next/link"
import type { Metadata } from "next"
import { cache } from "react"
import { notFound } from "next/navigation"
import { OG_INHERITED } from "@/lib/seo"
import { isSupportedAddress, normalizeAddress } from "@/lib/address"
import { resolveUsernames, nameKey } from "@/lib/flowty-username"
import { fetchTopNine, serialLabel, topNineItemHref, topNineMoney } from "@/lib/share/top-nine"
import { pullThumb } from "@/lib/insights/pulls-board"
import TopNineShareButton from "./TopNineShareButton"
import ShareStillReading from "../ShareStillReading"

// /share/<wallet>/top9 — a collector's nine most valuable Moments/Pins at today's prices, made to
// be posted (2026-12-20, Trevor: "Yes do it all" on the Rare Candy intel's "My Top 9"). Its card is
// /api/og/share/top9. A failed read says so; a wallet with nothing valued says that, never "$0".

// Per request since 2027-01-01 (was 300 s): the page re-renders itself as each collection finishes reading.
export const dynamic = "force-dynamic"

function siteUrl() {
  return process.env.NEXT_PUBLIC_SITE_URL || "https://www.rippackscity.com"
}

const readTopNine = cache((wallet: string) => fetchTopNine(wallet))

async function ownerLabel(wallet: string): Promise<string> {
  try {
    const names = await resolveUsernames([wallet])
    const h = names.get(nameKey(wallet))
    if (h) return `@${h.replace(/^@/, "")}`
  } catch {
    /* fall back to the address */
  }
  return wallet
}

export async function generateMetadata(props: { params: Promise<{ wallet: string }> }): Promise<Metadata> {
  const { wallet: raw } = await props.params
  const wallet = decodeURIComponent(raw)
  if (!isSupportedAddress(wallet)) return { robots: { index: false, follow: false } }
  const norm = normalizeAddress(wallet)
  const who = await ownerLabel(norm)
  const title = `Top 9 — ${who}`
  const description = `${who}'s nine most valuable collectibles at today's prices, on Rip Packs City.`
  const ogImage = `${siteUrl()}/api/og/share/top9?wallet=${encodeURIComponent(norm)}`
  const url = `${siteUrl()}/share/${encodeURIComponent(norm)}/top9`
  return {
    title,
    description,
    alternates: { canonical: url },
    // A share card, not a page to rank: the wallet's own /share page is the indexable one.
    robots: { index: false, follow: true },
    openGraph: { ...OG_INHERITED, title, description, url, type: "website", siteName: "Rip Packs City", images: [{ url: ogImage, width: 1200, height: 630, alt: title }] },
    twitter: { card: "summary_large_image", site: "@RipPacksCity", creator: "@RipPacksCity", title, description, images: [{ url: ogImage, alt: title }] },
  }
}

export default async function TopNinePage(props: { params: Promise<{ wallet: string }> }) {
  const { wallet: raw } = await props.params
  const decoded = decodeURIComponent(raw)
  if (!isSupportedAddress(decoded)) notFound()
  const wallet = normalizeAddress(decoded)
  const [res, who] = await Promise.all([readTopNine(wallet), ownerLabel(wallet)])

  return (
    <div style={{ minHeight: "100vh", background: "var(--rpc-black)", color: "var(--rpc-text-primary)", fontFamily: "var(--font-display)", padding: "32px 16px" }}>
      <div style={{ maxWidth: 900, margin: "0 auto" }}>
        <div style={{ fontWeight: 900, fontSize: 22, letterSpacing: "0.08em", color: "var(--rpc-red-text)" }}>RIP PACKS CITY</div>
        <h1 style={{ margin: "18px 0 4px", fontWeight: 900, fontSize: 44, letterSpacing: "0.02em" }}>Top 9</h1>
        <div title={who === wallet ? undefined : wallet} style={{ fontFamily: "var(--font-mono)", fontSize: 14, color: "var(--rpc-text-secondary)", overflowWrap: "anywhere" }}>
          {who} · most valuable{res.ok && res.unread.length > 0 ? " so far," : ""} at today&apos;s prices
        </div>
        {res.ok && res.unread.length > 0 ? <ShareStillReading wallet={wallet} names={res.unread} /> : null}

        {!res.ok ? (
          <p data-testid="top9-unavailable" style={{ marginTop: 24, fontFamily: "var(--font-mono)", fontSize: 13, color: "var(--rpc-text-muted)" }}>
            Couldn&apos;t load this collection right now. That says nothing about what it holds — reload to try again.
          </p>
        ) : res.items.length === 0 ? (
          <p data-testid="top9-empty" style={{ marginTop: 24, fontFamily: "var(--font-mono)", fontSize: 13, color: "var(--rpc-text-muted)" }}>
            Nothing valued to show yet. If this wallet was just added, its collection may still be loading — check{" "}
            <Link prefetch={false} href={`/share/${encodeURIComponent(wallet)}`} style={{ color: "var(--rpc-red-text)" }}>its collection card</Link>.
          </p>
        ) : (
          <ol data-testid="top9-grid" style={{ listStyle: "none", padding: 0, margin: "24px 0 0", display: "grid", gridTemplateColumns: "repeat(3, minmax(0, 1fr))", gap: 10 }}>
            {res.items.map((it, i) => {
              const href = topNineItemHref(it)
              const img = pullThumb(it.image, 240)
              const body = (
                <>
                  <div style={{ aspectRatio: "1 / 1", background: "var(--rpc-surface-raised, var(--rpc-surface))", display: "flex", alignItems: "center", justifyContent: "center", borderRadius: 6, overflow: "hidden" }}>
                    {img ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={img} alt={it.name} loading={i < 3 ? "eager" : "lazy"} style={{ width: "100%", height: "100%", objectFit: "contain" }} />
                    ) : (
                      <span style={{ fontSize: 28, fontWeight: 900, color: "var(--rpc-text-muted)" }}>{i + 1}</span>
                    )}
                  </div>
                  <div style={{ marginTop: 6, fontWeight: 800, fontSize: 14, lineHeight: 1.15, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{it.name}</div>
                  {it.set && it.set !== it.name && <div style={{ fontFamily: "var(--font-mono)", fontSize: 10, color: "var(--rpc-text-muted)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{it.set}</div>}
                  <div style={{ display: "flex", justifyContent: "space-between", gap: 4, fontFamily: "var(--font-mono)", fontSize: 11, color: "var(--rpc-text-secondary)", flexWrap: "wrap" }}>
                    <span>{serialLabel(it) ?? ""}</span>
                    <span style={{ color: "var(--rpc-text-primary)" }}>{topNineMoney(it.fmv_usd) ?? ""}</span>
                  </div>
                </>
              )
              return (
                <li key={i} style={{ background: "var(--rpc-surface)", border: "1px solid var(--rpc-border-subtle)", borderRadius: 8, padding: 8, minWidth: 0 }}>
                  {href ? <Link href={href} style={{ color: "inherit", textDecoration: "none", display: "block" }}>{body}</Link> : body}
                </li>
              )
            })}
          </ol>
        )}

        <div style={{ display: "flex", gap: 12, flexWrap: "wrap", marginTop: 24 }}>
          {res.ok && res.items.length > 0 && <TopNineShareButton wallet={wallet} />}
          <Link prefetch={false} href={`/share/${encodeURIComponent(wallet)}`} style={{ padding: "12px 24px", border: "1px solid var(--rpc-border)", borderRadius: 8, color: "var(--rpc-text-secondary)", fontWeight: 700, fontSize: 14, textDecoration: "none" }}>
            Full collection card
          </Link>
        </div>
        <p style={{ marginTop: 16, fontFamily: "var(--font-mono)", fontSize: 10, color: "var(--rpc-text-muted)" }}>
          Values are Rip Packs City&apos;s fair market value today, not what was paid.
        </p>
      </div>
    </div>
  )
}
