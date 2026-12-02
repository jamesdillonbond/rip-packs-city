import { describe, it, expect } from "vitest"
import { readFileSync, readdirSync, statSync } from "node:fs"
import { join } from "node:path"
import { emailButton, EMAIL_RED } from "@/lib/emails/brand"

// 2026-12-02 (Trevor's screenshot): classic Outlook for Windows drew the sign-in email's button as
// a thin red strip behind the text. Outlook renders mail with Word, which ignores padding on an
// <a>, so a button styled on the link alone loses its shape there. Every email CTA now goes
// through emailButton() (lib/emails/brand.ts): colour on a table cell, mso-padding-alt for
// Outlook, padding on the <a> for everyone else. Two layers:
//   1. the helper's output carries each piece that makes it render in Outlook;
//   2. a TREE WALK: no email source styles an <a> with padding of its own, so a new hand-rolled
//      button cannot ship without this test naming the file.
// (The Supabase sign-in templates live in the dashboard, not here: docs/operations/auth-email-templates.md.)

const ROOT = process.cwd()

describe("emailButton", () => {
  const html = emailButton({ href: "https://www.rippackscity.com/login", labelHtml: "Sign in &rarr;" })

  it("paints the colour on a table cell, which Outlook fills in full", () => {
    expect(html).toMatch(new RegExp(`<td[^>]*bgcolor="${EMAIL_RED}"[^>]*background:${EMAIL_RED}`))
  })
  it("gives Outlook its padding on the cell, and every other client padding on the link", () => {
    expect(html).toMatch(/<td[^>]*mso-padding-alt:12px 22px/)
    expect(html).toMatch(/<a [^>]*style="[^"]*display:inline-block;padding:12px 22px/)
  })
  it("locks the label colour with a span so Outlook cannot recolour the link", () => {
    expect(html).toContain('<span style="color:#ffffff;">Sign in &rarr;</span>')
  })
  it("is not wrapped in a <p> (a table there is invalid HTML)", () => {
    expect(html.startsWith("<table")).toBe(true)
  })
  it("honours colours, sizes, centring and extra styles", () => {
    const b = emailButton({ href: "x", labelHtml: "Go", bg: "#111111", color: "#0a0a0a", padY: 13, padX: 28, radius: 6, extraStyle: "text-transform:uppercase", center: true, margin: "8px auto" })
    expect(b).toMatch(/<table[^>]* align="center"/)
    expect(b).toContain("margin:8px auto;")
    expect(b).toContain('bgcolor="#111111"')
    expect(b).toContain("mso-padding-alt:13px 28px")
    expect(b).toContain("border-radius:6px")
    expect(b).toContain("text-transform:uppercase;")
    expect(b).toContain('<span style="color:#0a0a0a;">Go</span>')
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

// An email source: builds a presentation-table HTML body or posts to Resend.
const IS_EMAIL = /role="presentation"|api\.resend\.com\/emails|sendViaResend|emailBrandHeader/
// A hand-rolled button: an <a> whose own inline style carries padding.
const PADDED_LINK = /<a\s[^>]*style=(["'`])[^"'`]*?padding\s*:[^"'`]*?\1/g

describe("TREE WALK: email buttons go through emailButton()", () => {
  const files = [...walk(join(ROOT, "app")), ...walk(join(ROOT, "lib"))].filter((f) => IS_EMAIL.test(readFileSync(f, "utf8")))

  it("inspects a real population (the walk is not vacuous)", () => {
    expect(files.length).toBeGreaterThanOrEqual(15)
  })
  it("no email source styles an <a> with padding outside lib/emails/brand.ts", () => {
    const offenders = files
      .filter((f) => !f.endsWith(join("lib", "emails", "brand.ts")))
      .flatMap((f) => (readFileSync(f, "utf8").match(PADDED_LINK) ?? []).map((m) => `${f.slice(ROOT.length + 1)}: ${m.slice(0, 80)}`))
    expect(offenders, "Outlook drops padding on an <a> — build the button with emailButton() from lib/emails/brand.ts").toEqual([])
  })
  it("the pattern catches a planted hand-rolled button (the guard is falsifiable)", () => {
    const planted = `<p><a href="x" style="display:inline-block;padding:12px 22px;background:#e55a4c;">Go</a></p>`
    expect(planted.match(PADDED_LINK)?.length).toBe(1)
  })
})
