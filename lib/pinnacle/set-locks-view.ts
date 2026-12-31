// lib/pinnacle/set-locks-view.ts — the registry, types and shaping (pure, client-safe). The read is set-locks.ts.
//
// Disney Pinnacle SET LOCKS (2026-12-24): which complete sets a collector can lock right now, what each lock
// earns, and what the set costs to buy at today's lowest listings.
//
// Since October 2026 Pinnacle has run release access through locks: complete a set in ONE finish, lock it for a
// year, and earn entries to a timed draw (Gargoyles → Stitch in Costume, Mugs Vol.2 → Friends-Giving, and Holiday
// 2026, whose qualifying set-and-finish rows are below). The official pages list the sets; none says what one
// costs. That is this module.
//
// ⛔ RPC CANNOT SEE WHOSE PINS ARE LOCKED. These locks are not on the Flow chain (probed 2026-12-24: the generic
//    NFTLocker has never held a Pinnacle pin, All Day as the positive control; the Pinnacle contract's isLocked() is
//    edition maturity). So no wallet's pin is ever called locked, and the "no lock state on Pinnacle" rule (Trevor,
//    09-27) is untouched. What IS known is Disney Pinnacle's own count of locked copies per pin (Atlas EditionService,
//    `atlas_edition_supply.locked`, read daily): the lowest count across a set's designs caps how many whole sets can
//    be locked. It includes locks from earlier events, so it is said as "up to".
// ⛔ THE COST IS LIVE ASKS ONLY, never FMV. The Set Checklist fills an unlisted design with its FMV; here the set must
//    be complete by a deadline, so a design nobody lists makes the set unbuyable, not "about $X".
//
// Adding an event: every field from the official rules page (`source`, `verified_at`). `key` is the render_id prefix
// of the set (`OEV1-PRIN`), which upstream renames never move; `designs` is the rules' own count, and a set whose
// catalog rows do not match it is shown as unchecked, never priced.

import { slugifyName } from "@/lib/entity-labels"

export type LockReward = "early_access" | "collector_pack" | "collector_box" | "background"

export interface QualifyingSet {
  key: string
  /** The set's name as the official rules write it. */
  set: string
  variant: string
  designs: number
  earns: LockReward[]
  /** Every complete set locked earns another entry (Limited Release Digital Display); the event's `stacks_note` says which. */
  stacks?: boolean
}

export interface LockEvent {
  id: string
  title: string
  opens: string
  closes: string
  /** What each reward is, in this event. */
  rewards: Partial<Record<LockReward, string>>
  /** A reward whose lock deadline is BEFORE the event's close. Past it, no surface offers the reward (liveEarns). */
  reward_closes?: Partial<Record<LockReward, string>>
  /** What each further complete set adds, for the sets that stack. */
  stacks_note?: string
  sets: QualifyingSet[]
  source: string
  verified_at: string
}

export const LOCK_REWARD_LABEL: Record<LockReward, string> = {
  early_access: "Early Access",
  collector_pack: "Collector Pack entry",
  collector_box: "Collector Box entry",
  background: "Pinbook background",
}

const HOLIDAY_RULES = "https://disneypinnacle.com/blog/disney-pinnacle-holiday-2026-official-rules"
const EA: LockReward[] = ["early_access"]
const EA_CP: LockReward[] = ["early_access", "collector_pack"]
const ALL3: LockReward[] = ["early_access", "collector_pack", "collector_box"]

/** A Holiday 2026 Limited Release set: six designs, four finishes, and its own pinbook background. */
const limitedRelease = (key: string, set: string): QualifyingSet[] => [
  { key, set, variant: "Standard", designs: 6, earns: ["early_access", "background"] },
  { key, set, variant: "Silver Sparkle", designs: 6, earns: ["early_access", "collector_pack", "background"] },
  { key, set, variant: "Golden", designs: 6, earns: ["early_access", "collector_pack", "background"] },
  { key, set, variant: "Digital Display", designs: 6, earns: [...ALL3, "background"], stacks: true },
]
const backgroundOnly = (key: string, set: string, designs: number): QualifyingSet[] =>
  ["Standard", "Silver Sparkle", "Golden", "Digital Display"].map((variant) => ({ key, set, variant, designs, earns: ["background"] }))

