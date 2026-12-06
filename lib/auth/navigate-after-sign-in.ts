// lib/auth/navigate-after-sign-in.ts
//
// Where a sign-in that completed IN THIS TAB goes next (the typed code, or a
// link opened in another tab of this browser). A FULL navigation rather than a
// router push: the session cookies were just written by a fetch, and
// server-rendered pages only see them on a real request. One module so the
// login form's tests can replace it (jsdom does not implement navigation).

import { DEFAULT_POST_AUTH_PATH, safeRedirectPath } from "@/lib/auth/safe-redirect"

export function navigateAfterSignIn(target: string | null | undefined): void {
  if (typeof window === "undefined") return
  // Sanitised here too: the value can come from the page's own query string.
  window.location.assign(safeRedirectPath(target) ?? DEFAULT_POST_AUTH_PATH)
}
