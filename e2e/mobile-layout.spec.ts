import { expect } from "playwright/test"
import { test } from "./no-preload"

// ─────────────────────────────────────────────────────────────────────────────
// Mobile LAYOUT monitor — the class no other gate in this repo can see.
//
// components/WalletSearchBand.tsx shipped rendering 350px tall on a phone
// against the ~100px its own header comment specified, and survived four weeks
// with tsc, eslint, both coverage gates and every guard green. The reason is
// structural: the MARKUP was correct. vitest+jsdom returns a zero box for
// every element, so no unit test can observe a height; coverage sees whether a
// line RAN, not what it measured. Only a real browser at a real viewport can.
//
// Same posture as smoke.spec.ts: a scheduled MONITOR against the deployed site
// (SMOKE_BASE_URL), not a pull_request gate — a live hiccup must never block a
// merge.
//
// ⚠ EVERY ASSERTION HERE IS A BAN AT POPULATION ZERO, measured 2026-08-22, and
// that is deliberate. There are 86 distinct controls under the 44px floor on
// these routes (filed: docs/overnight/inbox/2026-08-22T1836Z-86-mobile-tap-
// targets-under-44px-and-the-instrument-that-found-them.md). Asserting those
// would make this monitor permanently red, which this repo has already recorded
// as indistinguishable from broken at a glance. Only properties that are
// CURRENTLY TRUE are pinned, so red here always means a regression.
// ─────────────────────────────────────────────────────────────────────────────

const PHONE = { width: 390, height: 844 }

// Public routes measured clean (overflow 0) at both 390px and 320px on
// 2026-08-22. Keep this list to public pages — a redirect to /login measures
// the login page, not the page named.
//
// ⚠ `/[collection]/overview` is deliberately ABSENT, and must not be "restored".
// The 2026-08-22 13:15Z scheduled run failed with `page.goto: Timeout 30000ms`
// on FOUR collections' /overview plus /insights/underpriced-serials — inside the
// documented 01:00-19:00Z degraded band — while the 07:16Z and 18:58Z runs were
// clean. That is a SLOWNESS signal, `smoke.spec.ts` already reports it, and a
// navigation timeout here would surface as a LAYOUT alarm. A monitor that cries
// wolf stops being read. The overview page shares this layout's chrome with the
// three collection routes below, so dropping it costs no layout coverage.
const ROUTES = [
  "/",
  "/insights",
  "/nba-top-shot/collection",
  "/nba-top-shot/market",
  "/nba-top-shot/sniper",
  // R60 (deep-audit register): this page scrolled 336px sideways at 390px because a
  // grid card kept min-width:auto around a 5-column table. Fixed 2026-09-03
  // (f2c51ea37) and MEASURED clean on the deployed build in real Chromium at both
  // 390px and 320px before being pinned here — the order the register insisted on.
  "/insights/pack-reality",
  // 2026-10-26: both widened a phone's layout viewport at 320px (All Day market 375px —
  // the filter bar's Sort/view group did not wrap; team hub 332px — a minmax(280px)
  // grid). Fixed in 3fbcdfda4 and measured clean on that deployed build at 320px with
  // AND without mobile emulation before being pinned here.
  "/nfl-all-day/market",
  "/teams/nba/blazers",
  // 2026-10-31: widened a phone's layout viewport to 347px at 320px — the SORT
  // <select>'s intrinsic width is its longest option and a flex item never shrinks
  // below it (min-width:auto). Fixed in 0c44749 (min-width:0 on the label + select)
  // and measured 320/320 on that deployed build (squeeze, allday-squeeze, ?league=WNBA)
  // before being pinned here. The same rule was then applied to the nine sibling
  // boards that copy the sort control.
  "/insights/squeeze",
  // 2026-10-31 (28bdf49): the same select rule on allday-scarcity (347) and
  // pinnacle-scarcity (355); rookie-board's nowrap player meta (331); pack-drops'
  // unwrapped odds table (322). Each measured 320/320 on that deployed build first.
  "/insights/allday-scarcity",
  "/insights/pinnacle-scarcity",
  "/insights/rookie-board",
  "/insights/pack-drops",
  // 2026-10-31 (313e0a8): the filter strip's Sort <select> (longest option) read 335px;
  // min-w-0 on the row + select. Measured 320/320 on that deployed build first.
  "/nba-top-shot/packs",
  // 2026-12-25: an edition page (the largest landing: 138 of the month's landings) was not in
  // this list, and scrolled sideways at 320px (339) for two deploys of that day. The phone
  // design pass made the hero's info column `display: contents`, which turned the signed-out
  // look-up prompt into a grid item with min-width:auto around a 274px text input. Fixed with
  // min-width:0 on those items and a minmax(0,1fr) track; measured 320/320 on the live page
  // with the rules injected before being pinned here. Same path as e2e/a11y.spec.ts.
  "/nba-top-shot/edition/48%3A1652",
  // 2026-12-25 (third round): the pack page's hero took the edition page's phone pattern (info
  // column `display: contents`, head ordered before the 260px art), which is the same change
  // that made an edition page scroll sideways earlier that day. Pinned with the change.
  "/nba-top-shot/pack/dist/6194",
  // 2026-12-26: the Fast Break recap table is a grid at phone width (each night's row stacked,
  // subgrid columns). A grid whose tracks cannot shrink is how the edition page scrolled sideways
  // on 12-25, so the page is measured with the change.
  "/nba-top-shot/fast-break",
]

