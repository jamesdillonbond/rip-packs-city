// lib/flow-items/streetball-sides.ts — the Ballerz and Sneakerz a visitor names in the Streetball odds
// pages (2026-12-24): a number as people know it, or t<template id> in links RPC writes.

import { readBallerz, readBallerzByTemplate, type BallerRow } from "@/lib/flow-items/read"
import { readSneakerProfile, readSneakerz, type SneakerRow } from "@/lib/flow-items/sneakerz-read"
import { parseBallerRef } from "@/lib/flow-items/ballerz-versus"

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
