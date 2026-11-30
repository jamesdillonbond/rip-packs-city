import { describe, it, expect } from "vitest"
import { readFileSync, readdirSync, statSync } from "node:fs"
import { join } from "node:path"
import { EMAIL_LOGO_URL, emailBrandHeader } from "@/lib/emails/brand"
import { buildEmailMessage } from "@/lib/alerts/format"
import { buildFeedbackShippedHtml, buildFeedbackShippedDigestHtml } from "@/lib/emails/feedback-shipped-email"
import { buildRewardClaimHtml } from "@/lib/emails/reward-claim-email"
import { brandedOpsHtml } from "@/lib/ops-alert"

// 2026-11-30 (Trevor): "make sure these digest emails, and any other emails, actually have RPC logo
// and branding on them". Four templates had the logo; the weekly portfolio email, the old weekly
// digest, deal/FMV alert mail, feedback-shipped, reward-claim, subscription confirmations, channel
// verification and ops mail did not. Two layers pin it:
//   1. the rendered builders carry the logo image (absolute https URL) and the wordmark;
//   2. a TREE WALK: every source file that posts to Resend, and every lib/emails template, must
//      reach the brand — so a NEW email cannot ship bare without this test naming it.

const ROOT = process.cwd()
const hasBrand = (html: string) => html.includes(EMAIL_LOGO_URL) && /Rip Packs/.test(html)

describe("email brand header", () => {
  it("is an absolute https logo with explicit size and alt text, plus a text wordmark", () => {
    const h = emailBrandHeader({ subtitle: "Your weekly portfolio" })
    expect(h).toContain(`src="${EMAIL_LOGO_URL}"`)
    expect(EMAIL_LOGO_URL).toMatch(/^https:\/\/www\.rippackscity\.com\//)
    expect(h).toMatch(/width="40" height="40"/)
    expect(h).toContain('alt="Rip Packs City"')
    expect(h).toContain("Your weekly portfolio")
  })
  it("escapes a subtitle", () => {
    expect(emailBrandHeader({ subtitle: "<b>x</b>" })).toContain("&lt;b&gt;x&lt;/b&gt;")
  })
})

describe("rendered member + ops emails carry the RPC brand", () => {
  it("deal / FMV alert email", () => {
    const { html } = buildEmailMessage([] as never, new Date("2026-11-30T16:00:00Z"))
    expect(hasBrand(html)).toBe(true)
  })
  it("feedback-shipped (single and digest)", () => {
    expect(hasBrand(buildFeedbackShippedHtml({ summary: "x", feedbackType: "bug" } as never))).toBe(true)
    expect(hasBrand(buildFeedbackShippedDigestHtml({ items: [{ summary: "x", feedbackType: "idea" }] } as never))).toBe(true)
  })
  it("reward-claim", () => {
    expect(hasBrand(buildRewardClaimHtml({ dropSlug: "dame-time-challenge-reward-pack", dropTitle: "Pack", challengeTitle: "Dame Time", username: "u" } as never))).toBe(true)
  })
  it("ops alerts: a text-only alert is wrapped under the brand; caller HTML gets it prepended once", () => {
    expect(hasBrand(brandedOpsHtml("a <b> & c"))).toBe(true)
    expect(brandedOpsHtml("a <b> & c")).toContain("a &lt;b&gt; &amp; c")
    const once = brandedOpsHtml("", "<p>hi</p>")
    expect(hasBrand(once)).toBe(true)
    expect(brandedOpsHtml("", once).split("data-rpc-email-brand").length).toBe(2)
  })
})

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name)
    if (name === "node_modules" || name.startsWith(".")) continue
    const st = statSync(p)
    if (st.isDirectory()) walk(p, out)
    else if (/\.(ts|tsx)$/.test(name)) out.push(p)
  }
  return out
}

// A sender reaches the brand by building with emailBrandHeader / EMAIL_LOGO_URL / brandedOpsHtml
// itself, or by sending the output of a lib/emails builder (which this walk also checks).
const REACHES_BRAND = /emailBrandHeader|EMAIL_LOGO_URL|brandedOpsHtml|LOGO_URL|from "@\/lib\/emails\/[\w-]+-email"|buildEmailMessage|buildWelcomeEmailHtml|buildAccountWelcomeHtml/

describe("TREE WALK: nothing posts email without the brand", () => {
  const files = [...walk(join(ROOT, "app")), ...walk(join(ROOT, "lib"))]
  const senders = files.filter((f) => /api\.resend\.com\/emails/.test(readFileSync(f, "utf8")))
  const templates = readdirSync(join(ROOT, "lib/emails")).filter((n) => /-email\.ts$/.test(n)).map((n) => join(ROOT, "lib/emails", n))

  it("inspects a real population (the walk is not vacuous)", () => {
    expect(senders.length).toBeGreaterThanOrEqual(10)
    expect(templates.length).toBeGreaterThanOrEqual(5)
  })
  it("every Resend sender reaches the brand header", () => {
    const bare = senders.filter((f) => !REACHES_BRAND.test(readFileSync(f, "utf8"))).map((f) => f.slice(ROOT.length + 1))
    expect(bare, "these files send email with no RPC logo/brand — build the HTML with emailBrandHeader() from lib/emails/brand.ts").toEqual([])
  })
  it("every lib/emails/*-email.ts template carries the logo", () => {
    const bare = templates.filter((f) => !/emailBrandHeader|LOGO_URL/.test(readFileSync(f, "utf8"))).map((f) => f.slice(ROOT.length + 1))
    expect(bare).toEqual([])
  })
})