test.describe("mobile layout", () => {
  test.use({ viewport: PHONE })

  for (const path of ROUTES) {
    test(`${path} does not scroll horizontally at ${PHONE.width}px`, async ({ page }) => {
      await page.goto(path, { waitUntil: "domcontentloaded" })
      // Fonts and late-mounting client blocks both change widths; settle before
      // measuring rather than racing the first paint.
      // ⚠ CAPPED. A page with a polling client block never reaches networkidle,
      // and an uncapped wait costs the default navigation timeout PER ROUTE —
      // measured 32s each against a local build, which would have pushed this
      // monitor's job past its 10-minute budget while looking like a slow site.
      await page.waitForLoadState("networkidle", { timeout: 5000 }).catch(() => {})
      await page.waitForTimeout(1500)

      const { overflow, widest } = await page.evaluate((vw) => {
        const de = document.documentElement
        // An ancestor that legitimately scrolls or clips (a wide table, the
        // marquee ticker) is a design decision, not a defect.
        const contained = (el: Element) => {
          for (let p = el.parentElement; p; p = p.parentElement) {
            const ox = getComputedStyle(p).overflowX
            if (ox === "auto" || ox === "scroll" || ox === "hidden" || ox === "clip") return true
          }
          return false
        }
        let widest: { tag: string; cls: string; right: number } | null = null
        for (const el of Array.from(document.querySelectorAll("body *"))) {
          const b = el.getBoundingClientRect()
          if (b.width === 0 || b.height === 0) continue
          if (b.right <= vw + 1) continue
          if (contained(el)) continue
          if (!widest || b.right > widest.right) {
            widest = {
              tag: el.tagName.toLowerCase(),
              cls: String((el as HTMLElement).className || "").slice(0, 60),
              right: Math.round(b.right),
            }
          }
        }
        return { overflow: de.scrollWidth - de.clientWidth, widest }
      }, PHONE.width)

      expect(
        overflow,
        `${path} overflows by ${overflow}px` +
          (widest ? ` — widest uncontained box: <${widest.tag} class="${widest.cls}"> ends at ${widest.right}px` : ""),
      ).toBe(0)
    })
  }

  test("the bottom nav's tap targets clear 44px in BOTH axes", async ({ page }) => {
    // MEASURED before the 2026-08-22 fix: 37x32 / 32x32 / 26x32 / 32x32 / 58x32,
    // inside a bar that was already 60px tall — `padding: 0` meant each tab hugged
    // its 18px glyph, and 28px of the bar looked tappable but was not.
    await page.goto("/nba-top-shot/collection", { waitUntil: "domcontentloaded" })
    await page.waitForTimeout(1500)

    const tabs = await page.evaluate(() => {
      const nav = document.querySelector(".rpc-mobile-nav")
      if (!nav) return null
      return Array.from(nav.children)
        .filter((c) => c.tagName === "A" || c.tagName === "BUTTON" || c.tagName === "SPAN")
        .map((c) => {
          const b = c.getBoundingClientRect()
          return {
            label: (c.textContent || "").trim().replace(/\s+/g, " ").slice(0, 20),
            w: Math.round(b.width),
            h: Math.round(b.height),
          }
        })
    })

    // Positive control: an empty nav must FAIL, not pass quietly. A selector that
    // stops matching is the "guard silently measuring nothing" shape.
    expect(tabs, ".rpc-mobile-nav rendered no tab elements").not.toBeNull()
    expect(tabs!.length).toBeGreaterThanOrEqual(4)

    const tooSmall = tabs!.filter((t) => t.w < 44 || t.h < 44)
    expect(
      tooSmall.map((t) => `${t.label} ${t.w}x${t.h}`),
      "bottom-nav tabs under the 44px floor",
    ).toEqual([])
  })

  test("navigation controls have a 44px effective hit box", async ({ page }) => {
    // MEASURED 2026-08-22: the collection tab bar was 35px, the switcher pills
    // 30px, the theme toggle 30x30 and the anon Sign-in pill 20x60 — all under
    // §9 / WCAG 2.5.5, all on navigation, where a mis-tap costs a page load.
    //
    // ⚠ Two different fixes landed, so this measures the PROPERTY rather than
    // either implementation: the tab bar GREW to 44px, while the small chrome
    // controls kept their deliberate size and got `.rpc-tap44`, an invisible
    // ::after. The effective box is the union of the element and that overlay.
    //
    // ⚠ THIS USED TO HIT-TEST THE FOUR EXTREMES OF THE AREA, AND THAT WAS THE
    // WRONG ASSERTION — it went red on production and green locally on the same
    // code. One switcher pill ("✨Pinnacle") had the point 6px above it owned by
    // some other chrome that the credential-less local build does not render.
    // Whether an unrelated element paints over a control's margin is not a
    // property this monitor can hold, and a monitor that cries wolf stops being
    // read. What IS the product's promise is that the control OWNS a 44px box;
    // the centre check below still catches anything covering the control itself.
    await page.goto("/nba-top-shot/collection", { waitUntil: "domcontentloaded" })
    await page.waitForTimeout(1500)

    const result = await page.evaluate(() => {
      const inside = (el: Element, hit: Element | null) =>
        !!hit && (hit === el || el.contains(hit) || hit.contains(el))
      const small: string[] = []
      const covered: string[] = []
      let checked = 0
      for (const el of Array.from(document.querySelectorAll(".rpc-coll-tab, .rpc-tap44"))) {
        const b = el.getBoundingClientRect()
        if (b.width === 0 || b.height === 0) continue
        checked++
        const label =
          (el.textContent || "").trim().replace(/\s+/g, " ").slice(0, 20) ||
          el.getAttribute("aria-label") ||
          el.tagName
        // `.rpc-tap44`'s ::after is sized in px, so the used values come back as
        // px strings; a control without one yields "auto"/"" and falls back to
        // its own box, which is correct for the grown-box fix.
        const after = getComputedStyle(el, "::after")
        const w = Math.max(b.width, parseFloat(after.width) || 0)
        const h = Math.max(b.height, parseFloat(after.height) || 0)
        if (w < 44 || h < 44) small.push(`${label} ${Math.round(w)}x${Math.round(h)}`)
        // ⚠ elementFromPoint returns null OUTSIDE the viewport, and both the tab
        // bar and the switcher row are overflow-x:auto — skip what is scrolled
        // out of view rather than reading it as covered.
        const cx = b.left + b.width / 2
        const cy = b.top + b.height / 2
        if (cx < 0 || cy < 0 || cx > innerWidth || cy > innerHeight) continue
        if (!inside(el, document.elementFromPoint(cx, cy))) covered.push(label)
      }
      return { small, covered, checked, tap44: document.querySelectorAll(".rpc-tap44").length }
    })

    // Not vacuous: a selector that stops matching must FAIL, not pass quietly.
    expect(result.checked, "no navigation controls matched the selectors").toBeGreaterThanOrEqual(6)
    // ⚠ AND the two fixes are counted SEPARATELY. Removing `.rpc-tap44` from a
    // control does not make it fail the size check — it drops out of the
    // selector entirely, and the seven tabs alone keep `checked` above its
    // floor. Without this line the overlay half of the fix could be deleted
    // with the test still green. Five switcher pills are the stable minimum on
    // this route (the theme toggle and the anon Sign-in pill add two more).
    expect(result.tap44, ".rpc-tap44 controls present").toBeGreaterThanOrEqual(5)
    expect(result.small, "navigation controls whose effective hit box is under 44px").toEqual([])
    expect(result.covered, "navigation controls whose own centre is covered by something else").toEqual([])
  })

  test("the wallet band stays one band, not a hero", async ({ page }) => {
    // The original defect: an inline `flex: "1 1 300px"` on the input wrapper.
    // flex-basis sizes the MAIN axis, and the band's max-width:640px rule flips
    // that axis to HEIGHT, so the width-basis became a 300px height — and an
    // inline style is the one declaration a media query cannot override.
    // Measured 350px before, 102px after. The threshold is deliberately loose:
    // this is a "did it become a hero again" check, not a pixel pin.
    // /market, not /overview — see the note on ROUTES above. The band mounts
    // from the (collections) LAYOUT, so every tab under it carries one — EXCEPT
    // the Binder tab since 2026-11-06: /<c>/collection has its own lookup input,
    // so the band suppresses itself there (two wallet boxes on one screen was
    // the defect; __tests__/component-WalletSearchBand.test.tsx pins both sides).
    // This test ran against /collection until that day and read the suppression
    // as "the band stopped rendering" — the absence assertion below was doing
    // its job; the route moved, the assertion did not soften.
    await page.goto("/nba-top-shot/market", { waitUntil: "domcontentloaded" })
    await page.waitForTimeout(1500)

    const band = await page.evaluate(() => {
      const el = document.querySelector("[data-rpc-wallet-band]")
      if (!el) return null
      const b = el.getBoundingClientRect()
      const form = el.querySelector("form")
      return {
        h: Math.round(b.height),
        formH: form ? Math.round(form.getBoundingClientRect().height) : null,
      }
    })

    // ⚠ THIS ASSERTS PRESENCE RATHER THAN SKIPPING, and the change was made
    // 2026-08-22 after watching a run report "4 skipped" with no way to tell
    // from the CI tail WHICH tests skipped. A skip inside a 97-test monitor is
    // invisible, so `test.skip(band === null)` would have turned "the band
    // stopped rendering entirely" — a worse regression than it being too tall —
    // into a silent non-result. That is the guard-measuring-nothing shape.
    //
    // A fresh Playwright context has empty localStorage and no session, which
    // are the band's only two self-removal conditions, so on THIS route it must
    // render. The one legitimate absence is the documented kill switch
    // (NEXT_PUBLIC_WALLET_BAND=off). If that is ever set, delete this test with
    // the band rather than softening it back to a skip.
    expect(
      band,
      "wallet band absent on /nba-top-shot/market for a fresh anonymous context — " +
        "either it stopped rendering, or NEXT_PUBLIC_WALLET_BAND=off was set",
    ).not.toBeNull()

    expect(band!.h, `wallet band is ${band!.h}px tall at ${PHONE.width}px`).toBeLessThanOrEqual(160)
    // …and the 52px input inside it is the reason the band has any height at all.
    expect(band!.formH).toBeGreaterThanOrEqual(44)
  })
})

