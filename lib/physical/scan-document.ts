// The camera and the on-device reader are allowed by the RESPONSE HEADERS of /cards/scan (proxy.ts), and a browser keeps
// the headers of whichever page it last loaded in full. Arriving by an in-app link or the redirect after signing in
// therefore leaves the old page's camera=() in force: camera and photo reading were both blocked from the "Scan or
// search a card" button (reproduced in Chrome 2026-12-24). The scanner reloads itself once in that case.

const PAGE = "/cards/scan"
const KEY = "rpc_scan_reload_at"
/** A second reload inside this window means reloading does not help, so the page is left alone. */
const AGAIN_MS = 30_000

/** True when the document in the window was loaded in full as some other page. Unknown counts as fine. */
export function loadedAsAnotherPage(documentUrl: string | undefined): boolean {
  if (!documentUrl) return false
  try {
    return new URL(documentUrl).pathname.replace(/\/$/, "") !== PAGE
  } catch {
    return false
  }
}

/** Reload once if this document cannot use the camera. Returns whether a reload is under way. */
export function reloadIfAnotherPagesHeaders(win: Window = window): boolean {
  if (win.location.pathname.replace(/\/$/, "") !== PAGE) return false
  if (!loadedAsAnotherPage(win.performance?.getEntriesByType?.("navigation")?.[0]?.name)) return false
  try {
    const last = Number(win.sessionStorage.getItem(KEY))
    if (last > 0 && Date.now() - last < AGAIN_MS) return false
    win.sessionStorage.setItem(KEY, String(Date.now()))
  } catch {
    // No storage to remember a reload in, so never risk a loop: the page still works by typing a card's name.
    return false
  }
  win.location.reload()
  return true
}
