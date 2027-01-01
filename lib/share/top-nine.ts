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
import { fromDbSlug, getCollectionUuid } from "@/lib/collections"
import { editionRouteHref } from "@/lib/entity-href"
import { withBoardBudget } from "@/lib/insights/board-page-fetch"
import { usdSignFirst } from "@/lib/usd-format"
import { readFinishedReads, unreadNames } from "@/lib/wallet-search/account-read"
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

/** `unread`: collections no finished read covers, so the nine were not chosen from them. */
export type TopNineResult = { ok: true; items: TopNineItem[]; unread: string[] } | { ok: false }

function str(v: unknown): string | null {
  return typeof v === "string" && v.trim() ? v.trim() : null
}
function num(v: unknown): number | null {
  if (v === null || v === undefined || v === "") return null
  const n = typeof v === "number" ? v : Number(v)
  return Number.isFinite(n) ? n : null
}

/**
 * An item with no player (a Candy comic, ticket or sealed item: 12,962 of 22,012 Candy editions) is named by its
 * edition, else by its set. Until 2026-12-29 it was dropped, so a collector whose nine best were all
 * Detective Comics #31 at $1,053 got an empty Top 9.
 */
type NameByKey = ReadonlyMap<string, string>
const nameKey = (collection: string, linkKey: string) => `${collection}|${linkKey}`

/** Keep only rows that can be named; never more than nine. */
export function shapeTopNine(raw: unknown, editionNames: NameByKey = new Map()): TopNineItem[] {
  if (!Array.isArray(raw)) return []
  const out: TopNineItem[] = []
  for (const r of raw) {
    if (!r || typeof r !== "object") continue
    const o = r as Record<string, unknown>
    const collection = str(o.collection)
    if (!collection) continue
    const linkKey = str(o.link_key)
    const name = str(o.name) ?? (linkKey ? str(editionNames.get(nameKey(collection, linkKey))) : null) ?? str(o.set)
    if (!name) continue
    out.push({
      collection,
      name,
      set: str(o.set),
      tier: str(o.tier),
      serial: num(o.serial),
      mint: num(o.mint),
      fmv_usd: num(o.fmv_usd),
      link_key: linkKey,
      image: str(o.image),
    })
    if (out.length === 9) break
  }
  return out
}

/** Edition names for the rows that carry none. A failed read returns no names: the set name still shows. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function editionNamesFor(raw: unknown, db: any): Promise<NameByKey> {
  const names = new Map<string, string>()
  const wanted = new Map<string, Set<string>>()
  for (const r of Array.isArray(raw) ? raw : []) {
    const o = (r ?? {}) as Record<string, unknown>
    const collection = str(o.collection)
    const linkKey = str(o.link_key)
    if (str(o.name) || !collection || !linkKey) continue
    wanted.set(collection, (wanted.get(collection) ?? new Set<string>()).add(linkKey))
  }
  for (const [collection, keys] of wanted) {
    const slug = fromDbSlug(collection)
    const uuid = slug ? getCollectionUuid(slug) : null
    if (!uuid) continue
    try {
      const { data, error } = await withBoardBudget(
        Promise.resolve(
          db.from("editions").select("external_id, name").eq("collection_id", uuid).in("external_id", [...keys]).limit(9),
        ) as Promise<{ data: Array<{ external_id: string; name: string | null }> | null; error: { message: string } | null }>,
        "top_nine_names",
        4_000,
        "share/",
      )
      if (error) console.warn("[share/top9] edition names read error", error.message)
      for (const e of data ?? []) if (e.name) names.set(nameKey(collection, e.external_id), e.name)
    } catch (e) {
      console.warn("[share/top9] edition names read bound", e instanceof Error ? e.message : e)
    }
  }
  return names
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function fetchTopNine(wallet: string, db: any = supabaseAdmin): Promise<TopNineResult> {
  try {
    // 2027-01-01: asked first. Nine from Top Shot were "the most valuable" of a wallet whose Pins had never been read.
    const reads = await readFinishedReads(db, wallet)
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
    return { ok: true, items: shapeTopNine(data, await editionNamesFor(data, db)), unread: unreadNames(reads) }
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