// ⚠ A SEPARATE DESCRIBE WITH ITS OWN CONTEXT, and that is the whole point.
// The block above sets only { viewport } — a viewport override does NOT make
// Chromium report a coarse pointer, so `(pointer: coarse)` is FALSE there and
// the app/globals.css rule this test exists to protect never applies. Pinned
// inside that block, the test passed for the wrong reason until its own
// positive control failed and said so. hasTouch is what flips the media
// feature; isMobile brings the rest of the phone emulation with it.
test.describe("mobile layout (touch context)", () => {
  test.use({ viewport: PHONE, hasTouch: true, isMobile: true })

    test("the nav and footer links own a 44px box, and steal nothing", async ({ page }) => {
    // MEASURED 2026-09-20 before the fix: 16 nav links and 22 footer links per
    // page at 17px tall, the social handle at 14px, one footer link at 10px —
    // height from line-height alone, zero padding, on every page on the site.
    // That misses even the 24x24 floor, never mind 44x44.
    //
    // Grown rather than overlaid on purpose: these are block anchors in a
    // gapless flex column, so min-height adds REAL layout height. .rpc-tap44
    // would have been wrong here — rpc-tokens.css warns its ::after can
    // overflow and steal a neighbour's clicks, which in a stacked list is
    // exactly what would happen. The second assertion is that guarantee.
    //
    // ⚠ This rule lives in an @media (pointer: coarse) block, so it needs the
    // touch context this describe provides — see the note above.
    await page.goto("/insights", { waitUntil: "domcontentloaded" })
    await page.waitForTimeout(1500)

    // 2026-12-25: the footer's link columns fold at phone width (components/FooterLinkGroup.tsx:
    // ~60 links were ~2,800 px under every page). Open each column so the links this test exists
    // for are drawn, and measure the column buttons with them. A DOM click, not a pointer click:
    // the fixed phone bar can sit over a control at the bottom edge and that is not this test's
    // subject. Retried, because a click before hydration does nothing.
    const groups = page.locator("footer .rpc-footer-group")
    const groupCount = await groups.count()
    expect(groupCount, "footer link columns").toBeGreaterThanOrEqual(6)
    for (let i = 0; i < groupCount; i++) {
      const group = groups.nth(i)
      await expect(async () => {
        if ((await group.getAttribute("data-open")) !== "true") {
          await group.locator(".rpc-footer-group-toggle").evaluate((el) => (el as HTMLElement).click())
        }
        expect(await group.getAttribute("data-open")).toBe("true")
      }).toPass({ timeout: 15_000 })
    }

    const r = await page.evaluate(() => {
      const els = Array.from(document.querySelectorAll("nav a, footer a, footer .rpc-footer-group-toggle")).filter((e) => {
        const b = e.getBoundingClientRect()
        return b.width > 0 && b.height > 0
      })
      const short = els
        .filter((e) => e.getBoundingClientRect().height < 44)
        .map((e) => `${(e.textContent || "").trim().slice(0, 18)} ${Math.round(e.getBoundingClientRect().height)}px`)
      const stolen: string[] = []
      for (const e of els) {
        const b = e.getBoundingClientRect()
        const cx = b.left + b.width / 2
        const cy = b.top + b.height / 2
        // elementFromPoint returns null outside the viewport — skip, don't fail.
        if (cx < 0 || cy < 0 || cx > innerWidth || cy > innerHeight) continue
        const hit = document.elementFromPoint(cx, cy)
        if (!(hit === e || e.contains(hit) || (hit && hit.contains(e)))) {
          stolen.push((e.textContent || "").trim().slice(0, 18))
        }
      }
      return { checked: els.length, short, stolen }
    })

    // Positive control: a selector that stops matching must fail, not pass quietly.
    expect(r.checked, "no nav or footer links matched").toBeGreaterThanOrEqual(20)
    expect(r.short, "nav/footer links under the 44px floor").toEqual([])
    expect(r.stolen, "nav/footer links whose own centre is covered by something else").toEqual([])
  })

  test("no form control sits under the 16px iOS zoom floor", async ({ page }) => {
      // iOS Safari zooms the page when a control under 16px takes focus and does
      // NOT zoom back out — the user lands on a horizontally-panned page with the
      // rest of the UI off-screen. Chromium reproduces this at no viewport, which
      // is why nothing in this repo saw it for the platform's whole life.
      //
      // MEASURED 2026-09-20 by scripts/qa/mobile-sweep.mjs over 56 live pages: 53
      // carried at least one — text inputs 14px, the catalog search and every
      // native select 12px, number inputs 11px, including the early-access email
      // field. Fixed by the coarse-pointer floor in app/globals.css.
      //
      // ⚠ THE FIX NEEDS !important AND THE RULE NEEDS TO STAY SHORT, and both
      // halves were learned the hard way in one afternoon:
      //   1. The first draft had no !important and was a silent no-op — these
      //      controls set font-size in an INLINE style attribute, which outranks
      //      any stylesheet rule that is not !important (the WalletSearchBand
      //      lesson again: an inline style is the one declaration a media query
      //      cannot override).
      //   2. The second draft HAD !important and still never reached the deployed
      //      stylesheet. The built chunk grew while `coarse` stayed at 0 — on the
      //      deployment URL as well as the alias, so not an edge cache. Shortening
      //      the comment and unquoting the attribute values landed it.
      // So this test is pinned against the DEPLOYED build, and its real job is to
      // catch the rule silently vanishing from the bundle again.
      // 2026-11-07: the binder's filter/sort bars wait for a wallet now (pre-search
      // the route has TWO controls, and this positive control reddened — as it
      // should). Load a public wallet so the native selects this test exists for
      // are on the page, and wait for them rather than for a clock.
      await page.goto("/nba-top-shot/collection?wallet=0xbd94cade097e50ac", { waitUntil: "domcontentloaded" })
      // 2026-12-25: on a phone the binder's selects fold behind a "Filters" button, closed by
      // default (components/collection/CollectionFilterBar.tsx, .rpc-phone-fold). This test waited
      // for the first <select> in the DOM to be visible, which a closed fold never is, and timed
      // out on the deploy that added the fold. Its premise changed, not its job: open the fold the
      // way a collector does, then measure the selects at the size they are shown.
      const filtersToggle = page.locator('[data-testid="binder-filters-toggle"]')
      await filtersToggle.waitFor({ state: "visible", timeout: 30_000 })
      await filtersToggle.click()
      await expect(filtersToggle).toHaveAttribute("aria-expanded", "true")
      await page.locator("#binder-more-filters select").first().waitFor({ state: "visible", timeout: 30_000 })
      await page.waitForTimeout(500)

      const result = await page.evaluate(() => {
        const els = Array.from(document.querySelectorAll("input, select, textarea")).filter((e) => {
          const b = e.getBoundingClientRect()
          return b.width > 0 && b.height > 0
        })
        const under = els
          .filter((e) => !["checkbox", "radio", "range"].includes((e as HTMLInputElement).type))
          .map((e) => ({ t: e.tagName.toLowerCase(), fs: parseFloat(getComputedStyle(e).fontSize) || 0 }))
          .filter((x) => x.fs < 16)
          .map((x) => `${x.t} ${x.fs}px`)
        const foldedSelects = els.filter((e) => e.tagName === "SELECT" && !!e.closest("#binder-more-filters")).length
        return { checked: els.length, under, foldedSelects, coarse: matchMedia("(pointer: coarse)").matches }
      })

      // Positive controls. A context that does not report a coarse pointer would
      // pass this test while proving nothing, and so would a route that stopped
      // rendering its controls — both are the guard-measuring-nothing shape.
      expect(result.coarse, "emulated context does not report (pointer: coarse)").toBe(true)
      expect(result.checked, "no form controls matched on this route").toBeGreaterThanOrEqual(5)
      // The native selects this test exists for now sit inside the fold. On Top Shot at least the
      // rarity and lock-state filters are always native selects (player and set become a
      // type-to-filter box on a large wallet), so a fold that never opened cannot pass quietly.
      expect(result.foldedSelects, "no native select was measured inside the opened Filters fold").toBeGreaterThanOrEqual(2)
      expect(result.under, "form controls under the 16px iOS zoom floor").toEqual([])
    })
})

