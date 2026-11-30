import { describe, it, expect } from "vitest"
import { canDeliver, channelList, noLinkedChannelMessage, unlinkedChannels, verifiedChannelSet } from "@/lib/alerts/channel-link-status"

// 2026-11-30: dispatch_due_deal_alerts() skips an unlinked channel with no signal, so an
// alert is live only if one of its channels has a VERIFIED notification_channels row.
describe("channel-link-status", () => {
  it("counts only verified rows as deliverable", () => {
    const v = verifiedChannelSet([{ channel: "discord", verified: false }, { channel: "telegram", verified: true }, { channel: "email", verified: null }])
    expect([...v]).toEqual(["telegram"])
  })
  it("an alert with only an unverified channel cannot deliver (the tetrisLblock case)", () => {
    const v = verifiedChannelSet([])
    expect(canDeliver(["discord"], v)).toBe(false)
    expect(unlinkedChannels(["discord"], v)).toEqual(["discord"])
  })
  it("one linked channel is enough to deliver; the other is reported unlinked", () => {
    const v = verifiedChannelSet([{ channel: "telegram", verified: true }])
    expect(canDeliver(["discord", "telegram"], v)).toBe(true)
    expect(unlinkedChannels(["discord", "telegram"], v)).toEqual(["discord"])
  })
  it("names the channels in the refusal copy", () => {
    expect(channelList(["email", "telegram", "discord"])).toBe("Email, Telegram and Discord")
    expect(noLinkedChannelMessage(["discord"])).toMatch(/^Link Discord first/)
  })
})
