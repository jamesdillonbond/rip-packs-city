// lib/ufc-aptos-activity.ts
//
// UFC Strike on Aptos: latest sales, bundles and live listings (2026-12-24). Shape shared by /api/ufc/activity and
// the overview panel; the data is public.get_ufc_aptos_activity(), over the change feed's own tables.
//
// THREE STATES: a malformed or failed read is { ok: false }; a read with no events is ok with an empty list; and
// `current` false means the feed is behind, so the panel says when it last caught up instead of calling itself live.
// No field carries a wallet address.

export type UfcAptosEventKind = "sale" | "bundle_sale" | "listing" | "bundle_listing"
const KINDS: ReadonlySet<string> = new Set(["sale", "bundle_sale", "listing", "bundle_listing"])

export interface UfcAptosEvent {
  kind: UfcAptosEventKind
  at: string
  moments: number
  serial: number | null
  priceUsd: number
  /** Converted at the latest APT close, not the sale day's own (a listing, or a sale from today). */
  estimated: boolean
  fromStore: boolean
  editionKey: string | null
  player: string | null
  setName: string | null
}

export interface UfcAptosActivity {
  asOf: string | null
  current: boolean
  events: UfcAptosEvent[]
  sales30d: number | null
  volume30dUsd: number | null
  buyers30d: number | null
  migrated7d: number | null
}

const num = (v: unknown): number | null => {
  const n = typeof v === "number" ? v : typeof v === "string" && v.trim() !== "" ? Number(v) : NaN
  return Number.isFinite(n) ? n : null
}
const str = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v : null)

export function parseUfcAptosActivity(raw: unknown): { ok: true; activity: UfcAptosActivity } | { ok: false } {
  if (!raw || typeof raw !== "object" || !Array.isArray((raw as { events?: unknown }).events)) return { ok: false }
  const r = raw as Record<string, unknown>
  const events: UfcAptosEvent[] = []
  for (const e of r.events as Array<Record<string, unknown>>) {
    const kind = str(e?.kind)
    const at = str(e?.at)
    const price = num(e?.price_usd)
    const moments = num(e?.moments)
    if (!kind || !KINDS.has(kind) || !at || Number.isNaN(Date.parse(at)) || price == null || price <= 0 || moments == null || moments < 1) continue
    events.push({
      kind: kind as UfcAptosEventKind, at, moments, serial: num(e.serial), priceUsd: price, estimated: e.estimated === true,
      fromStore: e.from_store === true, editionKey: str(e.edition_key), player: str(e.player), setName: str(e.set_name),
    })
  }
  return {
    ok: true,
    activity: {
      asOf: str(r.as_of), current: r.current === true, events,
      sales30d: num(r.sales_30d), volume30dUsd: num(r.volume_30d_usd), buyers30d: num(r.buyers_30d),
      // A window the feed has not finished reading is unknown, never "0 moved".
      migrated7d: r.current === true ? num(r.migrated_7d) : null,
    },
  }
}

const usd = (n: number) => `$${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
const count = (n: number, one: string, many: string) => `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`

/** "12 sales in 30 days for $263.22, from 2 buyers. 1,204 Moments moved to Aptos in the last 7 days." */
export function ufcAptosActivitySummary(a: UfcAptosActivity): string | null {
  const parts: string[] = []
  if (a.sales30d != null && a.sales30d > 0) {
    parts.push(
      `${count(a.sales30d, "single Moment sale", "single Moment sales")} in 30 days${a.volume30dUsd ? ` for ${usd(a.volume30dUsd)}` : ""}${a.buyers30d ? `, from ${count(a.buyers30d, "buyer", "buyers")}` : ""}.`,
    )
  }
  if (a.migrated7d != null && a.migrated7d > 0) parts.push(`${count(a.migrated7d, "Moment", "Moments")} moved from Flow to Aptos in the last 7 days.`)
  return parts.length ? parts.join(" ") : null
}

/** The one-word tag and the headline of an event row. */
export function ufcAptosEventLabel(e: UfcAptosEvent): { tag: string; title: string } {
  const sold = e.kind === "sale" || e.kind === "bundle_sale"
  const single = e.kind === "sale" || e.kind === "listing"
  return {
    tag: sold ? "Sold" : "Listed",
    title: single ? `${e.player ?? "UFC Strike Moment"}${e.serial != null ? ` #${e.serial}` : ""}` : `Bundle of ${count(e.moments, "Moment", "Moments")}`,
  }
}
