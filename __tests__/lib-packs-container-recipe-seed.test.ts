// 2026-12-07 — drop-day Top Shot box/case recipes from Dapper's description (lib/packs/container-recipe-seed.ts).
// Every case below is a LIVE description read 12-07. The parser was dry-run over all 1,157 Top Shot dists
// first seen in 90 days: it reproduced every existing recipe of the stated shape exactly — Rookie Debut's
// OBSERVED ones (from real opens), WNBA Finals' and Origins' seeded ones — and skipped the prose and
// description-less containers. A wrong recipe is a wrong price, so every doubt must SKIP.
import { describe, it, expect } from "vitest"
import { isContainer, parseContainerDescription, seedRecipe, type DistRow } from "@/lib/packs/container-recipe-seed"

const dist = (dist_id: string, title: string, slots: number | null, extra: Record<string, unknown> = {}): DistRow => ({
  dist_id,
  title,
  metadata: { number_of_pack_slots: slots == null ? null : String(slots), ...extra },
})

// The Origins drop (12-07) plus an older drop's toppers — every drop has a "Box Topper".
const ORIGINS_BOX = dist("8967", "Origins Box", 6, { description: "Every Origins Box holds 6 packs and 26 Moments: a Box Topper and 5 Origins Collector Packs." })
const ORIGINS_CASE = dist("8968", "Origins Case", 19, { description: "Every Origins Case holds 19 packs and 59 Moments: a Case Topper, 8 Premium Packs and 10 Origins Collector Packs." })
const RD_CASE = dist("8916", "Rookie Debut Case", 12, { description: "Every Rookie Debut Case holds 12 packs and 53 Moments: a Case Topper, a Premium Pack and 10 Rookie Debut Collector Packs." })
const RD_BOX = dist("8917", "Rookie Debut Box", 5, { description: "Every Rookie Debut Box holds 5 packs and 18 Moments: a Box Topper and 4 Rookie Debut Collector Packs." })
const ROWS: DistRow[] = [
  ORIGINS_BOX, ORIGINS_CASE, RD_CASE, RD_BOX,
  dist("8966", "Origins Collector Pack", 5),
  dist("8980", "Origins Premium Pack", 1),
  dist("8981", "Origins Box Topper", 1),
  dist("8982", "Origins Case Topper", 1),
  dist("8919", "Rookie Debut Collector Pack", 4),
  dist("8926", "Rookie Debut Case Topper", 1),
  dist("8927", "Rookie Debut Premium Pack", 12),
  dist("8928", "Rookie Debut Box Topper", 2),
  dist("8957", "Origins Jukebox Pack", 3),
]

describe("parseContainerDescription", () => {
  it("reads packs, Moments and each counted line (a / an / digits, plurals singularised)", () => {
    expect(parseContainerDescription(ORIGINS_CASE.metadata!.description as string)).toEqual({
      packs: 19,
      moments: 59,
      items: [{ count: 1, name: "Case Topper" }, { count: 8, name: "Premium Pack" }, { count: 10, name: "Origins Collector Pack" }],
    })
  })
  it("refuses prose it was not built for, rather than guessing", () => {
    expect(parseContainerDescription("Each Case Contains: 1 Case Topper 1 Premium Pack 10 Standard Packs Each Case guarantees: Guaranteed 1/1")).toBeNull()
    expect(parseContainerDescription("Boxes Contain 1 Box topper - 1 Moment Each: Ultimate (10%) Rookie Revelation (90%)")).toBeNull()
    expect(parseContainerDescription("Every X Box holds 6 packs and 26 Moments: some packs and a Topper.")).toBeNull()
    expect(parseContainerDescription(null)).toBeNull()
  })
})

