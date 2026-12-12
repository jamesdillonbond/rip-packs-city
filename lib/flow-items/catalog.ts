// lib/flow-items/catalog.ts
//
// Public on-chain catalogs for the item-grain collections:
//   * MFL pack templates — MFLPackTemplate.getPackTemplates() (name, supply, slots, image).
//   * BALLERZ — every template in Gaia sets 1-3 (the three sets named "Ballerz"): one per
//     Baller #, with team, body, hair, jersey, accessories and four 0-99 ratings.
// Both are readable without any holder (unlike MFL player traits).

import { BALLERZ_TEMPLATE_IDS_SCRIPT, GAIA_MINTED_SCRIPT, GAIA_TEMPLATES_SCRIPT, PACK_TEMPLATES_SCRIPT, cadenceU64Array, runScript } from "@/lib/flow-items/chain"
import { BALLERZ_SET_IDS, SNEAKERZ_SET_ID, intTrait } from "@/lib/flow-items/registry"
import { flowItemImageUrl } from "@/lib/flow-items/media"

// Gateway choice (Filebase, not ipfs.io — ipfs.io bot-challenges browsers): lib/flow-items/media.ts.
export function ipfsToHttp(uri: unknown): string | null {
  if (typeof uri !== "string" || uri === "") return null
  if (uri.startsWith("ipfs://")) return flowItemImageUrl(uri)
  return uri.startsWith("http") ? uri : null
}

export interface PackTemplateRow {
  id: number
  name: string
  description: string | null
  max_supply: number | null
  current_supply: number | null
  is_openable: boolean | null
  image_url: string | null
  type: string | null
  slots: unknown
  read_at: string
}

export async function readPackTemplates(nowIso: string): Promise<PackTemplateRow[]> {
  const res = await runScript(PACK_TEMPLATES_SCRIPT, [])
  if (!Array.isArray(res)) throw new Error("pack templates: not an array")
  return (res as Array<Record<string, unknown>>).map((t) => ({
    id: Number(t.id),
    name: String(t.name ?? ""),
    description: typeof t.description === "string" ? t.description : null,
    max_supply: intTrait(t.maxSupply),
    current_supply: intTrait(t.currentSupply),
    is_openable: typeof t.isOpenable === "boolean" ? t.isOpenable : null,
    image_url: typeof t.imageUrl === "string" ? t.imageUrl : null,
    type: typeof t.type === "string" ? t.type : null,
    slots: t.slots ?? null,
    read_at: nowIso,
  }))
}

export interface BallerzTemplateRow {
  template_id: number
  set_id: number
  baller_number: number | null
  title: string | null
  team: string | null
  role: string | null
  body: string | null
  hair: string | null
  jersey: string | null
  accessories: string | null
  jersey_number: string | null
  shooting: number | null
  playmaking: number | null
  defense: number | null
  dunks: number | null
  image_url: string | null
  metadata: Record<string, string>
  /** NFTs minted from this template; null = not read. A Baller is a template with minted > 0. */
  minted: number | null
  read_at: string
}

/** Pure: one Gaia template's metadata → a ballerz_templates row. */
export function ballerzRow(templateId: number, setId: number, m: Record<string, string>, nowIso: string): BallerzTemplateRow {
  const s = (k: string) => (typeof m[k] === "string" && m[k] !== "" ? m[k] : null)
  return {
    template_id: templateId,
    set_id: setId,
    baller_number: intTrait(m.id),
    title: s("title"),
    team: s("team"),
    role: s("role"),
    body: s("body"),
    hair: s("hair"),
    jersey: s("jersey"),
    accessories: s("accessories"),
    jersey_number: s("number"),
    shooting: intTrait(m.shooting),
    playmaking: intTrait(m.playmaking),
    defense: intTrait(m.defense),
    dunks: intTrait(m.dunks),
    image_url: ipfsToHttp(m.img),
    metadata: m,
    minted: null,
    read_at: nowIso,
  }
}

export async function readBallerzTemplates(nowIso: string): Promise<BallerzTemplateRow[]> {
  const setIds = [...BALLERZ_SET_IDS]
  const bySet = (await runScript(BALLERZ_TEMPLATE_IDS_SCRIPT, [cadenceU64Array(setIds)])) as Record<string, string[]>
  const pairs: Array<{ id: number; set: number }> = []
  for (const s of setIds) for (const id of bySet[String(s)] ?? []) pairs.push({ id: Number(id), set: s })
  const rows: BallerzTemplateRow[] = []
  for (let i = 0; i < pairs.length; i += 400) {
    const slice = pairs.slice(i, i + 400)
    const meta = (await runScript(GAIA_TEMPLATES_SCRIPT, [cadenceU64Array(slice.map((p) => p.id))])) as Record<string, Record<string, string>>
    for (const p of slice) {
      const m = meta[String(p.id)]
      if (m) rows.push(ballerzRow(p.id, p.set, m, nowIso))
    }
  }
  // Minted count per template. Gaia.getTotalMinted moves the whole Set resource in and out of
  // storage, so a call over more than ~5 templates of set 2 (9,899 entries) exceeds the script
  // computation limit (measured 2026-11-28): 5 per call, 12 in flight. A failed call leaves its
  // templates' `minted` NULL — unread, not zero.
  const jobs: Array<{ set: number; ids: number[] }> = []
  for (const s of setIds) {
    const ids = pairs.filter((p) => p.set === s).map((p) => p.id)
    for (let i = 0; i < ids.length; i += 5) jobs.push({ set: s, ids: ids.slice(i, i + 5) })
  }
  const minted = new Map<number, number>()
  let next = 0
  await Promise.all(
    Array.from({ length: 12 }, async () => {
      while (next < jobs.length) {
        const j = jobs[next++]
        try {
          const r = (await runScript(GAIA_MINTED_SCRIPT, [{ type: "UInt64", value: String(j.set) }, cadenceU64Array(j.ids)])) as Record<string, string>
          for (const [k, v] of Object.entries(r)) {
            const n = Number(v)
            if (Number.isInteger(n) && n >= 0) minted.set(Number(k), n)
          }
        } catch {
          /* left NULL */
        }
      }
    }),
  )
  for (const r of rows) r.minted = minted.get(r.template_id) ?? null
  return rows
}

