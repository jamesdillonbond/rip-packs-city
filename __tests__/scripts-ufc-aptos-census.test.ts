// __tests__/scripts-ufc-aptos-census.test.ts
//
// scripts/ufc-aptos-census.mjs (2026-12-06) — the full UFC Strike holder census on Aptos. It feeds a PUBLIC
// ranking (Top Collector Leaderboard, source 'aptos_census'), and a trusted pass DELETES stored tokens it did
// not see. So the pure pieces are pinned: a short or ambiguous indexer answer must never count as a pass.

import { describe, expect, it } from "vitest"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { censusRow, passIsHealthy, passIsTrusted, diffPass, holderCounts, walkQueue, CENSUS_QUERY, retryWaitMs } from "../scripts/ufc-aptos-census.mjs"

const A = "0x" + "a".repeat(64)
const B = "0x" + "b".repeat(64)
const OWN = "0x80f686c7bba12a0fce839ff160cb69774715497288996b861528727ccd256cdb"
const tok = (id: string, owners: string[], serial?: unknown) => ({
  token_data_id: id, token_properties: serial === undefined ? {} : { "Serial Number": serial },
  current_token_ownerships: owners.map((o) => ({ owner_address: o })),
})

describe("censusRow", () => {
  it("a held token → owner, serial, collection and edition", () => {
    expect(censusRow(tok("0x1", [A], "3521"), "0xc", "ed-1")).toEqual({
      token_data_id: "0x1", aptos_collection_id: "0xc", edition_id: "ed-1", owner_address: A, serial_number: 3521,
    })
  })
  it("a token nobody holds (burned) is no row", () => {
    expect(censusRow(tok("0x1", []), "0xc", "ed-1")).toBeNull()
  })
  it("two owners for a one-of-one token is ambiguous, never a guess", () => {
    expect(censusRow(tok("0x1", [A, B], "7"), "0xc", null)).toEqual({ ambiguous: true })
  })
  it("a missing or junk serial is null, never 0", () => {
    expect(censusRow(tok("0x1", [A]), "0xc", null)?.serial_number).toBeNull()
    expect(censusRow(tok("0x1", [A], "abc"), "0xc", null)?.serial_number).toBeNull()
    expect(censusRow(tok("0x1", [A], "0"), "0xc", null)?.serial_number).toBeNull()
  })
})

describe("passIsTrusted", () => {
  it("a pass read to its end that agrees with supply counts", () => {
    expect(passIsTrusted({ complete: true, held: 3873, supply: 3873, ambiguous: 0 })).toBe(true)
    expect(passIsTrusted({ complete: true, held: 3870, supply: 3873, ambiguous: 0 })).toBe(true)
  })
  it("a pass that stopped early never counts, however many tokens it saw", () => {
    expect(passIsTrusted({ complete: false, held: 3873, supply: 3873, ambiguous: 0 })).toBe(false)
  })
  it("a short answer is refused: deleting on it would erase real holders", () => {
    expect(passIsTrusted({ complete: true, held: 1200, supply: 3873, ambiguous: 0 })).toBe(false)
    expect(passIsTrusted({ complete: true, held: 0, supply: 250, ambiguous: 0 })).toBe(false)
  })
  it("far more tokens than supply, an ambiguous token, or an unknown supply is refused", () => {
    expect(passIsTrusted({ complete: true, held: 5000, supply: 3873, ambiguous: 0 })).toBe(false)
    expect(passIsTrusted({ complete: true, held: 3873, supply: 3873, ambiguous: 1 })).toBe(false)
    expect(passIsTrusted({ complete: true, held: 10, supply: null, ambiguous: 0 })).toBe(false)
  })
  it("an empty collection is trusted only when it is really empty", () => {
    expect(passIsTrusted({ complete: true, held: 0, supply: 0, ambiguous: 0 })).toBe(true)
    expect(passIsTrusted({ complete: true, held: 3, supply: 0, ambiguous: 0 })).toBe(false)
  })
})

describe("passIsHealthy", () => {
  it("an audit that trusted nothing is a failed run, however few editions it tried; nothing due is fine", () => {
    expect(passIsHealthy({ due: 3, read: 3, trusted: 0, untrusted: 3 })).toBe(false)
    expect(passIsHealthy({ due: 3, read: 3, trusted: 2, untrusted: 1 })).toBe(true)
    expect(passIsHealthy({ due: 40, read: 26, trusted: 10, untrusted: 16 })).toBe(false)
    expect(passIsHealthy({ due: 0, read: 0, trusted: 0, untrusted: 0 })).toBe(true)
  })
})

