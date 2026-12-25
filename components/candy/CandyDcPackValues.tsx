"use client"

// components/candy/CandyDcPackValues.tsx
//
// What a sealed DC pack holds beside what it is listed for (2026-12-24): the Packs tab. Each product's own page has the
// versions and the odds (CandyPackPull, CandyIssuePack). A pack with no figure is counted in words, never shown at $0.

import Link from "next/link"
import { useState } from "react"
import { scrollRegion } from "@/lib/a11y/scroll-region"
import type { DcPackList, DcPackRow } from "@/lib/candy/dc-pack-rows"

const usd = (v: number) => "$" + v.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const FIRST_ROWS = 6

function askText(p: DcPackRow): string {
  if (p.asks === null) return "—"
  return p.asks === 0 || p.lowestAskUsd === null ? "none" : usd(p.lowestAskUsd)
}

export default function CandyDcPackValues({ list, asksFailed = false }: { list: DcPackList; asksFailed?: boolean }) {
  const [all, setAll] = useState(false)
  const { rows, waiting } = list
  const waitText = waiting === 0 ? null : `${waiting} more ${waiting === 1 ? "pack has" : "packs have"} too few priced comics for a figure.`
  if (rows.length === 0) return waitText ? <p className="rpc-cp-note" data-testid="candy-dc-pack-values-waiting">{waitText}</p> : null
  return (
    <div data-testid="candy-dc-pack-values">
      <p className="rpc-cp-note" style={{ marginTop: 0 }}>
        A comic pack holds one comic, its rarity left to chance. A Super Power Pack holds three. Packs on sale come first; the ask links to the listing.
      </p>
      <div className="rpc-cp-scroll" {...scrollRegion("DC pack values")}>
        <table className="rpc-cp-table">
          <thead>
            <tr>
              <th scope="col">Pack</th>
              <th scope="col">Typical pack</th>
              <th scope="col">Average pack</th>
              <th scope="col">Lowest ask</th>
            </tr>
          </thead>
          <tbody>
            {(all ? rows : rows.slice(0, FIRST_ROWS)).map((p) => (
              <tr key={p.setSlug}>
                <th scope="row">
                  <Link prefetch={false} href={`/candy-mlb/set/${p.setSlug}`} style={{ color: "inherit" }}>
                    {p.name.replace(/^DC3 Super Power Packs: (Series (?!\d))?/, "Super Power Pack: ")}
                  </Link>
                </th>
                <td>{usd(p.typicalUsd)}</td>
                <td>{p.averageUsd === null ? "—" : usd(p.averageUsd)}</td>
                <td>
                  {p.lowestAskUrl && p.asks ? (
                    <a href={p.lowestAskUrl} target="_blank" rel="noopener noreferrer" style={{ color: "var(--rpc-red-text)" }}>
                      {askText(p)}
                    </a>
                  ) : (
                    askText(p)
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {rows.length > FIRST_ROWS ? (
        <button type="button" className="rpc-pill" aria-expanded={all} onClick={() => setAll((v) => !v)} style={{ marginTop: 10 }}>
          {all ? "Show fewer" : `Show all ${rows.length}`}
        </button>
      ) : null}
      <p className="rpc-cp-note">
        Half of packs hold at least the typical figure, at RPC&rsquo;s prices. One rare comic can pull the average well above it. These comics
        seldom sell: many of the prices rest on a sale from months ago.{waitText ? ` ${waitText}` : ""}
        {asksFailed ? " Asks couldn’t load right now." : ""}
      </p>
    </div>
  )
}