/** `boxes` = Collector Boxes OFFERED (rules, sections 4a and 6: five each for Princess and Pixar). */
const holidayRewards = (le: string, boxes: number): LockEvent["rewards"] => ({
  early_access: `An entry in the Early Access stage of the ${le.replace(/^The /, "")} Limited Edition Pack draw ($50 a pack)`,
  collector_pack: "The right to request Collector Packs ($20 each) in their draw",
  collector_box: `The right to request a Collector Box ($500) in its draw. Every box holds a Sapphire Flare, a one-of-one pin; ${boxes} boxes are offered, handed out at random`,
  background: "The set's pinbook background",
})

const CP_BG: LockReward[] = ["early_access", "collector_pack", "background"]
const ALL4: LockReward[] = [...ALL3, "background"]
const MUPPETS_PACK_BOX = {
  collector_pack: "The right to request Collector Packs ($20 each) in their draw; 168 are offered",
  collector_box: "The right to request a Collector Box ($500) in its draw. Every box holds a Sapphire Flare, a one-of-one pin; 4 boxes are offered",
}
const MUPPETS_STACKS = "Each complete set adds a Collector Pack and a Collector Box entry, up to 100"

/**
 * The Muppets (rules re-read 2026-12-30, 5 PM PT). The dates came down 12/26 and came back 12/30 with a DIFFERENT
 * table: sets from the first two drops and four past Legendary sets now qualify, and Disney Holiday Vol.1 earns more.
 * Three windows, so three events: the draws (locks to Tue 1/5 9 AM PT; Early Access only to Mon 1/4 9 AM), The Muppets
 * Vol.2 (its pins do not exist to buy before Mon 1/4 9 AM), and the Vol.1 background on its own to 1/17.
 */
const MUPPETS_EVENTS: LockEvent[] = [
  {
    id: "holiday-2026-muppets",
    title: "Holiday 2026: The Muppets",
    opens: "2026-12-30T20:00:00Z",
    closes: "2027-01-05T17:00:00Z",
    rewards: {
      early_access: "The first chance to buy The Muppets Vol.2 Limited Edition Pack ($50), first come, first served, from Mon 1/4 9 AM PT. Lock by then; everyone else can buy from Tue 1/5 9 AM PT",
      ...MUPPETS_PACK_BOX,
      background: "The pinbook background of the set you lock",
    },
    reward_closes: { early_access: "2027-01-04T17:00:00Z" },
    stacks_note: MUPPETS_STACKS,
    source: HOLIDAY_RULES,
    verified_at: "2026-12-30",
    sets: [
      ...["Standard", "Silver Sparkle", "Golden"].map((variant): QualifyingSet => ({ key: "LRV1-MUPP", set: "The Muppets Vol.1", variant, designs: 6, earns: CP_BG })),
      { key: "LRV1-MUPP", set: "The Muppets Vol.1", variant: "Digital Display", designs: 6, earns: ALL4, stacks: true },
      ...([
        ["LEV2-DPHL", "Disney Princess Holiday Vol.2"],
        ["LEV1-PXWH", "Pixar Winter Holiday Vol.1"],
      ] as const).flatMap(([key, set]): QualifyingSet[] => [
        { key, set, variant: "Standard", designs: 5, earns: CP_BG },
        { key, set, variant: "Celestial Charge", designs: 5, earns: ALL4, stacks: true },
      ]),
      ...([
        ["LRV1-DIGB", "Disney Princess Gingerbread Vol.1"],
        ["LRV1-PXGB", "Pixar Gingerbread Vol.1"],
      ] as const).flatMap(([key, set]) =>
        ["Digital Display", "Radiant Glass", "Holographic Titanium"].map((variant): QualifyingSet => ({ key, set, variant, designs: 6, earns: ALL4, stacks: true })),
      ),
      { key: "OEEV1-WDHL", set: "Disney Holiday Vol.1", variant: "Colored Enamel", designs: 6, earns: EA_CP },
      { key: "OEEV1-WDHL", set: "Disney Holiday Vol.1", variant: "Embellished Enamel", designs: 6, earns: EA_CP },
      { key: "OEEV1-WDHL", set: "Disney Holiday Vol.1", variant: "Color Splash", designs: 6, earns: ALL3 },
      // "any variant" of the four past Legendary sets.
      ...([
        ["LGEV3-MNF", "Disney Mickey & Friends Vol.3"],
        ["LGEV4-TOYS", "Toy Story Vol.4"],
        ["LGEV1-CWDA", "Celebration of Walt Disney Animation Vol.1"],
        ["LGEV2-DVHA", "A Disney Villains Halloween Vol.2"],
      ] as const).flatMap(([key, set]) =>
        ["Quartis", "Quinova", "Xenith", "Apex"].map((variant): QualifyingSet => ({ key, set, variant, designs: 4, earns: ALL3, stacks: true })),
      ),
    ],
  },
  {
    id: "holiday-2026-muppets-vol-2",
    title: "Holiday 2026: The Muppets Vol.2 sets",
    opens: "2027-01-04T17:00:00Z",
    closes: "2027-01-05T17:00:00Z",
    rewards: { ...MUPPETS_PACK_BOX, background: "The Muppets Vol.2 pinbook background" },
    stacks_note: MUPPETS_STACKS,
    source: HOLIDAY_RULES,
    verified_at: "2026-12-30",
    sets: ["Standard", "Celestial Charge"].map((variant): QualifyingSet => ({
      key: "LEV2-MUPP", set: "The Muppets Vol.2", variant, designs: 5, earns: ["collector_pack", "collector_box", "background"], stacks: true,
    })),
  },
  {
    id: "holiday-2026-muppets-background",
    title: "The Muppets Vol.1 background, after the draws",
    opens: "2027-01-05T17:00:00Z",
    closes: "2027-01-17T17:00:00Z",
    rewards: { background: "The Muppets Vol.1 pinbook background only; no draw entries" },
    source: HOLIDAY_RULES,
    verified_at: "2026-12-30",
    sets: backgroundOnly("LRV1-MUPP", "The Muppets Vol.1", 6),
  },
]