// ─────────────────────────────────────────────────────────────────────────────
// 320px. This file has asserted since 2026-08-22 that its routes were "measured
// clean at both 390px and 320px", but the loop above only ever ran 390 — the
// 320 half was a COMMENT, not a test, for four weeks.
//
// Measured for real on 2026-09-20 with scripts/qa/mobile-sweep.mjs's new
// `narrow` mode over all 56 swept pages: overflow 0, no content loss against
// the 390 run, no broken art, and nothing 390 did not already show. 320 is the
// floor a responsive layout is expected to survive and the width where a fixed
// width, a min-width on a table cell or a long unbroken string shows up FIRST.
// Pinned only after that measurement, on the deployed build.
// ─────────────────────────────────────────────────────────────────────────────
const NARROW = { width: 320, height: 568 }

test.describe("mobile layout at 320px", () => {
  // isMobile + hasTouch (2026-10-26): with a plain viewport an oversized box only
  // scrolls the page, but a phone WIDENS ITS LAYOUT VIEWPORT to fit it and renders the
  // whole page zoomed out. Top Shot market did that (innerWidth 329) while this block,
  // measuring a plain viewport, read it clean. scrollWidth - clientWidth sees both.
  test.use({ viewport: NARROW, isMobile: true, hasTouch: true })

  for (const path of ROUTES) {
    test(`${path} does not scroll horizontally at ${NARROW.width}px`, async ({ page }) => {
      await page.goto(path, { waitUntil: "domcontentloaded" })
      await page.waitForLoadState("networkidle", { timeout: 5000 }).catch(() => {})
      await page.waitForTimeout(1500)

      const { overflow, widest, innerWidth } = await page.evaluate((vw) => {
        const de = document.documentElement
        const contained = (el: Element) => {
          for (let p = el.parentElement; p; p = p.parentElement) {
            const ox = getComputedStyle(p).overflowX
            if (ox === "auto" || ox === "scroll" || ox === "hidden" || ox === "clip") return true
          }
          return false
        }
        // 2026-10-31: a `position:fixed; left:0; right:0` bar (the mobile nav) only
        // MIRRORS a widened viewport — it ends at 322px because something else
        // forced innerWidth to 322, and naming it hides the culprit (one CI red
        // named `nav.rpc-mobile-nav` while the nav was 4×80 = 320 wide). Skip
        // such bars and list the three widest offenders, with text, so a red
        // run names the element to fix.
        const mirrorsViewport = (el: Element) => {
          const s = getComputedStyle(el)
          return (s.position === "fixed" || s.position === "sticky") && s.left === "0px" && s.right === "0px"
        }
        const offenders: { tag: string; cls: string; right: number; text: string }[] = []
        for (const el of Array.from(document.querySelectorAll("body *"))) {
          const b = el.getBoundingClientRect()
          if (b.width === 0 || b.height === 0) continue
          if (b.right <= vw + 1) continue
          if (contained(el)) continue
          if (mirrorsViewport(el)) continue
          offenders.push({
            tag: el.tagName.toLowerCase(),
            cls: String((el as HTMLElement).className || "").slice(0, 60),
            right: Math.round(b.right * 10) / 10,
            text: (el.textContent || "").trim().replace(/\s+/g, " ").slice(0, 40),
          })
        }
        offenders.sort((a, b) => b.right - a.right)
        return { overflow: de.scrollWidth - de.clientWidth, innerWidth: window.innerWidth, widest: offenders.slice(0, 3) }
      }, NARROW.width)

      expect(
        overflow,
        `${path} overflows by ${overflow}px at 320 (innerWidth ${innerWidth})` +
          (widest.length
            ? ` — widest uncontained boxes: ${widest.map((w) => `<${w.tag} class="${w.cls}"> ends at ${w.right}px "${w.text}"`).join("; ")}`
            : " — no uncontained element beyond the viewport (a bare scrollWidth excess)"),
      ).toBe(0)
    })
  }
})

