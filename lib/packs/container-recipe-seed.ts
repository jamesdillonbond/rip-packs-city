// lib/packs/container-recipe-seed.ts
//
// Drop-day recipes for Top Shot boxes and cases, from Dapper's own description — automated
// (2026-12-07, Trevor: "Do it all", after the Origins Box 8967 / Case 8968 sat with no recipe
// because the hand-run step in docs/runbooks/topshot-box-case-drop-day.md had not been run).
//
// A box or case is a PackNFT that yields PackNFTs. refresh_container_pack_ev (:28 hourly) prices it
// only from a pack_container_recipes row, and recipes are OBSERVED from opened containers, so a new
// drop has none. Dapper's description states the contents in one fixed shape:
//   "Every Origins Box holds 6 packs and 26 Moments: a Box Topper and 5 Origins Collector Packs."
//   "Every Rookie Debut Case holds 12 packs and 53 Moments: a Case Topper, a Premium Pack and
//    10 Rookie Debut Collector Packs."
//
// ⛔ A WRONG RECIPE IS A WRONG PRICE, so this seeds ONLY when every check passes, and otherwise
// returns a reason and writes nothing (the trust arm topshot_container_missing_recipe_count keeps
// alarming, exactly as before):
//   - the description parses: "holds N packs and M Moments:" + a list of "<count> <pack name>";
//   - every named pack resolves to EXACTLY ONE inner dist — same collection, not itself a container,
//     title equal to the name or ending in it ("Box Topper" → "Origins Box Topper"), and when more
//     title starts with the container's own drop name ("Origins" from "Origins Box") — ALWAYS, even
//     when only one pack matches (every drop has a "Box Topper"); none or two → skip;
//   - Σ count = the stated N = the container's number_of_pack_slots;
//   - Σ count × each inner pack's number_of_pack_slots = the stated M.
// The first opened container replaces a seeded ('description') recipe with an observed one (step 1
// of the writer), so a seed is a stand-in until real opens exist, never a permanent claim.
//
// SECOND SHAPE (2026-12-18, Claude Code; the Origins Premium Box 9058 skipped hourly from 10:25 AM PT
// until it was seeded by hand, migration 20261219025332): a description that OPENS with the list and
// states no totals —
//   "5 Origins Premium Packs and a Box Topper. Every box holds at least one Origins from a top rookie …"
// It is trusted only when the WHOLE first sentence is a counted list of packs (no "Moments" line) and
// Σ count = number_of_pack_slots. With no stated Moment total there is one check fewer, so the
// resolution rules are unchanged and every doubt still skips.
//
// SAME-DROP TIE-BREAK (same date): a premium line reuses a pack name its own drop already had —
// "Origins Premium Pack" is both 8980 (12-07, one Moment, the Origins Case's) and 9060 (12-18, six
// Moments, this box's). When two same-drop packs match a name, the one first seen within
// SAME_LISTING_HOURS of the container is taken if it is the ONLY one; otherwise it stays ambiguous.

export interface DistRow {
  dist_id: string
  title: string | null
  metadata: Record<string, unknown> | null
  /** pack_distributions.first_seen_at; only the same-drop tie-break reads it. */
  first_seen_at?: string | null
}

/** A pack listed this close to its container is the container's own (the tie-break above). */
export const SAME_LISTING_HOURS = 24

export interface RecipeLine {
  inner_dist_id: string
  inner_count: number
}

export type SeedResult =
  | { ok: true; lines: RecipeLine[] }
  | { ok: false; reason: string }

/** Same test as the trust arm: typed pack_type box|case, or a title ENDING in Box/Case. */
export function isContainer(d: DistRow): boolean {
  const t = String(d.metadata?.pack_type ?? "").toLowerCase()
  if (t === "box" || t === "case") return true
  return /\b(box|case)\s*$/i.test(d.title ?? "")
}

function slotsOf(d: DistRow): number | null {
  const v = d.metadata?.number_of_pack_slots
  if (v == null || v === "") return null
  const n = Number(v)
  return Number.isInteger(n) && n > 0 ? n : null
}