describe("diffPass", () => {
  // 2026-12-24: the change feed writes the same table every 5 minutes.
  it("leaves alone a row written after the pass began, for both the owner and a delete", () => {
    const started = "2026-12-24T18:00:00.000Z"
    const stored = new Map<string, { token_data_id: string; owner_address: string; serial_number: number | null; read_at: string }>([
      ["0x1", { token_data_id: "0x1", owner_address: "0xnew", serial_number: 1, read_at: "2026-12-24T18:01:00Z" }],
      ["0x2", { token_data_id: "0x2", owner_address: "0xold", serial_number: 2, read_at: "2026-12-24T17:00:00Z" }],
      ["0x3", { token_data_id: "0x3", owner_address: "0xnew", serial_number: 3, read_at: "2026-12-24T18:02:00Z" }],
      ["0x4", { token_data_id: "0x4", owner_address: "0xgone", serial_number: 4, read_at: "2026-12-24T17:00:00Z" }],
    ])
    const seen = (id: string, owner: string, serial: number) => ({ token_data_id: id, owner_address: owner, serial_number: serial, aptos_collection_id: "c", edition_id: null })
    const { upserts, deletes } = diffPass([seen("0x1", "0xstale", 1), seen("0x2", "0xmoved", 2)], stored, started)
    expect(upserts.map((r: { token_data_id: string }) => r.token_data_id)).toEqual(["0x2"])
    expect(deletes).toEqual(["0x4"])
  })

  const row = (id: string, owner: string, serial: number | null = 1) => ({ token_data_id: id, aptos_collection_id: "0xc", edition_id: null, owner_address: owner, serial_number: serial })
  it("writes only tokens that are new or changed hands, and deletes tokens no longer held", () => {
    const stored = new Map([["0x1", { owner_address: A, serial_number: 1 }], ["0x2", { owner_address: A, serial_number: 1 }], ["0x3", { owner_address: A, serial_number: 1 }]])
    const { upserts, deletes } = diffPass([row("0x1", A), row("0x2", B), row("0x4", B)], stored)
    expect(upserts.map((u) => u.token_data_id)).toEqual(["0x2", "0x4"])
    expect(deletes).toEqual(["0x3"])
  })
  it("an unchanged collection writes nothing", () => {
    const stored = new Map([["0x1", { owner_address: A, serial_number: 1 }]])
    expect(diffPass([row("0x1", A)], stored)).toEqual({ upserts: [], deletes: [] })
  })
})

describe("holderCounts", () => {
  it("distinct holders, and UFC Strike's own stock counted apart", () => {
    const rows = [A, A, B, OWN, OWN].map((o, i) => ({ token_data_id: "0x" + i, owner_address: o }))
    expect(holderCounts(rows)).toEqual({ holders: 3, issuer_held: 2 })
  })
})

describe("retryWaitMs", () => {
  const total = (keyed: boolean) => [0, 1, 2, 3, 4].reduce((t, i) => t + retryWaitMs(i, keyed), 0)
  it("a keyless read waits out the 5-minute allowance before giving up; a keyed one gives up quickly", () => {
    expect(total(false)).toBeGreaterThanOrEqual(5 * 60_000)
    expect(total(true)).toBeLessThan(30_000)
  })
})

describe("wiring", () => {
  const root = join(__dirname, "..")
  it("pages by keyset on token_data_id (offset paging can skip or repeat tokens between pages)", () => {
    expect(CENSUS_QUERY).toMatch(/token_data_id:\{_gt:\$a\}/)
    expect(CENSUS_QUERY).toMatch(/order_by:\{token_data_id:asc\}/)
    expect(CENSUS_QUERY).not.toMatch(/offset/)
  })
  it("an untrusted pass writes nothing for that collection", () => {
    const src = readFileSync(join(root, "scripts/ufc-aptos-census.mjs"), "utf8")
    const guard = src.indexOf("if (!passIsTrusted(")
    const firstWrite = src.indexOf('.from("ufc_aptos_census").upsert')
    expect(guard).toBeGreaterThan(0)
    expect(firstWrite).toBeGreaterThan(guard)
    expect(src.slice(guard, firstWrite)).toMatch(/continue/)
  })
  it("the workflow runs the census after the supply step it is checked against", () => {
    const wf = readFileSync(join(root, ".github/workflows/ufc-aptos-sales-ingest.yml"), "utf8")
    expect(wf.indexOf("ufc-aptos-census.mjs")).toBeGreaterThan(wf.indexOf("ufc-aptos-supply.mjs"))
  })
})

describe("walkQueue", () => {
  const now = Date.parse("2026-12-24T16:00:00Z")
  const cols = [
    { aptos_collection_id: "recent", census_read_at: "2026-12-24T02:00:00+00:00", current_supply: 9 },
    { aptos_collection_id: "old", census_read_at: "2026-12-20T00:00:00+00:00", current_supply: 1 },
    { aptos_collection_id: "never-small", census_read_at: null, current_supply: 5 },
    { aptos_collection_id: "never-big", census_read_at: null, current_supply: 500 },
  ]
  it("never-read first (biggest first), then stalest; a recent walk waits its turn", () => {
    expect(walkQueue(cols, 48, now).map((c: { aptos_collection_id: string }) => c.aptos_collection_id)).toEqual(["never-big", "never-small", "old"])
  })
  it("the cap limits re-walks only: a new edition is always read, or the whole census counts as incomplete", () => {
    const ids = (max: number) => walkQueue(cols, 0, now, max).map((c: { aptos_collection_id: string }) => c.aptos_collection_id)
    expect(ids(1)).toEqual(["never-big", "never-small", "old"])
    expect(ids(0)).toEqual(["never-big", "never-small"])
  })
  it("with no minimum age every edition is walked, and the caller's list is left as it was", () => {
    expect(walkQueue(cols, 0, now)).toHaveLength(4)
    expect(cols[0].aptos_collection_id).toBe("recent")
  })
})
