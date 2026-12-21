/**
 * A wallet's "Top 9" — its nine most valuable Moments/Pins at current FMV, for the shareable
 * /share/<wallet>/top9 page and its 1200×630 card (2026-12-20, Trevor: "Yes do it all" on the
 * Rare Candy intel, whose "My Top 9" posts are auto-made images of a collector's best cards).
 *
 * Source: public.get_wallet_top_nine(wallet) — service_role only, read server-side. It exposes
 * nothing /share/<wallet> does not already show (that page carries the total and top players);
 * it returns no address and no total.
 *
 * Three states: the read failed (`ok: false` — the page and card say so, never "holds nothing"),
 * the wallet has no valued Moment we can name (`items: []`), or up to nine items.
 */
import { supabaseAdmin } from "@/lib/supabase"
import { fromDbSlug } from "@/lib/collections"
import { editionRouteHref } from "@/lib/entity-href"
import { withBoardBudget } from "@/lib/insights/board-page-fetch"
import { usdSignFirst } from "@/lib/usd-format"
export { topNineShareUrl } from "@/lib/share/top-nine-url"

export type TopNineItem = {
  collection: string
  name: string
  set: string | null
  tier: string | null
  serial: number | null
  mint: number | null
  fmv_usd: number | null
  link_key: string | null
  image: string | null
}

export type TopNineResult = { ok: true; items: TopNineItem[] } | { ok: false }

function str(v: unknown): string | null {
  return typeof v === "string" && v.trim() ? v.trim() : null
}
function num(v: unknown): number | null {
  if (v === null || v === undefined || v === "") return null
  const n = typeof v === "number" ? v : Number(v)
  return Number.isFinite(n) ? n : null
}

/** Keep only rows that can be named; never more than nine. */
export function shapeTopNine(raw: unknown): TopNineItem[] {
  if (!Array.isArray(raw)) return []
  const out: TopNineItem[] = []
  for (const r of raw) {
    if (!r || typeof r !== "object") continue
    const o = r as Record<string, unknown>
    const name = str(o.name)
    const collection = str(o.collection)
    if (!name || !collection) continue
    out.push({
      collection,
      name,
      set: str(o.set),
      tier: str(o.tier),
      serial: num(o.serial),
      mint: num(o.mint),
      fmv_usd: num(o.fmv_usd),
      link_key: str(o.link_key),
      image: str(o.image),
    })
    if (out.length === 9) break
  }
  return out
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function fetchTopNine(wallet: string, db: any = supabaseAdmin): Promise<TopNineResult> {
  try {
    const { data, error } = await withBoardBudget(
      Promise.resolve(db.rpc("get_wallet_top_nine", { p_wallet: wallet })) as Promise<{ data: unknown; error: { message: string } | null }>,
      "top_nine",
      12_000,
      "share/",
    )
    if (error) {
      console.error("[share/top9] read error", error.message)
      return { ok: false }
    }
    return { ok: true, items: shapeTopNine(data) }
  } catch (e) {
    console.error("[share/top9] read bound", e instanceof Error ? e.message : e)
    return { ok: false }
  }
}

export function topNineItemHref(it: Pick<TopNineItem, "collection" | "link_key">): string | null {
  if (!it.link_key) return null
  const urlSlug = fromDbSlug(it.collection)
  return urlSlug ? editionRouteHref(urlSlug, it.link_key) : null
}

/** "#12 / 99", "#12", or null. */
export function serialLabel(it: Pick<TopNineItem, "serial" | "mint">): string | null {
  if (it.serial == null) return null
  return it.mint != null ? `#${it.serial} / ${it.mint.toLocaleString("en-US")}` : `#${it.serial}`
}

export function topNineMoney(v: number | null): string | null {
  if (v == null) return null
  const neg = usdSignFirst(v, (m) => topNineMoney(m) ?? "")
  if (neg !== null) return neg
  if (v >= 1000) return `$${Math.round(v).toLocaleString("en-US")}`
  return `$${v.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
}
