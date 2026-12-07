// __tests__/scripts-ufc-aptos-traits.test.ts
//
// scripts/ufc-aptos-traits.mjs (2026-12-06) — UFC Strike's own fight traits per edition, read from one Aptos
// token's metadata. The row is shown on a public slab ("vs Renzo Gracie · Openweight · PRIDE FC 2000"), so a
// token that is not this fighter's, or metadata that is not metadata, must be NO row.

import { describe, expect, it } from "vitest"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { traitsRow, ipfsCid, prioritize } from "../scripts/ufc-aptos-traits.mjs"

const meta = (attrs: Record<string, unknown>) => ({ name: "x", attributes: Object.entries(attrs).map(([trait_type, value]) => ({ trait_type, value })) })
const SAKURABA = meta({ Tier: "Fandom", "Athlete Name": "Kazushi Sakuraba", "Opponent Name": "Renzo Gracie", "Win Method": "Submission", "Weight Class": "Openweight", Event: "PRIDE FC 2000" })

describe("traitsRow", () => {
  it("reads opponent, method, weight class and event", () => {
    expect(traitsRow(SAKURABA, "Kazushi Sakuraba")).toMatchObject({
      athlete_name: "Kazushi Sakuraba", opponent_name: "Renzo Gracie", win_method: "Submission", weight_class: "Openweight", event_name: "PRIDE FC 2000",
    })
  })
  it("a fighter RPC spells differently still matches on a shared name (Renato Carneiro / Renato Moicano)", () => {
    expect(traitsRow(meta({ "Athlete Name": "Renato Moicano", "Opponent Name": "Brad Riddell" }), "Renato Carneiro")?.opponent_name).toBe("Brad Riddell")
  })
  it("another fighter's token is no row", () => {
    expect(traitsRow(SAKURABA, "Conor McGregor")).toBeNull()
  })
  it("missing traits are null, never an empty string or a placeholder", () => {
    const r = traitsRow(meta({ "Athlete Name": "Michael Bisping", "Opponent Name": "Luke Rockhold", "Win Method": "N/A", "Weight Class": "  " }), "Michael Bisping")
    expect(r).toMatchObject({ opponent_name: "Luke Rockhold", win_method: null, weight_class: null, event_name: null })
  })
  it("a fighter listed as their own opponent is not a fight", () => {
    expect(traitsRow(meta({ "Athlete Name": "Nate Diaz", "Opponent Name": "Nate Diaz" }), "Nate Diaz")?.opponent_name).toBeNull()
  })
  it("an HTML notice, a missing attributes array or no athlete is no row", () => {
    expect(traitsRow(null, "X")).toBeNull()
    expect(traitsRow({ attributes: "nope" }, "X")).toBeNull()
    expect(traitsRow(meta({ "Opponent Name": "Someone" }), "Nate Diaz")).toBeNull()
  })
})

describe("ipfsCid", () => {
  it("accepts an ipfs:// uri and nothing else (never fetches an arbitrary host from token data)", () => {
    expect(ipfsCid("ipfs://bafkreihzd7jjxd3npyo57avgjr3gfw62tvkl32hj72zahxu3a7ectpkbqy")).toBe("bafkreihzd7jjxd3npyo57avgjr3gfw62tvkl32hj72zahxu3a7ectpkbqy")
    expect(ipfsCid("https://evil.example/x.json")).toBeNull()
    expect(ipfsCid("ipfs://../../etc")).toBeNull()
    expect(ipfsCid(null)).toBeNull()
  })
})

describe("prioritize", () => {
  it("editions with no ESPN fight go first; order inside each group is kept", () => {
    const todo = ["a", "b", "c", "d"].map((edition_id) => ({ edition_id }))
    expect(prioritize(todo, new Set(["c", "b"])).map((c) => c.edition_id)).toEqual(["b", "c", "a", "d"])
    expect(prioritize(todo, new Set()).map((c) => c.edition_id)).toEqual(["a", "b", "c", "d"])
  })
})

describe("wiring", () => {
  const root = join(__dirname, "..")
  it("the token lookup carries no order_by (an ordered limit-1 read of a small collection times out)", () => {
    const src = readFileSync(join(root, "scripts/ufc-aptos-traits.mjs"), "utf8")
    const q = src.slice(src.indexOf("async function tokenUri"), src.indexOf("async function fetchMeta"))
    expect(q).toMatch(/limit:1/)
    expect(q).not.toMatch(/order_by/)
  })
  it("a failed read never writes: every refusal sits before the upsert", () => {
    const src = readFileSync(join(root, "scripts/ufc-aptos-traits.mjs"), "utf8")
    const up = src.indexOf('.from("ufc_aptos_edition_traits").upsert')
    for (const k of ["stats.no_uri++", "stats.fetch_failed++", "stats.not_this_fighter++"]) {
      expect(src.indexOf(k)).toBeGreaterThan(0)
      expect(src.indexOf(k)).toBeLessThan(up)
    }
  })
  it("reads one edition at a time by default and stops on a run of gateway refusals (five at once: 354 refusals in a minute)", () => {
    const src = readFileSync(join(root, "scripts/ufc-aptos-traits.mjs"), "utf8")
    expect(src).toMatch(/argS\("--concurrency", 1\)/)
    expect(src).toMatch(/failStreak >= 12\) \{ stopped = true; return \}/)
    expect(src).toMatch(/failStreak = 0/)
    const wf = readFileSync(join(root, ".github/workflows/ufc-aptos-sales-ingest.yml"), "utf8")
    expect(wf).not.toMatch(/ufc-aptos-traits\.mjs[^\n]*--concurrency/)
  })
  it("runs in the UFC Aptos workflow", () => {
    expect(readFileSync(join(root, ".github/workflows/ufc-aptos-sales-ingest.yml"), "utf8")).toMatch(/node scripts\/ufc-aptos-traits\.mjs \$flag/)
  })
})
