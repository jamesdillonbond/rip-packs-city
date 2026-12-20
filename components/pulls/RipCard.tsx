// components/pulls/RipCard.tsx
//
// One rip on the Pulls feed (/insights/pulls): the pack, who opened it, the best pull, what the
// pulls are worth now, and the rip's rank against every other opened pack of the drop. No hooks,
// so the server rip page and the client feed render the same card.
//
// Honesty: a rip whose drop has fewer than 20 valued opens shows NO rank (never "Top 100%"); a
// drop with no price shows no multiple; a market-price multiple says "pack price now", never
// passing for the drop price. FMV confidence is never shown (Trevor's rule, 2026-10-18).

import Link from "next/link"
import {
  fmtUsd,
  hitHref,
  openerName,
  packHref,
  pctLabel,
  priceLabel,
  pullThumb,
  pullUnit,
  pullsCollectionLabel,
  ripBadge,
  ripHref,
  type PullRow,
} from "@/lib/insights/pulls-board"

const PT_TIME = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/Los_Angeles",
  month: "short",
  day: "numeric",
  hour: "numeric",
  minute: "2-digit",
})
export function fmtOpened(iso: string): string {
  const d = new Date(iso)
  return Number.isFinite(d.getTime()) ? `${PT_TIME.format(d)} PT` : "—"
}

function tierWord(t: string | null): string | null {
  if (!t) return null
  return t.charAt(0).toUpperCase() + t.slice(1).toLowerCase()
}

export default function RipCard({ r, showShare = true }: { r: PullRow; showShare?: boolean }) {
  const rank = pctLabel(r.pct)
  const badge = ripBadge(r.pct)
  const hit = r.hit
  const hHref = hitHref(r.collection, hit)
  const pHref = packHref(r)
  const share = ripHref(r)
  const price = priceLabel(r)
  return (
    <article
      style={{
        display: "flex",
        gap: 12,
        padding: 14,
        background: "var(--rpc-surface-raised)",
        border: "1px solid var(--rpc-border)",
        borderLeft: badge ? "4px solid var(--rpc-red)" : "1px solid var(--rpc-border)",
        borderRadius: 8,
        minWidth: 0,
      }}
    >
      <div style={{ width: 72, height: 72, flex: "0 0 72px", borderRadius: 6, overflow: "hidden", background: "var(--rpc-bg-elev)" }}>
        {hit?.thumb ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={pullThumb(hit.thumb, 72) ?? hit.thumb} alt={hit.name} width={72} height={72} loading="lazy" style={{ width: 72, height: 72, objectFit: "cover" }} />
        ) : null}
      </div>
      <div style={{ minWidth: 0, flex: 1 }}>
        <div style={{ display: "flex", justifyContent: "space-between", gap: 8, alignItems: "baseline" }}>
          <div style={{ fontFamily: "var(--font-mono)", fontSize: 11, color: "var(--rpc-text-muted)", textTransform: "uppercase", letterSpacing: "0.06em" }}>
            {pullsCollectionLabel(r.collection)} · {fmtOpened(r.opened_at)}
          </div>
          <div style={{ fontFamily: "var(--font-display)", fontWeight: 900, fontSize: 20, whiteSpace: "nowrap", color: "var(--rpc-text-primary)" }}>
            {fmtUsd(r.value_usd)}
          </div>
        </div>
        <div style={{ fontWeight: 700, color: "var(--rpc-text-primary)", overflowWrap: "anywhere" }}>
          {hit ? (hHref ? <Link href={hHref} style={{ color: "inherit" }}>{hit.name}</Link> : hit.name) : "Pulls not named yet"}
          {hit?.fmv_usd != null ? <span style={{ color: "var(--rpc-text-muted)", fontWeight: 400 }}> · {fmtUsd(hit.fmv_usd)}</span> : null}
        </div>
        {hit ? (
          <div style={{ fontSize: 13, color: "var(--rpc-text-secondary)", overflowWrap: "anywhere" }}>
            {[hit.set, tierWord(hit.tier), hit.serial != null ? `#${hit.serial}${hit.circ != null ? `/${hit.circ}` : ""}` : null].filter(Boolean).join(" · ")}
          </div>
        ) : null}
        <div style={{ fontSize: 13, color: "var(--rpc-text-secondary)", marginTop: 4, overflowWrap: "anywhere" }}>
          {pHref ? <Link href={pHref} style={{ color: "inherit" }}>{r.pack ?? "Pack"}</Link> : r.pack ?? "Pack"}
          {r.pulls != null ? ` · ${r.pulls} ${pullUnit(r.collection, r.pulls)}` : ""} · opened by <strong>{openerName(r)}</strong>
        </div>
        <div style={{ display: "flex", flexWrap: "wrap", gap: 8, marginTop: 8, alignItems: "center" }}>
          {rank ? (
            <span
              title={r.drop_opens != null ? `Ranked against ${r.drop_opens.toLocaleString("en-US")} opened packs of this drop` : undefined}
              style={{ fontFamily: "var(--font-mono)", fontSize: 12, padding: "2px 8px", borderRadius: 4, background: badge ? "var(--rpc-red-bg)" : "var(--rpc-bg-elev)", color: badge ? "var(--rpc-red-text)" : "var(--rpc-text-secondary)", border: "1px solid var(--rpc-border)" }}
            >
              {badge === "gem" ? "💎 " : badge === "fire" ? "🔥 " : ""}
              {rank} of {r.drop_opens != null ? r.drop_opens.toLocaleString("en-US") : ""} rips
            </span>
          ) : null}
          {r.mult != null && price ? (
            <span style={{ fontFamily: "var(--font-mono)", fontSize: 12, color: "var(--rpc-text-secondary)" }}>
              {r.mult.toFixed(r.mult >= 10 ? 0 : 1)}× the {price}
            </span>
          ) : null}
          {showShare && share ? (
            <Link href={share} style={{ fontFamily: "var(--font-mono)", fontSize: 12, color: "var(--rpc-red-text)", marginLeft: "auto" }}>
              See the rip ›
            </Link>
          ) : null}
        </div>
      </div>
    </article>
  )
}