export const LOCK_EVENTS: LockEvent[] = [
  ...MUPPETS_EVENTS,
  {
    id: "holiday-2026-princess",
    title: "Holiday 2026: Disney Princess",
    opens: "2026-12-23T20:00:00Z",
    closes: "2026-12-29T17:00:00Z",
    rewards: holidayRewards("Disney Princess Holiday Vol.2", 5),
    source: HOLIDAY_RULES,
    verified_at: "2026-12-24",
    sets: [
      ...limitedRelease("LRV1-DIGB", "Disney Princess Gingerbread Vol.1"),
      { key: "OEV1-PRIN", set: "Disney Princess Vol.1", variant: "Standard", designs: 9, earns: EA },
      { key: "OEV1-PRIN", set: "Disney Princess Vol.1", variant: "Brushed Silver", designs: 9, earns: EA },
      { key: "OEV1-PRIN", set: "Disney Princess Vol.1", variant: "Silver Sparkle", designs: 9, earns: EA_CP },
      { key: "OEV1-PRIN", set: "Disney Princess Vol.1", variant: "Golden", designs: 9, earns: EA_CP },
      { key: "OEV1-PRIN", set: "Disney Princess Vol.1", variant: "Luxe Marble", designs: 9, earns: EA_CP },
      { key: "OEV1-PRIN", set: "Disney Princess Vol.1", variant: "Digital Display", designs: 9, earns: ALL3 },
      { key: "OEEV1-DPPH", set: "Disney Princess Pumpkin Harvest Vol.1", variant: "Color Splash", designs: 4, earns: EA },
      { key: "LEV1-DPHL", set: "Disney Princess Holiday Vol.1", variant: "Standard", designs: 5, earns: ALL3 },
      { key: "LEEV3-PRIN", set: "Disney Princess Vol.3", variant: "Radiant Chrome", designs: 5, earns: ALL3 },
    ],
  },
  {
    id: "holiday-2026-pixar",
    title: "Holiday 2026: Pixar",
    opens: "2026-12-23T20:00:00Z",
    closes: "2026-12-29T17:00:00Z",
    rewards: holidayRewards("Pixar Winter Holiday Vol.1", 5),
    source: HOLIDAY_RULES,
    verified_at: "2026-12-24",
    sets: [
      ...limitedRelease("LRV1-PXGB", "Pixar Gingerbread Vol.1"),
      { key: "OEV1-TOYS", set: "Toy Story Vol.1", variant: "Standard", designs: 9, earns: EA },
      { key: "OEV1-TOYS", set: "Toy Story Vol.1", variant: "Silver Sparkle", designs: 9, earns: EA },
      { key: "OEV1-TOYS", set: "Toy Story Vol.1", variant: "Golden", designs: 9, earns: EA },
      { key: "OEV1-TOYS", set: "Toy Story Vol.1", variant: "Luxe Marble", designs: 9, earns: EA_CP },
      { key: "OEV1-TOYS", set: "Toy Story Vol.1", variant: "Digital Display", designs: 9, earns: ALL3 },
      { key: "OEEV1-PXHL", set: "Pixar Holiday Vol.1", variant: "Color Splash", designs: 5, earns: ["collector_box"] },
      // "Each past Pixar Limited Edition set listed below" — the rules' 18, in their order.
      ...([
        ["LEV1-INOU", "Inside Out Vol.1"],
        ["LEV1-UP", "Up Vol.1"],
        ["LEV1-TURN", "Turning Red Vol.1"],
        ["LEV1-MNST", "Monsters, Inc. Neon Vol.1"],
        ["LEV1-RMIX", "Pixar Alien Remix Vol.3"],
        ["LEV1-PSKB", "Pixar Sketchbooks Vol.1"],
        ["LEV1-PENC", "Pixar Feelin' Fine Vol.1"],
        ["LEV1-RATA", "Ratatouille Vol.1"],
        ["LEV1-WALL", "WALL•E Vol.1"],
        ["LEV1-PTRE", "Pixar Treasures Vol.1"],
        ["LEV1-CAR2", "Cars 2 Vol.1"],
        ["LEV1-COCO", "Coco Vol.1"],
        ["LEV1-TS30", "Toy Story 30th Vol.1"],
        ["LEV2-UP", "Up Vol.2"],
        ["LEV3-CARS", "Cars Vol.3"],
        ["LEV1-LUCA", "Luca Vol.1"],
        ["LEV2-INCR", "The Incredibles Vol.2"],
        ["LEV1-FIND", "Finding Nemo Vol.1"],
      ] as const).map(([key, set]): QualifyingSet => ({ key, set, variant: "Standard", designs: 5, earns: ALL3 })),
    ],
  },
  {
    id: "pooh-gingerbread-background",
    title: "Winnie the Pooh Gingerbread background",
    opens: "2026-12-01T17:00:00Z",
    closes: "2027-01-05T17:00:00Z",
    rewards: { background: "The Winnie the Pooh Gingerbread Vol.1 pinbook background" },
    source: "https://disneypinnacle.com/releases/80c62891-b1a1-4ecc-8877-18303649fe60",
    verified_at: "2026-12-24",
    sets: backgroundOnly("OEV1-WPGB", "Winnie the Pooh Gingerbread Vol.1", 15),
  },
  {
    id: "holiday-2026-late-backgrounds",
    title: "Holiday 2026 backgrounds, after the draws",
    opens: "2026-12-29T17:00:00Z",
    closes: "2027-01-10T17:00:00Z",
    rewards: { background: "The set's pinbook background only; no draw entries" },
    source: HOLIDAY_RULES,
    verified_at: "2026-12-30",
    // Not Digital Display: its background is earned in The Muppets' quests (rules, section 5d; re-read 12-30).
    sets: [
      ...backgroundOnly("LRV1-DIGB", "Disney Princess Gingerbread Vol.1", 6),
      ...backgroundOnly("LRV1-PXGB", "Pixar Gingerbread Vol.1", 6),
    ].filter((s) => s.variant !== "Digital Display"),
  },
]

