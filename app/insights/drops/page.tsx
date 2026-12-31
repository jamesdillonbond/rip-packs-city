// app/insights/drops/page.tsx — "Pack drops this week". SERVER component: the pack calendar
// (lib/insights/drops-board.ts) read through the board-cache ladder (board `drops`, warmed every
// 15 min by /api/cron/refresh-insights-cache): fresh snapshot → live read → last snapshot under its
// own age → only then the degraded notice. Before 2026-12-06 the page read live on every render,
// and a deploy build whose read failed baked the notice in (lib/insights/drops-default.ts).
// Metadata in layout.tsx.
//
// Honesty: a failed read shows the degraded notice and NO list (never "no drops"); a source we
// could not read is named; a drop with no price says nothing about price.
//
// Pack facts (2026-12-07, Trevor: "We need the pack images and any other data points we know of"):
// every card shows what the calendar already carries for the drop — the pack's own art
// (image_url: Dapper's book / Panini's store), its size in the collection's own unit, tier or
// box/case, Panini's sport, and the publisher's own contents line (description). A field the source
// does not carry is left off the card: no stand-in art, no guessed size (Pinnacle capsules and
// Open Editions carry neither art nor a slot count today).
//
// Second pass (2026-12-07, "Keep going and improving this"): Pinnacle drops show up to three real
// pins from their OWN set (captioned as pins, not pack art) and the set's pin count; Panini open drops
// show the store's own supply left; Top Shot packs with a page show the two values that page states
// (value still sealed, typical pull) under its gates — no verdict against retail. A failed value
// read is said, never shown as no value.
import Link from "next/link"
import DegradedDataNotice from "@/components/insights/DegradedDataNotice"
import { FreshnessStamp } from "@/components/insights/FreshnessStamp"
import { readBoardOrLive } from "@/lib/insights/board-cache"
import { degradedFromSource } from "@/lib/insights/board-status"
import { fetchDropsDefault } from "@/lib/insights/drops-default"
import { orderDrops, dropStatusLine, dropSizeLabel, dropTags, supplyLabel, type DropsBoard, type DropsBoardItem } from "@/lib/insights/drops-board"
import { getCollection } from "@/lib/collections"
import { dropArtSources, pinArtPath } from "@/lib/insights/drop-art"
import ShowMoreItems from "@/components/ui/ShowMoreItems"

export const revalidate = 900

const SOURCE_NAMES: Record<string, string> = {
  nba: "NBA Top Shot",
  nfl: "NFL All Day",
  laliga: "LaLiga Golazos",
  disney: "Disney Pinnacle",
  pinnacle_oe: "Pinnacle Open Editions",
  panini: "Panini",
  candy: "Candy",
}

function usd(n: number): string {
  return "$" + n.toLocaleString("en-US", { maximumFractionDigits: n < 100 ? 2 : 0, minimumFractionDigits: n < 100 && n % 1 ? 2 : 0 })
}

