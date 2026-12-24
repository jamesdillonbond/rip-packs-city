// components/candy/CandyCollectionNav.tsx
//
// Moving between Candy collections from inside one (2026-12-24). Two server pieces for a Candy set page:
//   · CandyCollectionNav — under the breadcrumb: previous / next in the same line (or the same comic's issues), the
//     issue or season hops, and the way back to the browser on that line.
//   · CandyMoreInLine — at the foot of the page: other collections of the line, most traded first.
// A failed index read, or a name two brands share, renders nothing: never a guessed neighbour.

import Link from "next/link"
import CandyCollectionArt from "@/components/candy/CandyCollectionArt"
import { Section, fmtCount, fmtUsd } from "@/components/entity/_shared"
import { scrollRegion } from "@/lib/a11y/scroll-region"
import { fetchCandyCollectionIndex } from "@/lib/candy/collection-index"
import { candyUpcomingDrop } from "@/lib/candy/upcoming-drops"
import { candyBrowseHref, candyNeighbours, candySetHref, type CandyNeighbours } from "@/lib/candy/collection-browse"

export function CandyCollectionNavView({ collection, n, setName = null }: { collection: string; n: CandyNeighbours; /** The name its cards carry, which the Market filters on; two collections are named differently on chain. */ setName?: string | null }) {
  return (
    <nav aria-label="Candy collections" className="rpc-cb-nav" data-testid="candy-collection-nav">
      <div className="rpc-cb-nav-row">
        {n.prev ? (
          <Link prefetch={false} href={candySetHref(collection, n.prev.slug)} rel="prev" data-testid="candy-nav-prev" className="rpc-cb-step">
            <span aria-hidden="true">←</span>
            <span className="rpc-cb-step-name">
              <span className="sr-only">Previous: </span>
              {n.prev.name}
            </span>
          </Link>
        ) : (
          <span />
        )}
        {n.next ? (
          <Link prefetch={false} href={candySetHref(collection, n.next.slug)} rel="next" data-testid="candy-nav-next" className="rpc-cb-step rpc-cb-step--next">
            <span className="rpc-cb-step-name">
              <span className="sr-only">Next: </span>
              {n.next.name}
            </span>
            <span aria-hidden="true">→</span>
          </Link>
        ) : (
          <span />
        )}
      </div>
      {n.hops.length > 1 && n.hopsLabel ? (
        <div className="rpc-cb-row" {...scrollRegion(n.hopsLabel)} data-testid="candy-nav-hops">
          <span className="rpc-cb-hoplabel">{n.hopsLabel}</span>
          {n.hops.map((h) =>
            h.current ? (
              <span key={h.item.key} aria-current="page" className="rpc-cb-pill rpc-cb-pill--sub">
                {h.label}
              </span>
            ) : (
              <Link key={h.item.key} prefetch={false} href={candySetHref(collection, h.item.slug)} className="rpc-cb-pill rpc-cb-pill--sub">
                {h.label}
              </Link>
            ),
          )}
        </div>
      ) : null}
      <div className="rpc-mono rpc-cb-count">
        {n.total > 1 ? `${fmtCount(n.position)} of ${fmtCount(n.total)} in ${n.within} · ` : ""}
        <Link prefetch={false} href={candyBrowseHref(collection, { brand: n.item.brand ?? "", line: n.item.line ?? "" })} data-testid="candy-nav-browse">
          Browse {n.item.line ? `all ${n.item.line}` : "all collections"}
        </Link>
        {n.item.listed > 0 && setName ? (
          <>
            {" · "}
            <Link prefetch={false} href={`/${collection}/market?set=${encodeURIComponent(setName)}`} data-testid="candy-nav-asks">
              {fmtCount(n.item.listed)} {n.item.listed === 1 ? "card" : "different cards"} for sale
            </Link>
          </>
        ) : null}
      </div>
    </nav>
  )
}

/** Only while every card is still in Candy's own wallets: what Candy has said about the sale, with its source. */
export function CandyNotOnSaleNote({ n }: { n: CandyNeighbours }) {
  if (!n.item.unsold) return null
  const drop = candyUpcomingDrop(n.item.slug)
  return (
    <aside className="rpc-cb-upcoming" data-testid="candy-not-on-sale">
      <h2>Not on sale yet</h2>
      <p>
        {fmtCount(n.item.cards)} cards are minted and every one is still in Candy&rsquo;s own wallets, so there are no asks or sales to show.
        {drop ? ` ${drop.when}` : ""}
      </p>
      {drop ? (
        <>
          <dl>
            {drop.facts.map((f) => (
              <div key={f.label}>
                <dt>{f.label}</dt>
                <dd>{f.value}</dd>
              </div>
            ))}
          </dl>
          <a href={drop.sourceUrl} target="_blank" rel="noopener noreferrer" className="rpc-mono">
            Source: {drop.source}
          </a>
        </>
      ) : null}
    </aside>
  )
}

export function CandyMoreInLineView({ collection, n }: { collection: string; n: CandyNeighbours }) {
  if (n.more.length === 0) return null
  return (
    <Section title={n.item.line ? `More ${n.item.line}` : "More collections"} collapse={false}>
      <div className="rpc-cb-rail" {...scrollRegion("More collections")} data-testid="candy-more-in-line">
      <ul>
        {n.more.map((i) => (
          <li key={i.key}>
            <Link prefetch={false} href={candySetHref(collection, i.slug)} className="rpc-cb-tile">
              <span className="rpc-cb-frame">
                <CandyCollectionArt art={i.art} sizes="120px" />
              </span>
              <span className="rpc-cb-name">{i.name}</span>
              <span className="rpc-cb-meta">
                <span>{i.unsold ? "Not on sale yet" : i.ask !== null ? `From ${fmtUsd(i.ask)}` : "No ask"}</span>
              </span>
            </Link>
          </li>
        ))}
      </ul>
      </div>
    </Section>
  )
}

async function neighboursOf(slug: string): Promise<CandyNeighbours | null> {
  const r = await fetchCandyCollectionIndex()
  return r.ok ? candyNeighbours(r.index, slug) : null
}

export default async function CandyCollectionNav({ collection, slug, setName = null }: { collection: string; slug: string; setName?: string | null }) {
  const n = await neighboursOf(slug)
  return n ? (
    <>
      <CandyCollectionNavView collection={collection} n={n} setName={setName} />
      <CandyNotOnSaleNote n={n} />
    </>
  ) : null
}

export async function CandyMoreInLine({ collection, slug }: { collection: string; slug: string }) {
  const n = await neighboursOf(slug)
  return n ? <CandyMoreInLineView collection={collection} n={n} /> : null
}
