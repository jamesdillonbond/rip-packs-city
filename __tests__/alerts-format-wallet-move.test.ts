import { describe, it, expect } from "vitest"
import { buildEmailMessage, buildTelegramMessage, buildDiscordEmbeds, messageBatches } from "@/lib/alerts/format"
import { walletMoveHeadline, walletMoveSummary, moverMove, moverHref, walletLabel, signedPct } from "@/lib/alerts/wallet-move-format"
import type { Delivery, WalletMovePayload } from "@/lib/alerts"

// A 'wallet_move' delivery (whole-wallet alerts, 2026-12-20) must RENDER in every
// channel. alerts-send marks every claimed row sent once its message goes out, so a
// kind the formatters don't know would be "delivered" as an empty message — an
// alert's failure mode is silence, which nobody reports.

const payload: WalletMovePayload = {
  alert_id: "19a4a91b-14a6-4229-9bb3-78b65b1bcd65",
  wallet_addr: "0xf77bf547fccf6656",
  label: "trev",
  move_pct: 20,
  movers_count: 12,
  up_count: 9,
  net_usd: 435.56,
  value_usd: 31658.46,
  collections_held: [{ slug: "nba_top_shot", moments: 43927 }, { slug: "nfl_all_day", moments: 4582 }],
  movers: [
    { collection_id: "95f28a17-224a-4025-96ad-adf8a4c63bfd", edition_key: "31:420", player_name: "LeBron James", set_name: "Deck the Hoops", tier: "LEGENDARY", qty: 2, from_usd: 127.5, to_usd: 255, pct: 100, since: "2026-12-19T03:00:00Z" },
    { collection_id: "dee28451-5d62-409e-a1ad-a83f763ac070", edition_key: "4012", player_name: "Josh Allen", set_name: "Base", tier: "RARE", qty: 1, from_usd: 40, to_usd: 26, pct: -35, since: "2026-12-19T03:00:00Z" },
    { collection_id: "7dd9dd11-e8b6-45c4-ac99-71331f959714", edition_key: "pin-1", player_name: "Stitch", set_name: "Holiday", tier: "Golden", qty: 1, from_usd: 10, to_usd: 14, pct: 40, since: null },
  ],
}

const d: Delivery = {
  id: "00000000-0000-0000-0000-000000000009",
  owner_key: "u1", channel: "email", channel_user_id: "a@b.c", alert_kind: "wallet_move",
  subject_key: payload.alert_id, dedup_bucket: "2026122103", status: "pending", attempts: 0, payload,
}

describe("wallet move alert pieces", () => {
  it("headline names the wallet by its saved name and the threshold", () => {
    expect(walletMoveHeadline(payload)).toBe("12 Moments in trev moved 20% or more")
    expect(walletMoveHeadline({ ...payload, movers_count: 1 })).toBe("1 Moment in trev moved 20% or more")
  })
  it("an unnamed wallet falls back to a short address, never 'undefined'", () => {
    expect(walletLabel({ label: null, wallet_addr: "0xf77bf547fccf6656" })).toBe("0xf77b…6656")
    expect(walletLabel({ label: "  ", wallet_addr: "" })).toBe("your wallet")
  })
  it("summary counts up and down and signs the net", () => {
    expect(walletMoveSummary(payload)).toBe("9 up, 3 down · net +$435.56 on these")
    expect(walletMoveSummary({ ...payload, net_usd: -12.5, up_count: 0, movers_count: 1 })).toBe("0 up, 1 down · net -$12.50 on it")
    // a missing net is left out, not shown as $0
    expect(walletMoveSummary({ ...payload, net_usd: null })).toBe("9 up, 3 down")
  })
  it("a move reads from → to with a signed percent", () => {
    expect(moverMove(payload.movers[0])).toBe("$127.50 → $255.00 (+100%)")
    expect(moverMove(payload.movers[1])).toBe("$40.00 → $26.00 (-35%)")
    expect(signedPct(0.4)).toBe("0%")
  })
  it("edition links resolve per collection; Pinnacle gets none rather than a wrong one", () => {
    expect(moverHref(payload.movers[0])).toBe("https://www.rippackscity.com/nba-top-shot/edition/31%3A420")
    expect(moverHref(payload.movers[1])).toBe("https://www.rippackscity.com/nfl-all-day/edition/4012")
    expect(moverHref(payload.movers[2])).toBeNull()
  })
})

describe("wallet move alerts render in every channel", () => {
  it("email: its own subject, every mover, the remainder count and the wallet link", () => {
    const m = buildEmailMessage([d])
    expect(m.subject).toBe("12 Moments in trev moved 20% or more")
    expect(m.html).toContain("Wallet alert")
    for (const name of ["LeBron James", "Josh Allen", "Stitch"]) {
      expect(m.html).toContain(name)
      expect(m.text).toContain(name)
    }
    expect(m.html).toContain("…and 9 more")
    expect(m.html).toContain("/nba-top-shot/collection?wallet=0xf77bf547fccf6656")
    expect(m.text).toContain("$127.50 → $255.00 (+100%)")
    expect(m.html).not.toMatch(/sold/i)
  })
  it("email mixed with another kind keeps the generic subject", () => {
    const fmv: Delivery = { ...d, id: "00000000-0000-0000-0000-00000000000a", alert_kind: "fmv", payload: { alert_id: 1, edition_key: "x", player_name: "Someone", set_name: null, alert_type: "fmv_above", threshold: 1, current_fmv: 2, lowest_ask: 3, confidence: null } }
    expect(buildEmailMessage([d, fmv]).subject).toBe("2 Rip Packs City alerts")
  })
  it("telegram", () => {
    const t = buildTelegramMessage([{ ...d, channel: "telegram" }])
    expect(t).toContain("12 Moments in trev moved 20% or more")
    expect(t).toContain('<a href="https://www.rippackscity.com/nba-top-shot/edition/31%3A420">LeBron James</a>')
    expect(t).toContain("Deck the Hoops · Legendary · ×2")
    expect(t).toContain("…and 9 more")
  })
  it("discord", () => {
    const e = buildDiscordEmbeds([{ ...d, channel: "discord" }])
    expect(e).toHaveLength(1)
    expect(e[0].title).toBe("12 Moments in trev moved 20% or more")
    expect(e[0].description).toContain("Josh Allen")
    expect(e[0].url).toContain("wallet=0xf77bf547fccf6656")
  })
  it("telegram batching carries the wallet row (never an empty message)", () => {
    const b = messageBatches("telegram", [{ ...d, channel: "telegram" }])
    expect(b).toHaveLength(1)
    expect(b[0]).toHaveLength(1)
  })
})
