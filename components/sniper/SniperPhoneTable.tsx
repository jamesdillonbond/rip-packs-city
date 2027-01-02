"use client"

// components/sniper/SniperPhoneTable.tsx
//
// The Sniper's deals on a phone: one table, two short lines a row.
//
// 2027-01-02 (Trevor, on his phone: "too noisy … the assets need to take less space
// vertically with a cleaner table"). Until then each deal was a card about 150px tall that
// repeated its own labels ("Adj. FMV", "Listed", "Not owned", "net … after 5% fee"); two fit
// on a screen. The labels are column headings now, stated once.
//
// What a row may leave out, and what it may not:
//  · The fee-net margin stays on every row (the discount is gross; see NetOfFeesNote).
//  · A Disney Pinnacle price drop says "recent sales" under its comparison price: that figure
//    is the median of sales, never an FMV.
//  · Owned copies are marked on the picture (✓2). "Not owned" is not written on every row, so a board whose
//    ownership read FAILED says so once, under the table (SniperClient), or a blank would
//    read as "you own none".
//  · No tier word for Common: it is the default, and read out to screen readers.

import type { CSSProperties } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import SpecialSerialGlyph from "@/components/SpecialSerialGlyph"
import SerialFmvBadge from "@/components/SerialFmvBadge"
import NetOfFeesNote from "@/components/sniper/NetOfFeesNote"
import { AUTOGRAPH_BADGE_SLUG, AUTOGRAPH_BADGE_TITLE } from "@/lib/autographs"
import { accentText, textSafeChip } from "@/lib/accent-text"
import { CHAIN_LABEL } from "@/lib/ufc-aptos"
import { proxyIpfsImageUrl } from "@/lib/ipfs-media"
import { serialSignalTag } from "@/lib/sniper-serial-badge"
import {
  discountColor,
  fmt,
  fmtDiscount,
  fmvDisplay,
  resolveDapperUrl,
  resolveTierColor,
  resolveViewUrl,
  sniperRowId,
  timeAgo,
  trackClick,
  variantColor,
} from "@/lib/sniper/helpers"
import type { SniperDeal } from "@/lib/sniper/types"

/** What is known about the reader's copies of a deal's edition. */
export type OwnState =
  | { kind: "off" }
  | { kind: "unknown"; why: string }
  | { kind: "none" }
  | { kind: "owned"; owned: number; locked: number }

/** A price in a 62px column: cents under $1,000, whole dollars from there. */
function colUsd(n: number): string {
  return n >= 1000 ? `$${fmt(n, 0)}` : `$${fmt(n)}`
}

/** "rookie_year" → "rookie year"; the autograph slug has its own written name. */
function badgeName(slug: string): string {
  return slug === AUTOGRAPH_BADGE_SLUG ? AUTOGRAPH_BADGE_TITLE : slug.replace(/[_-]+/g, " ")
}