export type LockEventState = "upcoming" | "open" | "closed"

export function lockEventState(e: Pick<LockEvent, "opens" | "closes">, now: number): LockEventState {
  if (now < Date.parse(e.opens)) return "upcoming"
  return now < Date.parse(e.closes) ? "open" : "closed"
}

/**
 * What a set still earns at `now`: a reward past its own deadline (reward_closes) is no longer offered while the event
 * runs on. A closed event keeps its full record.
 */
export function liveEarns(e: Pick<LockEvent, "opens" | "closes" | "reward_closes">, earns: LockReward[], now: number): LockReward[] {
  if (lockEventState(e, now) === "closed") return earns
  return earns.filter((w) => {
    const by = e.reward_closes?.[w]
    return !by || now < Date.parse(by)
  })
}

/** "Tue, Dec 29, 9 AM PT". Fixed zone, so server and client renders agree. */
export function lockTimePT(iso: string): string {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", { timeZone: "America/Los_Angeles", weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })
      .formatToParts(new Date(iso))
      .map((x) => [x.type, x.value]),
  )
  return `${p.weekday}, ${p.month} ${p.day}, ${p.hour}${p.minute === "00" ? "" : `:${p.minute}`} ${p.dayPeriod} PT`
}

/** One pin of a qualifying set, as pinnacle_catalog holds it. */
export interface LockCatalogPin {
  render_id: string
  set_name: string | null
  variant: string | null
  floor_ask: number | string | null
  edition_id?: string | null
}

