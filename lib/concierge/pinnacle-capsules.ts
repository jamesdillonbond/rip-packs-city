// lib/concierge/pinnacle-capsules.ts
//
// Concierge reader for Disney Pinnacle mystery capsules (2026-12-06): the issuer's own per-pin odds
// (pinnacle_release_capsule_odds, read from disneypinnacle.com/releases every 3 h) beside RPC's per-pin FMV,
// through the same reader the set pages use (lib/pinnacle/capsule-ev.ts → get_pinnacle_capsule_ev).
//
// Before this the concierge answered "what are the odds of pulling X from a capsule?" with "RPC has no
// published drop rate" — true until the release book was read. It must still never INVENT an odds figure:
// every chance below is the issuer's, and a pin that is in no capsule release has none.
//
// Trimmed for the model: releases on sale first, then newest; per release its finishes and only the pins
// asked for (`pin` filter) or its five most valuable. No FMV confidence (internal only).

import { capsuleDatePT, capsuleSaleState, capsulesPerDay, fetchPinnacleCapsuleEv, oneIn, type PinnacleCapsuleRelease } from "@/lib/pinnacle/capsule-ev"
import { slugifyName } from "@/lib/entity-labels"
import { textIncludes } from "@/lib/filter-match"

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Db = any

const HOW_TO_READ =
  "Each release is a Disney Pinnacle mystery-capsule sale: one capsule reveals one pin. chance_pct / one_in are Disney Pinnacle's OWN published odds per capsule — quote them as the issuer's, never as RPC's estimate. average_capsule_usd = each pin's chance × RPC's FMV for it today (null when too few pins are priced, or when the release also sold limited pins from a separate pack pool that the odds table leaves out — say which, never call it $0). pct_capsules_worth_price = share of capsules whose pin is worth at least the capsule price at today's FMV. one_of_every_design_usd = buying each design in that finish once on the marketplace (lowest live ask within 3× FMV, else FMV). A capsule is one random pin, not the average: never call a capsule profitable, +EV or worth buying; give the numbers and let the collector decide. RPC is read-only — capsules are sold on disneypinnacle.com. A pin or set that is not listed here is in NO capsule release RPC has read: say RPC has no capsule odds for it; do not estimate one from mint counts."

function shapeRelease(r: PinnacleCapsuleRelease, base: string, now: number, pinQuery: string | null) {
  const state = capsuleSaleState(r, now)
  const q = pinQuery ? pinQuery.trim() : null
  // Accent-insensitive ("Lumiere" finds "Lumière"); the name alone or "name finish".
  const matched = q ? r.pins.filter((p) => textIncludes(`${p.name ?? ""} ${p.variant ?? ""}`, q)) : []
  const shown = q
    ? matched
    : [...r.pins].sort((a, b) => (b.fmv_usd ?? -1) - (a.fmv_usd ?? -1)).slice(0, 5)
  return {
    release: r.title,
    capsule_price_usd: r.price_usd,
    sale_state: state ?? "unknown",
    sale_opens: r.purchase_start ? capsuleDatePT(r.purchase_start) : null,
    sale_closes: r.purchase_end ? capsuleDatePT(r.purchase_end) : null,
    capsules_sold_per_issuer: r.total_purchase_count,
    // Sold ÷ days open, to the issuer's last count; null before 12 h of sale or after the close. An average so far, not a forecast.
    capsules_sold_per_day_since_open: capsulesPerDay(r, now),
    pins_in_capsule: r.n_pins,
    average_capsule_usd: r.ev_usd,
    pct_capsules_worth_price: r.pct_worth_price,
    value_note:
      r.ev_usd != null
        ? null
        : r.packed_pool_dist_ids.length > 0
          ? "No capsule value: this release also sold limited pins from a separate pack pool that the issuer's odds table leaves out."
          : `No capsule value yet: only ${r.priced_chance_pct}% of the odds are priced.`,
    odds_last_read: r.odds_seen_at ? capsuleDatePT(r.odds_seen_at) : null,
    finishes: r.finishes.map((f) => ({
      finish: f.variant,
      designs: f.n_pins,
      chance_pct: f.chance_pct,
      one_in: oneIn(f.chance_pct),
      typical_pin_fmv_usd: f.avg_fmv_usd,
      one_of_every_design_usd: f.cost_usd,
      designs_unpriced: f.n_unpriced,
    })),
    pins_shown: q ? "pins matching the question" : "the five most valuable pins",
    pins: shown.map((p) => ({
      pin: p.name,
      finish: p.variant,
      chance_pct: p.chance_pct,
      one_in: oneIn(p.chance_pct),
      fmv_usd: p.fmv_usd,
      pin_url: p.render_id ? `${base}/pinnacle/moment/${encodeURIComponent(p.render_id)}` : null,
    })),
    pin_matches: q ? matched.length : null,
    issuer_release_url: `https://disneypinnacle.com/releases/${encodeURIComponent(r.release_id)}`,
  }
}

/**
 * Capsule releases for the concierge. `pin` narrows to releases holding a matching pin (name, or
 * "name finish"); `set` narrows to releases whose title matches. A failed read says so — never
 * "there are no capsules".
 */
export async function readPinnacleCapsulesForConcierge(
  db: Db,
  base: string,
  limit: number,
  opts: { pin?: string | null; set?: string | null; now?: number } = {},
): Promise<string> {
  const res = await fetchPinnacleCapsuleEv(null, db)
  if (!res.ok) {
    return JSON.stringify({ status: "error", board: "pinnacle_capsules", message: "The Pinnacle capsule odds read failed — say the check failed; never that there are no capsule odds." })
  }
  const now = opts.now ?? Date.now()
  const pin = typeof opts.pin === "string" && opts.pin.trim() ? opts.pin.trim() : null
  const set = typeof opts.set === "string" && opts.set.trim() ? slugifyName(opts.set) : null
  let releases = res.releases
  if (set) releases = releases.filter((r) => slugifyName(r.title).includes(set) || set.includes(slugifyName(r.title)))
  let shaped = releases.map((r) => shapeRelease(r, base, now, pin))
  if (pin) shaped = shaped.filter((r) => (r.pin_matches ?? 0) > 0)
  const rank = (s: string) => (s === "on_sale" ? 0 : s === "upcoming" ? 1 : 2)
  shaped.sort((a, b) => rank(a.sale_state) - rank(b.sale_state))
  const cap = Math.min(Math.max(Math.trunc(limit) || 5, 1), 20)
  return JSON.stringify({
    status: shaped.length ? "ok" : "no_results",
    board: "pinnacle_capsules",
    source: "Disney Pinnacle's release page (odds, price, sale window, capsules sold) + RPC per-pin FMV",
    how_to_read: HOW_TO_READ,
    releases_on_record: res.releases.length,
    on_sale_now: res.releases.filter((r) => capsuleSaleState(r, now) === "on_sale").map((r) => r.title),
    ...(shaped.length ? {} : { message: pin || set ? "No capsule release RPC has read matches that pin or set — RPC has no capsule odds for it. Do not estimate one." : "RPC has read no capsule release yet." }),
    releases: shaped.slice(0, cap),
  })
}
