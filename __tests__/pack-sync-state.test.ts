// lib/packs/pack-sync-state.ts: a pack read still under way is not an answer.
import { describe, expect, it } from "vitest"
import { PACK_SYNC_IN_FLIGHT_MS, packEmptyCopy, packSyncNotice, packSyncState } from "@/lib/packs/pack-sync-state"

const FLOW = "0x1234567890abcdef"
const NOW = Date.parse("2026-12-11T20:00:00Z")
const ago = (min: number) => new Date(NOW - min * 60000).toISOString()

describe("packSyncState", () => {
  it("says in_flight for a request that has not completed and is under two hours old", () => {
    expect(packSyncState({ requested_at: ago(3), completed_at: null, packs: 40 }, FLOW, NOW)).toBe("in_flight")
  })

  it("says refreshing, not in_flight, when the wallet has completed a clean read before", () => {
    expect(packSyncState({ requested_at: ago(3), completed_at: null, packs: 12, last_clean_sync_at: ago(200) }, FLOW, NOW)).toBe("refreshing")
  })

  it("says never only for an explicit null on a Flow address", () => {
    expect(packSyncState(null, FLOW, NOW)).toBe("never")
  })

  it("makes no claim when the key is absent (an older payload)", () => {
    expect(packSyncState(undefined, FLOW, NOW)).toBe("settled")
  })

  it("makes no claim for a wallet that has no pack read at all (not a Flow address)", () => {
    expect(packSyncState(null, "7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU", NOW)).toBe("settled")
    expect(packSyncState(null, "0x52908400098527886E0F7030069857D2E4169EE7", NOW)).toBe("settled")
    expect(packSyncState({ requested_at: ago(1), completed_at: null }, "some-panini-name", NOW)).toBe("settled")
  })

  it("is settled once the read completed", () => {
    expect(packSyncState({ requested_at: ago(30), completed_at: ago(5), packs: 232 }, FLOW, NOW)).toBe("settled")
  })

  it("treats a request older than two hours as lost, not running", () => {
    const lost = { requested_at: new Date(NOW - PACK_SYNC_IN_FLIGHT_MS).toISOString(), completed_at: null }
    expect(packSyncState(lost, FLOW, NOW)).toBe("settled")
  })

  it("makes no in-flight claim without a usable now, and still says never", () => {
    expect(packSyncState({ requested_at: ago(3), completed_at: null }, FLOW, NaN)).toBe("settled")
    expect(packSyncState(null, FLOW, NaN)).toBe("never")
  })

  it("makes no claim on a timestamp it cannot read or one from the future", () => {
    expect(packSyncState({ requested_at: "not a date", completed_at: null }, FLOW, NOW)).toBe("settled")
    expect(packSyncState({ requested_at: new Date(NOW + 60000).toISOString(), completed_at: null }, FLOW, NOW)).toBe("settled")
    expect(packSyncState({ requested_at: null, completed_at: null }, FLOW, NOW)).toBe("settled")
  })
})

describe("packSyncNotice", () => {
  it("is null when there is nothing to say", () => {
    expect(packSyncNotice(undefined, FLOW, NOW)).toBeNull()
    expect(packSyncNotice({ requested_at: ago(30), completed_at: ago(5) }, FLOW, NOW)).toBeNull()
  })

  it("names how many arrived and how long ago the read started", () => {
    const s = packSyncNotice({ requested_at: ago(12), completed_at: null, packs: 1340 }, FLOW, NOW)
    expect(s).toMatch(/Still reading this wallet's packs/)
    expect(s).toMatch(/1,340 found so far/)
    expect(s).toMatch(/started 12 minutes ago/)
  })

  it("tells an established wallet the list is the last full check, not a partial one", () => {
    const s = packSyncNotice({ requested_at: ago(2), completed_at: null, packs: 3, last_clean_sync_at: ago(185) }, FLOW, NOW)
    expect(s).toMatch(/Checking this wallet for new packs \(started 2 minutes ago\)/)
    expect(s).toMatch(/from the last full check, 3 hours ago/)
    expect(s).not.toMatch(/what has arrived/)
    expect(s).not.toMatch(/found so far/)
  })

  it("does not print a count of zero as a finding", () => {
    const s = packSyncNotice({ requested_at: ago(0), completed_at: null, packs: 0 }, FLOW, NOW)
    expect(s).not.toMatch(/found so far/)
    expect(s).toMatch(/started under a minute ago/)
  })

  it("says a never-read wallet has not been read, and does not say a read is running", () => {
    const s = packSyncNotice(null, FLOW, NOW)
    expect(s).toMatch(/have not been read yet/)
    expect(s).not.toMatch(/Still reading/)
  })
})

describe("packEmptyCopy", () => {
  it("draws the no-activity conclusion only when the read is settled", () => {
    expect(packEmptyCopy("settled")).toBe("No pack activity for this filter.")
    expect(packEmptyCopy("refreshing")).toBe("No pack activity for this filter.")
    expect(packEmptyCopy("in_flight")).not.toMatch(/No pack activity/)
    expect(packEmptyCopy("never")).not.toMatch(/No pack activity/)
  })
})