export interface SetLockRow {
  event_id: string
  set: string
  set_href: string | null
  variant: string
  designs: number
  earns: LockReward[]
  stacks: boolean
  /** false when RPC's catalog does not hold exactly the rules' designs: nothing below is then stated. */
  checked: boolean
  /** Designs with at least one live listing. */
  listed: number | null
  /** One of every design at its lowest listing; null unless EVERY design is listed. */
  buy_usd: number | null
  /** The most whole sets that can be locked already (lowest locked count across the designs); null when unread. */
  locked_max: number | null
  /** With an indexed wallet only: distinct designs held, complete sets held, and what the rest cost. */
  held: number | null
  sets_held: number | null
  finish_usd: number | null
  missing_unlisted: number | null
}

export interface SetLockEventView extends Omit<LockEvent, "sets"> {
  state: LockEventState
  /** Per reward, the cheapest set that can be bought whole from listings right now. */
  cheapest: Partial<Record<LockReward, { set: string; variant: string; buy_usd: number }>>
  rows: SetLockRow[]
}

export interface SetLocksPayload {
  /** When RPC's last complete marketplace sweep ran; null when that is not known. */
  listings_seen_at: string | null
  /** When Disney Pinnacle's locked counts were read; null when they were not. */
  locked_seen_at: string | null
  wallet: string | null
  /** null without a wallet; false = RPC has no Pinnacle holdings for it, so nothing is said about what it holds. */
  wallet_indexed: boolean | null
  events: SetLockEventView[]
}

const round2 = (v: number) => Math.round(v * 100) / 100
const ask = (p: LockCatalogPin): number | null => {
  const v = p.floor_ask == null ? NaN : Number(p.floor_ask)
  return Number.isFinite(v) && v > 0 ? v : null
}

