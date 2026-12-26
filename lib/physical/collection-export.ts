/**
 * A collector's physical cards as a CSV they can take anywhere (2026-12-24). Free on purpose: the largest tracker keeps
 * export for its paid plan. The columns are the ones our own importer reads (collection-import.ts), Product ID first among
 * them, so a file taken out goes back in exactly. No prices: those are TCGplayer's, not the collector's.
 */

export type ExportRow = {
  kind: "raw" | "graded"
  quantity: number
  printing: string | null
  grader: string | null
  cert_number: string | null
  grade: string | null
  verified_subject: string | null
  verified_year: string | null
  verified_set: string | null
  verified_card_number: string | null
  card: { source_product_id: number | null; game: string; name: string; group_name: string; set_code: string | null; card_number: string | null; rarity: string | null } | null
}
const GAME: Record<string, string> = { pokemon: "Pokemon", one_piece: "One Piece", lorcana: "Disney Lorcana", riftbound: "Riftbound", magic: "Magic: The Gathering", pokemon_jp: "Pokemon Japan" }
export const EXPORT_COLUMNS = ["Quantity", "Name", "Set", "Card Number", "Set Code", "Printing", "Rarity", "Game", "Language", "Product ID", "Grader", "Grade", "Cert Number", "Year"] as const

const cell = (v: unknown) => {
  const s = v == null ? "" : String(v)
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}

export function physicalCsv(rows: ExportRow[]): string {
  const lines = rows.map((r) =>
    r.kind === "graded"
      ? [r.quantity, r.verified_subject, r.verified_set, r.verified_card_number, "", "", "", "", "", "", (r.grader ?? "").toUpperCase(), r.grade, r.cert_number, r.verified_year]
      : [r.quantity, r.card?.name, r.card?.group_name, r.card?.card_number, r.card?.set_code, r.printing, r.card?.rarity, r.card ? (GAME[r.card.game] ?? r.card.game) : "", r.card?.game === "pokemon_jp" ? "Japanese" : "English", r.card?.source_product_id, "", "", "", ""],
  )
  return [EXPORT_COLUMNS, ...lines].map((l) => l.map(cell).join(",")).join("\r\n") + "\r\n"
}

export type SealedExportRow = { quantity: number; paid_each_usd: number | string | null; product: { source_product_id: number | null; game: string; group_name: string; name: string; product_type: string } | null }
export const SEALED_COLUMNS = ["Quantity", "Name", "Set", "Type", "Game", "Product ID", "Paid Each (USD)"] as const
/** Sealed products in a file of their own, so the cards file still goes back into an importer whole. */
export function sealedCsv(rows: SealedExportRow[], typeLabel: Record<string, string>): string {
  const lines = rows.map((r) => [r.quantity, r.product?.name, r.product?.group_name, r.product ? (typeLabel[r.product.product_type] ?? r.product.product_type) : "", r.product ? (GAME[r.product.game] ?? r.product.game) : "", r.product?.source_product_id, r.paid_each_usd])
  return [SEALED_COLUMNS, ...lines].map((l) => l.map(cell).join(",")).join("\r\n") + "\r\n"
}

/** A set's missing cards as plain text, to paste into a message or read off at a card show. */
export function missingList(set: string, what: string, slots: { card: { name: string; card_number: string | null }; printing: string | null }[], withPrinting: boolean): string {
  const line = (s: (typeof slots)[number]) => [s.card.card_number, s.card.name, withPrinting && s.printing ? `(${s.printing})` : null].filter(Boolean).join(" ")
  return [`${set}: ${slots.length} missing (${what.toLowerCase()})`, ...slots.map(line)].join("\n")
}
