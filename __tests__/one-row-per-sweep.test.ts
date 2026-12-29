import { describe, it, expect } from "vitest"
import { oneRowPerSweep, type SweepLike } from "@/lib/insider/one-row-per-sweep"

const sweep = (id: string, buyer: string | null, first: string, last: string, moments: number, collection = "nba_top_shot") => ({
  id,
  alert_type: "floor_sweep",
  generated_at: last,
  evidence_jsonb: { buyer_address: buyer, collection_slug: collection, first_buy: first, last_buy: last, moments },
})
const ids = (rows: Array<{ id: string }>) => rows.map((r) => r.id)

describe("oneRowPerSweep", () => {
  it("keeps the fullest report of a burst, wherever it stands in the list", () => {
    const early = sweep("early", "0xa", "2026-12-29T04:48:30Z", "2026-12-29T04:53:58Z", 119)
    const full = sweep("full", "0xa", "2026-12-29T04:48:30Z", "2026-12-29T04:54:18Z", 244)
    expect(ids(oneRowPerSweep([early, full]))).toEqual(["full"])
    expect(ids(oneRowPerSweep([full, early]))).toEqual(["full"])
  })
  it("CONTROL: another burst by the same buyer, another buyer, or another collection is a signal of its own", () => {
    const rows = [
      sweep("a", "0xa", "2026-12-29T04:48:30Z", "2026-12-29T04:54:18Z", 244),
      sweep("earlier", "0xa", "2026-12-29T04:17:08Z", "2026-12-29T04:21:46Z", 108),
      sweep("b", "0xb", "2026-12-29T04:48:30Z", "2026-12-29T04:54:18Z", 20),
      sweep("nfl", "0xa", "2026-12-29T04:48:30Z", "2026-12-29T04:54:18Z", 20, "nfl_all_day"),
    ]
    expect(oneRowPerSweep(rows)).toEqual(rows)
  })
  it("equal reports of one burst leave one, the newest", () => {
    const a = { ...sweep("old", "0xa", "2026-12-29T04:00:00Z", "2026-12-29T04:10:00Z", 20), generated_at: "2026-12-29T05:00:00Z" }
    const b = { ...a, id: "new", generated_at: "2026-12-29T06:00:00Z" }
    expect(ids(oneRowPerSweep([a, b]))).toEqual(["new"])
  })
  it("a sweep with no buyer or no times, and every other kind of alert, is never dropped", () => {
    const rows: Array<SweepLike & { id: string }> = [
      sweep("nobuyer1", null, "2026-12-29T04:00:00Z", "2026-12-29T04:10:00Z", 20),
      sweep("nobuyer2", null, "2026-12-29T04:00:00Z", "2026-12-29T04:10:00Z", 20),
      sweep("notime1", "0xa", "", "", 20),
      sweep("notime2", "0xa", "", "", 20),
      { id: "v1", alert_type: "unusual_edition_volume", generated_at: null, evidence_jsonb: { buyer_address: "0xa" } },
      { id: "v2", alert_type: "unusual_edition_volume", generated_at: null, evidence_jsonb: null },
    ]
    expect(ids(oneRowPerSweep(rows))).toEqual(ids(rows))
  })
})