function DropCard({ d }: { d: DropsBoardItem }) {
  const c = getCollection(d.collection.replace(/_/g, "-"))
  const size = dropSizeLabel(d)
  const tags = dropTags(d)
  const supply =
    typeof d.supply_left === "number" && typeof d.supply_total === "number"
      ? `${d.supply_left.toLocaleString("en-US")} of ${d.supply_total.toLocaleString("en-US")} left`
      : null
  const supplyLine = supplyLabel(d)
  const setPins = typeof d.set_pins === "number" && d.set_pins > 0 ? `${d.set_pins.toLocaleString("en-US")} ${d.set_pins === 1 ? "Pin" : "Pins"} in set` : null
  const desc = typeof d.description === "string" ? d.description.trim() : ""
  // Card-sized art through our optimizer (lib/insights/drop-art.ts): the originals are 1–4 MB each.
  const packArt = dropArtSources(d.image_url)
  const body = (
    <>
      {packArt ? (
        <div className="dr-art">
          {/* eslint-disable-next-line @next/next/no-img-element -- remote pack art, CSP-allowed hosts */}
          <img src={packArt.src} srcSet={packArt.srcSet} sizes={packArt.srcSet ? "(max-width: 640px) calc(100vw - 32px), 300px" : undefined} alt={`${d.title} pack art`} loading="lazy" decoding="async" />
        </div>
      ) : d.pin_art?.length ? (
        <figure className="dr-art is-pins">
          <div className="dr-pins">
            {d.pin_art.map((p) => {
              const pa = dropArtSources(pinArtPath(p.render_id))!
              return (
              // eslint-disable-next-line @next/next/no-img-element -- our own pin-image route (302 to a signed asset)
              <img key={p.render_id} src={pa.src} srcSet={pa.srcSet} sizes="(max-width: 640px) 30vw, 110px" alt={`A pin from ${d.title}${p.chaser ? " (chaser)" : ""}`} loading="lazy" decoding="async" />
              )
            })}
          </div>
          <figcaption>Pins from this set</figcaption>
        </figure>
      ) : null}
      <div className="dr-chip">
        <span className="dr-dot" style={{ background: c?.accent ?? "var(--rpc-red)" }} />
        {c?.label ?? d.collection}
      </div>
      <div className="dr-title">{d.title}</div>
      {size || tags.length || supply || setPins || supplyLine ? (
        <div className="dr-facts">
          {size ? <span className="dr-fact is-size">{size}</span> : null}
          {setPins ? <span className="dr-fact is-size">{setPins}</span> : null}
          {supply ? <span className="dr-fact is-supply">{supply}</span> : null}
          {supplyLine ? <span className="dr-fact">{supplyLine}</span> : null}
          {tags.map((t) => (
            <span key={t} className="dr-fact">{t}</span>
          ))}
        </div>
      ) : null}
      {desc ? <p className="dr-desc">{desc}</p> : null}
      {/* What the official rules add: who can request, and when leftovers go on sale. */}
      {d.collection === "disney_pinnacle" && (d.kind === "rsvp" || d.kind === "sale") && d.status !== "ended" && d.detail ? <p className="dr-desc">{d.detail}</p> : null}
      {d.container && (d.container.rip_ev != null || d.container.sealed_value != null) ? (
        <dl className="dr-ev">
          {d.container.rip_ev != null ? (
            <div>
              <dt>Rip EV · open all</dt>
              <dd>≈ {usd(d.container.rip_ev)}</dd>
            </div>
          ) : null}
          {d.container.sealed_value != null ? (
            <div>
              <dt>Packs inside sell for</dt>
              <dd>≈ {usd(d.container.sealed_value)}</dd>
            </div>
          ) : null}
        </dl>
      ) : null}
      {d.resale ? (
        <dl className="dr-ev">
          <div>
            <dt>Resale from</dt>
            <dd>{usd(d.resale.ask)}</dd>
          </div>
        </dl>
      ) : null}
      {d.ev && (d.ev.sealed_value != null || d.ev.typical_pull != null) ? (
        <dl className="dr-ev">
          {d.ev.sealed_value != null ? (
            <div>
              <dt>Value still sealed</dt>
              <dd>≈ {usd(d.ev.sealed_value)}</dd>
            </div>
          ) : null}
          {d.ev.typical_pull != null ? (
            <div>
              <dt>Typical pull</dt>
              <dd>≈ {usd(d.ev.typical_pull)}</dd>
            </div>
          ) : null}
        </dl>
      ) : null}
      <div className="dr-foot">
        {/* Pinnacle: pins minted for the set (pack-calendar `minted`) — minted, not capsules on offer. */}
        {typeof d.minted === "number" && d.minted > 0 ? <span className="dr-minted">{d.minted.toLocaleString("en-US")} minted</span> : null}
        {d.retail_usd != null ? <span className="dr-price">{usd(d.retail_usd)}</span> : null}
        <span className={`dr-when${d.status === "upcoming" ? " is-soon" : ""}`}>{dropStatusLine(d)}</span>
      </div>
    </>
  )
  const style = { borderTopColor: c?.accent ?? "var(--rpc-red)" }
  if (!d.page_live && d.store_url) {
    // Panini drops have no RPC pack page: link Panini's own store page for the pack (store_url).
    return (
      <a href={d.store_url} target="_blank" rel="noopener noreferrer" className="dr-card is-link" style={style}>
        {body}
        <span className="dr-cta">View on Panini →</span>
      </a>
    )
  }
  if (!d.page_live && d.set_href) {
    return (
      <Link href={d.set_href} className="dr-card is-link" style={style}>
        {body}
        <span className="dr-cta">Capsule odds &amp; value →</span>
      </Link>
    )
  }
  return d.page_live ? (
    <Link href={d.detail_href} className="dr-card is-link" style={style}>
      {body}
      <span className="dr-cta">Odds, pulls &amp; EV →</span>
    </Link>
  ) : (
    <div className="dr-card" style={style}>
      {body}
    </div>
  )
}