/** Pure: the board from the catalog rows, and (with an indexed wallet) the copies held per render id. */
export function shapeSetLocks(
  pins: LockCatalogPin[],
  now: number,
  opts: { wallet?: string | null; copies?: Map<string, number> | null; events?: LockEvent[]; closedDays?: number; sweptAt?: string | null; locked?: Map<string, number> | null; lockedAt?: string | null } = {},
): SetLocksPayload {
  const copies = opts.copies ?? null
  const keep = now - (opts.closedDays ?? 14) * 86_400_000
  const events = (opts.events ?? LOCK_EVENTS).filter((e) => Date.parse(e.closes) > keep)
  const views = events.map((e): SetLockEventView => {
    const rows = e.sets.map((s): SetLockRow => {
      const mine = pins.filter((p) => p.render_id.startsWith(`${s.key}-`) && (p.variant ?? "").trim() === s.variant)
      const checked = mine.length === s.designs
      const setName = mine.find((p) => p.set_name)?.set_name?.trim() ?? null
      const asks = mine.map(ask)
      const listed = asks.filter((a) => a != null).length
      const base = {
        event_id: e.id,
        set: s.set,
        set_href: setName ? `/disney-pinnacle/set/${encodeURIComponent(slugifyName(setName))}` : null,
        variant: s.variant,
        designs: s.designs,
        earns: liveEarns(e, s.earns, now),
        stacks: s.stacks === true,
        checked,
      }
      const lockCounts = mine.map((p) => (p.edition_id ? opts.locked?.get(p.edition_id) : undefined))
      const locked_max = checked && lockCounts.every((n) => n !== undefined) ? Math.min(...(lockCounts as number[])) : null
      if (!checked) return { ...base, listed: null, buy_usd: null, locked_max, held: null, sets_held: null, finish_usd: null, missing_unlisted: null }
      const buy = listed === s.designs ? round2(asks.reduce<number>((a, v) => a + (v ?? 0), 0)) : null
      if (!copies) return { ...base, listed, buy_usd: buy, locked_max, held: null, sets_held: null, finish_usd: null, missing_unlisted: null }
      const n = mine.map((p) => copies.get(p.render_id) ?? 0)
      const missing = mine.filter((p) => (copies.get(p.render_id) ?? 0) === 0).map(ask)
      const unlisted = missing.filter((a) => a == null).length
      return {
        ...base,
        listed,
        buy_usd: buy,
        locked_max,
        held: n.filter((c) => c > 0).length,
        sets_held: Math.min(...n),
        finish_usd: unlisted === 0 ? round2(missing.reduce<number>((a, v) => a + (v ?? 0), 0)) : null,
        missing_unlisted: unlisted,
      }
    })
    const cheapest: SetLockEventView["cheapest"] = {}
    for (const r of rows) {
      if (r.buy_usd == null) continue
      for (const w of r.earns) {
        const c = cheapest[w]
        if (!c || r.buy_usd < c.buy_usd) cheapest[w] = { set: r.set, variant: r.variant, buy_usd: r.buy_usd }
      }
    }
    // What a collector can finish soonest first: held whole, then cheapest, then sets that cannot be bought whole.
    const cost = (r: SetLockRow) => (copies ? r.finish_usd : r.buy_usd) ?? Infinity
    rows.sort((a, b) => {
      const x = cost(a)
      const y = cost(b)
      return x === y ? 0 : x < y ? -1 : 1
    })
    const { sets: _sets, ...meta } = e
    const live = liveEarns(e, Object.keys(e.rewards) as LockReward[], now)
    meta.rewards = Object.fromEntries(live.map((w) => [w, e.rewards[w]]))
    return { ...meta, state: lockEventState(e, now), cheapest, rows }
  })
  const rank = { open: 0, upcoming: 1, closed: 2 } as const
  views.sort((a, b) => rank[a.state] - rank[b.state] || a.closes.localeCompare(b.closes))
  return { listings_seen_at: opts.sweptAt ?? null, locked_seen_at: opts.locked ? (opts.lockedAt ?? null) : null, wallet: opts.wallet ?? null, wallet_indexed: opts.wallet ? copies != null : null, events: views }
}

/** Registry only, no read: the open or upcoming lock events a set (by its full or short name) qualifies for. */
export function lockEventsForSet(setName: string, now: number): { event: LockEvent; state: LockEventState; sets: QualifyingSet[] }[] {
  const short = (setName.split("•").slice(1).join("•") || setName).trim().toLowerCase()
  return LOCK_EVENTS.flatMap((event) => {
    const state = lockEventState(event, now)
    const sets = event.sets
      .filter((s) => s.set.toLowerCase() === short)
      .map((s) => ({ ...s, earns: liveEarns(event, s.earns, now) }))
      .filter((s) => s.earns.length > 0)
    return state === "closed" || sets.length === 0 ? [] : [{ event, state, sets }]
  })
}