export default function SniperPhoneTable({
  deals, collectionSlug, feedCollection, isPinnacle, asksBoard, isAllDay, dealHref, ownState, resaleAt,
}: {
  deals: SniperDeal[]
  collectionSlug: string
  feedCollection: string
  isPinnacle: boolean
  /** Every open ask, most ABOVE FMV (UFC Strike): the last column is not a discount there. */
  asksBoard: boolean
  isAllDay: boolean
  dealHref: (d: SniperDeal) => string
  ownState: (d: SniperDeal) => OwnState
  resaleAt: (d: SniperDeal) => string | undefined
}) {
  const router = useRouter()
  return (
    <table className="rpc-snt" aria-label={isPinnacle ? "Listed pins" : "Listed deals"}>
      <thead>
        <tr>
          <th scope="col">{isPinnacle ? "Pin" : "Moment"}</th>
          <th scope="col" className="rpc-snt-n">Ask</th>
          <th scope="col" className="rpc-snt-n">{isPinnacle ? "Against" : "Adj. FMV"}</th>
          <th scope="col" className="rpc-snt-n">{asksBoard ? "vs FMV" : "Off"}</th>
        </tr>
      </thead>
      <tbody data-testid="sniper-cards">
        {deals.map((deal) => {
          const tierColor = isPinnacle ? variantColor(deal.tier) : resolveTierColor(deal.tier, isAllDay)
          const tierWord = isPinnacle ? deal.tier : deal.tier.charAt(0) + deal.tier.slice(1).toLowerCase()
          const plainTier = !isPinnacle && deal.tier.toUpperCase() === "COMMON"
          const own = ownState(deal)
          const buyUrl = resolveViewUrl(deal, feedCollection)
          const listingUrl = buyUrl ?? resolveDapperUrl(deal, feedCollection)
          const signal = deal.isJersey ? "jersey" : deal.isSpecialSerial ? serialSignalTag(deal.serialSignal) : null
          const badges = !isPinnacle && deal.hasBadge ? Array.from(new Set(deal.badgeSlugs)).map(badgeName) : []
          const parallel = !isPinnacle && deal.parallel && deal.parallel !== "Base" ? deal.parallel : null
          const where = [deal.setName, deal.seriesName].filter(Boolean).join(" · ")
          return (
            <tr
              key={`m-${deal.source}-${sniperRowId(deal)}-${deal.listingResourceID}`}
              // The name and the picture are links; the row is the same target made larger.
              onClick={(e) => {
                if ((e.target as HTMLElement).closest("a,button")) return
                router.push(dealHref(deal))
              }}
            >
              <td>
                <div className="rpc-snt-m">
                  <Link
                    href={dealHref(deal)}
                    prefetch={false}
                    aria-label={own.kind === "owned" ? `${deal.playerName}, you own ${own.owned}` : deal.playerName}
                    className="rpc-snt-pic"
                    style={{ "--tier": tierColor } as CSSProperties}
                  >
                    {(deal.playerName || "?").trim().charAt(0).toUpperCase() || "?"}
                    {deal.thumbnailUrl ? (
                      <img
                        src={proxyIpfsImageUrl(deal.thumbnailUrl, 640) ?? undefined}
                        alt={deal.playerName}
                        width={36}
                        height={36}
                        loading="lazy"
                        onError={(e) => { (e.target as HTMLImageElement).style.display = "none" }}
                      />
                    ) : null}
                    {own.kind === "owned" && (
                      <span className="rpc-snt-own" title={`${own.owned} owned · ${own.locked} locked`}>
                        <span aria-hidden>✓</span>{own.owned}
                      </span>
                    )}
                  </Link>
                  <div className="rpc-snt-t">
                    <div className="rpc-snt-name">
                      <Link href={dealHref(deal)} prefetch={false}>{deal.playerName}</Link>
                      {badges.length > 0 && (
                        <span role="img" className="rpc-snt-star" aria-label={`Badges: ${badges.join(", ")}`} title={badges.join(", ")}>★</span>
                      )}
                    </div>
                    <div className="rpc-snt-sub">
                      {deal.chain && <span data-testid="chain-tag" data-chain={deal.chain} title={`Listed on ${CHAIN_LABEL[deal.chain]}${deal.venue ? ` · ${deal.venue}` : ""}`}>{CHAIN_LABEL[deal.chain]}{" · "}</span>}
                      <span className={plainTier ? "sr-only" : undefined} style={{ color: accentText(tierColor), fontWeight: 600 }}>{tierWord}</span>
                      {!plainTier && " · "}
                      {deal.serial > 0 && (
                        <>
                          <span className="rpc-snt-serial">
                            {signal ? <SpecialSerialGlyph tag={signal} size={11} collection={collectionSlug} /> : null}
                            #{deal.serial}
                          </span>
                          {" · "}
                        </>
                      )}
                      {parallel && <><span style={{ color: accentText("#c084fc") }}>{parallel}</span>{" · "}</>}
                      {where}
                    </div>
                  </div>
                </div>
              </td>
              <td className="rpc-snt-n">
                {listingUrl ? (
                  <a
                    href={listingUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="rpc-snt-buy"
                    aria-label={`$${fmt(deal.askPrice)}, view listing for ${deal.playerName}`}
                    onClick={(e) => {
                      e.stopPropagation()
                      trackClick(deal, null, { collection: feedCollection, href: listingUrl, linkKind: buyUrl ? "listing" : "dapper" })
                    }}
                  >
                    {colUsd(deal.askPrice)}<span aria-hidden>↗</span>
                  </a>
                ) : (
                  <span>{colUsd(deal.askPrice)}</span>
                )}
                <div className="rpc-snt-sub" title={isPinnacle ? "When our listing sweep last saw this listing live" : "When it was listed"}>
                  {timeAgo(deal.updatedAt).replace(/ ago$/, "")}
                </div>
              </td>
              <td className="rpc-snt-n">
                <span>{deal.adjustedFmv >= 1000 ? colUsd(deal.adjustedFmv) : fmvDisplay(deal.adjustedFmv)}</span>
                {deal.priceAnchor === "recent_sales" ? (
                  <div className="rpc-snt-sub" title="The median of this pin's sales in the last 30 days">recent sales</div>
                ) : deal.serialMult > 1 ? (
                  <div className="rpc-snt-sub" title={`Base FMV ${fmvDisplay(deal.baseFmv)} × ${deal.serialMult.toFixed(2)} for the serial`}>×{deal.serialMult.toFixed(2)}</div>
                ) : null}
                {deal.serialFmvEstimate ? <SerialFmvBadge data={deal.serialFmvEstimate} /> : null}
              </td>
              <td className="rpc-snt-n">
                <span style={{ color: textSafeChip(discountColor(deal.discount)).color ?? "var(--rpc-text-muted)", fontWeight: 700 }}>{fmtDiscount(deal.discount)}</span>
                {deal.netOfFees ? <div><NetOfFeesNote compact net={deal.netOfFees} resaleAt={resaleAt(deal)} /></div> : null}
              </td>
            </tr>
          )
        })}
      </tbody>
    </table>
  )
}