export default async function DropsPage() {
  const { payload, source } = await readBoardOrLive("drops", () => fetchDropsDefault())
  // "live-degraded" = no live read AND no snapshot: the board failed. Whatever came back with it is
  // dropped, so a missing list can only mean a failed read and an empty one a successful read.
  const failed = source === "live-degraded"
  const data = failed ? null : ((payload.board as DropsBoard | null | undefined) ?? null)
  // When the ROWS were read (a snapshot keeps its own); null on a failed read, never the render clock.
  const fetchedAt = failed ? null : ((payload.fetchedAt as string | null | undefined) ?? null)
  const unread = data ? Object.entries(data.complete_at).filter(([, at]) => !at).map(([k]) => SOURCE_NAMES[k] ?? k) : []
  const { live, ended } = data ? orderDrops(data.drops) : { live: [], ended: [] }
  return (
    <main className="dr-wrap">
      <DegradedDataNotice summary={degradedFromSource(source, "Pack drops")} />
      <header className="dr-head">
        <div className="dr-eyebrow">Rip Packs City · Insights</div>
        <h1>
          Pack drops <em>this week</em>
        </h1>
        <p className="dr-sub">
          Every drop open now or starting in the next 7 days, priciest first. Times are Pacific; prices are retail.
          {fetchedAt ? (
            <>
              {" "}Updated <FreshnessStamp iso={fetchedAt} />.
            </>
          ) : null}
        </p>
        {live.some((d) => d.collection === "disney_pinnacle" && d.kind === "rsvp" && /locked qualifying set/.test(d.detail ?? "")) ? (
          <p className="dr-sub">
            Some Disney Pinnacle draws need a locked set. <Link href="/insights/pinnacle-set-locks">See which sets qualify and what they cost →</Link>
          </p>
        ) : null}
        {data && data.ev_read_ok === false ? <p className="dr-unread">Some pack figures (values, supply or resale) were not loaded this time; the drops are complete.</p> : null}
        {unread.length ? <p className="dr-unread">Not read this time (their drops may be missing): {unread.join(", ")}.</p> : null}
      </header>

      {data ? (
        <>
          {live.length ? (
            // 2026-12-23: 12 drops on a phone, then "Show all" (a holiday week's list ran 15,075 px at 390 px wide,
            // with "Ended this week" under it). Every card is still in the served HTML.
            <ShowMoreItems as="section" className="dr-grid" initial={12} mobileOnly noun="drops" testId="drops-live">
              {live.map((d) => <DropCard key={`${d.collection}:${d.dist_id}`} d={d} />)}
            </ShowMoreItems>
          ) : (
            <p className="dr-empty">No drop is open or scheduled in the next 7 days on the collections we read.</p>
          )}
          {data.announcements.length ? (
            <section className="dr-section">
              <h2>Announced</h2>
              <ul className="dr-list">
                {data.announcements.map((a) => (
                  <li key={a.url}>
                    Candy MLB:{" "}
                    <a href={a.url} target="_blank" rel="noopener noreferrer">
                      {a.title}
                    </a>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}
          {ended.length ? (
            <section className="dr-section">
              <h2>Ended this week</h2>
              <section className="dr-grid is-ended">{ended.map((d) => <DropCard key={`${d.collection}:${d.dist_id}`} d={d} />)}</section>
            </section>
          ) : null}
          <p className="dr-note">UFC Strike is not listed: its market is closed.</p>
        </>
      ) : null}

      <style>{`
        .dr-wrap { max-width: 1180px; margin: 0 auto; padding: 32px 16px 64px; color: var(--rpc-text-primary); }
        .dr-eyebrow { font-family: var(--font-mono); font-size: 12px; letter-spacing: 2px; text-transform: uppercase; color: var(--rpc-red-text); }
        .dr-head h1 { font-family: var(--font-display); font-size: clamp(40px, 8vw, 72px); line-height: .95; text-transform: uppercase; margin: 8px 0 10px; }
        .dr-head h1 em { font-style: normal; color: var(--rpc-red-text); }
        .dr-sub, .dr-unread, .dr-note, .dr-empty { font-family: var(--font-mono); font-size: 14px; color: var(--rpc-text-secondary); max-width: 760px; }
        .dr-unread { color: var(--rpc-warning-text); }
        .dr-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(260px, 100%), 1fr)); gap: 14px; margin: 26px 0; }
        .dr-grid.is-ended { opacity: .72; margin-top: 12px; }
        .dr-card { display: flex; flex-direction: column; min-height: 190px; padding: 16px 18px; border: 1px solid var(--rpc-border); border-top: 4px solid; border-radius: 12px; background: var(--rpc-surface-raised); color: inherit; text-decoration: none; }
        .dr-card.is-link:hover { background: var(--rpc-surface-hover); border-color: var(--rpc-border-hover); }
        .dr-chip { display: flex; align-items: center; gap: 8px; font-family: var(--font-mono); font-size: 12px; letter-spacing: 1px; text-transform: uppercase; color: var(--rpc-text-secondary); }
        .dr-dot { width: 9px; height: 9px; border-radius: 50%; }
        .dr-title { font-family: var(--font-display); font-size: 28px; line-height: 1.02; text-transform: uppercase; margin: 10px 0 0; overflow-wrap: anywhere; }
        .dr-art { display: flex; align-items: center; justify-content: center; height: 200px; margin: -4px -6px 12px; border-radius: 8px; background: var(--rpc-surface); overflow: hidden; }
        .dr-art img { max-width: 100%; max-height: 100%; object-fit: contain; display: block; }
        .dr-grid.is-ended .dr-art { height: 140px; }
        .dr-facts { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 10px; }
        .dr-fact { font-family: var(--font-mono); font-size: 12px; letter-spacing: .5px; padding: 2px 8px; border: 1px solid var(--rpc-border); border-radius: 999px; color: var(--rpc-text-secondary); }
        .dr-fact.is-size { color: var(--rpc-text-primary); }
        .dr-desc { font-family: var(--font-mono); font-size: 13px; line-height: 1.45; color: var(--rpc-text-secondary); margin: 10px 0 0; display: -webkit-box; -webkit-line-clamp: 4; -webkit-box-orient: vertical; overflow: hidden; }
        .dr-art.is-pins { flex-direction: column; gap: 6px; padding: 10px 8px 6px; }
        .dr-pins { display: flex; justify-content: center; gap: 6px; height: 160px; width: 100%; }
        .dr-pins img { flex: 1 1 0; min-width: 0; height: 100%; object-fit: contain; }
        .dr-grid.is-ended .dr-pins { height: 104px; }
        .dr-art figcaption { font-family: var(--font-mono); font-size: 11px; letter-spacing: 1px; text-transform: uppercase; color: var(--rpc-text-secondary); }
        .dr-fact.is-supply { color: var(--rpc-warning-text); border-color: var(--rpc-warning-text); }
        .dr-ev { display: flex; flex-wrap: wrap; gap: 6px 18px; margin: 12px 0 0; font-family: var(--font-mono); }
        .dr-ev div { display: flex; flex-direction: column; }
        .dr-ev dt { font-size: 11px; letter-spacing: 1px; text-transform: uppercase; color: var(--rpc-text-secondary); }
        .dr-ev dd { margin: 0; font-size: 18px; }
        .dr-foot { display: flex; flex-direction: column; gap: 4px; margin-top: auto; padding-top: 14px; }
        .dr-price { font-family: var(--font-mono); font-size: 28px; }
        .dr-minted { font-family: var(--font-mono); font-size: 13px; color: var(--rpc-text-secondary); }
        .dr-when { font-family: var(--font-mono); font-size: 14px; color: var(--rpc-red-text); }
        .dr-when.is-soon { color: var(--rpc-warning-text); }
        .dr-cta { margin-top: 12px; font-family: var(--font-mono); font-size: 12px; color: var(--rpc-text-secondary); }
        .dr-section h2 { font-family: var(--font-display); font-size: 28px; text-transform: uppercase; margin-top: 28px; }
        .dr-list { font-family: var(--font-mono); font-size: 14px; margin-top: 8px; padding-left: 18px; }
        .dr-list a { color: var(--rpc-red-text); }
      `}</style>
    </main>
  )
}
