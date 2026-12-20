// app/insights/pulls/[collection]/[pack]/page.tsx
//
// One rip, every pull — the share page behind the Pulls feed. SERVER component. Reads
// get_public_pack_rip through fetchBoardForPage (the page never imports a client), and sets its
// own share card (/api/og/pulls/<collection>/<pack>).
//
// Three states, never two: a failed read renders the degraded notice and "couldn't load"; an
// unknown or still-sealed pack is a 404 (nothing about a sealed pack is ever shown); a found rip
// renders. Rip pages are noindex: thousands of thin pages a day would only dilute the feed.

import type { Metadata } from "next"
import Link from "next/link"
import { notFound } from "next/navigation"
import DegradedDataNotice from "@/components/insights/DegradedDataNotice"
import RipCard, { fmtOpened } from "@/components/pulls/RipCard"
import { boardStatus, summarizeDegraded } from "@/lib/insights/board-status"
import { fetchBoardForPage } from "@/lib/insights/board-page-fetch"
import { toDbSlug } from "@/lib/collections"
import { OG_INHERITED, TWITTER_INHERITED } from "@/lib/seo"
import { fetchPackRip } from "@/lib/insights/pulls-fetch"
import {
  fmtUsd,
  hitHref,
  pctLabel,
  pullThumb,
  pullUnit,
  pullsCollectionLabel,
  type PackRip,
} from "@/lib/insights/pulls-board"

export const revalidate = 600

const SITE_URL = process.env.NEXT_PUBLIC_SITE_URL || "https://www.rippackscity.com"

type Params = { collection: string; pack: string }

async function load(p: Params) {
  const dbSlug = toDbSlug(p.collection)
  if (!dbSlug) return { dbSlug: null, rip: null, ok: true }
  const { data, ok } = await fetchBoardForPage<{ rip: PackRip | null }>("Rip", { rip: null }, (db) => fetchPackRip(db, dbSlug, p.pack))
  return { dbSlug, rip: data.rip, ok }
}

export async function generateMetadata({ params }: { params: Promise<Params> }): Promise<Metadata> {
  const p = await params
  const { rip, ok } = await load(p)
  // A failed read gets the generic title (no subject claimed either way); the page renders the degraded notice.
  const known = ok ? rip : null
  const url = `${SITE_URL}/insights/pulls/${p.collection}/${encodeURIComponent(p.pack)}`
  const og = `${SITE_URL}/api/og/pulls/${p.collection}/${encodeURIComponent(p.pack)}`
  const rank = known ? pctLabel(known.pct) : null
  const title = known
    ? `${known.pack ?? "Pack"} rip — ${fmtUsd(known.value_usd)}${known.hit ? `, ${known.hit.name}` : ""}`
    : "A pack rip — Rip Packs City"
  const description = known
    ? `${known.hit ? `Best pull: ${known.hit.name}. ` : ""}Pulls worth ${fmtUsd(known.value_usd)} now${rank && known.drop_opens ? ` — ${rank} of ${known.drop_opens.toLocaleString("en-US")} rips of this pack` : ""}.`
    : "Every pull in an opened pack, valued at today's fair market value and ranked against every rip of the same pack."
  return {
    title,
    description,
    robots: { index: false, follow: true },
    alternates: { canonical: url },
    openGraph: { ...OG_INHERITED, title, description, url, siteName: "Rip Packs City", images: [{ url: og, width: 1200, height: 630, alt: title }], type: "website" },
    twitter: { ...TWITTER_INHERITED, card: "summary_large_image", title, description, images: [og], creator: "@RipPacksCity" },
  }
}

