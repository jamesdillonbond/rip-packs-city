import { describe, it, expect } from "vitest"
import { readFileSync, readdirSync, statSync } from "node:fs"
import { join } from "node:path"
import { stripComments } from "../scripts/lib/strip-comments.mjs"

// 2026-12-26. /login is rendered per request (its metadata depends on `?next=`) and has no loading
// boundary, so a next/link prefetch of it returns the route tree and none of the page: 199 bytes for
// /login and 234 for /login?intent=signup&next=…, both `x-vercel-cache: MISS`, read on production.
// The header's "Sign in" and "Create free account" links sit on every signed-out page, each with its
// own `next`, so every page view paid two function calls that made the tap no faster. Counted by
// route: 135 /login prefetches for about 38 page views in 24 minutes.
//
// The home page is the same case. `/` checks for a session on every request (a signed-in visitor is
// sent to the dashboard), so its prefetch is a function call that returns 158 bytes, MISS, read on
// production at 8:20 PM PT. The header logo and the collection breadcrumb link to it from every page:
// 285 such requests for 285 page views of one crawler in five minutes.
//
// So no <Link> whose address is the login page or the home page is prefetched, anywhere under app/
// or components/. A tree walk and a ban at zero: a new link is covered the day it is written.
//
// Not covered, on purpose: an <a href="/login…"> (never prefetched), and a link whose address is the
// login page only for some visitors (closedChallengeHref).