// ── Sneakerz (Gaia set 7), 2026-12-11 ───────────────────────────────────────────────────────────

export interface SneakerzTemplateRow {
  template_id: number
  set_id: number
  sneaker_number: number | null
  title: string | null
  rarity: string | null
  design: string | null
  style: string | null
  enhancement: string | null
  accessory: string | null
  background: string | null
  /** The team of a team colorway (metadata.teamcolor = "Yes"): `style` without its trailing code. Null otherwise. */
  team: string | null
  dripfactor: number | null
  jump: number | null
  image_url: string | null
  metadata: Record<string, string>
  minted: number | null
  read_at: string
}

/** "D.C. Dobermans 701" → "D.C. Dobermans", only for a team colorway. */
export function sneakerTeam(m: Record<string, string>): string | null {
  if (m.teamcolor !== "Yes" || typeof m.style !== "string") return null
  const t = m.style.replace(/\s+\d+$/, "").trim()
  return t !== "" && t !== m.style.trim() ? t : null
}

/** Signed integer trait ("-1" drip factor is real), or null. */
function signedInt(v: unknown): number | null {
  return typeof v === "string" && /^-?\d{1,4}$/.test(v) ? Number(v) : null
}

/** Pure: one set-7 template's metadata → a sneakerz_templates row. */
export function sneakerzRow(templateId: number, m: Record<string, string>, nowIso: string): SneakerzTemplateRow {
  const s = (k: string) => (typeof m[k] === "string" && m[k] !== "" ? m[k] : null)
  return {
    template_id: templateId,
    set_id: SNEAKERZ_SET_ID,
    sneaker_number: intTrait(m.id),
    title: s("title"),
    rarity: s("rarity"),
    design: s("design"),
    style: s("style"),
    enhancement: s("enhancement"),
    accessory: s("accessory"),
    background: s("background"),
    team: sneakerTeam(m),
    dripfactor: signedInt(m.dripfactor),
    jump: intTrait(m.jump),
    image_url: ipfsToHttp(m.img),
    metadata: m,
    minted: null,
    read_at: nowIso,
  }
}

/**
 * Sneakerz templates RPC has not stored yet (set 7 is not locked, so drops can add templates).
 * A full first read is ~10,000 minted-count scripts (Gaia.getTotalMinted fits 2 set-7 templates per
 * call), so this reads only NEW template ids: metadata 300 per call, minted 2 per call. A failed
 * minted call leaves `minted` NULL (unread, never 0). THROWS if the id list itself fails.
 */
export async function readNewSneakerzTemplates(knownIds: ReadonlySet<number>, nowIso: string, maxNew = 2000): Promise<{ rows: SneakerzTemplateRow[]; templatesInSet: number; skippedOverCap: number }> {
  const bySet = (await runScript(BALLERZ_TEMPLATE_IDS_SCRIPT, [cadenceU64Array([SNEAKERZ_SET_ID])])) as Record<string, string[]>
  const all = (bySet[String(SNEAKERZ_SET_ID)] ?? []).map(Number).filter((n) => Number.isSafeInteger(n))
  const fresh = all.filter((id) => !knownIds.has(id))
  const take = fresh.slice(0, maxNew)
  const rows: SneakerzTemplateRow[] = []
  for (let i = 0; i < take.length; i += 300) {
    const slice = take.slice(i, i + 300)
    const meta = (await runScript(GAIA_TEMPLATES_SCRIPT, [cadenceU64Array(slice)])) as Record<string, Record<string, string>>
    for (const id of slice) {
      const m = meta[String(id)]
      if (m) rows.push(sneakerzRow(id, m, nowIso))
    }
  }
  const jobs: number[][] = []
  for (let i = 0; i < rows.length; i += 2) jobs.push(rows.slice(i, i + 2).map((r) => r.template_id))
  const minted = new Map<number, number>()
  let next = 0
  await Promise.all(
    Array.from({ length: Math.min(12, jobs.length) }, async () => {
      while (next < jobs.length) {
        const ids = jobs[next++]
        try {
          const r = (await runScript(GAIA_MINTED_SCRIPT, [{ type: "UInt64", value: String(SNEAKERZ_SET_ID) }, cadenceU64Array(ids)])) as Record<string, string>
          for (const [k, v] of Object.entries(r)) {
            const n = Number(v)
            if (Number.isInteger(n) && n >= 0) minted.set(Number(k), n)
          }
        } catch {
          /* left NULL */
        }
      }
    }),
  )
  for (const r of rows) r.minted = minted.get(r.template_id) ?? null
  return { rows, templatesInSet: all.length, skippedOverCap: fresh.length - take.length }
}