describe("seedRecipe — reproduces the live recipes", () => {
  it("Origins Box and Case (the 12-07 hand seed)", () => {
    expect(seedRecipe(ORIGINS_BOX, ROWS)).toEqual({ ok: true, lines: [{ inner_dist_id: "8966", inner_count: 5 }, { inner_dist_id: "8981", inner_count: 1 }] })
    expect(seedRecipe(ORIGINS_CASE, ROWS)).toEqual({
      ok: true,
      lines: [{ inner_dist_id: "8966", inner_count: 10 }, { inner_dist_id: "8980", inner_count: 8 }, { inner_dist_id: "8982", inner_count: 1 }],
    })
  })
  it("Rookie Debut Box and Case — the same recipes real opens OBSERVED; the other drop's Box Topper is not taken", () => {
    expect(seedRecipe(RD_BOX, ROWS)).toEqual({ ok: true, lines: [{ inner_dist_id: "8919", inner_count: 4 }, { inner_dist_id: "8928", inner_count: 1 }] })
    expect(seedRecipe(RD_CASE, ROWS)).toEqual({
      ok: true,
      lines: [{ inner_dist_id: "8919", inner_count: 10 }, { inner_dist_id: "8926", inner_count: 1 }, { inner_dist_id: "8927", inner_count: 1 }],
    })
  })
})

describe("seedRecipe — every doubt skips", () => {
  it("a Moment total that does not add up", () => {
    const wrong = { ...ORIGINS_BOX, metadata: { ...ORIGINS_BOX.metadata, description: "Every Origins Box holds 6 packs and 27 Moments: a Box Topper and 5 Origins Collector Packs." } }
    expect(seedRecipe(wrong, ROWS)).toEqual({ ok: false, reason: "list yields 26 Moments, description says 27" })
  })
  it("a pack count that disagrees with number_of_pack_slots", () => {
    expect(seedRecipe({ ...ORIGINS_BOX, metadata: { ...ORIGINS_BOX.metadata, number_of_pack_slots: "7" } }, ROWS)).toEqual({ ok: false, reason: "list holds 6 packs, number_of_pack_slots is 7" })
  })
  it("a named pack that is not there yet (drop day: the topper not listed)", () => {
    const r = seedRecipe(ORIGINS_BOX, ROWS.filter((d) => d.dist_id !== "8981"))
    expect(r.ok).toBe(false)
    // Rookie Debut's Box Topper is the only "Box Topper" left — another drop's pack must not be taken.
    expect(r).toEqual({ ok: false, reason: 'unresolved: "Box Topper"' })
  })
  it("two packs of the same drop both matching", () => {
    const r = seedRecipe(ORIGINS_BOX, [...ROWS, dist("8999", "Origins Box Topper", 1)])
    expect(r).toEqual({ ok: false, reason: 'ambiguous: "Box Topper" (8981, 8999)' })
  })
  it("an inner pack with no slot count, or a container with none", () => {
    expect(seedRecipe(ORIGINS_BOX, ROWS.map((d) => (d.dist_id === "8966" ? dist("8966", "Origins Collector Pack", null) : d)))).toEqual({ ok: false, reason: "inner 8966 has no number_of_pack_slots" })
    expect(seedRecipe(dist("8426", "2025-26 NBA Playoffs Mega Box", null, { description: ORIGINS_BOX.metadata!.description }), ROWS)).toEqual({ ok: false, reason: "container has no number_of_pack_slots" })
    expect(seedRecipe(dist("8426", "2025-26 NBA Playoffs Mega Box", null), ROWS)).toEqual({ ok: false, reason: "no description" })
  })
})

// 2026-12-18 — the Origins Premium Box (9058): a description that OPENS with the list and states no
// totals, whose "Origins Premium Pack" is also the name of the 12-07 one-Moment pack (8980). Live rows,
// first_seen_at as read 7:05 PM PT 12-18 (all four of the new drop in one minute).
const PREMIUM_BOX = dist("9058", "Origins Premium Box", 6, {
  description: "5 Origins Premium Packs and a Box Topper. Every box holds at least one Origins from a top rookie and at least one Origins Hexwave /25 or Animated /10 across its five packs. The Box Topper is an Origins Hexwave /25, an Origins Animated /10, a Mojo /25 or a Mythic Motion /25.",
})
const at = (d: DistRow, first_seen_at: string): DistRow => ({ ...d, first_seen_at })
const PREMIUM_ROWS: DistRow[] = [
  ...ROWS.map((d) => at(d, "2026-12-08T00:25:16Z")),
  at(dist("9060", "Origins Premium Pack", 6, { description: "6 Moments, with 3 Rares in every pack." }), "2026-12-18T18:25:16Z"),
  at(dist("9062", "Origins Premium Box Topper", 1), "2026-12-18T18:25:16Z"),
  at(dist("9059", "Origins Chance Hit", 3), "2026-12-18T18:25:16Z"),
]

