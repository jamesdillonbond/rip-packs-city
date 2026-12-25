// lib/flow-items/streetball-sides.ts — the Ballerz and Sneakerz a visitor names in the Streetball odds
// pages (2026-12-24): a number as people know it, or t<template id> in links RPC writes.

import { readBallerTemplatesForNfts, readBallerz, readBallerzByTemplate, type BallerRow, type Read } from "@/lib/flow-items/read"
import { readSneakerProfile, readSneakerTemplateForNft, readSneakerz, type SneakerRow } from "@/lib/flow-items/sneakerz-read"
import { parseBallerRef } from "@/lib/flow-items/ballerz-versus"
import { boostOn, withBoost } from "@/lib/flow-items/streetball-gear"
import { SQUAD_SIZE, withLifts, type FullSkills } from "@/lib/flow-items/streetball-squad"
import type { StreetballSummary } from "@/lib/flow-items/streetball"

/** What one box held: nothing, not a number, a failed read, no such number, or a row (and the others with its number). */
export type Side<T> =
  | { state: "empty" }
  | { state: "bad" }
  | { state: "failed" }
  | { state: "none"; asked: string }
  | { state: "ok"; row: T; twins: T[] }

/** The main set (Gaia set 2) comes first for a shared Baller number: it is the one most people mean. */
export async function readBallerSide(raw: string | null | undefined): Promise<Side<BallerRow>> {
  if (!raw || raw.trim() === "") return { state: "empty" }
  const ref = parseBallerRef(raw)
  if (!ref) return { state: "bad" }
  if ("template" in ref) {
    const r = await readBallerzByTemplate([ref.template])
    if (!r.ok) return { state: "failed" }
    const row = r.value.get(ref.template)
    return row ? { state: "ok", row, twins: [] } : { state: "none", asked: "that id" }
  }
  const r = await readBallerz({ number: ref.number, limit: 12 })
  if (!r.ok) return { state: "failed" }
  const rows = [...r.value.rows].sort((x, y) => Number(y.set_id === 2) - Number(x.set_id === 2) || x.template_id - y.template_id)
  return rows.length === 0 ? { state: "none", asked: `the number ${ref.number}` } : { state: "ok", row: rows[0], twins: rows.slice(1) }
}

export async function readSneakerSide(raw: string | null | undefined): Promise<Side<SneakerRow>> {
  if (!raw || raw.trim() === "") return { state: "empty" }
  const ref = parseBallerRef(raw)
  if (!ref) return { state: "bad" }
  if ("template" in ref) {
    const r = await readSneakerProfile(ref.template)
    if (!r.ok) return { state: "failed" }
    return r.value ? { state: "ok", row: r.value.sneaker, twins: [] } : { state: "none", asked: "that id" }
  }
  const r = await readSneakerz({ number: ref.number, limit: 12 })
  if (!r.ok) return { state: "failed" }
  return r.value.rows.length === 0 ? { state: "none", asked: `the number ${ref.number}` } : { state: "ok", row: r.value.rows[0], twins: r.value.rows.slice(1) }
}

/** One player of the squad waiting on the Pickup court, by the NFTs it was put on the court with. */
export interface CourtPlayer { nftId: number; baller: BallerRow; sneaker: SneakerRow | null }
/** The waiting squad: nobody there, or its three players. ok:false when any of them could not be read. */
export async function readCourtSquad(summary: Read<StreetballSummary>): Promise<Read<CourtPlayer[] | null>> {
  if (!summary.ok) return { ok: false, error: "streetball summary unread" }
  const waiting = summary.value.pickupWaiting
  if (waiting.length !== SQUAD_SIZE) return { ok: true, value: null }
  const templates = await readBallerTemplatesForNfts(waiting.map((g) => g.ballerId))
  if (!templates.ok) return templates
  const ids = waiting.map((g) => templates.value.get(g.ballerId))
  if (ids.some((x) => x === undefined)) return { ok: false, error: "a Baller on the court is not in the catalog by NFT" }
  const rows = await readBallerzByTemplate(ids as number[])
  if (!rows.ok) return rows
  const out: CourtPlayer[] = []
  for (const [i, g] of waiting.entries()) {
    const baller = rows.value.get(ids[i] as number)
    if (!baller) return { ok: false, error: "a Baller on the court has no template" }
    let sneaker: SneakerRow | null = null
    if (g.sneakerId !== null) {
      // An unread Sneaker would understate them, so it is a failure, never "barefoot".
      const t = await readSneakerTemplateForNft(g.sneakerId)
      if (!t.ok || t.value === null) return { ok: false, error: "a Sneaker on the court could not be read" }
      const s = await readSneakerSide(`t${t.value}`)
      if (s.state !== "ok") return { ok: false, error: "a Sneaker on the court could not be read" }
      sneaker = s.row
    }
    out.push({ nftId: g.ballerId, baller, sneaker })
  }
  return { ok: true, value: out }
}

const BAREFOOT = { dunks: 0, shooting: 0, playmaking: 0, defense: 0 }
/** A squad's skills in a game: the Sneaker, then the squad's lifts. */
export const gameSkills = (squad: Array<{ baller: BallerRow; sneaker: SneakerRow | null }>): FullSkills[] =>
  withLifts(squad.map((p) => withBoost(p.baller, p.sneaker ? boostOn(p.baller.team, p.sneaker) : BAREFOOT) as FullSkills), squad.map((p) => p.baller))
export const isRated = (b: BallerRow): boolean => b.dunks !== null && b.shooting !== null && b.playmaking !== null && b.defense !== null
