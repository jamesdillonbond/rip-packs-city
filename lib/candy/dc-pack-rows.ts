// lib/candy/dc-pack-rows.ts
//
// One list of every sealed DC pack RPC can put a figure on (2026-12-24): DC3 Super Power Packs (three comics) and the
// single-comic packs, with each pack's lowest confirmed ask. Pure. Packs on sale first, cheapest first.

import { issuePackValue, type IssuePack } from "@/lib/candy/issue-packs"
import type { CandyPackPullView } from "@/lib/candy/pack-pull-model"

export interface DcPackRow {
  setSlug: string
  name: string
  comics: number
  typicalUsd: number
  /** null = a comic in the pack has no price, so there is no average. */
  averageUsd: number | null
  /** null = that pack's asks have not been checked (or could not be read); 0 = checked, none stands. */
  asks: number | null
  lowestAskUsd: number | null
  /** That pack's page on the venue that has it. */
  lowestAskUrl: string | null
}

export interface DcPackList {
  rows: DcPackRow[]
  /** Packs RPC knows the contents of but not enough prices for. */
  waiting: number
}

export function dcPackRows(series: readonly CandyPackPullView[], issues: readonly IssuePack[], asks: ReadonlyMap<string, { asks: number | null; lowestAskUsd: number | null; lowestAskUrl?: string | null }>): DcPackList {
  const rows: DcPackRow[] = []
  let waiting = 0
  const add = (p: { setSlug: string; name: string; address: string }, comics: number, typicalUsd: number | null, averageUsd: number | null) => {
    if (typicalUsd === null) {
      waiting++
      return
    }
    const a = asks.get(p.address)
    rows.push({ setSlug: p.setSlug, name: p.name, comics, typicalUsd, averageUsd, asks: a?.asks ?? null, lowestAskUsd: a?.lowestAskUsd ?? null, lowestAskUrl: a?.lowestAskUrl ?? null })
  }
  for (const s of series) {
    if (s.line !== "dc" || s.pull.status === "mismatch") continue
    add(s, s.slots, s.pull.status === "ok" ? s.pull.typicalUsd : null, s.pull.status === "ok" ? s.pull.averageUsd : null)
  }
  for (const i of issues) {
    const v = issuePackValue(i)
    add(i, 1, v.typicalUsd, v.averageUsd)
  }
  const ask = (r: DcPackRow) => (r.asks !== null && r.asks > 0 && r.lowestAskUsd !== null ? r.lowestAskUsd : Infinity)
  rows.sort((a, b) => (ask(a) === ask(b) ? 0 : ask(a) - ask(b)) || b.typicalUsd - a.typicalUsd || a.name.localeCompare(b.name))
  return { rows, waiting }
}
