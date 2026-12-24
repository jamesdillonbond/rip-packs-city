import { describe, it, expect } from "vitest"
import {
  SEARCH_PANEL_GUTTER_PX,
  searchPanelRightShift,
  searchPanelWidthBounds,
} from "@/lib/search/panel-offset"

// The header search's result panel is anchored to the right edge of the search box.
// On a phone that edge is mid-screen, so the panel began 110 to 140px off the LEFT of
// the screen and no result could be read (found 2026-12-24 in real Chromium; jsdom has
// no layout, so the component tests never saw it). These pin the arithmetic that puts
// it back: whatever width the panel takes, both of its edges stay on screen.

const G = SEARCH_PANEL_GUTTER_PX

describe("searchPanelRightShift", () => {
  it("the two phone headers measured on production: 390px (box ends at 208) and 320px (box ends at 177)", () => {
    expect(searchPanelRightShift(208, 390)).toBe(166)
    expect(searchPanelRightShift(177, 320)).toBe(127)
  })

  it("keeps BOTH edges of the panel on screen at every width it can take, for every phone and tablet width", () => {
    let checked = 0
    for (let vw = 300; vw <= 1100; vw += 10) {
      const { min, max } = searchPanelWidthBounds(vw)
      expect(min).toBeLessThanOrEqual(max)
      expect(max).toBeLessThanOrEqual(vw - 2 * G)
      // The box's right edge can sit anywhere from just past the logo to the last gutter.
      for (let anchorRight = 120; anchorRight <= vw - G; anchorRight += 7) {
        const shift = searchPanelRightShift(anchorRight, vw)
        expect(shift).toBeGreaterThanOrEqual(0)
        for (const width of [min, Math.round((min + max) / 2), max]) {
          const right = anchorRight + shift
          const left = right - width
          expect(left, `left edge at vw=${vw} anchor=${anchorRight} width=${width}`).toBeGreaterThanOrEqual(G)
          expect(right, `right edge at vw=${vw} anchor=${anchorRight} width=${width}`).toBeLessThanOrEqual(vw - G)
          checked++
        }
      }
    }
    // Not vacuous: thousands of (screen, box, width) cases, and many of them needed a slide.
    expect(checked).toBeGreaterThan(5000)
    expect(searchPanelRightShift(150, 360)).toBeGreaterThan(0)
  })

  it("does not move the panel on a desktop header, where it already fits (no-change control)", () => {
    for (const [anchorRight, vw] of [[900, 1280], [1100, 1440], [1500, 1920], [700, 1024], [436, 1280]] as const) {
      expect(searchPanelRightShift(anchorRight, vw)).toBe(0)
    }
  })

  it("a screen that cannot be measured gets no slide, never a NaN or a negative offset", () => {
    expect(searchPanelRightShift(0, 0)).toBe(0)
    expect(searchPanelRightShift(208, -1)).toBe(0)
    expect(searchPanelRightShift(Number.NaN, 390)).toBe(0)
  })

  it("on a 320px screen the panel's smallest size is the room there is, not 320", () => {
    expect(searchPanelWidthBounds(320)).toEqual({ min: 288, max: 288 })
    expect(searchPanelWidthBounds(390)).toEqual({ min: 320, max: 358 })
    expect(searchPanelWidthBounds(1280)).toEqual({ min: 320, max: 420 })
  })
})