describe("leading-list shape + same-drop tie-break (Origins Premium Box, 12-18)", () => {
  it("parses a first sentence that is the whole list, with no stated totals", () => {
    expect(parseContainerDescription(PREMIUM_BOX.metadata!.description as string)).toEqual({
      packs: null,
      moments: null,
      items: [{ count: 5, name: "Origins Premium Pack" }, { count: 1, name: "Box Topper" }],
    })
  })
  it("seeds the hand-written recipe (20261219025332): 5 × 9060 + 1 × 9062, NOT the 12-07 Premium Pack 8980", () => {
    expect(seedRecipe(at(PREMIUM_BOX, "2026-12-18T18:25:16Z"), PREMIUM_ROWS)).toEqual({
      ok: true,
      lines: [{ inner_dist_id: "9060", inner_count: 5 }, { inner_dist_id: "9062", inner_count: 1 }],
    })
  })
  it("without a listing time the two Premium Packs stay AMBIGUOUS — the tie-break never guesses", () => {
    expect(seedRecipe(PREMIUM_BOX, PREMIUM_ROWS)).toEqual({ ok: false, reason: 'ambiguous: "Origins Premium Pack" (8980, 9060)' })
  })
  it("two same-drop packs BOTH listed beside the container stay ambiguous", () => {
    const twin = at(dist("9061", "Origins Premium Pack", 6), "2026-12-18T19:00:00Z")
    expect(seedRecipe(at(PREMIUM_BOX, "2026-12-18T18:25:16Z"), [...PREMIUM_ROWS, twin])).toEqual({ ok: false, reason: 'ambiguous: "Origins Premium Pack" (8980, 9060, 9061)' })
  })
  it("the pack count must still equal number_of_pack_slots", () => {
    const seven = { ...at(PREMIUM_BOX, "2026-12-18T18:25:16Z"), metadata: { ...PREMIUM_BOX.metadata, number_of_pack_slots: "7" } }
    expect(seedRecipe(seven, PREMIUM_ROWS)).toEqual({ ok: false, reason: "list holds 6 packs, number_of_pack_slots is 7" })
  })
  it("refuses a lead sentence that is not purely packs: a Moments line, one line only, or prose", () => {
    expect(parseContainerDescription("6 Moments, with 3 Rares in every pack.")).toBeNull()
    expect(parseContainerDescription("5 Moments and a Box Topper.")).toBeNull()
    expect(parseContainerDescription("10 Origins Collector Packs. Great value.")).toBeNull()
    expect(parseContainerDescription("A box full of surprises and a Box Topper, for fans.")).toBeNull()
    expect(parseContainerDescription("Each Case Contains: 1 Case Topper 1 Premium Pack 10 Standard Packs.")).toBeNull()
  })
})

describe("isContainer — the trust arm's test", () => {
  it("typed box/case or a title ending Box/Case; not Box Topper or Jukebox", () => {
    expect(isContainer(ORIGINS_BOX)).toBe(true)
    expect(isContainer(dist("1", "Anything", 1, { pack_type: "case" }))).toBe(true)
    expect(isContainer(dist("2", "Origins Box Topper", 1))).toBe(false)
    expect(isContainer(dist("3", "Origins Jukebox Pack", 3))).toBe(false)
    expect(isContainer(dist("4", "Origins Jukebox", 3))).toBe(false)
  })
})

// ── The scheduled pass ──────────────────────────────────────────────────────────────────────────
import { runContainerRecipeSeed } from "@/lib/packs/container-recipe-seed"

