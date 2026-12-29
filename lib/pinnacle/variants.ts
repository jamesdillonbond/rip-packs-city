// lib/pinnacle/variants.ts
//
// The Pinnacle variants a collector can filter by: `pinnacle_catalog.variant`, every value with a live listing,
// most-listed first (measured 2026-09-27; re-measured 2026-12-28, same 14, Standard 835 pins to Quinova 4).
// The Sniper's tabs and the Market's chips both read this list.
//
// ⚠ "Limited Edition" is an EDITION TYPE, not a variant: that chip matched nothing (fixed 2026-09-27).
// Four variants had nothing listed on 12-28 (Radiant Glass, Holographic Titanium, Sapphire Flare,
// Celestial Charge) and Genesis had one pin, so they carry no chip.
export const PINNACLE_VARIANTS = [
  "Standard", "Digital Display", "Golden", "Silver Sparkle", "Brushed Silver",
  "Luxe Marble", "Colored Enamel", "Color Splash", "Embellished Enamel", "Radiant Chrome",
  "Quartis", "Quinova", "Xenith", "Apex",
] as const