export default async function RipPage({ params }: { params: Promise<Params> }) {
  const p = await params
  const { dbSlug, rip, ok } = await load(p)
  if (!dbSlug) notFound()
  if (ok && !rip) notFound()

  return (
    <>
      <DegradedDataNotice summary={summarizeDegraded([boardStatus("Rip", ok)])} />
      <main style={{ minHeight: "100vh", background: "var(--rpc-surface)", color: "var(--rpc-text-primary)", padding: "28px 16px 64px" }}>
        <div style={{ maxWidth: 820, margin: "0 auto" }}>
          <div style={{ fontFamily: "var(--font-mono)", fontSize: 12, marginBottom: 6 }}>
            <Link href="/insights/pulls" style={{ color: "var(--rpc-red-text)" }}>‹ Pulls</Link>
          </div>
          {!rip ? (
            <div role="alert" style={{ padding: 16, borderRadius: 8, border: "1px solid var(--rpc-danger)", background: "var(--rpc-surface-raised)" }}>
              We couldn&apos;t load this rip just now. Try again in a few minutes.
            </div>
          ) : (
            <>
              <h1 style={{ fontFamily: "var(--font-display)", fontWeight: 900, fontSize: 30, textTransform: "uppercase", lineHeight: 1.05, margin: "0 0 6px" }}>
                {rip.pack ?? "Pack"}
              </h1>
              <div style={{ fontFamily: "var(--font-mono)", fontSize: 12, color: "var(--rpc-text-muted)", marginBottom: 16 }}>
                {pullsCollectionLabel(rip.collection)} · opened {fmtOpened(rip.opened_at)}
              </div>
              <RipCard r={rip} showShare={false} />

              <h2 style={{ fontFamily: "var(--font-display)", fontWeight: 900, fontSize: 18, textTransform: "uppercase", margin: "24px 0 10px" }}>
                Every pull{rip.pull_list.length ? ` · ${rip.pull_list.length} ${pullUnit(rip.collection, rip.pull_list.length)}` : ""}
              </h2>
              {rip.pull_list.length === 0 ? (
                <p style={{ color: "var(--rpc-text-secondary)" }}>
                  We know this pack&apos;s value but haven&apos;t named its {pullUnit(rip.collection, 2).toLowerCase()} yet.
                </p>
              ) : (
                <ul style={{ listStyle: "none", padding: 0, margin: 0, border: "1px solid var(--rpc-border)", borderRadius: 8 }}>
                  {rip.pull_list.map((h, i) => {
                    const href = hitHref(rip.collection, h)
                    return (
                      <li key={`${h.link_key ?? h.name}-${i}`} style={{ display: "flex", gap: 12, alignItems: "center", padding: "10px 12px", borderTop: i ? "1px solid var(--rpc-border-subtle)" : "none" }}>
                        <div style={{ width: 44, height: 44, flex: "0 0 44px", borderRadius: 4, overflow: "hidden", background: "var(--rpc-bg-elev)" }}>
                          {h.thumb ? (
                            // eslint-disable-next-line @next/next/no-img-element
                            <img src={pullThumb(h.thumb, 44) ?? h.thumb} alt={h.name} width={44} height={44} loading="lazy" style={{ width: 44, height: 44, objectFit: "cover" }} />
                          ) : null}
                        </div>
                        <div style={{ minWidth: 0, flex: 1 }}>
                          <div style={{ fontWeight: 700, overflowWrap: "anywhere" }}>
                            {href ? <Link href={href} style={{ color: "inherit" }}>{h.name}</Link> : h.name}
                          </div>
                          <div style={{ fontSize: 13, color: "var(--rpc-text-secondary)", overflowWrap: "anywhere" }}>
                            {[h.set, h.tier ? h.tier.charAt(0).toUpperCase() + h.tier.slice(1).toLowerCase() : null, h.serial != null ? `#${h.serial}${h.circ != null ? `/${h.circ}` : ""}` : null].filter(Boolean).join(" · ")}
                          </div>
                        </div>
                        <div style={{ fontFamily: "var(--font-display)", fontWeight: 900, whiteSpace: "nowrap" }}>{fmtUsd(h.fmv_usd)}</div>
                      </li>
                    )
                  })}
                </ul>
              )}
              <p style={{ color: "var(--rpc-text-muted)", fontSize: 12, lineHeight: 1.5, marginTop: 20 }}>
                Values are what each pull is worth now, not when the pack was opened. The rank compares this rip with every opened pack of
                the same drop we have valued.
              </p>
            </>
          )}
        </div>
      </main>
    </>
  )
}
