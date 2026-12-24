// lib/search/panel-offset.ts
//
// Where the header search's result panel sits.
//
// The panel is anchored to the RIGHT edge of the search box and grows leftwards (the
// box shrinks in a crowded header, so a left anchor ran off the right of the screen).
// On a phone the box ends about 208px across a 390px screen, so a panel at least 320px
// wide started 110 to 140px LEFT of the screen: every result's name was cut off and the
// list could not be read. Found 2026-12-24 in real Chromium at 390 and 320px; no unit
// test could see it (jsdom has no layout) and the overflow sweep does not count content
// that leaves by the left edge.
//
// The answer is how far to slide the panel to the right of that anchor so that a panel
// of its largest width still starts one gutter in from the left. Zero wherever it
// already fits, which is every desktop header.

export const SEARCH_PANEL_GUTTER_PX = 16;
export const SEARCH_PANEL_MAX_WIDTH_PX = 420;
export const SEARCH_PANEL_MIN_WIDTH_PX = 320;

/** The panel's widest and narrowest size on a screen this wide (it never exceeds the screen less a gutter each side). */
export function searchPanelWidthBounds(viewportWidth: number): { min: number; max: number } {
  const room = Math.max(0, viewportWidth - 2 * SEARCH_PANEL_GUTTER_PX);
  const max = Math.min(SEARCH_PANEL_MAX_WIDTH_PX, room);
  return { min: Math.min(SEARCH_PANEL_MIN_WIDTH_PX, max), max };
}

/**
 * Pixels to slide the right-anchored panel rightwards. `anchorRight` is the search
 * box's right edge measured from the left of the screen. A screen that cannot be
 * measured (zero or negative width) gets no slide.
 */
export function searchPanelRightShift(anchorRight: number, viewportWidth: number): number {
  if (!(viewportWidth > 0) || !Number.isFinite(anchorRight)) return 0;
  const { max } = searchPanelWidthBounds(viewportWidth);
  return Math.max(0, Math.round(SEARCH_PANEL_GUTTER_PX + max - anchorRight));
}