/** Helpers that return a login address (components/auth/AccountCta.tsx, ChallengeBoardClient.tsx). */
const LOGIN_HELPER = /\b(signinHref|signupHref|challengeSignupHref|challengeSigninHref)\(/
/** A string or template literal that starts with /login and is not a longer path segment. */
const LOGIN_LITERAL = /^[{]?["'`]\/login(?![\w-])/

type Found = { line: number; href: string; prefetchOff: boolean }

/** Every <Link> opening tag in `raw`, with its href value. Comments are blanked first. */
export function linkTags(raw: string): Found[] {
  const src = stripComments(raw)
  const out: Found[] = []
  const re = /<Link\b/g
  let m: RegExpExecArray | null
  while ((m = re.exec(src))) {
    // The tag ends at the first `>` outside braces and quotes (an arrow function's `=>` sits inside braces).
    let i = m.index + 5
    let depth = 0
    let quote: string | null = null
    let end = -1
    for (; i < src.length; i++) {
      const c = src[i]
      if (quote) {
        if (c === quote && depth === 0) quote = null
        continue
      }
      if (depth === 0 && (c === '"' || c === "'")) {
        quote = c
        continue
      }
      if (c === "{") depth++
      else if (c === "}") depth--
      else if (c === ">" && depth === 0) {
        end = i
        break
      }
    }
    if (end < 0) continue
    const tag = src.slice(m.index, end + 1)
    const h = tag.search(/\bhref=/)
    let href = ""
    if (h >= 0) {
      const j = h + 5
      if (tag[j] === '"' || tag[j] === "'") {
        href = tag.slice(j, tag.indexOf(tag[j], j + 1) + 1)
      } else if (tag[j] === "{") {
        let d = 0
        let k = j
        for (; k < tag.length; k++) {
          if (tag[k] === "{") d++
          else if (tag[k] === "}") {
            d--
            if (d === 0) break
          }
        }
        href = tag.slice(j, k + 1)
      }
    }
    out.push({
      line: src.slice(0, m.index).split("\n").length,
      href,
      prefetchOff: /\bprefetch=\{false\}/.test(tag),
    })
  }
  return out
}

/** Exactly "/": a quoted string, or the same inside braces. */
const HOME_LITERAL = /^[{]?["'`]\/["'`][}]?$/

export function isLoginHref(href: string): boolean {
  return LOGIN_LITERAL.test(href) || LOGIN_HELPER.test(href)
}

export function isHomeHref(href: string): boolean {
  return HOME_LITERAL.test(href)
}

function tsxFiles(dir: string, acc: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    if (name === "node_modules") continue
    const p = join(dir, name)
    if (statSync(p).isDirectory()) tsxFiles(p, acc)
    else if (name.endsWith(".tsx")) acc.push(p)
  }
  return acc
}

describe("the reader finds login links and tells a prefetching one from one that is not", () => {
  const prefetching = (src: string) => linkTags(src).filter((t) => isLoginHref(t.href) && !t.prefetchOff)

  it("a plain login link that prefetches is found", () => {
    expect(prefetching(`<Link href="/login">Sign in</Link>`)).toHaveLength(1)
    expect(prefetching(`<Link href="/login?intent=signup" className="x">Join</Link>`)).toHaveLength(1)
  })

  it("a template literal and a helper call are found", () => {
    expect(prefetching("<Link href={`/login?next=${encodeURIComponent(`/a/${b}`)}`}>x</Link>")).toHaveLength(1)
    expect(prefetching(`<Link href={signupHref(pathname)}>x</Link>`)).toHaveLength(1)
    expect(prefetching(`<Link href={challengeSigninHref(slug)}>x</Link>`)).toHaveLength(1)
  })

  it("a tag spread over lines with an arrow function before the end is read whole", () => {
    const src = `<Link\n  href={signinHref(pathname)}\n  onClick={() => track({ a: 1 })}\n  prefetch={false}\n>\n  Sign in\n</Link>`
    expect(linkTags(src)).toHaveLength(1)
    expect(prefetching(src)).toHaveLength(0)
    expect(prefetching(src.replace("  prefetch={false}\n", ""))).toHaveLength(1)
  })

  it("prefetch={false} anywhere in the tag counts, a comment saying so does not", () => {
    expect(prefetching(`<Link prefetch={false} href="/login">x</Link>`)).toHaveLength(0)
    expect(prefetching(`<Link href="/login" /* prefetch={false} */>x</Link>`)).toHaveLength(1)
  })

  it("a home link is found, quoted or in braces, and only when the address is exactly /", () => {
    const home = (src: string) => linkTags(src).filter((t) => isHomeHref(t.href) && !t.prefetchOff)
    expect(home(`<Link href="/">RPC</Link>`)).toHaveLength(1)
    expect(home(`<Link href={"/"} className="x">RPC</Link>`)).toHaveLength(1)
    expect(home(`<Link href="/" prefetch={false}>RPC</Link>`)).toHaveLength(0)
    expect(home(`<Link href="/market">Market</Link>`)).toHaveLength(0)
    expect(home(`<Link href={"/" + slug}>x</Link>`)).toHaveLength(0)
    expect(home("<Link href={`/${slug}`}>x</Link>")).toHaveLength(0)
  })

  it("other addresses are not login links", () => {
    for (const src of [
      `<Link href="/login-help">x</Link>`,
      `<Link href="/market">x</Link>`,
      `<Link href={challengeEntryHref(slug)} // none reached /login\n>x</Link>`,
      `<a href="/login">x</a>`,
    ]) {
      expect(linkTags(src).filter((t) => isLoginHref(t.href))).toHaveLength(0)
    }
  })
})

describe("no link to the login page or the home page is prefetched", () => {
  const files = [...tsxFiles("app"), ...tsxFiles("components")]
  const all = files.flatMap((p) => linkTags(readFileSync(p, "utf8")).map((t) => ({ ...t, file: p })))

  it("walks the tree and reads its link tags (so the ban below inspects something)", () => {
    expect(files.length).toBeGreaterThan(500)
    expect(all.length).toBeGreaterThan(700)
    // Every tag read has an address: a tag the reader could not parse would be silently skipped.
    expect(all.filter((t) => t.href === "").map((t) => `${t.file}:${t.line}`)).toEqual([])
  })

  it("every link whose address is the login page carries prefetch={false}", () => {
    const offenders = all.filter((t) => isLoginHref(t.href) && !t.prefetchOff).map((t) => `${t.file}:${t.line} ${t.href}`)
    expect(offenders).toEqual([])
  })

  it("every link whose address is the home page carries prefetch={false}", () => {
    const offenders = all.filter((t) => isHomeHref(t.href) && !t.prefetchOff).map((t) => `${t.file}:${t.line} ${t.href}`)
    expect(offenders).toEqual([])
  })
})