// ─────────────────────────────────────────────────────────────────────────────
// 2026-11-02: the packs board's "Chase left" view and the pack page's chase
// alert form. Both are CLIENT state behind a click, so the route loops above
// (which measure the default render) never see them. Each case opens the view,
// opens one "Alert me" form, and measures with that form open — the widest the
// surface gets. Positive controls: the view must have rendered its cards (or an
// honest empty/failed state), so a toggle that stops existing fails instead of
// measuring the default board and passing.
// ─────────────────────────────────────────────────────────────────────────────
async function measureOverflow(page: import("playwright/test").Page, vw: number) {
  return page.evaluate((w) => {
    const de = document.documentElement
    const contained = (el: Element) => {
      for (let p = el.parentElement; p; p = p.parentElement) {
        const ox = getComputedStyle(p).overflowX
        if (ox === "auto" || ox === "scroll" || ox === "hidden" || ox === "clip") return true
      }
      return false
    }
    const mirrorsViewport = (el: Element) => {
      const s = getComputedStyle(el)
      return (s.position === "fixed" || s.position === "sticky") && s.left === "0px" && s.right === "0px"
    }
    const offenders: string[] = []
    for (const el of Array.from(document.querySelectorAll("body *"))) {
      const b = el.getBoundingClientRect()
      if (b.width === 0 || b.height === 0 || b.right <= w + 1) continue
      if (contained(el) || mirrorsViewport(el)) continue
      offenders.push(`<${el.tagName.toLowerCase()} class="${String((el as HTMLElement).className || "").slice(0, 50)}"> ends at ${Math.round(b.right)}px "${(el.textContent || "").trim().replace(/\s+/g, " ").slice(0, 30)}"`)
    }
    return { overflow: de.scrollWidth - de.clientWidth, offenders: offenders.slice(0, 3) }
  }, vw)
}

