import { test as base } from "playwright/test"

// The live-site monitors drive real browsers, and the router preloads every link that scrolls into view.
// Nothing here clicks those links, so each preload made production build a page nobody looked at. On
// 2027-01-01 GitHub's runners made 386,000 of the site's 940,000 requests, about 12,700 a run.
//
// This answers a preload inside the page with a 503, which the router drops without an error and
// without retrying a render. Page loads, API calls, assets and real navigations are untouched.
//
// ⚠ Done in the page, NOT with page.route(): routing turns Playwright's HTTP cache off, which would
// add asset requests to remove page ones.
// ⚠ WHAT THIS GIVES UP: a page that fails only as a preload. The page itself is still loaded whole.
//
// Runs in the browser, so it must not close over anything in this module.
export function answerPreloadsLocally(): void {
  const realFetch = window.fetch
  window.fetch = function (this: unknown, input: RequestInfo | URL, init?: RequestInit) {
    let isPreload = false
    try {
      const h = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined))
      isPreload = h.has("next-router-prefetch")
    } catch {
      // unreadable headers: let the real fetch decide
    }
    if (isPreload) return Promise.resolve(new Response(null, { status: 503 }))
    return realFetch.call(window, input, init)
  } as typeof window.fetch
}

export const test = base.extend({
  context: async ({ context }, provide) => {
    await context.addInitScript(answerPreloadsLocally)
    await provide(context)
  },
})
