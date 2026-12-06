#!/usr/bin/env node
// Does every input's placeholder fit its box? (2026-12-06)
//
// A placeholder is an attribute, so it cannot wrap and CSS cannot shorten it: a
// too-long one is cut (or, since 12-06, ends in "…") on the first field a visitor
// sees. axe does not test placeholder length, and mobile-sweep.mjs measures page
// overflow, not text inside a field — so nothing else catches it. The first
// four-way sweep of 12-06 opened 15 onboarding paths and missed every collection's
// binder search (389 px of text in 308 at 390) because it never opened /…/collection.
// Run this over the WHOLE path list, not a sample.
//
//   node scripts/qa/placeholder-fit.mjs [--width 390] /path /path …
//   node scripts/qa/placeholder-fit.mjs --width 320 $(cat paths.txt)
//
// Prints one line per path: [] when every visible placeholder fits, otherwise
// {id, ph, need, have, w} per field (px of text vs px of content box). Text width
// is canvas measureText with the field's computed font plus letter-spacing.
// Set RPC_QA_INJECT_CSS to test a CSS fix against production before it ships.
// Requests carry "RPC-QA-bot" in the user agent so analytics can drop them.
import { chromium, devices } from "playwright"

const args = process.argv.slice(2)
let width = 390
const wi = args.indexOf("--width")
if (wi >= 0) { width = Number(args[wi + 1]); args.splice(wi, 2) }
const base = process.env.RPC_QA_BASE ?? "https://www.rippackscity.com"
if (!args.length) { console.error("usage: placeholder-fit.mjs [--width N] /path …"); process.exit(2) }

const browser = await chromium.launch(process.env.RPC_QA_CHROME ? { executablePath: process.env.RPC_QA_CHROME } : {})
const ctx = await browser.newContext({
  ...devices["iPhone 13"],
  viewport: { width, height: width < 360 ? 568 : 844 },
  userAgent: devices["iPhone 13"].userAgent + " RPC-QA-bot",
})
const page = await ctx.newPage()
let failures = 0
for (const path of args) {
  try {
    await page.goto(base + path, { waitUntil: "domcontentloaded", timeout: 45000 })
    await page.waitForTimeout(Number(process.env.RPC_QA_SETTLE_MS ?? 4000))
    if (process.env.RPC_QA_INJECT_CSS) await page.addStyleTag({ content: process.env.RPC_QA_INJECT_CSS })
  } catch (e) {
    console.log(path, "LOAD", String(e).slice(0, 80))
    failures++
    continue
  }
  const over = await page.evaluate(() => {
    const c = document.createElement("canvas").getContext("2d")
    const out = []
    for (const i of document.querySelectorAll("input[placeholder],textarea[placeholder]")) {
      const box = i.getBoundingClientRect()
      if (!box.width || !box.height || !i.placeholder) continue
      const cs = getComputedStyle(i)
      c.font = `${cs.fontStyle} ${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`
      const ls = parseFloat(cs.letterSpacing) || 0
      const need = c.measureText(i.placeholder).width + ls * i.placeholder.length
      const have = box.width - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight)
        - parseFloat(cs.borderLeftWidth) - parseFloat(cs.borderRightWidth)
      if (need > have + 0.5) out.push({ id: i.id || i.name || i.getAttribute("aria-label") || "", ph: i.placeholder, need: Math.round(need), have: Math.round(have), w: Math.round(box.width) })
    }
    return out
  })
  if (over.length) failures++
  console.log(path, JSON.stringify(over))
}
await browser.close()
process.exit(failures ? 1 : 0)