// 2026-12-24: the header search's result panel is anchored to the right edge of the
// search box, and on a phone that edge is mid-screen, so the panel began 110 to 140px
// off the LEFT of the screen and no result could be read. The overflow checks above
// cannot see it: content that leaves by the left edge adds no scroll width. Fixed in
// lib/search/panel-offset.ts. The one-character hint uses the same panel and needs no
// search answer, so this check does not depend on the search API being up.
for (const vp of [PHONE, NARROW]) {
  test.describe(`header search results at ${vp.width}px`, () => {
    test.use({ viewport: vp, isMobile: true, hasTouch: true })

    // Two headers: the home page's, and a collection page's, where the box is narrower
    // and ends further left (208px of 390), which is where the panel left the screen
    // furthest. Measured on production before the fix: the result list began at -143px
    // on a collection page at 390; the hint began at -33px (market, 390), -91px
    // (market, 320) and -36px (home, 320). Home at 390 fitted.
    for (const path of ["/", "/nba-top-shot/market"]) {
    test(`${path}: the result panel sits inside the screen at ${vp.width}px`, async ({ page }) => {
      await page.goto(path, { waitUntil: "domcontentloaded" })
      const input = page.locator('input[aria-label="Search the catalog"]:visible').first()
      await expect(input).toBeVisible({ timeout: 20000 })
      const measure = () =>
        page.evaluate(() => {
          const inp = [...document.querySelectorAll('input[aria-label="Search the catalog"]')].find(
            (el) => (el as HTMLElement).offsetParent !== null,
          )
          const panel = inp?.nextElementSibling as HTMLElement | null
          if (!panel) return null
          const r = panel.getBoundingClientRect()
          return { left: Math.round(r.left), right: Math.round(r.right), vw: document.documentElement.clientWidth }
        })

      // A keystroke typed before the page hydrates is lost (the first "l" opened
      // nothing for over 2s on a cold home page), so type until the hint answers.
      const hintText = page.getByText("Type one more character to search.")
      await expect(async () => {
        await input.fill("")
        await input.fill("l")
        await expect(hintText).toBeVisible({ timeout: 1500 })
      }).toPass({ timeout: 30000 })

      // The header can still be settling when the panel opens: on a collection page a
      // late button moves the box 78px in the first second. The panel follows it, so
      // the property is where the panel ENDS UP, polled, not one instant's reading. A
      // panel that stays off screen (the defect) never satisfies the poll.
      const leftEdge = async () => (await measure())?.left ?? -9999
      const roomOnRight = async () => {
        const m = await measure()
        return m ? m.vw - m.right : -9999
      }
      await expect.poll(leftEdge, { timeout: 10000, message: "the one-character hint panel starts off the left of the screen" }).toBeGreaterThanOrEqual(0)
      await expect.poll(roomOnRight, { timeout: 10000, message: "the one-character hint panel ends off the right of the screen" }).toBeGreaterThanOrEqual(0)

      // With a real query the panel holds results, "no matches" or "unavailable":
      // whichever it is, it must be on screen.
      await input.fill("lebron")
      await page.waitForTimeout(1500)
      await expect.poll(leftEdge, { timeout: 15000, message: "the result panel starts off the left of the screen" }).toBeGreaterThanOrEqual(0)
      await expect.poll(roomOnRight, { timeout: 15000, message: "the result panel ends off the right of the screen" }).toBeGreaterThanOrEqual(0)
    })
    }
  })
}

