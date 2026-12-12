// lib/flow-items/chain.ts
//
// Flow access-node reads for the item-grain collections (MFL, BALLERZ): event ranges,
// transaction results, and the holder read that recovers an NFT's traits.
//
// ⚠ MFL keeps player metadata `access(contract)` (MFLPlayer.PlayerData.metadata), so a
// script cannot read it from the contract's data store. It IS exposed through the NFT's
// own MetadataViews (Display, Traits), which a script reaches by borrowing the NFT from
// its holder's public collection. So traits are read from the HOLDER — at ingest that is
// the buyer, which also snapshots the rating at sale time. Verified 2026-11-28: 30 sampled
// sale buyers read in 0.3 s, 25 found (the 5 misses had been resold since).

import { MFL_ADDRESS, GAIA_ADDRESS, type FlowItemKind } from "@/lib/flow-items/registry"

export const FLOW_REST = "https://rest-mainnet.onflow.org"
export const CHUNK_SIZE = 250

export function unwrapCdc(node: unknown): unknown {
  if (node === null || node === undefined) return node
  if (Array.isArray(node)) return node.map(unwrapCdc)
  if (typeof node !== "object") return node
  const { type, value } = node as { type?: string; value?: unknown }
  if (type === undefined || value === undefined) return node
  switch (type) {
    case "Optional":
      return value === null ? null : unwrapCdc(value)
    case "Array":
      return (value as unknown[]).map(unwrapCdc)
    case "Dictionary": {
      const out: Record<string, unknown> = {}
      for (const kv of value as Array<{ key: unknown; value: unknown }>) out[String(unwrapCdc(kv.key))] = unwrapCdc(kv.value)
      return out
    }
    case "Struct":
    case "Resource":
    case "Event":
    case "Contract":
    case "Enum": {
      const out: Record<string, unknown> = {}
      for (const f of (value as { fields?: Array<{ name: string; value: unknown }> }).fields ?? []) out[f.name] = unwrapCdc(f.value)
      return out
    }
    case "Type":
      return { staticType: (value as { staticType?: unknown }).staticType }
    default:
      return value
  }
}

/** A Cadence `Type` field (as unwrapped above, or a bare string) → its type ID. */
export function typeIdOf(field: unknown): string | null {
  if (typeof field === "string") return field
  if (field && typeof field === "object") {
    const st = (field as Record<string, unknown>).staticType
    if (typeof st === "string") return st
    if (st && typeof st === "object") {
      const id = (st as Record<string, unknown>).typeID
      if (typeof id === "string") return id
    }
  }
  return null
}

export function decodePayload(b64: string): Record<string, unknown> | null {
  try {
    return unwrapCdc(JSON.parse(Buffer.from(b64, "base64").toString("utf8"))) as Record<string, unknown>
  } catch {
    return null
  }
}

export interface FlowEventBlock {
  block_id: string
  block_height: string
  block_timestamp: string
  events?: Array<{ type: string; transaction_id: string; payload: string; event_index: number | string }>
}

/** One 250-block window of one event type. THROWS on any failure — never returns [] for an error. */
export async function fetchEventRange(type: string, start: number, end: number, timeoutMs = 20_000): Promise<FlowEventBlock[]> {
  const url = `${FLOW_REST}/v1/events?type=${encodeURIComponent(type)}&start_height=${start}&end_height=${end}`
  const res = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) })
  if (!res.ok) {
    throw new Error(`events ${type} ${start}-${end}: HTTP ${res.status}`)
  }
  const json = await res.json()
  if (!Array.isArray(json)) throw new Error(`events ${type} ${start}-${end}: not an array`)
  return json as FlowEventBlock[]
}

export async function getSealedHeight(): Promise<number> {
  const res = await fetch(`${FLOW_REST}/v1/blocks?height=sealed`, { signal: AbortSignal.timeout(10_000) })
  if (!res.ok) throw new Error(`sealed height: HTTP ${res.status}`)
  const json = (await res.json()) as Array<{ header?: { height?: string } }>
  const h = Number(json?.[0]?.header?.height)
  if (!Number.isFinite(h) || h <= 0) throw new Error("sealed height: unreadable")
  return h
}

export type RawTxEvent = { type: string; payload: string; event_index: number }

/** All events of one transaction, or null when the read failed (distinct from an empty list). */
export async function fetchTxEvents(txId: string, timeoutMs = 10_000): Promise<RawTxEvent[] | null> {
  try {
    const res = await fetch(`${FLOW_REST}/v1/transaction_results/${txId.replace(/^0x/, "")}`, { signal: AbortSignal.timeout(timeoutMs) })
    if (!res.ok) return null
    const json = (await res.json()) as { events?: Array<{ type: string; payload: string; event_index: number | string }> }
    return (json.events ?? []).map((e) => ({ type: e.type, payload: e.payload, event_index: Number(e.event_index) }))
  } catch {
    return null
  }
}

export async function runScript(code: string, args: unknown[], timeoutMs = 30_000): Promise<unknown> {
  const body = JSON.stringify({
    script: Buffer.from(code).toString("base64"),
    arguments: args.map((a) => Buffer.from(JSON.stringify(a)).toString("base64")),
  })
  const res = await fetch(`${FLOW_REST}/v1/scripts?block_height=sealed`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body,
    signal: AbortSignal.timeout(timeoutMs),
  })
  if (!res.ok) throw new Error(`script: HTTP ${res.status} ${(await res.text()).slice(0, 300)}`)
  const raw = (await res.json()) as string
  return unwrapCdc(JSON.parse(Buffer.from(raw, "base64").toString("utf8")))
}

