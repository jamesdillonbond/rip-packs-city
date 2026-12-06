// Where a post-sign-in redirect is allowed to send someone.
//
// ⚠ `path.startsWith("/")` IS NOT A SAME-ORIGIN TEST. `//evil.example/x` starts
// with "/" and resolves to `https://evil.example/x` — an absolute URL wearing a
// relative disguise. On an AUTH CALLBACK that is an open redirect: the victim
// clicks a link that really is ours, really does sign them in, and then lands on
// someone else's page already authenticated and primed to trust it.
//
// Browsers also treat a backslash as a slash in the authority position, so
// `/\evil.example` is the same attack with different spelling. Both are rejected.
//
// ⭐ This is the SECOND instance of this exact shape found on 2026-09-02 — the
// first was trophy-slab art (lib/profile/trophy-thumbnail.ts). Same disguise,
// different surface. If a third turns up, the lesson is not "remember to check
// for //", it is that "starts with /" should never have been treated as a
// security check in the first place.

/** The fallback every caller uses when the requested path is not acceptable. */
export const DEFAULT_POST_AUTH_PATH = "/dashboard";

/**
 * Returns a same-origin path safe to navigate to after authentication, or null.
 *
 * Accepts only a rooted path: one leading "/", not followed by another "/" or a
 * backslash. Query and hash are preserved — a campaign deep link like
 * `/dashboard#trophy` is the reason this function exists.
 */
export function safeRedirectPath(raw: string | null | undefined): string | null {
  if (typeof raw !== "string") return null;
  const path = raw.trim();
  if (!path.startsWith("/")) return null;
  // Authority-position characters: "//" is protocol-relative and "/\" is the
  // same thing as far as a browser's URL parser is concerned.
  if (path.startsWith("//") || path.startsWith("/\\")) return null;
  // A control character can truncate the value inside a header or an href.
  if (/[\u0000-\u001f\u007f]/.test(path)) return null;
  return path;
}

/**
 * The return path named by a sign-in CALLBACK's `redirect` value, or null.
 *
 * The emailed sign-in link is written by the Supabase email template, and the
 * only place it can read the page the person asked from is `{{ .RedirectTo }}`:
 * the ABSOLUTE `emailRedirectTo` that `/api/auth/request-magic-link` built, i.e.
 * `https://<our origin>/auth/confirm?redirect=<path>`. So the callback sees
 * either a plain path (older links, in-repo callers) or that absolute URL.
 *
 * 2026-12-06: until this existed the template sent no `redirect` at all, and
 * every sign-in that started somewhere other than the dashboard landed on the
 * dashboard (12 of 12 since 11-07: value page, challenge, reward-pack claim).
 *
 * ⚠ An absolute value is accepted ONLY when its origin is one we were told is
 * ours, and what comes out is still a PATH that has been through
 * `safeRedirectPath`. Any other origin is null, exactly as before.
 */
export function safeRedirectFromCallback(
  raw: string | null | undefined,
  ownOrigins: ReadonlyArray<string | null | undefined>,
): string | null {
  const direct = safeRedirectPath(raw);
  if (direct) return direct;
  if (typeof raw !== "string") return null;
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    return null;
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return null;
  const own = ownOrigins.some((o) => {
    if (!o) return false;
    try {
      return new URL(o).origin === url.origin;
    } catch {
      return false;
    }
  });
  if (!own) return null;
  // The shape request-magic-link builds: the real destination rides inside, as
  // the WHOLE remainder after `?redirect=`. It is not read with searchParams:
  // depending on how the mail template escapes `{{ .RedirectTo }}`, the inner
  // path arrives still percent-encoded or already decoded, and a decoded one
  // may carry its own `&` (`/dashboard?tab=trophy&challenge=…`) that a query
  // parser would cut off.
  if (url.pathname === "/auth/confirm") {
    const prefix = "?redirect=";
    if (!url.search.startsWith(prefix)) return null;
    let inner = url.search.slice(prefix.length) + url.hash;
    if (/^%2f/i.test(inner)) {
      try {
        inner = decodeURIComponent(inner);
      } catch {
        return null;
      }
    }
    return safeRedirectPath(inner);
  }
  // A bare origin (the template's fallback when RedirectTo is the Site URL) names nothing.
  if (url.pathname === "/" && !url.search && !url.hash) return null;
  return safeRedirectPath(url.pathname + url.search + url.hash);
}

/** Cookie that carries the return path across the email round trip in the SAME browser. */
export const POST_AUTH_COOKIE = "rpc_post_auth";
/** One hour: the sign-in link's own lifetime. */
export const POST_AUTH_COOKIE_MAX_AGE_S = 3600;