for (const vp of [PHONE, NARROW]) {
  test.describe(`pack chase surfaces at ${vp.width}px`, () => {
    test.use({ viewport: vp, isMobile: true, hasTouch: true })

    test(`Chase left view with an Alert me form open does not scroll horizontally at ${vp.width}px`, async ({ page }) => {
      await page.goto("/nba-top-shot/packs", { waitUntil: "domcontentloaded" })
      await page.getByRole("button", { name: "Chase left" }).click()
      // Cards, or the view's own empty / failed state — never the default board.
      await expect(page.getByText(/per 100 sealed packs|still holds a|Couldn't load the live pack counts/).first()).toBeVisible({ timeout: 20000 })
      const alertMe = page.getByRole("button", { name: /Alert me/ }).first()
      if (await alertMe.count()) {
        await alertMe.click()
        await expect(page.getByLabel("Alert threshold vs launch")).toBeVisible()
      }
      await page.waitForTimeout(500)
      const { overflow, offenders } = await measureOverflow(page, vp.width)
      expect(overflow, `Chase left overflows by ${overflow}px at ${vp.width}: ${offenders.join("; ")}`).toBe(0)
    })

    test(`a Top Shot pack page with its chase Alert me form open does not scroll horizontally at ${vp.width}px`, async ({ page }) => {
      // Reach a pack page through the first Chase left card: that dist passed the
      // same tier-count floor the pack page applies, so its tier panel renders.
      // (A hardcoded dist fails the day Dapper's counts for it are refuted — the
      // first run of this case did exactly that on 8905, 11-02.)
      await page.goto("/nba-top-shot/packs", { waitUntil: "domcontentloaded" })
      await page.getByRole("button", { name: "Chase left" }).click()
      const firstCard = page.locator("ol li a[href*='/nba-top-shot/pack/dist/']").first()
      await expect(firstCard).toBeVisible({ timeout: 20000 })
      await firstCard.click()
      await page.waitForURL(/\/nba-top-shot\/pack\/dist\//)
      // The pack page itself must have rendered (its title); the tier panel also
      // needs an indexed drop pool, which older dists lack, so it is not required.
      await expect(page.locator("h1").first()).toBeVisible({ timeout: 20000 })
      const alertMe = page.getByRole("button", { name: /Alert me/ }).first()
      if (await alertMe.count()) {
        await alertMe.click()
        await expect(page.getByLabel("Alert threshold vs launch")).toBeVisible()
      }
      await page.waitForTimeout(500)
      const { overflow, offenders } = await measureOverflow(page, vp.width)
      expect(overflow, `pack page overflows by ${overflow}px at ${vp.width}: ${offenders.join("; ")}`).toBe(0)
    })
  })
}