const u64s = (ids: Array<number | string>) => ({ type: "Array", value: ids.map((i) => ({ type: "UInt64", value: String(i) })) })
const addrs = (a: string[]) => ({ type: "Array", value: a.map((x) => ({ type: "Address", value: x })) })
const strs = (a: string[]) => ({ type: "Array", value: a.map((x) => ({ type: "String", value: x })) })

const CONTRACT_FOR: Record<FlowItemKind, string> = { player: "MFLPlayer", club: "MFLClub", pack: "MFLPack", baller: "Gaia", sneaker: "Gaia" }

/**
 * Reads each (holder, kind, id) NFT from the holder's public collection: Display name +
 * thumbnail, every Trait, plus MFLPack.packTemplateID or Gaia setID/templateID.
 * `found:false` = the holder no longer holds it (or has no collection) — NOT an error.
 */
export const HOLDER_READ_SCRIPT = `import MetadataViews from 0x1d7e57aa55817448
import ViewResolver from 0x1d7e57aa55817448
import MFLPlayer from ${MFL_ADDRESS}
import MFLClub from ${MFL_ADDRESS}
import MFLPack from ${MFL_ADDRESS}
import Gaia from ${GAIA_ADDRESS}
access(all) fun main(holders: [Address], kinds: [String], ids: [UInt64]): [AnyStruct] {
  let out: [AnyStruct] = []
  var i = 0
  while i < ids.length {
    let acct = getAccount(holders[i])
    var r: &{ViewResolver.Resolver}? = nil
    var extra: {String: UInt64} = {}
    if kinds[i] == "MFLPlayer" {
      if let c = acct.capabilities.borrow<&MFLPlayer.Collection>(MFLPlayer.CollectionPublicPath) { r = c.borrowViewResolver(id: ids[i]) }
    } else if kinds[i] == "MFLClub" {
      if let c = acct.capabilities.borrow<&MFLClub.Collection>(MFLClub.CollectionPublicPath) { r = c.borrowViewResolver(id: ids[i]) }
    } else if kinds[i] == "MFLPack" {
      if let c = acct.capabilities.borrow<&MFLPack.Collection>(MFLPack.CollectionPublicPath) {
        if let n = c.borrowNFT(ids[i]) {
          r = c.borrowViewResolver(id: ids[i])
          if let p = n as? &MFLPack.NFT { extra["packTemplateID"] = p.packTemplateID }
        }
      }
    } else if kinds[i] == "Gaia" {
      if let c = acct.capabilities.borrow<&Gaia.Collection>(Gaia.CollectionPublicPath) {
        if let g = c.borrowGaiaNFT(id: ids[i]) {
          r = g
          extra["setID"] = g.data.setID
          extra["templateID"] = g.data.templateID
        }
      }
    }
    if let rr = r {
      let tr: {String: AnyStruct} = {}
      if let tt = MetadataViews.getTraits(rr) { for x in tt.traits { tr[x.name] = x.value } }
      let d = MetadataViews.getDisplay(rr)
      out.append({"id": ids[i], "found": true, "name": d?.name, "img": d?.thumbnail?.uri(), "traits": tr, "extra": extra})
    } else {
      out.append({"id": ids[i], "found": false})
    }
    i = i + 1
  }
  return out
}`

export interface HolderRead {
  id: string
  found: boolean
  name?: string | null
  img?: string | null
  traits?: Record<string, unknown>
  extra?: Record<string, string | number>
}

/** Batched holder read. THROWS when the script itself fails (so the caller can tell "not read" from "not held"). */
export async function readFromHolders(items: Array<{ holder: string; kind: FlowItemKind; id: string }>): Promise<HolderRead[]> {
  if (items.length === 0) return []
  const res = await runScript(HOLDER_READ_SCRIPT, [
    addrs(items.map((x) => x.holder)),
    strs(items.map((x) => CONTRACT_FOR[x.kind])),
    u64s(items.map((x) => x.id)),
  ])
  if (!Array.isArray(res) || res.length !== items.length) throw new Error("holder read: result length mismatch")
  return res as HolderRead[]
}

export const PACK_TEMPLATES_SCRIPT = `import MFLPackTemplate from ${MFL_ADDRESS}
access(all) fun main(): [MFLPackTemplate.PackTemplateData] { return MFLPackTemplate.getPackTemplates() }`

export const BALLERZ_TEMPLATE_IDS_SCRIPT = `import Gaia from ${GAIA_ADDRESS}
access(all) fun main(setIDs: [UInt64]): {UInt64: [UInt64]} {
  let out: {UInt64: [UInt64]} = {}
  for s in setIDs { out[s] = Gaia.getTemplatesInSet(setID: s) ?? [] }
  return out
}`

export const GAIA_TEMPLATES_SCRIPT = `import Gaia from ${GAIA_ADDRESS}
access(all) fun main(ids: [UInt64]): {UInt64: {String: String}} {
  let out: {UInt64: {String: String}} = {}
  for id in ids { if let m = Gaia.getTemplateMetaData(templateID: id) { out[id] = m } }
  return out
}`

/** Minted NFTs per template in one Gaia set (absent template → no entry). Keep calls ≤ 5 ids. */
export const GAIA_MINTED_SCRIPT = `import Gaia from ${GAIA_ADDRESS}
access(all) fun main(setID: UInt64, ids: [UInt64]): {UInt64: UInt64} {
  let out: {UInt64: UInt64} = {}
  for t in ids { if let n = Gaia.getTotalMinted(setID: setID, templateID: t) { out[t] = n } }
  return out
}`

export { u64s as cadenceU64Array }
