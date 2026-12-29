// lib/panini/pack-name.ts
//
// What to call a Panini pack where nothing beside it names the product: the price trail and the Pack Sniper.
// PURE. An un-typed secondary pack has its own published name ("Red Mosaic Packs"); a typed one (Hobby, FOTL)
// is its product plus its type.
//
// 2026-12-28: a pack with a modeled EV used to print its bare type, from when the one modeled product was the World
// Cup. With dozens modeled, 13 of the trail's first 40 rows read "Pack" or "Hobby".

export function paniniPackName(p: { packType: string; name?: string | null; productName?: string | null }): string {
  if (p.packType === "pack" && p.name) return p.name
  const type = p.packType === "fotl" ? "FOTL" : p.packType ? p.packType.charAt(0).toUpperCase() + p.packType.slice(1) : "Pack"
  return p.productName ? `${p.productName} · ${type}` : p.name ?? type
}