const norm = (s: string) => s.toLowerCase().replace(/[’']/g, "'").replace(/\s+/g, " ").trim()

/** "Packs" → "Pack", "Toppers" → "Topper"; only the LAST word, and never "-ss". */
function singular(name: string): string {
  return name.replace(/(\w)s$/i, (m, c: string) => (c.toLowerCase() === "s" ? m : c))
}

export interface ParsedDescription {
  /** Stated totals; null for the leading-list shape, which states none. */
  packs: number | null
  moments: number | null
  items: Array<{ count: number; name: string }>
}

const WORD_COUNT: Record<string, number> = { a: 1, an: 1, one: 1 }

/** "a Box Topper, 8 Premium Packs and 10 Collector Packs" → counted lines, or null on any doubt. */
function parseCountedList(list: string): Array<{ count: number; name: string }> | null {
  const parts = list.split(/\s*,\s*(?:and\s+)?|\s+and\s+/i).map((p) => p.trim()).filter(Boolean)
  if (!parts.length) return null
  const items: Array<{ count: number; name: string }> = []
  for (const p of parts) {
    const im = p.match(/^(a|an|one|\d+)\s+(.+)$/i)
    if (!im) return null
    const count = WORD_COUNT[im[1].toLowerCase()] ?? Number(im[1])
    if (!Number.isInteger(count) || count <= 0) return null
    const name = singular(im[2].trim())
    // A line counting MOMENTS is not a pack ("6 Moments, with 3 Rares…" is a pack's own description).
    if (/\bmoments?$/i.test(name)) return null
    items.push({ count, name })
  }
  return items
}

/** The contents a description states, or null when it is not in a shape we trust. */
export function parseContainerDescription(desc: string | null | undefined): ParsedDescription | null {
  if (!desc) return null
  const text = desc.replace(/\s+/g, " ").trim()
  const m = text.match(/holds (\d+) packs? and (\d+) Moments?\s*:\s*([^.]+)\./i)
  if (m) {
    const items = parseCountedList(m[3])
    return items ? { packs: Number(m[1]), moments: Number(m[2]), items } : null
  }
  // Leading-list shape: the FIRST sentence is the whole list, and it names at least two lines (a
  // container that holds one kind of pack and says nothing else is not something to guess at).
  const lead = text.match(/^((?:a|an|one|\d+)\s[^.:;]+)\./i)
  if (!lead) return null
  const items = parseCountedList(lead[1])
  if (!items || items.length < 2) return null
  return { packs: null, moments: null, items }
}

/** "Origins Box" → "origins"; "Rookie Debut Case" → "rookie debut". */
export function dropNameOf(containerTitle: string): string {
  return norm(containerTitle).replace(/\s*\b(box|case)$/i, "").trim()
}

/** The one inner dist a named pack is, or a reason it cannot be decided. */
export function resolveInner(name: string, container: DistRow, candidates: DistRow[]): { dist: DistRow } | { reason: string } {
  const want = norm(name)
  const matches = candidates.filter((c) => {
    if (c.dist_id === container.dist_id || isContainer(c) || !c.title) return false
    const t = norm(c.title)
    return t === want || t.endsWith(` ${want}`)
  })
  // ⛔ ALWAYS the container's own drop, even when only ONE pack matches: on drop day the drop's own
  // Box Topper may not be listed yet, and the only "Box Topper" left is an older drop's (found by this
  // module's own test, 2026-12-07 — it would have priced the Origins Box off Rookie Debut's topper).
  const drop = dropNameOf(container.title ?? "")
  if (!drop) return { reason: `container title names no drop: "${container.title ?? ""}"` }
  const same = matches.filter((c) => norm(c.title!).startsWith(`${drop} `))
  if (same.length === 1) return { dist: same[0] }
  if (!same.length) return { reason: `unresolved: "${name}"` }
  const listed = Date.parse(container.first_seen_at ?? "")
  if (Number.isFinite(listed)) {
    const near = same.filter((c) => {
      const t = Date.parse(c.first_seen_at ?? "")
      return Number.isFinite(t) && Math.abs(t - listed) <= SAME_LISTING_HOURS * 3_600_000
    })
    if (near.length === 1) return { dist: near[0] }
  }
  return { reason: `ambiguous: "${name}" (${same.map((c) => c.dist_id).join(", ")})` }
}

/** The recipe to seed for one container, or why not. Never a partial recipe. */
export function seedRecipe(container: DistRow, candidates: DistRow[]): SeedResult {
  const desc = typeof container.metadata?.description === "string" ? container.metadata.description : null
  if (!desc) return { ok: false, reason: "no description" }
  const parsed = parseContainerDescription(desc)
  if (!parsed) return { ok: false, reason: "description not in the 'holds N packs and M Moments:' or leading-list shape" }
  const slots = slotsOf(container)
  if (slots == null) return { ok: false, reason: "container has no number_of_pack_slots" }

  const byId = new Map<string, RecipeLine>()
  let moments = 0
  for (const it of parsed.items) {
    const r = resolveInner(it.name, container, candidates)
    if ("reason" in r) return { ok: false, reason: r.reason }
    const innerSlots = slotsOf(r.dist)
    if (innerSlots == null) return { ok: false, reason: `inner ${r.dist.dist_id} has no number_of_pack_slots` }
    moments += it.count * innerSlots
    const prev = byId.get(r.dist.dist_id)
    byId.set(r.dist.dist_id, { inner_dist_id: r.dist.dist_id, inner_count: (prev?.inner_count ?? 0) + it.count })
  }
  const lines = [...byId.values()].sort((a, b) => a.inner_dist_id.localeCompare(b.inner_dist_id))
  const packs = lines.reduce((s, l) => s + l.inner_count, 0)
  if (parsed.packs != null && packs !== parsed.packs) return { ok: false, reason: `list holds ${packs} packs, description says ${parsed.packs}` }
  if (packs !== slots) return { ok: false, reason: `list holds ${packs} packs, number_of_pack_slots is ${slots}` }
  if (parsed.moments != null && moments !== parsed.moments) return { ok: false, reason: `list yields ${moments} Moments, description says ${parsed.moments}` }
  return { ok: true, lines }
}

// ── The scheduled pass (app/api/cron/topshot-container-recipe-seed, hourly :20) ─────────────────

const COLLECTION_ID = "95f28a17-224a-4025-96ad-adf8a4c63bfd"
/** The trust arm's window: a box or case first seen this recently with no recipe is a breach. */
const CONTAINER_DAYS = 30
/** Inner packs of the same drop: seen this recently (a drop's packs land within days of each other). */
const INNER_DAYS = 60
const PAGE = 1000

export interface SeedRunResult {
  ok: boolean
  error: string | null
  containers: number
  pending: number
  seeded: string[]
  rowsWritten: number
  skipped: Array<{ dist_id: string; reason: string }>
}

const escLike = (s: string) => s.replace(/[\\%_]/g, (c) => `\\${c}`)

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function runContainerRecipeSeed(db: any, now: Date = new Date()): Promise<SeedRunResult> {
  const out: SeedRunResult = { ok: true, error: null, containers: 0, pending: 0, seeded: [], rowsWritten: 0, skipped: [] }
  const fail = (msg: string) => {
    out.ok = false
    out.error = out.error ?? msg
  }

  const since = new Date(now.getTime() - CONTAINER_DAYS * 86_400_000).toISOString()
  const { data: recent, error: recentErr } = await db
    .from("pack_distributions")
    .select("dist_id, title, metadata, first_seen_at")
    .eq("collection_id", COLLECTION_ID)
    .gte("first_seen_at", since)
    .order("dist_id", { ascending: true })
    .limit(PAGE)
  if (recentErr) {
    fail(`pack_distributions (recent): ${recentErr.message}`)
    return out
  }
  // A full page may have cut the list: never act on a partial view of the week's containers.
  if ((recent ?? []).length >= PAGE) {
    fail(`pack_distributions (recent): ${PAGE}-row page full`)
    return out
  }
  const containers = ((recent ?? []) as DistRow[]).filter(isContainer)
  out.containers = containers.length
  if (!containers.length) return out

  const { data: have, error: haveErr } = await db
    .from("pack_container_recipes")
    .select("container_dist_id")
    .eq("collection_id", COLLECTION_ID)
    .in("container_dist_id", containers.map((c) => c.dist_id))
    .limit(PAGE)
  if (haveErr) {
    fail(`pack_container_recipes: ${haveErr.message}`)
    return out
  }
  const withRecipe = new Set(((have ?? []) as { container_dist_id: string }[]).map((r) => String(r.container_dist_id)))
  const pending = containers.filter((c) => !withRecipe.has(c.dist_id))
  out.pending = pending.length

  const innerSince = new Date(now.getTime() - INNER_DAYS * 86_400_000).toISOString()
  for (const c of pending) {
    const drop = dropNameOf(c.title ?? "")
    if (!drop) {
      out.skipped.push({ dist_id: c.dist_id, reason: `container title names no drop: "${c.title ?? ""}"` })
      continue
    }
    // Only this drop's packs: the title starts with the drop name, seen recently (an older year's
    // "Rookie Debut Box Topper" carries the same title).
    const { data: cand, error: candErr } = await db
      .from("pack_distributions")
      .select("dist_id, title, metadata, first_seen_at")
      .eq("collection_id", COLLECTION_ID)
      .gte("first_seen_at", innerSince)
      .ilike("title", `${escLike(drop)} %`)
      .order("dist_id", { ascending: true })
      .limit(PAGE)
    if (candErr) {
      fail(`pack_distributions (${c.dist_id} inner): ${candErr.message}`)
      continue
    }
    if ((cand ?? []).length >= PAGE) {
      fail(`pack_distributions (${c.dist_id} inner): ${PAGE}-row page full`)
      continue
    }
    const r = seedRecipe(c, (cand ?? []) as DistRow[])
    if (!r.ok) {
      out.skipped.push({ dist_id: c.dist_id, reason: r.reason })
      continue
    }
    const rows = r.lines.map((l) => ({
      collection_id: COLLECTION_ID,
      container_dist_id: c.dist_id,
      inner_dist_id: l.inner_dist_id,
      inner_count: l.inner_count,
      source: "description",
    }))
    const { data: written, error: writeErr } = await db
      .from("pack_container_recipes")
      .upsert(rows, { onConflict: "collection_id,container_dist_id,inner_dist_id", ignoreDuplicates: true })
      .select("inner_dist_id")
    if (writeErr) {
      fail(`pack_container_recipes write (${c.dist_id}): ${writeErr.message}`)
      continue
    }
    const n = Array.isArray(written) ? written.length : 0
    out.rowsWritten += n
    if (n > 0) out.seeded.push(c.dist_id)
  }
  return out
}