type Q = { table: string; filters: Record<string, unknown>; ilike?: string; rows?: unknown[] }
function fakeDb(opts: {
  dists: DistRow[]
  recipesFor?: string[]
  recentError?: string
  writeError?: string
  writeReturns?: (rows: unknown[]) => unknown[]
  pageFull?: boolean
}) {
  const writes: unknown[][] = []
  const db = {
    from(table: string) {
      const q: Q = { table, filters: {} }
      const b = {
        select: () => b,
        eq: (k: string, v: unknown) => ((q.filters[k] = v), b),
        gte: () => b,
        in: (k: string, v: unknown) => ((q.filters[k] = v), b),
        ilike: (_k: string, v: string) => ((q.ilike = v), b),
        order: () => b,
        upsert: (rows: unknown[]) => ((q.rows = rows), b),
        limit: async () => resolve(),
        then: (res: (v: unknown) => unknown) => Promise.resolve(resolve()).then(res),
      }
      const resolve = () => {
        if (table === "pack_container_recipes" && q.rows) {
          if (opts.writeError) return { data: null, error: { message: opts.writeError } }
          writes.push(q.rows)
          return { data: (opts.writeReturns ?? ((r) => r))(q.rows), error: null }
        }
        if (table === "pack_container_recipes") return { data: (opts.recipesFor ?? []).map((id) => ({ container_dist_id: id })), error: null }
        if (q.ilike) {
          const prefix = q.ilike.replace(/ %$/, "").toLowerCase()
          return { data: opts.dists.filter((d) => (d.title ?? "").toLowerCase().startsWith(`${prefix} `)), error: null }
        }
        if (opts.recentError) return { data: null, error: { message: opts.recentError } }
        return { data: opts.pageFull ? Array.from({ length: 1000 }, (_, i) => dist(String(i), "x", 1)) : opts.dists, error: null }
      }
      return b
    },
  }
  return { db, writes }
}

describe("runContainerRecipeSeed", () => {
  it("seeds only containers with no recipe, as 'description' rows, and counts rows written", async () => {
    const { db, writes } = fakeDb({ dists: ROWS, recipesFor: ["8916", "8917"] })
    const r = await runContainerRecipeSeed(db)
    expect(r.ok).toBe(true)
    expect(r.containers).toBe(4)
    expect(r.pending).toBe(2)
    expect(r.seeded).toEqual(["8967", "8968"])
    expect(r.rowsWritten).toBe(5)
    expect(writes.flat()).toContainEqual({ collection_id: "95f28a17-224a-4025-96ad-adf8a4c63bfd", container_dist_id: "8967", inner_dist_id: "8981", inner_count: 1, source: "description" })
    expect(writes.flat().every((w) => !["8916", "8917"].includes((w as { container_dist_id: string }).container_dist_id))).toBe(true)
  })
  it("rows the insert did not return (already there) are not counted as written", async () => {
    const { db } = fakeDb({ dists: ROWS, recipesFor: ["8916", "8917"], writeReturns: () => [] })
    const r = await runContainerRecipeSeed(db)
    expect(r.ok).toBe(true)
    expect(r.rowsWritten).toBe(0)
    expect(r.seeded).toEqual([])
  })
  it("a skip is logged with its reason and does not fail the run", async () => {
    const noTopper = ROWS.filter((d) => d.dist_id !== "8981")
    const { db, writes } = fakeDb({ dists: noTopper, recipesFor: ["8916", "8917", "8968"] })
    const r = await runContainerRecipeSeed(db)
    expect(r.ok).toBe(true)
    expect(r.skipped).toEqual([{ dist_id: "8967", reason: 'unresolved: "Box Topper"' }])
    expect(writes).toEqual([])
  })
  it("a failed write fails the run; a failed or truncated read fails it and writes nothing", async () => {
    expect((await runContainerRecipeSeed(fakeDb({ dists: ROWS, writeError: "permission denied" }).db)).ok).toBe(false)
    const read = fakeDb({ dists: ROWS, recentError: "timeout" })
    expect(await runContainerRecipeSeed(read.db)).toMatchObject({ ok: false, error: "pack_distributions (recent): timeout" })
    expect(read.writes).toEqual([])
    const full = fakeDb({ dists: ROWS, pageFull: true })
    expect((await runContainerRecipeSeed(full.db)).ok).toBe(false)
    expect(full.writes).toEqual([])
  })
})
